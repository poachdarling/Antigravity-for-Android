package com.forgedroid.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Provider-agnostic OpenAI-compatible HTTP client supporting any custom Base URL,
 * API key, and model ID (OpenAI, OpenRouter, Groq, DeepSeek, Ollama, vLLM, etc.).
 */
class OpenAIClient {
    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun chat(
        config: ProviderConfig,
        history: List<Pair<String, String>>
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val messages = JSONArray().apply {
                if (config.systemPrompt.isNotBlank()) {
                    put(JSONObject().put("role", "system").put("content", config.systemPrompt))
                }
                history.forEach { (role, content) ->
                    put(JSONObject().put("role", role).put("content", content))
                }
            }
            val bodyJson = JSONObject()
                .put("model", config.model)
                .put("messages", messages)
                .put("temperature", 0.3)

            val endpoint = "${config.baseUrl.trimEnd('/')}/chat/completions"
            val reqBuilder = Request.Builder()
                .url(endpoint)
                .post(bodyJson.toString().toRequestBody(jsonType))
            if (config.apiKey.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer ${config.apiKey}")
            }

            http.newCall(reqBuilder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) error("HTTP ${resp.code}: $raw")
                val parsed = JSONObject(raw)
                parsed.getJSONArray("choices")
                    .getJSONObject(0)
                    .getJSONObject("message")
                    .getString("content")
            }
        }
    }

    suspend fun testConnection(config: ProviderConfig): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val reqBuilder = Request.Builder()
                .url("${config.baseUrl.trimEnd('/')}/models")
                .get()
            if (config.apiKey.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer ${config.apiKey}")
            }
            http.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) error("HTTP ${resp.code}")
                "Connected to ${config.baseUrl}"
            }
        }
    }
}
