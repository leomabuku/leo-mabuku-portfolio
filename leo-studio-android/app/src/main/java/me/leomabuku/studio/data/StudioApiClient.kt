package me.leomabuku.studio.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.net.HttpURLConnection
import java.net.URL

/**
 * Talks to the Studio over the same API the web uses, authenticating with a
 * bearer token from [SecureTokenStore].
 *
 * Two rules run through this class:
 *
 * 1. **Every failure carries a sentence.** The server already explains refusals
 *    in words; this client passes them through instead of showing "HTTP 401". A
 *    phone screen has no room for a status code and no use for one.
 * 2. **A 401 clears the stored token.** An expired or revoked token is not
 *    recoverable, so the app must return to the sign-in screen rather than
 *    retrying a credential that will never work again.
 */
class StudioApiClient(
    private val tokens: SecureTokenStore,
    private val baseUrl: String = DEFAULT_BASE_URL,
) {

    data class Failure(val message: String, val status: Int, val signedOut: Boolean = false)

    sealed interface Result<out T> {
        data class Ok<T>(val value: T) : Result<T>
        data class Error(val failure: Failure) : Result<Nothing>
    }

    // ---------------------------------------------------------------- transport

    private fun open(path: String, method: String): HttpURLConnection =
        (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/json")
            tokens.read()?.let { setRequestProperty("Authorization", "Bearer $it") }
            if (method != "GET") {
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                // The Studio's CSRF guard requires this for browser requests. The
                // app uses a bearer token and no Origin, which the server treats
                // as a native client; the header is still polite and consistent.
                setRequestProperty("X-Requested-With", "LeoStudioAndroid")
                doOutput = true
            }
        }

    private fun readBody(connection: HttpURLConnection): String {
        val stream = if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream
        return stream?.bufferedReader()?.use(BufferedReader::readText).orEmpty()
    }

    private suspend fun request(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
    ): Result<JSONObject> = withContext(Dispatchers.IO) {
        val connection = try {
            open(path, method)
        } catch (error: Exception) {
            return@withContext Result.Error(Failure("Could not reach the Studio. Check your connection.", 0))
        }

        try {
            body?.let { connection.outputStream.use { out -> out.write(it.toString().toByteArray()) } }
            val status = connection.responseCode
            val text = readBody(connection)

            if (status in 200..299) {
                val json = if (text.isBlank()) JSONObject() else JSONObject(text)
                return@withContext Result.Ok(json)
            }

            // The server's own sentence beats anything this client could invent.
            val message = runCatching { JSONObject(text).optString("message") }.getOrNull()
                ?.takeIf { it.isNotBlank() }
                ?: defaultMessage(status)

            if (status == 401) {
                tokens.clear()
                return@withContext Result.Error(Failure(message, status, signedOut = true))
            }
            Result.Error(Failure(message, status))
        } catch (error: Exception) {
            Result.Error(Failure("The Studio sent a response the app could not read.", -1))
        } finally {
            connection.disconnect()
        }
    }

    private fun defaultMessage(status: Int): String = when (status) {
        403 -> "That request was refused. The site may have been updated; try again."
        404 -> "That content no longer exists. It may have been changed on another device."
        413 -> "That image is too large to upload."
        429 -> "Too many attempts. Wait a minute and try again."
        500, 502, 503 -> "The Studio ran into a problem. Nothing was changed."
        else -> "The request could not be completed."
    }

    // ------------------------------------------------------------------ account

    suspend fun me(): Result<JSONObject> = request("/api/studio/auth/me")

    suspend fun overview(): Result<Overview> = request("/api/studio/overview").map { json ->
        val stats = json.optJSONObject("stats")
        val integrations = json.optJSONObject("integrations")
        Overview(
            unreadMessages = stats?.optInt("unreadMessages", 0) ?: 0,
            totalMessages = stats?.optInt("totalMessages", 0) ?: 0,
            databaseConnected = integrations?.optBoolean("d1", false) ?: false,
            publishing = integrations?.optJSONObject("githubPublishing")?.let {
                Publishing(
                    canPublish = it.optBoolean("canPublish", false),
                    message = it.optString("message"),
                )
            },
        )
    }

    /** Exchanges a one-time code, minted in the web Studio, for a device token. */
    suspend fun signInWithCode(code: String): Result<JSONObject> {
        val result = request("/api/studio/auth/token", "POST", JSONObject().put("code", code.trim()))
        if (result is Result.Ok) {
            val token = result.value.optString("token")
            val expiresAt = result.value.optLong("expiresAt", 0)
            if (token.isBlank()) {
                return Result.Error(Failure("The Studio did not return a sign-in. Try again.", -1))
            }
            tokens.write(token)
            tokens.writeExpiry(expiresAt)
        }
        return result
    }

    suspend fun signOut() {
        // The device token is dropped locally. Revoking it server-side is done from
        // the web Studio's Settings, which also covers a phone that is already lost.
        tokens.clear()
    }

    // ----------------------------------------------------------------- messages

    suspend fun messages(): Result<List<StudioMessage>> = request("/api/studio/messages").map { json ->
        json.optJSONArray("messages").objects().map {
            StudioMessage(
                id = it.getString("id"),
                name = it.optString("name"),
                email = it.optString("email"),
                subject = it.optString("subject"),
                message = it.optString("message"),
                status = it.optString("status"),
                createdAt = it.optString("created_at"),
            )
        }
    }

    suspend fun setMessageStatus(id: String, status: String): Result<Unit> =
        request("/api/studio/messages", "PATCH", JSONObject().put("id", id).put("status", status)).map { }

    // ------------------------------------------------------------------ content

    suspend fun manifest(): Result<List<Section>> = request("/api/studio/site/manifest").map { json ->
        json.optJSONArray("sections").objects().map { section ->
            Section(
                id = section.getString("id"),
                label = section.optString("label"),
                file = section.optString("file"),
                pages = section.optJSONArray("pages").strings(),
                records = section.optJSONArray("records").objects().map { record ->
                    Record(
                        id = record.optString("id"),
                        title = record.optString("title"),
                        subtitle = record.optString("subtitle"),
                        fields = record.optJSONObject("fields") ?: JSONObject(),
                    )
                },
            )
        }
    }

    /**
     * Publishes one section.
     *
     * The response carries `revisionId` and `undoAvailable`, because a phone user
     * needs the same one-tap undo the web editor offers. Losing that would make
     * the app a worse place to edit than the site it replaces.
     */
    suspend fun save(path: String, content: Any): Result<PublishResult> =
        request("/api/studio/site/save", "PUT", JSONObject().put("path", path).put("content", content))
            .map { json ->
                PublishResult(
                    revisionId = json.optString("revisionId").takeIf { it.isNotBlank() },
                    commitUrl = json.optString("commitUrl").takeIf { it.isNotBlank() },
                    undoAvailable = json.optBoolean("undoAvailable", false),
                    message = json.optString("message", "Published."),
                )
            }

    // -------------------------------------------------------------------- media

    suspend fun media(): Result<List<MediaItem>> = request("/api/studio/media/list").map { json ->
        json.optJSONArray("files").objects().map {
            MediaItem(
                url = it.getString("url"),
                bytes = it.optLong("bytes", 0),
                unused = it.optBoolean("unused", false),
                deletable = it.optBoolean("deletable", false),
                usedIn = it.optJSONArray("usedIn").objects().map { use ->
                    Usage(where = use.optString("where"), pages = use.optJSONArray("pages").strings())
                },
                storage = it.optString("folder"),
            )
        }
    }

    suspend fun uploadImage(filename: String, base64Data: String): Result<MediaUpload> =
        request(
            "/api/studio/media/upload",
            "POST",
            JSONObject().put("filename", filename).put("data", base64Data),
        ).map { MediaUpload(url = it.optString("url"), note = it.optString("note")) }

    /**
     * Deletes an image, two steps at a time.
     *
     * `confirm = false` is a dry run that reports where the image is used. The
     * app shows that list before calling again with `confirm = true`. Deleting on
     * one tap is the mistake this signature exists to prevent.
     */
    suspend fun deleteMedia(url: String, confirm: Boolean): Result<DeletePreview> =
        request("/api/studio/media/delete", "DELETE", JSONObject().put("url", url).put("confirm", confirm))
            .let { result ->
                when (result) {
                    is Result.Ok -> Result.Ok(DeletePreview(deleted = true, message = "Deleted."))
                    is Result.Error -> {
                        // 409 carries the usage list; it is information, not failure.
                        val used = result.failure.status == 409
                        if (used) {
                            Result.Ok(
                                DeletePreview(
                                    deleted = false,
                                    message = result.failure.message,
                                    requiresConfirmation = true,
                                )
                            )
                        } else result
                    }
                }
            }

    // ------------------------------------------------------------------ history

    suspend fun releases(): Result<List<Release>> = request("/api/studio/history/releases").map { json ->
        json.optJSONArray("releases").objects().map {
            Release(
                id = it.optString("id"),
                title = it.optString("title"),
                status = it.optString("status"),
                createdAt = it.optString("created_at"),
                commitSha = it.optString("commit_sha").takeIf { sha -> sha.isNotBlank() },
            )
        }
    }

    suspend fun restore(revisionId: String): Result<String> =
        request("/api/studio/history/restore", "POST", JSONObject().put("revisionId", revisionId))
            .map { it.optString("message", "Restored.") }
}

