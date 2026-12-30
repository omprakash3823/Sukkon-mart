package com.sukoonmart.core.data

import android.os.Build
import com.sukoonmart.core.SukoonApp
import com.sukoonmart.core.net.CrashReport
import com.sukoonmart.core.versionCode
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Writes a crash to a file, because a dying app cannot send anything, and sends it at the next start. Contains nothing about the person. */
class Crashes(private val app: SukoonApp) {
    private val file = File(app.filesDir, "crash.txt")

    fun start() {
        val system = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            runCatching { file.writeText("${app.versionCode()}\n${StringWriter().also { e.printStackTrace(PrintWriter(it)) }.toString().take(12_000)}") }
            system?.uncaughtException(thread, e) // Android still closes the app and tells Google Play
        }
        if (file.exists()) CoroutineScope(Dispatchers.IO).launch {
            runCatching {
                val (version, trace) = file.readText().split("\n", limit = 2) // the version that crashed, which may have been updated since
                app.account.reportCrash(CrashReport(if (app.packageName.endsWith(".admin")) "admin" else "customer", version.toInt(), "${Build.MANUFACTURER} ${Build.MODEL}".take(80), Build.VERSION.RELEASE.take(20), trace))
            }.onSuccess { file.delete() }.onFailure { if (it !is java.io.IOException) file.delete() } // no internet: try again next time
        }
    }
}
