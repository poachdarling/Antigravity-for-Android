package com.forgedroid.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.system.Os
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import java.util.zip.ZipInputStream

/**
 * Foreground Service managing the rootless Ubuntu 24.04 ARM64 PRoot session.
 * Includes a pure-Kotlin OkHttp + GZIP/TAR bootstrapper so setup works natively
 * on Android phones without needing system `bash`, `curl`, or `tar`.
 */
class UbuntuSessionService : Service() {
    inner class LocalBinder : Binder() {
        fun getService(): UbuntuSessionService = this@UbuntuSessionService
    }

    private val binder = LocalBinder()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(180, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private var process: Process? = null
    private var stdinWriter: OutputStreamWriter? = null

    private val _terminalOutput = MutableStateFlow("")
    val terminalOutput: StateFlow<String> = _terminalOutput

    private val _isUbuntuReady = MutableStateFlow(false)
    val isUbuntuReady: StateFlow<Boolean> = _isUbuntuReady

    private val _isBusy = MutableStateFlow(false)
    val isBusy: StateFlow<Boolean> = _isBusy

    private val _shellLabel = MutableStateFlow("Android sh")
    val shellLabel: StateFlow<String> = _shellLabel

    private val prefixDir: File get() = File(filesDir, ".forgedroid")
    private val rootfsDir: File get() = File(prefixDir, "rootfs/ubuntu-arm64")
    private val downloadedProotBin: File get() = File(prefixDir, "bin/proot")
    private val downloadedLoaderBin: File get() = File(prefixDir, "bin/loader")
    private val bundledProotBin: File get() = File(applicationInfo.nativeLibraryDir, "libproot.so")
    private val bundledLoaderBin: File get() = File(applicationInfo.nativeLibraryDir, "libproot_loader.so")
    private val l2sDir: File get() = File(prefixDir, "l2s")
    private val tmpDir: File get() = File(prefixDir, "tmp")
    private val workspaceDir: File get() = File(filesDir, "workspace")
    private val launcherFile: File get() = File(prefixDir, "bin/ubuntu-shell")

    private fun resolveProotPair(): Pair<File, File>? {
        if (bundledProotBin.exists() && bundledProotBin.length() > 50_000L &&
            bundledLoaderBin.exists() && bundledLoaderBin.length() > 1_000L
        ) {
            return bundledProotBin to bundledLoaderBin
        }
        if (downloadedProotBin.exists() && downloadedProotBin.length() > 50_000L &&
            downloadedLoaderBin.exists() && downloadedLoaderBin.length() > 1_000L
        ) {
            return downloadedProotBin to downloadedLoaderBin
        }
        return null
    }

    fun hasProot(): Boolean = resolveProotPair() != null
    fun hasRootfs(): Boolean =
        File(rootfsDir, "bin/bash").exists() || File(rootfsDir, "usr/bin/bash").exists()

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        startNotification()
        prefixDir.mkdirs()
        tmpDir.mkdirs()
        workspaceDir.mkdirs()
        syncBundledScriptsToRootfs()
        refreshReadyFlag()
        startShell()
    }

    private fun refreshReadyFlag() {
        val ready = hasProot() && hasRootfs()
        _isUbuntuReady.value = ready
        _shellLabel.value = if (ready) "Ubuntu 24.04 ARM64" else "Android sh (setup needed)"
    }

    private fun appendLog(line: String) {
        val next = (_terminalOutput.value + line + "\n").takeLast(28_000)
        _terminalOutput.value = next
    }

    private fun startNotification() {
        val channelId = "forgedroid_ubuntu_session"
        val mgr = getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(
            channelId,
            "Ubuntu ARM64 Session",
            NotificationManager.IMPORTANCE_LOW
        )
        mgr.createNotificationChannel(ch)
        val notif = Notification.Builder(this, channelId)
            .setContentTitle("ForgeDroid Terminal")
            .setContentText("ARM64 session active")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .build()
        startForeground(101, notif)
    }

