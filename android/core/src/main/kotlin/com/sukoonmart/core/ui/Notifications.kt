package com.sukoonmart.core.ui

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.compose.LifecycleResumeEffect

/** Asks once per visit to the screen; Android itself stops showing the question after two refusals. */
@Composable
fun AskForNotifications() {
    val context = LocalContext.current
    var asked by rememberSaveable { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) {
        if (!asked && Build.VERSION.SDK_INT >= 33 && !NotificationManagerCompat.from(context).areNotificationsEnabled()) { asked = true; ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
    }
}

/** Checked again whenever the person comes back, for example from the settings screen. */
@Composable
fun notificationsAllowed(): Boolean {
    val context = LocalContext.current
    var allowed by remember { mutableStateOf(true) }
    LifecycleResumeEffect(Unit) { allowed = NotificationManagerCompat.from(context).areNotificationsEnabled(); onPauseOrDispose {} }
    return allowed
}
fun openNotificationSettings(context: android.content.Context) {
    runCatching { context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) }
}
