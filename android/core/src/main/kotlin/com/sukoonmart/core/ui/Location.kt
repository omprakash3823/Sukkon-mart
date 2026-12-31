package com.sukoonmart.core.ui

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.sukoonmart.core.data.Place
import com.sukoonmart.core.data.currentPlace
import kotlinx.coroutines.launch

/** Asks for permission, finds the phone and hands back its address. Says whether it is busy, and how to start it. */
@Composable
fun findMe(onError: (String) -> Unit, onPlace: (Place) -> Unit): Pair<Boolean, () -> Unit> {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.none { it }) onError("Location permission is off. You can type the pincode instead.")
        else scope.launch {
            busy = true
            val place = currentPlace(context)
            busy = false
            if (place == null) onError("Couldn't find your location. Turn on location or type the pincode.") else onPlace(place)
        }
    }
    return busy to { ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
}

/** [findMe] as a button. Reused by customer addresses and shop registration. */
@Composable
fun UseLocationButton(modifier: Modifier = Modifier, onError: (String) -> Unit, onPlace: (Place) -> Unit) {
    val (busy, find) = findMe(onError, onPlace)
    SecondaryButton(if (busy) "Finding you…" else "Use my current location", find, modifier, enabled = !busy, icon = Icons.Outlined.LocationOn)
}