    private fun startShell() {
        scope.launch {
            runCatching {
                process?.destroy()
                process = null
                stdinWriter = null

                refreshReadyFlag()
                val useUbuntu = _isUbuntuReady.value

                if (useUbuntu) {
                    writeUbuntuLauncherScript()
                    appendLog("[ForgeDroid] Starting Ubuntu 24.04 ARM64 PRoot...")
                } else {
                    appendLog("[ForgeDroid] Android shell ready (/system/bin/sh).")
                    appendLog("[tip] Open Tools -> tap 'Install Ubuntu 24.04' to set up real Ubuntu bash & apt.")
                }

                val cmd = if (useUbuntu) {
                    listOf("/system/bin/sh", launcherFile.absolutePath)
                } else {
                    listOf("/system/bin/sh")
                }

                val pb = ProcessBuilder(cmd)
                    .directory(workspaceDir)
                    .redirectErrorStream(true)
                val prootPair = resolveProotPair()
                val env = pb.environment()
                env["HOME"] = if (useUbuntu) "/root" else filesDir.absolutePath
                env["PREFIX"] = prefixDir.absolutePath
                env["PROOT_TMP_DIR"] = tmpDir.absolutePath
                env["PROOT_L2S_DIR"] = l2sDir.absolutePath
                env["PROOT_NO_SECCOMP"] = "1"
                if (prootPair != null) {
                    env["PROOT_LOADER"] = prootPair.second.absolutePath
                }
                env["TERM"] = "xterm-256color"
                env["COLORTERM"] = "truecolor"
                env["LANG"] = "C.UTF-8"

                val proc = pb.start()
                process = proc
                stdinWriter = OutputStreamWriter(proc.outputStream)

                if (useUbuntu) {
                    writeCommand("echo \"[ok] $(grep -m1 PRETTY_NAME /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d '\"') ($(uname -m)) ready.\"\n")
                } else {
                    writeCommand("echo \"Arch: $(uname -m) | Dir: $(pwd)\"\n")
                }

                BufferedReader(InputStreamReader(proc.inputStream)).useLines { lines ->
                    lines.forEach { line ->
                        appendLog(line)
                    }
                }
            }.onFailure { err ->
                appendLog("[error] Failed to start shell: ${err.message}")
            }
        }
    }

    fun restartShell() {
        startShell()
    }

    fun clearOutput() {
        _terminalOutput.value = ""
    }

    fun writeCommand(cmd: String) {
        scope.launch {
            runCatching {
                val writer = stdinWriter
                if (writer == null) {
                    appendLog("[warn] Shell is not running. Tap Restart.")
                    return@launch
                }
                writer.write(cmd)
                writer.flush()
            }.onFailure { err ->
                appendLog("[error] Write failed: ${err.message}")
            }
        }
    }

    private fun writeUbuntuLauncherScript() {
        val (prootFile, loaderFile) = resolveProotPair()
            ?: error("PRoot binary not available yet")
        launcherFile.parentFile?.mkdirs()
        tmpDir.mkdirs()
        l2sDir.mkdirs()
        val script = """
            #!/system/bin/sh
            export PROOT_TMP_DIR="${tmpDir.absolutePath}"
            export PROOT_LOADER="${loaderFile.absolutePath}"
            export PROOT_L2S_DIR="${l2sDir.absolutePath}"
            export PROOT_NO_SECCOMP=1
            exec "${prootFile.absolutePath}" \
              --link2symlink \
              -0 \
              -r "${rootfsDir.absolutePath}" \
              -b /dev \
              -b /proc \
              -b /sys \
              -b "${workspaceDir.absolutePath}:/workspace" \
              -w /workspace \
              /usr/bin/env -i \
                HOME=/root \
                TERM=xterm-256color \
                COLORTERM=truecolor \
                LANG=C.UTF-8 \
                PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
                /bin/bash --login "${'$'}@"
        """.trimIndent() + "\n"
        launcherFile.writeText(script)
        launcherFile.setExecutable(true, false)
    }

    private fun syncBundledScriptsToRootfs() {
        runCatching {
            val destDir = File(rootfsDir, "root/scripts")
            destDir.mkdirs()
            val scriptNames = assets.list("scripts") ?: emptyArray()
            for (name in scriptNames) {
                val out = File(destDir, name)
                assets.open("scripts/$name").use { input ->
                    FileOutputStream(out).use { output ->
                        input.copyTo(output)
                    }
                }
                if (name.endsWith(".sh") || name.endsWith(".mjs")) {
                    out.setExecutable(true, false)
                }
            }
        }
    }

