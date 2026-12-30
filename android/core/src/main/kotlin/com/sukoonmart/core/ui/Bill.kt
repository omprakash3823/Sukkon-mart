package com.sukoonmart.core.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri
import com.sukoonmart.core.BuildConfig

/** Opens a bill or page link from the server in the phone's browser, which can show, save and share it. False if there is none. */
fun openBill(context: Context, path: String): Boolean = openLink(context, BuildConfig.API_URL.trimEnd('/') + path)
fun openLink(context: Context, url: String): Boolean = try {
    context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()))
    true
} catch (_: ActivityNotFoundException) { false }
/** An Indian mobile number of 10 digits. Without WhatsApp the link opens a page that says so. */
fun openWhatsApp(context: Context, number: String, text: String): Boolean = openLink(context, "https://wa.me/91$number?text=" + android.net.Uri.encode(text))
/** Directions in Google Maps, or in the browser without it. */
fun openMap(context: Context, lat: Double?, lng: Double?, address: String): Boolean =
    openLink(context, "https://www.google.com/maps/dir/?api=1&destination=" + android.net.Uri.encode(if (lat != null && lng != null) "$lat,$lng" else address))
fun dial(context: Context, phone: String) { try { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:$phone".toUri())) } catch (_: ActivityNotFoundException) {} }
