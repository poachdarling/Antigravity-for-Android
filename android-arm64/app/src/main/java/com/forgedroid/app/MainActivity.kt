package com.forgedroid.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.IBinder
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.forgedroid.app.data.*
import com.forgedroid.app.service.UbuntuSessionService
import com.forgedroid.app.theme.*
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private var sessionService by mutableStateOf<UbuntuSessionService?>(null)
    private val conn = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            sessionService = (service as UbuntuSessionService.LocalBinder).getService()
        }
        override fun onServiceDisconnected(name: ComponentName?) {
            sessionService = null
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val svcIntent = Intent(this, UbuntuSessionService::class.java)
        startForegroundService(svcIntent)
        bindService(svcIntent, conn, Context.BIND_AUTO_CREATE)

        val vault = KeystoreStore(applicationContext)
        val client = OpenAIClient()

        setContent {
            ForgeDroidTheme {
                ForgeDroidRoot(vault = vault, client = client, service = sessionService)
            }
        }
    }

    override fun onDestroy() {
        runCatching { unbindService(conn) }
        super.onDestroy()
    }
}

@Composable
private fun ForgeDroidRoot(
    vault: KeystoreStore,
    client: OpenAIClient,
    service: UbuntuSessionService?
) {
    var tab by remember { mutableIntStateOf(0) }
    var config by remember { mutableStateOf(vault.load()) }
    val termOutput by (service?.terminalOutput?.collectAsState() ?: remember { mutableStateOf("Starting shell…") })

    Scaffold(
        containerColor = ObsidianBg,
        bottomBar = {
            NavigationBar(containerColor = ObsidianSurface) {
                listOf("Agent" to Icons.Outlined.SmartToy, "Terminal" to Icons.Outlined.Terminal, "Tools" to Icons.Outlined.Build, "Settings" to Icons.Outlined.Settings)
                    .forEachIndexed { idx, (label, icon) ->
                        NavigationBarItem(
                            selected = tab == idx,
                            onClick = { tab = idx },
                            icon = { Icon(icon, contentDescription = label) },
                            label = { Text(label) }
                        )
                    }
            }
        }
    ) { padding ->
        Box(modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp)) {
            when (tab) {
                0 -> AgentPane(config, client)
                1 -> TerminalPane(termOutput) { cmd -> service?.writeCommand(cmd) }
                2 -> ToolsPane(
                    termOutput = termOutput,
                    onSendCommand = { cmd -> service?.writeCommand(cmd) },
                    onInstall = { script, args -> service?.runAssetScript(script, args); tab = 1 }
                )
                3 -> SettingsPane(config, client) { updated ->
                    config = updated
                    vault.save(updated)
                }
            }
        }
    }
}

@Composable
private fun AgentPane(config: ProviderConfig, client: OpenAIClient) {
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf("") }
    var messages by remember { mutableStateOf(listOf("assistant" to "Ready on ${config.model} (${config.baseUrl}).")) }
    var busy by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(messages) { (role, text) ->
                Surface(color = if (role == "user") ObsidianElevated else ObsidianSurface) {
                    Text("${role.uppercase()}\n$text", modifier = Modifier.fillMaxWidth().padding(12.dp), color = TextPrimary)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = input, onValueChange = { input = it }, modifier = Modifier.weight(1f), placeholder = { Text("Ask agent…") })
            Button(enabled = !busy && input.isNotBlank(), onClick = {
                val prompt = input
                input = ""
                messages = messages + ("user" to prompt)
                busy = true
                scope.launch {
                    val res = client.chat(config, messages)
                    messages = messages + ("assistant" to res.getOrElse { "Error: ${it.message}" })
                    busy = false
                }
            }) { Text(if (busy) "…" else "Send") }
        }
    }
}

