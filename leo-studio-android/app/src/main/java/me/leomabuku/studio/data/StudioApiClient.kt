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

class StudioApiClient(
    private val baseUrl: String = "https://leomabuku.me",
    private var sessionCookie: String = "",
) {
    fun setSessionCookie(cookie: String) {
        sessionCookie = cookie.trim()
    }

    suspend fun fetchOverview(): Result<OverviewData> = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("$baseUrl/api/studio/overview").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                if (sessionCookie.isNotEmpty()) {
                    setRequestProperty("Cookie", sessionCookie)
                }
                connectTimeout = 10_000
                readTimeout = 10_000
            }
            val code = conn.responseCode
            if (code != 200) error("HTTP $code")
            val body = conn.inputStream.bufferedReader().readText()
            val json = JSONObject(body)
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
}
