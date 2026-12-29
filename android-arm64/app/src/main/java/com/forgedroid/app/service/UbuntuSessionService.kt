package com.forgedroid.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStreamWriter

/**
 * Foreground Service keeping the rootless Ubuntu ARM64 PRoot bash session alive
 * across Android app switches and screen locks.
 */
class UbuntuSessionService : Service() {
    inner class LocalBinder : Binder() {
        fun getService(): UbuntuSessionService = this@UbuntuSessionService
    }

    private val binder = LocalBinder()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var process: Process? = null
    private var stdinWriter: OutputStreamWriter? = null

    private val _terminalOutput = MutableStateFlow("ForgeDroid ARM64 shell ready.\n")
    val terminalOutput: StateFlow<String> = _terminalOutput

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        startNotification()
        startShell()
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
            .setContentTitle("ForgeDroid Ubuntu ARM64")
            .setContentText("Background shell session active")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
        startForeground(101, notif)
    }

    private fun startShell() {
        scope.launch {
            val launcher = File(filesDir, ".forgedroid/bin/ubuntu-shell")
            val cmd = if (launcher.canExecute()) listOf(launcher.absolutePath) else listOf("/system/bin/sh")
            val pb = ProcessBuilder(cmd)
                .directory(filesDir)
                .redirectErrorStream(true)
            pb.environment()["HOME"] = filesDir.absolutePath
            pb.environment()["PREFIX"] = File(filesDir, ".forgedroid").absolutePath
            pb.environment()["TERM"] = "xterm-256color"

            val proc = pb.start()
            process = proc
            stdinWriter = OutputStreamWriter(proc.outputStream)

            BufferedReader(InputStreamReader(proc.inputStream)).useLines { lines ->
                lines.forEach { line ->
                    val next = (_terminalOutput.value + line + "\n").takeLast(24_000)
                    _terminalOutput.value = next
                }
            }
        }
    }

    fun writeCommand(cmd: String) {
        scope.launch {
            runCatching {
                stdinWriter?.apply {
                    write(cmd)
                    flush()
                }
            }
        }
    }

    fun runAssetScript(assetPath: String, args: String = "") {
        scope.launch {
            val scriptName = File(assetPath).name
            val dest = File(filesDir, "scripts/$scriptName").apply {
                parentFile?.mkdirs()
                writeText(assets.open(assetPath).bufferedReader().readText())
                setExecutable(true)
            }
            writeCommand("bash '${dest.absolutePath}' $args\n")
        }
    }

    override fun onDestroy() {
        process?.destroy()
        super.onDestroy()
    }
}
