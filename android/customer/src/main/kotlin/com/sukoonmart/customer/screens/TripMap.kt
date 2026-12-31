package com.sukoonmart.customer.screens

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.android.gms.maps.CameraUpdateFactory
import com.google.android.gms.maps.model.*
import com.google.maps.android.compose.*
import com.sukoonmart.core.ui.*
import com.sukoonmart.customer.BuildConfig
import com.sukoonmart.customer.Road
import com.sukoonmart.customer.ahead
import com.sukoonmart.customer.Dot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull

/** From one pin to another. With a [road] by Google that is drawn, otherwise a dashed straight line. */
internal class Leg(val from: MapPin, val to: MapPin, val road: Road? = null)

/** The live map: Google's when this app was built with a key for it, otherwise OpenStreetMap. Google's roads may not be drawn on the other one, so [Leg.road] is only ever asked for with a key. */
@Composable
internal fun TripMap(pins: List<MapPin>, what: String, legs: List<Leg>, live: Boolean, bottom: Dp) =
    if (BuildConfig.GOOGLE_MAP) GoogleTripMap(pins, what, legs, live, bottom) else LiveMap(pins, what, lines = legs.map { it.from to it.to }, live = live, bottom = bottom)

@OptIn(MapsComposeExperimentalApi::class)
@Composable
private fun GoogleTripMap(pins: List<MapPin>, what: String, legs: List<Leg>, live: Boolean, bottom: Dp) {
    val edge = with(LocalDensity.current) { 48.dp.roundToPx() }
    val camera = rememberCameraPositionState { pins.firstOrNull()?.let { position = CameraPosition.fromLatLngZoom(LatLng(it.lat, it.lng), 14f) } }
    var ready by remember { mutableStateOf(false) }
    var moved by remember { mutableStateOf(false) }
    LaunchedEffect(camera.isMoving) { if (camera.isMoving && camera.cameraMoveStartedReason == CameraMoveStartedReason.GESTURE) moved = true }
    val roads = legs.map { l -> l.road?.let { r -> ahead(r.dots, Dot(l.from.lat, l.from.lng)).first }?.map { LatLng(it.lat, it.lng) } }
    val shown by rememberUpdatedState(pins.map { LatLng(it.lat, it.lng) } + roads.filterNotNull().flatten())
    // Follows until someone moves the map.
    LaunchedEffect(ready, moved) {
        var last: List<LatLng>? = null
        while (ready && !moved) {
            val now = shown
            if (now != last && now.isNotEmpty()) {
                val all = LatLngBounds.builder().apply { now.forEach { include(it) } }.build()
                val small = all.northeast.latitude - all.southwest.latitude < .002 && all.northeast.longitude - all.southwest.longitude < .002
                try {
                    withTimeoutOrNull(3_000) { camera.animate(if (small) CameraUpdateFactory.newLatLngZoom(all.center, 16.5f) else CameraUpdateFactory.newLatLngBounds(all, edge), 700) } // a map that hangs must not end the following
                    last = now
                } catch (e: CancellationException) { currentCoroutineContext().ensureActive() } // something else moved the map: try again
                catch (_: IllegalStateException) {} // the map has no size yet
            }
            delay(1_000)
        }
    }
    Box(Modifier.fillMaxSize()) {
        GoogleMap(
            Modifier.fillMaxSize().semantics { contentDescription = tr(what) }, cameraPositionState = camera,
            // Keeps Google's name in sight above the sheet, which its terms ask for.
            contentPadding = PaddingValues(top = 90.dp, bottom = bottom),
            uiSettings = remember { MapUiSettings(zoomControlsEnabled = false, mapToolbarEnabled = false, compassEnabled = false, rotationGesturesEnabled = false, tiltGesturesEnabled = false) },
        ) {
            MapEffect(Unit) { ready = true } // not onMapLoaded: that waits for every picture, which can take long
            legs.forEachIndexed { i, l ->
                val road = roads[i]
                if (road != null) { Polyline(road, color = androidx.compose.ui.graphics.Color.White, width = 22f, zIndex = 0f); Polyline(road, color = Brand.DeepGreen, width = 14f, zIndex = 1f, jointType = JointType.ROUND, startCap = RoundCap(), endCap = RoundCap()) }
                else Polyline(listOf(LatLng(l.from.lat, l.from.lng), LatLng(l.to.lat, l.to.lng)), color = Brand.DeepGreen, width = 10f, pattern = remember { listOf(Dash(28f), Gap(24f)) })
            }
            pins.forEachIndexed { i, p ->
                key(pins.size, i) {
                    val spot = remember { MarkerState(LatLng(p.lat, p.lng)) }
                    SideEffect { LatLng(p.lat, p.lng).let { if (spot.position != it) spot.position = it } }
                    MarkerComposable(p.icon.name + i, p.color, live && i == 0, state = spot, anchor = Offset(.5f, .5f), zIndex = (pins.size - i).toFloat(), onClick = { true }) { PinPicture(p, live && i == 0) }
                }
            }
        }
        if (moved) MapButton(AppIcons.Target, "Back to the delivery", Modifier.align(Alignment.BottomEnd).padding(bottom = bottom).padding(Space.m)) { moved = false }
    }
}
