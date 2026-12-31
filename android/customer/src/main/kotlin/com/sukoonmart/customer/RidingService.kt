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
import com.sukoonmart.core.net.DutyInput
import com.sukoonmart.core.net.Offer
import com.sukoonmart.core.net.PlaceInput
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.ui.rupees
import com.sukoonmart.core.ui.shortKm
import com.sukoonmart.core.ui.tr
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * Sends where the delivery person is, for two things they switch on themselves, also while they use another app:
 * being online, to be offered orders nearby, and showing the customer where they are while an order is on the way.
 * It stops when neither is needed. Android shows a notification the whole time.
 */
class RidingService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var last: Location? = null
    private var shownFor = false
    /** Offers this phone has rung for, so that a dismissed one stays quiet. */
    private val rung = mutableSetOf<Int>()
    private val listener = LocationListenerCompat { l -> if (last == null || l.accuracy <= last!!.accuracy * 2 || l.time - last!!.time > 30_000) { last = l; place.value = l } }

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        shownFor = duty(this) // before the notification is made: it says which of the two it is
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
        var failed = 0
        while (allowed(this) && sukoon.session.token.value != null) {
            val l = last; val online = duty(this)
            if (online != shownFor) { shownFor = online; getSystemService(NotificationManager::class.java).notify(1, notification()) }
            // Often while moving, so that the customer sees them come nearer. Seldom while standing still.
            val moved = l != null && l !== sent
            var riding = false
            if (l != null) try {
                val at = PlaceInput(l.latitude, l.longitude)
                if (online) {
                    val a = Store.api(this).onDuty(DutyInput(at.lat, at.lng, wanted(this)))
                    if (duty(this)) show(a.offers) // not when they went offline in the meantime
                    if (!a.online) { setDuty(this, false); continue } // no longer a delivery person
                    riding = a.active
                } else { riding = Store.api(this).ridingAt(at).active; show(emptyList()); if (!riding) break }
                sent = l; failed = 0
            } catch (e: CancellationException) { throw e } catch (_: Exception) { if (++failed == 5) show(emptyList()) } // no network for a moment
            if (l == null || (online && !riding)) { for (n in 1..(if (l == null) 1 else 3)) { delay(4_000); if (duty(this) != online) break }; continue }
            for (n in 1..5) { delay(if (moved) 8_000 else 4_000); if (moved || last !== l) break }
        }
        stopSelf()
    }
    /** Rings for a new offer, also when Firebase is not set up, and takes away those that are gone. */
    private fun show(list: List<Offer>) {
        offers.value = list
        val manager = getSystemService(NotificationManager::class.java)
        val shown = manager.activeNotifications.mapNotNull { it.tag }.filter { it.startsWith("offer-") }
        shown.filter { tag -> list.none { "offer-${it.id}" == tag } }.forEach { manager.cancel(it, 0) }
        rung.retainAll(list.map { it.id }.toSet())
        for (o in list) if (rung.add(o.id) && "offer-${o.id}" !in shown) {
            val open = PendingIntent.getActivity(this, 100 + o.id, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("side", "rider"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val body = listOfNotNull(o.shopKm?.let { tr("Shop: ${shortKm(it)} from you") }, o.homeKm?.let { tr("Customer: ${shortKm(it)} from the shop") }, o.bringTo, o.pay.takeIf { it > 0 }?.let { tr("You earn ${rupees(it)}") }).joinToString("\n")
            manager.notify("offer-${o.id}", 0, NotificationCompat.Builder(this, Push.NEW_ORDERS).setSmallIcon(R.drawable.ic_notification).setColor(getColor(R.color.notification))
                .setContentTitle(tr("New delivery: ${o.storeName}")).setContentText(body.replace("\n", " · ")).setStyle(NotificationCompat.BigTextStyle().bigText(body)).setAutoCancel(true).setContentIntent(open).build())
        }
    }
    override fun onDestroy() {
        running = false
        place.value = null
        show(emptyList())
        scope.cancel()
        runCatching { getSystemService(LocationManager::class.java).removeUpdates(listener) }
    }
    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, tr("Your location during a delivery"), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("side", "rider"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_notification).setColor(getColor(R.color.notification)).setOngoing(true)
            
            .setContentTitle(tr(if (shownFor) "You are online" else "Customers see where you are")).setContentText(tr(if (shownFor) "This phone rings for new deliveries near you" else "Stops by itself when the order is delivered")).setContentIntent(open).build()
    }

    companion object {
        private const val CHANNEL = "riding"
        private var running = false
        /** Where this phone is while it is shared, for the map on this phone. */
        val place = MutableStateFlow<Location?>(null)
        /** What can be accepted now. */
        val offers = MutableStateFlow<List<Offer>>(emptyList())
        private fun prefs(c: Context) = c.getSharedPreferences("riding", Context.MODE_PRIVATE)
        fun wanted(c: Context) = prefs(c).getBoolean("share", false)
        /** They have been asked, whatever they answered. */
        fun decided(c: Context) = prefs(c).contains("share")
        fun setWanted(c: Context, on: Boolean) { prefs(c).edit { putBoolean("share", on) }; if (!on && !duty(c)) c.stopService(Intent(c, RidingService::class.java)) }
        /** Online: the delivery person wants to be offered orders nearby. */
        fun duty(c: Context) = prefs(c).getBoolean("duty", false)
        fun setDuty(c: Context, on: Boolean) { prefs(c).edit { putBoolean("duty", on) }; if (!on) { offers.value = emptyList(); if (!wanted(c)) c.stopService(Intent(c, RidingService::class.java)) } }
        /** Android lets the app see where this phone is. */
        fun mayLocate(c: Context) = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any { ContextCompat.checkSelfPermission(c, it) == PackageManager.PERMISSION_GRANTED }
        private fun allowed(c: Context) = (wanted(c) || duty(c)) && mayLocate(c)
        /** Call while the app is on screen: Android does not allow it to start from the background. */
        fun start(c: Context) { if (allowed(c) && !running) runCatching { ContextCompat.startForegroundService(c, Intent(c, RidingService::class.java)) } }
    }
}
