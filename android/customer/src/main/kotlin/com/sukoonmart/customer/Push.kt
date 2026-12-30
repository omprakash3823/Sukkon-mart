package com.sukoonmart.customer

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.edit
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.sukoonmart.core.SukoonApp
import com.sukoonmart.core.net.AppJson
import com.sukoonmart.core.net.PhoneInput
import com.sukoonmart.core.net.PushConfig
import com.sukoonmart.core.sukoon
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine

class CustomerApp : SukoonApp() {
    lateinit var push: Push private set
    override fun onCreate() { super.onCreate(); push = Push(this).also { it.start() } }
}

/** What a tapped notification asks to open. */
data class Tapped(val side: String, val orderId: Int?, val productId: Int? = null)

/** Registers this phone while someone is logged in. The Firebase project comes from the server, so changing it needs no new app. */
class Push(private val app: SukoonApp) {
    private val prefs = app.getSharedPreferences("push", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val renewed = MutableStateFlow(0)

    fun start() {
        createChannels()
        // A notification can start the app in the background, before the server could answer. So the last known project is kept.
        prefs.getString("config", null)?.let { runCatching { connect(AppJson.decodeFromString<PushConfig>(it)) } }
        scope.launch {
            combine(app.session.token, renewed) { token, _ -> token }.collectLatest { token ->
                var wait = 5_000L
                repeat(6) { // the free server may be asleep, or the phone offline
                    try { if (token != null) register() else forget(); return@collectLatest }
                    catch (e: CancellationException) { throw e }
                    catch (e: Exception) { Log.w("Push", "not registered yet", e) }
                    delay(wait); wait *= 3
                }
            }
        }
    }
    fun renew() = renewed.update { it + 1 }

    private fun connected() = FirebaseApp.getApps(app).isNotEmpty()
    private fun connect(c: PushConfig) {
        if (!connected()) FirebaseApp.initializeApp(app, FirebaseOptions.Builder().setProjectId(c.projectId).setApplicationId(c.appId).setApiKey(c.apiKey).setGcmSenderId(c.senderId).build())
    }
    private suspend fun register() {
        val config = app.account.pushConfig().config ?: return // not set up yet
        prefs.edit { putString("config", AppJson.encodeToString(config)) } // a changed project is used from the next start
        connect(config)
        prefs.edit { putBoolean("registered", true) }
        app.account.registerPhone(PhoneInput(FirebaseMessaging.getInstance().token.await()))
    }
    /** The server also forgets the phone on log out, but it may not have been reachable then. */
    private suspend fun forget() {
        if (!prefs.getBoolean("registered", false) || !connected()) return
        FirebaseMessaging.getInstance().deleteToken().await()
        prefs.edit { remove("registered") }
    }

    private fun createChannels() {
        val manager = app.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(ORDERS, "Order updates", NotificationManager.IMPORTANCE_HIGH))
        manager.createNotificationChannel(NotificationChannel(OFFERS, "Offers", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel(NEW_ORDERS, "New orders for your shop", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Rings like a phone call"
            enableVibration(true); vibrationPattern = longArrayOf(0, 700, 300, 700, 300, 700)
            setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        })
    }
    companion object { const val ORDERS = "orders"; const val NEW_ORDERS = "new_orders"; const val OFFERS = "offers" }
}

private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { c ->
    addOnCompleteListener { t -> val e = t.exception; if (e != null) c.resumeWithException(e) else if (t.isCanceled) c.cancel() else c.resume(t.result) }
}

fun Intent.tapped(): Tapped? = getStringExtra("side")?.let { Tapped(it, getStringExtra("orderId")?.toIntOrNull(), getStringExtra("productId")?.toIntOrNull()) }

/** Android shows notifications by itself while the app is closed. This shows them while it is open. */
class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) { (sukoon as? CustomerApp)?.push?.renew() }
    override fun onMessageReceived(message: RemoteMessage) {
        val n = message.notification ?: return
        if (sukoon.session.token.value == null) return
        val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP).apply { message.data.forEach { (k, v) -> putExtra(k, v) } }
        val id = (n.tag ?: "").hashCode() // extras are not compared, so each notification needs its own number
        val shown = NotificationCompat.Builder(this, n.channelId ?: Push.ORDERS).setSmallIcon(R.drawable.ic_notification).setColor(getColor(R.color.notification))
            .setContentTitle(n.title).setContentText(n.body).setStyle(NotificationCompat.BigTextStyle().bigText(n.body)).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()
        getSystemService(NotificationManager::class.java).notify(n.tag, 0, shown) // does nothing without permission
    }
}
