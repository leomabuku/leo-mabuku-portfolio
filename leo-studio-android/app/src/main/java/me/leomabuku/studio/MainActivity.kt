package me.leomabuku.studio

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import me.leomabuku.studio.data.SecureTokenStore
import me.leomabuku.studio.data.StudioApiClient
import me.leomabuku.studio.ui.SignInScreen
import me.leomabuku.studio.ui.StudioHome
import me.leomabuku.studio.ui.theme.LeoStudioTheme

class MainActivity : ComponentActivity() {

    /**
     * Receives the browser sign-in redirect.
     *
     * `/api/studio/auth/token` sends the app to `leo-studio://auth?token=…`.
     * That scheme is registered to this application alone, so no web page can
     * intercept it. The token is written straight to the Keystore and then
     * removed from the intent, so it does not linger in the task's history.
     */
    private fun handleRedirect(intent: Intent?): Boolean {
        val uri = intent?.data ?: return false
        if (uri.scheme != "leo-studio" || uri.host != "auth") return false
        val token = uri.getQueryParameter("token") ?: return false
        SecureTokenStore(applicationContext).write(token)
        intent.data = null
        return true
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val tokens = SecureTokenStore(applicationContext)
        handleRedirect(intent)
        setContent {
            LeoStudioTheme {
                StudioRoot(api = StudioApiClient(tokens), tokens = tokens)
            }
        }
    }

    /** A second sign-in while the app is already open, which is the common case. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (handleRedirect(intent)) recreate()
    }
}

/**
 * The app's whole navigation, in one place.
 *
 * There is a sign-in state and a signed-in state, and nothing else. A missing or
 * expired token is not an error screen — it is the sign-in screen, because on a
 * phone that is the only useful next step.
 */
@Composable
fun StudioRoot(api: StudioApiClient, tokens: SecureTokenStore) {
    var signedIn by remember { mutableStateOf(tokens.read() != null) }

    if (!signedIn) {
        SignInScreen(
            api = api,
            onSignedIn = { signedIn = true },
        )
    } else {
        StudioHome(
            api = api,
            onSignedOut = { signedIn = false },
        )
    }
}
