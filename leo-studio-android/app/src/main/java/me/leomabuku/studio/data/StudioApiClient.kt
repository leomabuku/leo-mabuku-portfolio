package me.leomabuku.studio.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class OverviewData(
    val unreadMessages: Int,
    val totalMessages: Int,
    val d1Connected: Boolean,
    val resendConnected: Boolean,
    val turnstileConnected: Boolean,
    val kvConnected: Boolean,
    val githubOAuthConnected: Boolean,
)

data class StudioMessage(
    val id: String,
    val name: String,
    val email: String,
    val subject: String,
    val message: String,
    val status: String,
    val createdAt: String,
)

data class StudioProject(
    val slug: String,
    val name: String,
    val status: String,
    val year: String,
    val featured: Boolean,
)

data class AuditLogItem(
    val id: String,
    val actor: String,
    val action: String,
    val target: String,
    val detail: String?,
    val createdAt: String,
)

class StudioApiClient(
    private val baseUrl: String = "https://leomabuku.me",
    private var sessionCookie: String = "",
) {
    fun setSessionCookie(cookie: String) {
        sessionCookie = cookie.trim()
    }

    private fun getJson(path: String): JSONObject {
        val conn = (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            if (sessionCookie.isNotEmpty()) setRequestProperty("Cookie", sessionCookie)
            connectTimeout = 10_000
            readTimeout = 10_000
        }
        val code = conn.responseCode
        if (code != 200) error("HTTP $code")
        return JSONObject(conn.inputStream.bufferedReader().readText())
    }

    suspend fun fetchOverview(): Result<OverviewData> = withContext(Dispatchers.IO) {
        runCatching {
            val json = getJson("/api/studio/overview")
            val stats = json.getJSONObject("stats")
            val integrations = json.getJSONObject("integrations")
            OverviewData(
                unreadMessages = stats.optInt("unreadMessages", 0),
                totalMessages = stats.optInt("totalMessages", 0),
                d1Connected = integrations.optBoolean("d1", false),
                resendConnected = integrations.optBoolean("resend", false),
                turnstileConnected = integrations.optBoolean("turnstile", false),
                kvConnected = integrations.optBoolean("kvRateLimit", false),
                githubOAuthConnected = integrations.optBoolean("githubOAuth", false),
            )
        }
    }

    suspend fun fetchMessages(): Result<List<StudioMessage>> = withContext(Dispatchers.IO) {
        runCatching {
            val json = getJson("/api/studio/messages")
            val arr = json.getJSONArray("messages")
            List(arr.length()) { i ->
                val o = arr.getJSONObject(i)
                StudioMessage(
                    id = o.getString("id"),
                    name = o.getString("name"),
                    email = o.getString("email"),
                    subject = o.getString("subject"),
                    message = o.getString("message"),
                    status = o.getString("status"),
                    createdAt = o.getString("created_at"),
                )
            }
        }
    }

    suspend fun fetchProjects(): Result<List<StudioProject>> = withContext(Dispatchers.IO) {
        runCatching {
            val json = getJson("/api/studio/content")
            val arr = json.getJSONArray("projects")
            List(arr.length()) { i ->
                val o = arr.getJSONObject(i)
                StudioProject(
                    slug = o.getString("slug"),
                    name = o.getString("name"),
                    status = o.getString("status"),
                    year = o.getString("year"),
                    featured = o.optBoolean("featured", false),
                )
            }
        }
    }

    suspend fun fetchAuditLogs(): Result<List<AuditLogItem>> = withContext(Dispatchers.IO) {
        runCatching {
            val json = getJson("/api/studio/audit")
            val arr = json.getJSONArray("logs")
            List(arr.length()) { i ->
                val o = arr.getJSONObject(i)
                AuditLogItem(
                    id = o.getString("id"),
                    actor = o.getString("actor"),
                    action = o.getString("action"),
                    target = o.getString("target"),
                    detail = o.optString("detail").takeIf { it.isNotEmpty() },
                    createdAt = o.getString("created_at"),
                )
            }
        }
    }
}
