package com.sukoonmart.core.data

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.CancellationSignal
import androidx.core.content.ContextCompat
import androidx.core.graphics.createBitmap
import androidx.core.location.LocationListenerCompat
import androidx.core.location.LocationManagerCompat
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import java.io.ByteArrayOutputStream
import java.util.Locale
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody

/** [area] is [line] without the house number, which is only a guess of the map. */
data class Place(val lat: Double, val lng: Double, val line: String, val city: String, val pincode: String, val area: String = line)

/** Current position and its address, using only the platform APIs. Call after location permission is granted. */
suspend fun currentPlace(context: Context): Place? {
    val location = currentLocation(context) ?: return null
    return placeAt(context, location.latitude, location.longitude)
}
/** The address of a point on the map, as far as the phone knows it. */
suspend fun placeAt(context: Context, lat: Double, lng: Double): Place {
    val address: Address? = withContext(Dispatchers.IO) {
        @Suppress("DEPRECATION") // the replacement needs API 33
        runCatching { Geocoder(context, Locale.ENGLISH).getFromLocation(lat, lng, 1)?.firstOrNull() }.getOrNull()
    }
    val area = listOfNotNull(address?.thoroughfare?.takeIf { it != "Unnamed Road" }, address?.subLocality).distinct().joinToString(", ")
    val line = listOf(address?.subThoroughfare.orEmpty(), area).filter(String::isNotBlank).joinToString(", ")
    return Place(lat, lng, line, address?.locality ?: address?.subAdminArea.orEmpty(), address?.postalCode.orEmpty(), area)
}

/** Call after location permission is granted. Asks every enabled provider at once and takes the first answer: indoors GPS may never reply, on some phones network won't. */
@SuppressLint("MissingPermission")
suspend fun currentLocation(context: Context): Location? {
    val manager = context.getSystemService(LocationManager::class.java)
    val providers = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER).filter { runCatching { manager.isProviderEnabled(it) }.getOrDefault(false) }
    if (providers.isEmpty()) return null
    val fresh = withTimeoutOrNull(12_000) {
        suspendCancellableCoroutine { cont ->
            val signal = CancellationSignal()
            cont.invokeOnCancellation { signal.cancel() }
            var waiting = providers.size // callbacks all arrive on the main thread
            fun answer(location: Location?) {
                waiting--
                if (cont.isActive && (location != null || waiting == 0)) { cont.resume(location); signal.cancel() }
            }
            providers.forEach { p ->
                try { LocationManagerCompat.getCurrentLocation(manager, p, signal, ContextCompat.getMainExecutor(context)) { answer(it) } }
                catch (_: SecurityException) { answer(null) } // approximate-only permission on older Android
            }
        }
    }
    return fresh ?: providers.firstNotNullOfOrNull { runCatching { manager.getLastKnownLocation(it) }.getOrNull() }
}

/** As exact as this phone can within 15 seconds, for the moment when metres count. Call after location permission is granted. */
@SuppressLint("MissingPermission")
suspend fun exactLocation(context: Context): Location? {
    val manager = context.getSystemService(LocationManager::class.java)
    var best: Location? = null
    var stop = {}
    try { withTimeoutOrNull(15_000) {
        suspendCancellableCoroutine { cont ->
            val listener = LocationListenerCompat { l ->
                if (best == null || l.accuracy < best!!.accuracy) best = l
                if (l.accuracy <= 40 && cont.isActive) cont.resume(Unit)
            }
            stop = { runCatching { manager.removeUpdates(listener) } }
            var asked = 0
            for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) try {
                if (manager.isProviderEnabled(p)) { manager.requestLocationUpdates(p, 1_000L, 0f, listener, context.mainLooper); asked++ }
            } catch (_: SecurityException) {} catch (_: IllegalArgumentException) {}
            if (asked == 0) cont.resume(Unit)
        }
    } } finally { stop() }
    return best
}

/** Shrinks a picked photo (respecting its rotation) and wraps it for upload. */
suspend fun imagePart(context: Context, uri: Uri): MultipartBody.Part? {
    val request = ImageRequest.Builder(context).data(uri).size(1600).allowHardware(false).build()
    val bitmap = (SingletonImageLoader.get(context).execute(request) as? SuccessResult)?.image?.toBitmap() ?: return null
    val bytes = withContext(Dispatchers.Default) {
        // JPEG has no transparency, so cut-out product pictures would turn black without a white backdrop.
        val flat = createBitmap(bitmap.width, bitmap.height)
        Canvas(flat).apply { drawColor(Color.WHITE); drawBitmap(bitmap, 0f, 0f, null) }
        ByteArrayOutputStream().also { flat.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }
    return MultipartBody.Part.createFormData("image", "photo.jpg", bytes.toRequestBody("image/jpeg".toMediaType()))
}

/** An Excel or CSV file the shop chose. Null when it can't be opened or is above the 5 MB the server takes. */
suspend fun filePart(context: Context, uri: Uri): MultipartBody.Part? = withContext(Dispatchers.IO) {
    val bytes = runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()?.takeIf { it.size <= 25 * 1024 * 1024 } ?: return@withContext null
    MultipartBody.Part.createFormData("file", "products", bytes.toRequestBody("application/octet-stream".toMediaType()))
}
