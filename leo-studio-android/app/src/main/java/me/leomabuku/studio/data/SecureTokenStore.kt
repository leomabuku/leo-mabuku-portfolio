package me.leomabuku.studio.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores the Studio token in a key the Android Keystore owns.
 *
 * The token must not sit in plain SharedPreferences: that file is readable on a
 * rooted device, and it is included in cloud backups by default. Here the token
 * is encrypted with an AES-256-GCM key that never leaves the Keystore — the app
 * can ask the Keystore to decrypt, but cannot read the key itself, so copying the
 * preferences file to another device yields nothing usable.
 *
 * `setUserAuthenticationRequired` is deliberately NOT set: the Studio is used for
 * quick edits and a biometric prompt on every launch would be friction Leo did
 * not ask for. The token still expires after 90 days and can be revoked from any
 * browser.
 */
class SecureTokenStore(context: Context) {

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private val keyStore: KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    private fun secretKey(): SecretKey {
        val existing = keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) return existing.secretKey

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    /** The token, or null when this device has never signed in or was signed out. */
    fun read(): String? {
        val stored = prefs.getString(TOKEN_KEY, null) ?: return null
        return try {
            val combined = Base64.decode(stored, Base64.NO_WRAP)
            val iv = combined.copyOfRange(0, IV_BYTES)
            val ciphertext = combined.copyOfRange(IV_BYTES, combined.size)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (_: Exception) {
            // Wrong key (restored backup), corrupt data, or a reset Keystore. A
            // broken token must mean "sign in again", never a crash loop.
            clear()
            null
        }
    }

    fun write(token: String) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val ciphertext = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
        val combined = cipher.iv + ciphertext
        prefs.edit().putString(TOKEN_KEY, Base64.encodeToString(combined, Base64.NO_WRAP)).apply()
    }

    fun clear() {
        prefs.edit().remove(TOKEN_KEY).apply()
    }

    /** When the current token stops working, so the app can warn before it does. */
    fun expiry(): Long = prefs.getLong(EXPIRY_KEY, 0L)

    fun writeExpiry(epochSeconds: Long) {
        prefs.edit().putLong(EXPIRY_KEY, epochSeconds).apply()
    }

    companion object {
        private const val PREFS = "leo_studio_secure"
        private const val TOKEN_KEY = "token"
        private const val EXPIRY_KEY = "expiry"
        private const val KEY_ALIAS = "leo_studio_token_key"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val IV_BYTES = 12
        private const val TAG_BITS = 128
    }
}