/** Transport-agnostic mapping so `map` reads like a plain chain. */
inline fun <T, R> StudioApiClient.Result<T>.map(transform: (T) -> R): StudioApiClient.Result<R> =
    when (this) {
        is StudioApiClient.Result.Ok -> StudioApiClient.Result.Ok(transform(value))
        is StudioApiClient.Result.Error -> this
    }

// ---------------------------------------------------------------- model shapes

private fun JSONArray?.objects(): List<JSONObject> {
    if (this == null) return emptyList()
    return List(length()) { index -> optJSONObject(index) ?: JSONObject() }
}

private fun JSONArray?.strings(): List<String> {
    if (this == null) return emptyList()
    return List(length()) { index -> optString(index) }
}

data class Overview(
    val unreadMessages: Int,
    val totalMessages: Int,
    val databaseConnected: Boolean,
    val publishing: Publishing?,
)

data class Publishing(val canPublish: Boolean, val message: String)

data class StudioMessage(
    val id: String,
    val name: String,
    val email: String,
    val subject: String,
    val message: String,
    val status: String,
    val createdAt: String,
)

data class Section(
    val id: String,
    val label: String,
    val file: String,
    val pages: List<String>,
    val records: List<Record>,
)

data class Record(val id: String, val title: String, val subtitle: String, val fields: JSONObject)

data class PublishResult(
    val revisionId: String?,
    val commitUrl: String?,
    val undoAvailable: Boolean,
    val message: String,
)

data class MediaItem(
    val url: String,
    val bytes: Long,
    val unused: Boolean,
    val deletable: Boolean,
    val usedIn: List<Usage>,
    val storage: String,
)

data class Usage(val where: String, val pages: List<String>)

data class MediaUpload(val url: String, val note: String)

data class DeletePreview(
    val deleted: Boolean,
    val message: String,
    val requiresConfirmation: Boolean = false,
)

data class Release(
    val id: String,
    val title: String,
    val status: String,
    val createdAt: String,
    val commitSha: String?,
)

const val DEFAULT_BASE_URL = "https://leomabuku.me"
