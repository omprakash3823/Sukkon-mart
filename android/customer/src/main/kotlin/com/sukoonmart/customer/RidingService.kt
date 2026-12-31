package com.sukoonmart.customer

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.location.LocationListenerCompat
import com.sukoonmart.core.net.PlaceInput
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.ui.tr
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * Shows the customer where the delivery person is, also while they look at Google Maps for the way.
 * Runs only with their consent and while an order is on the way: the server says when it can stop. Android shows a notification the whole time.
 */
class RidingService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var last: Location? = null
    private val listener = LocationListenerCompat { l -> if (last == null || l.accuracy <= last!!.accuracy * 2 || l.time - last!!.time > 30_000) { last = l; place.value = l } }

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try { ServiceCompat.startForeground(this, 1, notification(), if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0) }
        catch (e: Exception) { Log.w("Riding", "not allowed now", e); stopSelf(); return START_NOT_STICKY }
        if (!running) { running = true; listen(); scope.launch { report() } }
        return START_NOT_STICKY
    }
    private fun listen() {
        val manager = getSystemService(LocationManager::class.java)
        for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) try {
            if (manager.isProviderEnabled(p)) manager.requestLocationUpdates(p, 5_000L, 5f, listener)
        } catch (_: SecurityException) {} catch (_: IllegalArgumentException) {}
    }
    private suspend fun report() {
        var sent: Location? = null
        while (allowed(this) && sukoon.session.token.value != null) {
            val l = last
            // Often while moving, so that the customer sees them come nearer. Seldom while standing still.
            val moved = l != null && l !== sent
            if (l != null) try { if (!Store.api(this).ridingAt(PlaceInput(l.latitude, l.longitude)).active) break; sent = l }
            catch (e: CancellationException) { throw e } catch (_: Exception) {} // no network for a moment
            for (n in 1..5) { delay(if (l == null) 3_000 else if (moved) 8_000 else 4_000); if (l == null || moved || last !== l) break }
        }
        stopSelf()
    }
    override fun onDestroy() {
        running = false
        place.value = null
        scope.cancel()
        runCatching { getSystemService(LocationManager::class.java).removeUpdates(listener) }
    }
    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, tr("Your location during a delivery"), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("side", "rider"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_notification).setColor(getColor(R.color.notification)).setOngoing(true)
            .setContentTitle(tr("Customers see where you are")).setContentText(tr("Stops by itself when the order is delivered")).setContentIntent(open).build()
    }

    companion object {
        private const val CHANNEL = "riding"
        private var running = false
        /** Where this phone is while it is shared, for the map on this phone. */
        val place = MutableStateFlow<Location?>(null)
        private fun prefs(c: Context) = c.getSharedPreferences("riding", Context.MODE_PRIVATE)
        fun wanted(c: Context) = prefs(c).getBoolean("share", false)
        /** They have been asked, whatever they answered. */
        fun decided(c: Context) = prefs(c).contains("share")
        fun setWanted(c: Context, on: Boolean) { prefs(c).edit { putBoolean("share", on) }; if (!on) c.stopService(Intent(c, RidingService::class.java)) }
        /** Android lets the app see where this phone is. */
        fun mayLocate(c: Context) = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any { ContextCompat.checkSelfPermission(c, it) == PackageManager.PERMISSION_GRANTED }
        private fun allowed(c: Context) = wanted(c) && mayLocate(c)
        /** Call while the app is on screen: Android does not allow it to start from the background. */
        fun start(c: Context) { if (allowed(c) && !running) runCatching { ContextCompat.startForegroundService(c, Intent(c, RidingService::class.java)) } }
    }
}
