package com.forgedroid.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
    // Clean 3-tab cockpit matching the web app: Terminal (default), Tools, Settings
    var tab by remember { mutableIntStateOf(0) }
    var config by remember { mutableStateOf(vault.load()) }

    val termOutput by (service?.terminalOutput?.collectAsState() ?: remember { mutableStateOf("Starting shell…") })
    val isUbuntuReady by (service?.isUbuntuReady?.collectAsState() ?: remember { mutableStateOf(false) })
    val isBusy by (service?.isBusy?.collectAsState() ?: remember { mutableStateOf(false) })
    val shellLabel by (service?.shellLabel?.collectAsState() ?: remember { mutableStateOf("Starting…") })

    Scaffold(
        containerColor = ObsidianBg,
        bottomBar = {
            NavigationBar(
                containerColor = ObsidianSurface,
                tonalElevation = 0.dp
            ) {
                listOf(
                    "Terminal" to Icons.Outlined.Terminal,
                    "Tools" to Icons.Outlined.Build,
                    "Settings" to Icons.Outlined.Settings
                ).forEachIndexed { idx, (label, icon) ->
                    NavigationBarItem(
                        selected = tab == idx,
                        onClick = { tab = idx },
                        icon = { Icon(icon, contentDescription = label) },
                        label = { Text(label, fontSize = 11.sp) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = AccentCyan,
                            selectedTextColor = AccentCyan,
                            unselectedIconColor = TextSecondary,
                            unselectedTextColor = TextSecondary,
                            indicatorColor = ObsidianElevated
                        )
                    )
                }
            }
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .imePadding()
        ) {
            when (tab) {
                0 -> TerminalPane(
                    output = termOutput,
                    shellLabel = shellLabel,
                    isUbuntuReady = isUbuntuReady,
                    onSend = { cmd -> service?.writeCommand(cmd) },
                    onClear = { service?.clearOutput() },
                    onRestart = { service?.restartShell() },
                    onOpenTools = { tab = 1 }
                )
                1 -> ToolsPane(
                    termOutput = termOutput,
                    isUbuntuReady = isUbuntuReady,
                    isBusy = isBusy,
                    onSetupUbuntu = {
                        service?.bootstrapUbuntuArm64()
                        tab = 0
                    },
                    onSendCommand = { cmd ->
                        service?.writeCommand(cmd)
                        tab = 0
                    },
                    onInstall = { script, args ->
                        service?.runAssetScript(script, args)
                        tab = 0
                    }
                )
                2 -> SettingsPane(
                    config = config,
                    client = client,
                    isUbuntuReady = isUbuntuReady,
                    hasProot = service?.hasProot() == true,
                    onSave = { updated ->
                        config = updated
                        vault.save(updated)
                    },
                    onApplyToTerminal = { updated ->
                        config = updated
                        vault.save(updated)
                        fun shQuote(v: String): String = "'${v.replace("'", "'\\''")}'"
                        val cmd = "export OPENAI_BASE_URL=${shQuote(updated.baseUrl)} OPENAI_API_KEY=${shQuote(updated.apiKey)} OPENAI_MODEL=${shQuote(updated.model)} && echo '[ok] Exported OpenAI-compatible env for agy-compat'\n"
                        service?.writeCommand(cmd)
                        tab = 0
                    }
                )
            }
        }
    }
}