    fun bootstrapUbuntuArm64(onComplete: (() -> Unit)? = null) {
        if (_isBusy.value) {
            appendLog("[info] Setup already in progress...")
            return
        }
        scope.launch {
            _isBusy.value = true
            try {
                val arch = Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown"
                appendLog("=== ForgeDroid Native ARM64 Bootstrap ===")
                appendLog("[device] Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) | ABI: $arch")

                prefixDir.mkdirs()
                rootfsDir.mkdirs()
                tmpDir.mkdirs()
                l2sDir.mkdirs()
                workspaceDir.mkdirs()
                downloadedProotBin.parentFile?.mkdirs()

                val existingProot = resolveProotPair()
                if (existingProot != null) {
                    val srcLabel = if (existingProot.first == bundledProotBin) {
                        "bundled APK jniLibs"
                    } else {
                        "local cache"
                    }
                    appendLog("[1/3] [ok] Android PRoot ready ($srcLabel, arm64-v8a)")
                } else {
                    appendLog("[1/3] Downloading prebuilt Android PRoot (arm64-v8a)...")
                    val prootZip = File(tmpDir, "proot-aarch64.zip")
                    downloadProotZip(prootZip)
                    extractProotZip(prootZip, downloadedProotBin.parentFile!!)
                    prootZip.delete()
                    downloadedProotBin.setExecutable(true, false)
                    downloadedLoaderBin.setExecutable(true, false)
                    runCatching { Os.chmod(downloadedProotBin.absolutePath, 493) } // 0755
                    runCatching { Os.chmod(downloadedLoaderBin.absolutePath, 493) } // 0755
                    appendLog("[ok] PRoot ready (${downloadedProotBin.length() / 1024} KB + loader)")
                }

                if (!hasRootfs()) {
                    val tarGz = File(tmpDir, "ubuntu-base-arm64.tar.gz")
                    appendLog("[2/3] Resolving latest Ubuntu Base 24.04 ARM64 tarball (~29 MB)...")
                    val ubuntuUrl = downloadLatestUbuntuBaseArm64(tarGz)
                    appendLog("[ok] Downloaded ${ubuntuUrl.substringAfterLast('/')}")
                    appendLog("[3/3] Extracting Ubuntu ARM64 rootfs (pure Kotlin extractor)...")
                    val count = extractTarGz(tarGz, rootfsDir)
                    tarGz.delete()

                    // Basic DNS, hosts & directories
                    File(rootfsDir, "etc").mkdirs()
                    File(rootfsDir, "etc/resolv.conf").writeText("nameserver 1.1.1.1\nnameserver 8.8.8.8\n")
                    File(rootfsDir, "etc/hosts").writeText("127.0.0.1 localhost\n")
                    File(rootfsDir, "root/.local/bin").mkdirs()
                    File(rootfsDir, "workspace").mkdirs()
                    File(rootfsDir, "tmp").mkdirs()
                    runCatching { Os.chmod(File(rootfsDir, "tmp").absolutePath, 1023) } // 01777
                    appendLog("[ok] Extracted $count entries into Ubuntu ARM64 rootfs!")
                } else {
                    appendLog("[ok] Ubuntu ARM64 rootfs already extracted")
                }

                syncBundledScriptsToRootfs()
                writeUbuntuLauncherScript()
                refreshReadyFlag()

                appendLog("[done] Ubuntu 24.04 ARM64 is ready! Starting Ubuntu PRoot shell...")
                startShell()
                onComplete?.invoke()
            } catch (err: Throwable) {
                appendLog("[error] Bootstrap failed: ${err.message}")
            } finally {
                _isBusy.value = false
            }
        }
    }

    fun runAssetScript(assetPath: String, args: String = "") {
        val scriptName = File(assetPath).name
        if (scriptName.startsWith("00-bootstrap")) {
            bootstrapUbuntuArm64()
            return
        }

        if (!hasProot() || !hasRootfs()) {
            appendLog("[info] Ubuntu ARM64 not installed yet — running native setup first...")
            bootstrapUbuntuArm64 {
                scope.launch {
                    Thread.sleep(1500)
                    syncBundledScriptsToRootfs()
                    val cleanArgs = if (args.isNotBlank()) " $args" else ""
                    writeCommand("bash /root/scripts/$scriptName$cleanArgs\n")
                }
            }
            return
        }

        syncBundledScriptsToRootfs()
        val cleanArgs = if (args.isNotBlank()) " $args" else ""
        writeCommand("bash /root/scripts/$scriptName$cleanArgs\n")
    }

