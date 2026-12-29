package com.forgedroid.app.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent

/**
 * Opens Google OAuth authorization URLs captured from `agy login --no-browser`
 * inside an in-app Chrome Custom Tab so users stay inside ForgeDroid on Android.
 */
object AntigravityAuthHelper {
    private val googleUrlRegex = Regex("""https://accounts\.google\.com/[^\s"'<>]+""", RegexOption.IGNORE_CASE)

    fun extractAuthUrl(terminalChunk: String): String? =
        googleUrlRegex.find(terminalChunk)?.value?.trimEnd('.', ',', ';', ')')

    fun openGoogleSignInTab(context: Context, authUrl: String) {
        val uri = Uri.parse(authUrl)
        if (uri.scheme != "https") return
        runCatching {
            val customTabs = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
            customTabs.launchUrl(context, uri)
        }.onFailure {
            val fallback = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallback)
        }
    }
}