@Composable
private fun TerminalPane(output: String, onSend: (String) -> Unit) {
    var cmd by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth().background(ObsidianSurface).padding(10.dp)) {
            item { Text(output, fontFamily = FontFamily.Monospace, color = TextPrimary) }
        }
        Spacer(Modifier.height(6.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val keys = listOf("ESC" to "\u001b", "TAB" to "\t", "CTRL+C" to "\u0003", "/" to "/", "|" to "|", "~" to "~", "agy" to "agy\n")
            items(keys) { (label, seq) ->
                OutlinedButton(onClick = { onSend(seq) }) { Text(label) }
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = cmd, onValueChange = { cmd = it }, modifier = Modifier.weight(1f), placeholder = { Text("Enter Ubuntu command…") })
            Button(onClick = { onSend("$cmd\n"); cmd = "" }) { Text("Run") }
        }
    }
}

@Composable
private fun ToolsPane(
    termOutput: String,
    onSendCommand: (String) -> Unit,
    onInstall: (String, String) -> Unit
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val capturedUrl = remember(termOutput) { AntigravityAuthHelper.extractAuthUrl(termOutput) }
    var authCode by remember { mutableStateOf("") }

    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Surface(color = ObsidianSurface, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Antigravity Google Sign-In", style = MaterialTheme.typography.titleMedium, color = AccentCyan)
                Text(
                    if (capturedUrl != null) "Authorization link detected — tap Open Google Sign-In, then paste your code below."
                    else "Tap Start Google Login to run agy login --no-browser inside Ubuntu ARM64 PRoot.",
                    color = TextSecondary
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (capturedUrl != null) {
                        Button(onClick = {
                            AntigravityAuthHelper.openGoogleSignInTab(context, capturedUrl)
                        }) { Text("Open Google Sign-In") }
                    } else {
                        Button(onClick = {
                            onSendCommand("agy login --no-browser\n")
                        }) { Text("Start Google Login") }
                    }
                    OutlinedButton(onClick = { onInstall("scripts/02-install-antigravity-arm64.sh", "") }) {
                        Text("Install agy")
                    }
                }
                if (capturedUrl != null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = authCode,
                            onValueChange = { authCode = it },
                            modifier = Modifier.weight(1f),
                            placeholder = { Text("Paste verification code…") }
                        )
                        Button(
                            enabled = authCode.isNotBlank(),
                            onClick = {
                                onSendCommand("${authCode.trim()}\n")
                                authCode = ""
                            }
                        ) { Text("Verify") }
                    }
                }
            }
        }
        LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(Arm64Toolchain.tools) { tool ->
                Surface(color = ObsidianSurface, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(tool.name, style = MaterialTheme.typography.titleMedium, color = TextPrimary)
                        Text("${tool.summary} · ${tool.sizeEstimate}", color = TextSecondary)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                val args = if (tool.requiresOptIn) "--fetch-binary" else ""
                                onInstall(tool.scriptAsset, args)
                            }) { Text("Install ARM64") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsPane(config: ProviderConfig, client: OpenAIClient, onSave: (ProviderConfig) -> Unit) {
    val scope = rememberCoroutineScope()
    var baseUrl by remember { mutableStateOf(config.baseUrl) }
    var apiKey by remember { mutableStateOf(config.apiKey) }
    var model by remember { mutableStateOf(config.model) }
    var status by remember { mutableStateOf("") }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("OpenAI-Compatible BYOK Endpoint", style = MaterialTheme.typography.titleMedium, color = AccentAmber)
        OutlinedTextField(value = baseUrl, onValueChange = { baseUrl = it }, label = { Text("Base URL") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = apiKey, onValueChange = { apiKey = it }, label = { Text("API Key (Android Keystore)") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = model, onValueChange = { model = it }, label = { Text("Model ID") }, modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                val updated = config.copy(baseUrl = baseUrl, apiKey = apiKey, model = model)
                onSave(updated)
                status = "Saved encrypted in Android Keystore."
            }) { Text("Save") }
            OutlinedButton(onClick = {
                val test = config.copy(baseUrl = baseUrl, apiKey = apiKey, model = model)
                scope.launch {
                    status = client.testConnection(test).getOrElse { "Failed: ${it.message}" }
                }
            }) { Text("Test") }
        }
        if (status.isNotBlank()) Text(status, color = AccentCyan)
    }
}