@Composable
private fun TerminalPane(
    output: String,
    shellLabel: String,
    isUbuntuReady: Boolean,
    onSend: (String) -> Unit,
    onClear: () -> Unit,
    onRestart: () -> Unit,
    onOpenTools: () -> Unit
) {
    var cmd by remember { mutableStateOf("") }
    var fontSizeSp by remember { mutableIntStateOf(12) }
    val scrollState = rememberScrollState()
    val clipboard = LocalClipboardManager.current

    LaunchedEffect(output.length) {
        scrollState.scrollTo(scrollState.maxValue)
    }

    val submit: () -> Unit = {
        onSend("$cmd\n")
        cmd = ""
    }

    Column(Modifier.fillMaxSize().background(ObsidianBg)) {
        // Compact Terminal Header
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(ObsidianSurface)
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "ForgeDroid",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp
                )
                Text(
                    shellLabel,
                    color = if (isUbuntuReady) StatusOk else AccentAmber,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                TextButton(
                    onClick = { if (fontSizeSp > 9) fontSizeSp -= 1 },
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                    modifier = Modifier.height(30.dp).widthIn(min = 28.dp)
                ) { Text("A-", color = TextSecondary, fontSize = 11.sp) }
                TextButton(
                    onClick = { if (fontSizeSp < 20) fontSizeSp += 1 },
                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                    modifier = Modifier.height(30.dp).widthIn(min = 28.dp)
                ) { Text("A+", color = TextSecondary, fontSize = 11.sp) }
                IconButton(
                    onClick = { clipboard.setText(AnnotatedString(output)) },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy", tint = TextSecondary, modifier = Modifier.size(16.dp))
                }
                IconButton(
                    onClick = onClear,
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(Icons.Outlined.DeleteOutline, contentDescription = "Clear", tint = TextSecondary, modifier = Modifier.size(16.dp))
                }
                IconButton(
                    onClick = onRestart,
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Restart", tint = AccentAmber, modifier = Modifier.size(16.dp))
                }
            }
        }

        HorizontalDivider(color = ObsidianBorder, thickness = 1.dp)

        // Banner nudging one-tap Ubuntu setup if running Android sh fallback
        if (!isUbuntuReady) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF17130A))
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    "Running Android sh · Install Ubuntu for bash & agy",
                    color = AccentAmber,
                    fontSize = 11.sp,
                    modifier = Modifier.weight(1f)
                )
                TextButton(
                    onClick = onOpenTools,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    modifier = Modifier.height(28.dp)
                ) {
                    Text("Setup", color = AccentCyan, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            HorizontalDivider(color = ObsidianBorder, thickness = 1.dp)
        }

        // Selectable scrollable terminal output
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .background(ObsidianBg)
                .verticalScroll(scrollState)
                .padding(10.dp)
        ) {
            SelectionContainer {
                Text(
                    text = output.ifEmpty { "Ready." },
                    fontFamily = FontFamily.Monospace,
                    fontSize = fontSizeSp.sp,
                    lineHeight = (fontSizeSp + 5).sp,
                    color = Color(0xFFE5E7EB)
                )
            }
        }

        HorizontalDivider(color = ObsidianBorder, thickness = 1.dp)

        // Fitted 2-row Extra Keys Grid — every key always visible, zero clipping
        val row1 = listOf(
            "ESC" to "\u001b",
            "TAB" to "\t",
            "↑" to "\u001b[A",
            "↓" to "\u001b[B",
            "^C" to "\u0003",
            "^D" to "\u0004"
        )
        val row2 = listOf(
            "/" to "/",
            "|" to "|",
            "~" to "~",
            "ls" to "ls -la\n",
            "agy" to "agy\n",
            "compat" to "agy-compat\n"
        )
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(ObsidianSurface)
                .padding(horizontal = 6.dp, vertical = 5.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf(row1, row2).forEach { keys ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    keys.forEach { (label, seq) ->
                        val tint = when (label) {
                            "agy" -> AccentCyan
                            "compat", "^C", "^D" -> AccentAmber
                            else -> TextPrimary
                        }
                        Surface(
                            onClick = { onSend(seq) },
                            modifier = Modifier.weight(1f).height(34.dp),
                            shape = RoundedCornerShape(6.dp),
                            color = ObsidianElevated,
                            border = BorderStroke(1.dp, ObsidianBorder)
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    text = label,
                                    color = tint,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
            }
        }

        // Command Input Row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(ObsidianSurface)
                .padding(start = 8.dp, end = 8.dp, bottom = 8.dp, top = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedTextField(
                value = cmd,
                onValueChange = { cmd = it },
                modifier = Modifier.weight(1f),
                singleLine = true,
                placeholder = { Text("Enter command…", fontSize = 13.sp, color = TextSecondary) },
                leadingIcon = {
                    Text("$", color = AccentCyan, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                },
                textStyle = LocalTextStyle.current.copy(
                    fontFamily = FontFamily.Monospace,
                    fontSize = 13.sp,
                    color = TextPrimary
                ),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { submit() }),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = AccentCyan,
                    unfocusedBorderColor = ObsidianBorder,
                    focusedContainerColor = ObsidianBg,
                    unfocusedContainerColor = ObsidianBg
                )
            )
            Button(
                onClick = submit,
                modifier = Modifier.height(50.dp),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = ObsidianBg)
            ) {
                Text("Run", fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun ToolsPane(
    termOutput: String,
    isUbuntuReady: Boolean,
    isBusy: Boolean,
    onSetupUbuntu: () -> Unit,
    onSendCommand: (String) -> Unit,
    onInstall: (String, String) -> Unit
) {
    val context = LocalContext.current
    val capturedUrl = remember(termOutput) { AntigravityAuthHelper.extractAuthUrl(termOutput) }
    var authCode by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(
            "ARM64 Prebuilt Toolchain",
            style = MaterialTheme.typography.titleLarge,
            color = TextPrimary,
            fontWeight = FontWeight.Bold
        )

        // Native Ubuntu Status Card
        Surface(
            color = ObsidianSurface,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, if (isUbuntuReady) StatusOk.copy(alpha = 0.5f) else AccentAmber.copy(alpha = 0.5f)),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        if (isUbuntuReady) "Ubuntu 24.04 ARM64 Ready" else "Step 1: Set up Ubuntu ARM64",
                        color = if (isUbuntuReady) StatusOk else AccentAmber,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp
                    )
                    Text(
                        if (isUbuntuReady) "Real bash, apt & PRoot active · run any tool below"
                        else "Pure Kotlin downloader (~29 MB) · fixes 'bash not found'",
                        color = TextSecondary,
                        fontSize = 12.sp
                    )
                }
                Button(
                    enabled = !isBusy,
                    onClick = onSetupUbuntu,
                    colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = ObsidianBg)
                ) {
                    Text(if (isBusy) "Working…" else if (isUbuntuReady) "Open" else "Install")
                }
            }
        }

        // Antigravity Google Sign-In Card
        Surface(
            color = ObsidianSurface,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, ObsidianBorder),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Antigravity Google Sign-In", style = MaterialTheme.typography.titleMedium, color = AccentCyan)
                Text(
                    if (capturedUrl != null) "Link captured — tap Open Google Sign-In, then paste your verification code."
                    else "Runs agy login --no-browser inside Ubuntu ARM64 PRoot.",
                    color = TextSecondary,
                    fontSize = 12.sp
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (capturedUrl != null) {
                        Button(
                            onClick = { AntigravityAuthHelper.openGoogleSignInTab(context, capturedUrl) },
                            colors = ButtonDefaults.buttonColors(containerColor = AccentCyan, contentColor = ObsidianBg)
                        ) { Text("Open Google Sign-In") }
                    } else {
                        Button(
                            onClick = { onSendCommand("agy login --no-browser\n") },
                            colors = ButtonDefaults.buttonColors(containerColor = AccentCyan, contentColor = ObsidianBg)
                        ) { Text("Start Google Login") }
                    }
                    OutlinedButton(onClick = { onInstall("scripts/02-install-antigravity-arm64.sh", "") }) {
                        Text("Install agy", color = TextPrimary)
                    }
                }
                if (capturedUrl != null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = authCode,
                            onValueChange = { authCode = it },
                            modifier = Modifier.weight(1f),
                            singleLine = true,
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

        // Prebuilt ARM64 Tool List
        LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(Arm64Toolchain.tools) { tool ->
                Surface(
                    color = ObsidianSurface,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, ObsidianBorder),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(tool.name, style = MaterialTheme.typography.titleSmall, color = TextPrimary, fontWeight = FontWeight.Bold)
                        Text("${tool.summary} · ${tool.sizeEstimate}", color = TextSecondary, fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                enabled = !isBusy,
                                onClick = {
                                    val args = if (tool.requiresOptIn) "--fetch-binary" else ""
                                    onInstall(tool.scriptAsset, args)
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = ObsidianBg),
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                            ) { Text("Install ARM64", fontSize = 12.sp) }
                            OutlinedButton(
                                onClick = { onSendCommand("${tool.launchCommand}\n") },
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                            ) { Text("Launch", color = AccentCyan, fontSize = 12.sp) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsPane(
    config: ProviderProfileCompat,
    client: OpenAIClient,
    isUbuntuReady: Boolean,
    hasProot: Boolean,
    onSave: (ProviderProfileCompat) -> Unit,
    onApplyToTerminal: (ProviderProfileCompat) -> Unit
) {
    val scope = rememberCoroutineScope()
    var baseUrl by remember { mutableStateOf(config.baseUrl) }
    var apiKey by remember { mutableStateOf(config.apiKey) }
    var model by remember { mutableStateOf(config.model) }
    var status by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            "Settings & Diagnostics",
            style = MaterialTheme.typography.titleLarge,
            color = TextPrimary,
            fontWeight = FontWeight.Bold
        )

        // Device & Environment Info
        Surface(
            color = ObsidianSurface,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, ObsidianBorder),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Environment", color = AccentCyan, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                Text("ABI: ${Build.SUPPORTED_ABIS.joinToString(", ")}", color = TextPrimary, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                Text("Android: ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})", color = TextSecondary, fontSize = 12.sp)
                Text(
                    "PRoot: ${if (hasProot) "Installed" else "Missing"}  ·  Ubuntu Rootfs: ${if (isUbuntuReady) "Ready" else "Not installed"}",
                    color = if (isUbuntuReady) StatusOk else AccentAmber,
                    fontSize = 12.sp
                )
            }
        }

        // OpenAI-Compatible BYOK Endpoint (powers agy-compat inside Terminal)
        Surface(
            color = ObsidianSurface,
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, ObsidianBorder),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Custom OpenAI Endpoint (agy-compat)", color = AccentAmber, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Text(
                    "Encrypted in Android Keystore. Tap Apply to Terminal to export OPENAI_BASE_URL, API key & model for agy-compat.",
                    color = TextSecondary,
                    fontSize = 12.sp
                )
                OutlinedTextField(
                    value = baseUrl,
                    onValueChange = { baseUrl = it },
                    label = { Text("Base URL") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = apiKey,
                    onValueChange = { apiKey = it },
                    label = { Text("API Key (Keystore)") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = model,
                    onValueChange = { model = it },
                    label = { Text("Model ID") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            val updated = config.copy(baseUrl = baseUrl.trim(), apiKey = apiKey.trim(), model = model.trim())
                            onSave(updated)
                            status = "Saved encrypted in Android Keystore."
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = AccentAmber, contentColor = ObsidianBg)
                    ) { Text("Save") }
                    OutlinedButton(
                        onClick = {
                            val test = config.copy(baseUrl = baseUrl.trim(), apiKey = apiKey.trim(), model = model.trim())
                            scope.launch {
                                status = client.testConnection(test).getOrElse { "Failed: ${it.message}" }
                            }
                        }
                    ) { Text("Test", color = AccentCyan) }
                }
                Button(
                    onClick = {
                        val updated = config.copy(baseUrl = baseUrl.trim(), apiKey = apiKey.trim(), model = model.trim())
                        onApplyToTerminal(updated)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = AccentCyan, contentColor = ObsidianBg)
                ) { Text("Apply to Terminal (agy-compat)", fontWeight = FontWeight.SemiBold) }
                if (status.isNotBlank()) {
                    Text(status, color = AccentCyan, fontSize = 12.sp)
                }
            }
        }
    }
}

private typealias ProviderProfileCompat = ProviderConfig
