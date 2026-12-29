package com.sukoonmart.core.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri
import com.sukoonmart.core.BuildConfig

/** Opens a bill or page link from the server in the phone's browser, which can show, save and share it. False if there is none. */
fun openBill(context: Context, path: String): Boolean = try {
    context.startActivity(Intent(Intent.ACTION_VIEW, (BuildConfig.API_URL.trimEnd('/') + path).toUri()))
    true
} catch (_: ActivityNotFoundException) { false }
