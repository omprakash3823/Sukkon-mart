package com.sukoonmart.core.ui

import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Whether the phone has a network. It says nothing about our server. */
@Composable
fun isOnline(): Boolean {
    val context = LocalContext.current
    return produceState(true) {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        value = manager.activeNetwork != null
        val watch = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { value = true }
            override fun onLost(network: Network) { value = false }
        }
        val watching = runCatching { manager.registerDefaultNetworkCallback(watch) }.isSuccess
        awaitDispose { if (watching) manager.unregisterNetworkCallback(watch) }
    }.value
}

/** Does [action] when the network comes back, so that nobody has to press "Try again". */
@Composable
fun WhenBackOnline(action: () -> Unit) {
    val online = isOnline()
    val current by rememberUpdatedState(action)
    var wasOff by remember { mutableStateOf(false) }
    LaunchedEffect(online) { if (!online) wasOff = true else if (wasOff) { wasOff = false; current() } }
}

/** A strip that says why nothing changes any more. As the [last] thing on the screen it leaves room for the phone's own bar. */
@Composable
fun OfflineBar(last: Boolean = false) = AnimatedVisibility(!isOnline(), enter = expandVertically(), exit = shrinkVertically()) {
    Row(Modifier.fillMaxWidth().background(Brand.Ink).then(if (last) Modifier.navigationBarsPadding() else Modifier).padding(horizontal = Space.l, vertical = Space.s).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
        Icon(AppIcons.Alert, null, Modifier.size(18.dp), Color.White)
        Text("No internet. Prices and orders may be out of date.", color = Color.White, style = MaterialTheme.typography.bodySmall)
    }
}
