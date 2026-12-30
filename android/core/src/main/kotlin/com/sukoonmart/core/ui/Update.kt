package com.sukoonmart.core.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.ui.platform.LocalContext
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.versionCode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Blocks a version that no longer works, and mentions a newer one once. The last answer is remembered, so an old app
 * stays blocked without internet too. When the server cannot be reached, everything simply goes on.
 */
@Composable
fun UpdateGate(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val prefs = remember { context.getSharedPreferences("versions", Context.MODE_PRIVATE) }
    val mine = remember { context.versionCode() }
    var min by remember { mutableIntStateOf(prefs.getInt("min", 0)) }
    var latest by remember { mutableIntStateOf(prefs.getInt("latest", 0)) }
    var told by remember { mutableIntStateOf(prefs.getInt("told", 0)) }
    LifecycleResumeEffect(Unit) {
        val job = scope.launch {
            try {
                val c = context.sukoon.account.appConfig()
                min = c.minVersion; latest = c.latestVersion
                prefs.edit { putInt("min", min); putInt("latest", latest) }
            } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
        onPauseOrDispose { job.cancel() }
    }
    if (mine < min) { Message("Please update the app", "This version no longer works. Get the new one from Google Play. Your account and orders stay as they are.", action = "Update now", icon = AppIcons.Alert, tone = Tone.Attention) { openStore(context) }; return }
    content()
    if (mine < latest && told < latest) {
        val close = { told = latest; prefs.edit { putInt("told", latest) } }
        AlertDialog(close, { TextButton({ close(); openStore(context) }) { Text("Update now") } }, dismissButton = { TextButton(close) { Text("Later") } }, title = { Text("A new version is ready") }, text = { Text("Update the app to get the newest improvements.") })
    }
}
private fun openStore(context: Context) {
    val id = "details?id=${context.packageName}"
    for (link in listOf("market://$id", "https://play.google.com/store/apps/$id"))
        try { context.startActivity(Intent(Intent.ACTION_VIEW, link.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return } catch (_: ActivityNotFoundException) {}
}
