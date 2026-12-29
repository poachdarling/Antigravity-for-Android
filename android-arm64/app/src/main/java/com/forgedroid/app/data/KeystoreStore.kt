package com.forgedroid.app.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

data class ProviderConfig(
    val label: String,
    val baseUrl: String,
    val apiKey: String,
    val model: String,
    val systemPrompt: String
)

/**
 * Hardware-backed Android Keystore storage for user-supplied OpenAI-compatible credentials.
 * Zero hardcoded keys; BYOK only.
 */
class KeystoreStore(context: Context) {
    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "forgedroid_byok_vault",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun save(config: ProviderConfig) {
        prefs.edit()
            .putString("label", config.label)
            .putString("base_url", config.baseUrl.trimEnd('/'))
            .putString("api_key", config.apiKey)
            .putString("model", config.model)
            .putString("system_prompt", config.systemPrompt)
            .apply()
    }

    fun load(): ProviderConfig = ProviderConfig(
        label = prefs.getString("label", "Custom OpenAI Endpoint") ?: "Custom OpenAI Endpoint",
        baseUrl = prefs.getString("base_url", "https://api.openai.com/v1") ?: "https://api.openai.com/v1",
        apiKey = prefs.getString("api_key", "") ?: "",
        model = prefs.getString("model", "gpt-4o-mini") ?: "gpt-4o-mini",
        systemPrompt = prefs.getString(
            "system_prompt",
            "You are ForgeDroid, an autonomous coding agent running inside an ARM64 Ubuntu PRoot environment on Android with Antigravity CLI, Craft Anything, REA, and Camofox Browser."
        ) ?: ""
    )
}