    private fun downloadProotZip(dest: File) {
        val candidates = mutableListOf(
            "https://github.com/ahmed-alnassif/proot/releases/download/v26.10.08-a179d3e/proot-aarch64.zip"
        )
        runCatching {
            val req = Request.Builder()
                .url("https://api.github.com/repos/ahmed-alnassif/proot/releases/latest")
                .header("Accept", "application/vnd.github+json")
                .build()
            http.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val body = resp.body?.string().orEmpty()
                    val assets = JSONObject(body).optJSONArray("assets")
                    if (assets != null) {
                        for (i in 0 until assets.length()) {
                            val item = assets.getJSONObject(i)
                            if (item.optString("name") == "proot-aarch64.zip") {
                                val url = item.optString("browser_download_url")
                                if (url.isNotBlank() && !candidates.contains(url)) {
                                    candidates.add(url)
                                }
                            }
                        }
                    }
                }
            }
        }
        var lastError: Throwable? = null
        for (url in candidates) {
            try {
                downloadFile(url = url, dest = dest, label = "proot-aarch64")
                return
            } catch (err: Throwable) {
                lastError = err
                appendLog("  [retry] $url failed: ${err.message}")
            }
        }
        throw (lastError ?: IllegalStateException("Could not download proot-aarch64.zip"))
    }

    private fun extractProotZip(zipFile: File, binDir: File) {
        binDir.mkdirs()
        var foundProot = false
        var foundLoader = false
        ZipInputStream(BufferedInputStream(FileInputStream(zipFile))).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                val baseName = File(entry.name).name
                if (!entry.isDirectory && (baseName == "proot" || baseName == "loader")) {
                    val out = File(binDir, baseName)
                    if (out.exists()) out.delete()
                    FileOutputStream(out).use { fos -> zis.copyTo(fos) }
                    if (baseName == "proot") foundProot = true
                    if (baseName == "loader") foundLoader = true
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        if (!foundProot || !foundLoader) {
            error("proot-aarch64.zip missing expected proot/loader binaries")
        }
    }

    private fun downloadLatestUbuntuBaseArm64(dest: File): String {
        val baseDir = "https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release"
        val candidates = mutableListOf<String>()
        runCatching {
            val req = Request.Builder().url("$baseDir/SHA256SUMS").build()
            http.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val text = resp.body?.string().orEmpty()
                    val regex = Regex("""ubuntu-base-24\.04\.(\d+)-base-arm64\.tar\.gz""")
                    val versions = regex.findAll(text)
                        .map { it.value to it.groupValues[1].toInt() }
                        .distinctBy { it.first }
                        .sortedByDescending { it.second }
                        .map { "$baseDir/${it.first}" }
                        .toList()
                    candidates.addAll(versions)
                }
            }
        }
        listOf(
            "$baseDir/ubuntu-base-24.04.5-base-arm64.tar.gz",
            "$baseDir/ubuntu-base-24.04.4-base-arm64.tar.gz",
            "$baseDir/ubuntu-base-24.04.3-base-arm64.tar.gz"
        ).forEach { fallback ->
            if (!candidates.contains(fallback)) candidates.add(fallback)
        }
        var lastError: Throwable? = null
        for (url in candidates) {
            try {
                appendLog("  [try] ${url.substringAfterLast('/')}")
                downloadFile(url = url, dest = dest, label = "ubuntu-arm64")
                return url
            } catch (err: Throwable) {
                lastError = err
                appendLog("  [retry] ${err.message}")
            }
        }
        throw (lastError ?: IllegalStateException("Could not download Ubuntu Base 24.04 ARM64"))
    }

    private fun downloadFile(url: String, dest: File, label: String) {
        val req = Request.Builder().url(url).build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("Download failed ($label): HTTP ${resp.code}")
            val body = resp.body ?: error("Empty response body for $label")
            val total = body.contentLength()
            var readTotal = 0L
            var lastReportedPct = -10
            val buf = ByteArray(16 * 1024)
            body.byteStream().use { input ->
                FileOutputStream(dest).use { out ->
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        readTotal += n
                        if (total > 0) {
                            val pct = ((readTotal * 100) / total).toInt()
                            if (pct >= lastReportedPct + 20) {
                                lastReportedPct = pct
                                appendLog("  [$label] $pct% (${readTotal / (1024 * 1024)} MB / ${total / (1024 * 1024)} MB)")
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * Zero-dependency POSIX/GNU tar.gz extractor supporting directories, regular files,
     * symlinks, hardlinks, ustar prefix paths, and GNU LongLink ('L') entries.
     */
    private fun extractTarGz(tarGzFile: File, targetDir: File): Int {
        var count = 0
        val header = ByteArray(512)
        val buffer = ByteArray(32 * 1024)
        var longName: String? = null
        val targetCanonical = targetDir.canonicalPath

        GZIPInputStream(BufferedInputStream(FileInputStream(tarGzFile), 64 * 1024)).use { input ->
            while (readFully(input, header, 512) == 512) {
                if (header.all { it == 0.toByte() }) break

                val rawName = readAscii(header, 0, 100)
                val mode = parseOctal(header, 100, 8)
                val size = parseOctal(header, 124, 12)
                val typeFlag = header[156].toInt().toChar()
                val linkName = readAscii(header, 157, 100)
                val prefix = readAscii(header, 345, 155)

                if (typeFlag == 'L') {
                    val data = ByteArray(size.toInt())
                    readFully(input, data, data.size)
                    skipPadding(input, size)
                    longName = String(data, Charsets.UTF_8).trimEnd('\u0000', '\n')
                    continue
                }

                val entryPath = (longName ?: if (prefix.isNotEmpty()) "$prefix/$rawName" else rawName)
                    .removePrefix("./")
                    .removePrefix("/")
                longName = null

                if (entryPath.isBlank() || entryPath.startsWith("dev/") || entryPath == "dev") {
                    skipFully(input, size)
                    skipPadding(input, size)
                    continue
                }

                val outFile = File(targetDir, entryPath)
                val outCanonical = outFile.canonicalPath
                if (outCanonical != targetCanonical && !outCanonical.startsWith("$targetCanonical/")) {
                    skipFully(input, size)
                    skipPadding(input, size)
                    continue
                }

                when (typeFlag) {
                    '5' -> {
                        outFile.mkdirs()
                    }
                    '2' -> {
                        outFile.parentFile?.mkdirs()
                        if (outFile.exists()) outFile.delete()
                        runCatching { Os.symlink(linkName, outFile.absolutePath) }
                    }
                    '1' -> {
                        val existing = File(targetDir, linkName.removePrefix("./").removePrefix("/"))
                        outFile.parentFile?.mkdirs()
                        if (existing.exists()) {
                            runCatching { Os.link(existing.absolutePath, outFile.absolutePath) }
                        }
                    }
                    '0', '\u0000' -> {
                        outFile.parentFile?.mkdirs()
                        if (outFile.exists()) outFile.delete()
                        var remaining = size
                        FileOutputStream(outFile).use { fos ->
                            while (remaining > 0) {
                                val toRead = minOf(remaining, buffer.size.toLong()).toInt()
                                val n = input.read(buffer, 0, toRead)
                                if (n <= 0) break
                                fos.write(buffer, 0, n)
                                remaining -= n
                            }
                        }
                        if ((mode and 73L) != 0L) { // any execute bit (0111)
                            outFile.setExecutable(true, false)
                        }
                    }
                    else -> {
                        skipFully(input, size)
                    }
                }
                skipPadding(input, size)
                count += 1
            }
        }
        return count
    }

    private fun readFully(input: InputStream, dest: ByteArray, len: Int): Int {
        var total = 0
        while (total < len) {
            val n = input.read(dest, total, len - total)
            if (n < 0) return total
            total += n
        }
        return total
    }

    private fun skipFully(input: InputStream, bytes: Long) {
        var rem = bytes
        val dump = ByteArray(8192)
        while (rem > 0) {
            val n = input.read(dump, 0, minOf(rem, dump.size.toLong()).toInt())
            if (n <= 0) break
            rem -= n
        }
    }

    private fun skipPadding(input: InputStream, size: Long) {
        val rem = (512L - (size % 512L)) % 512L
        if (rem > 0) skipFully(input, rem)
    }

    private fun readAscii(buf: ByteArray, offset: Int, len: Int): String {
        var end = offset
        val limit = offset + len
        while (end < limit && buf[end] != 0.toByte()) end++
        return String(buf, offset, end - offset, Charsets.UTF_8).trim()
    }

    private fun parseOctal(buf: ByteArray, offset: Int, len: Int): Long {
        val str = readAscii(buf, offset, len).trim()
        if (str.isEmpty()) return 0L
        return str.toLongOrNull(8) ?: 0L
    }

    override fun onDestroy() {
        process?.destroy()
        super.onDestroy()
    }
}
