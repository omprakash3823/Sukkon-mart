package com.sukoonmart.core.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import com.sukoonmart.core.net.RiderPlace
import kotlin.math.*

private const val TILE = 256
/** Where a place is on the world map at [zoom], in map pixels. */
private fun worldX(lng: Double, zoom: Int) = (lng + 180) / 360 * TILE * (1 shl zoom)
private fun worldY(lat: Double, zoom: Int): Double { val r = Math.toRadians(lat.coerceIn(-85.0, 85.0)); return (1 - ln(tan(r) + 1 / cos(r)) / PI) / 2 * TILE * (1 shl zoom) }

/** A place to show on a map. */
class MapPin(val lat: Double, val lng: Double, val icon: ImageVector, val color: Color)

/** Kilometres in a straight line. The road is longer, so never show this as a time. */
fun straightKm(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Double {
    val dLat = Math.toRadians(bLat - aLat); val dLng = Math.toRadians(bLng - aLng)
    val h = sin(dLat / 2).pow(2) + cos(Math.toRadians(aLat)) * cos(Math.toRadians(bLat)) * sin(dLng / 2).pow(2)
    return 2 * 6371 * asin(sqrt(h.coerceIn(0.0, 1.0)))
}
fun shortKm(km: Double) = if (km < .95) "${(km * 10).roundToInt().coerceAtLeast(1) * 100} m" else "${"%.1f".format(java.util.Locale.ENGLISH, km)} km"
fun distanceLabel(km: Double) = if (km < .95) "About ${(km * 10).roundToInt().coerceAtLeast(1) * 100} m away in a straight line" else "About ${"%.1f".format(java.util.Locale.ENGLISH, km)} km away in a straight line"
fun seenLabel(iso: String): String { val s = secondsSince(iso) ?: return ""; return if (s < 60) "Seen just now" else "Seen ${s / 60} min ago" }

/** The pin glides from one place the phone has sent to the next, instead of jumping. */
@Composable
fun gliding(toLat: Double, toLng: Double): Pair<Double, Double> {
    val glide = remember { Animatable(1f) }
    var from by remember { mutableStateOf(toLat to toLng) }; var to by remember { mutableStateOf(from) }
    val lat = from.first + (to.first - from.first) * glide.value; val lng = from.second + (to.second - from.second) * glide.value
    LaunchedEffect(toLat, toLng) {
        if (toLat to toLng == to) return@LaunchedEffect
        from = lat to lng; to = toLat to toLng; glide.snapTo(0f); glide.animateTo(1f, tween(4_000, easing = LinearEasing))
    }
    return lat to lng
}

/** A small picture of the map with the delivery person, and the customer's address when its place is known. Pressing it opens the phone's map app. */
@Composable
fun RiderMap(rider: RiderPlace, homeLat: Double?, homeLng: Double?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    Column(modifier) {
        // Goes on counting while no new place arrives.
        val tick by produceState(0) { while (true) { kotlinx.coroutines.delay(15_000); value++ } }
        val seen = remember(rider.seenAt, tick) { seenLabel(rider.seenAt) }
        val (lat, lng) = gliding(rider.lat, rider.lng)
        PlacesMap(MapPin(lat, lng, AppIcons.Scooter, Brand.Green), if (homeLat != null && homeLng != null) MapPin(homeLat, homeLng, Icons.Default.Home, Brand.DeepOrange) else null, "Map with the delivery person", height = 280.dp, line = true) { openMap(context, rider.lat, rider.lng, "") }
        Row(Modifier.fillMaxWidth().padding(top = Space.xs), Arrangement.spacedBy(Space.s)) {
            Text(if (homeLat != null && homeLng != null) distanceLabel(straightKm(rider.lat, rider.lng, homeLat, homeLng)) else "", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
            Text(seen, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** A small picture of the map with one or two places on it, [first] on top. A dashed [line] joins them; it is not the road. */
@Composable
fun PlacesMap(first: MapPin, second: MapPin?, what: String, modifier: Modifier = Modifier, height: Dp = 220.dp, line: Boolean = false, onClick: () -> Unit) {
    val context = LocalContext.current
    BoxWithConstraints(modifier.fillMaxWidth().height(height).clip(MaterialTheme.shapes.medium).background(Brand.Line).clickable(onClick = onClick).semantics { contentDescription = tr(what) }) {
        val w = maxWidth.value; val h = maxHeight.value
        // The closest view in which both fit, with room for the pins.
        val zoom = if (second == null) 15 else (17 downTo 4).firstOrNull { z -> abs(worldX(first.lng, z) - worldX(second.lng, z)) < w - 90 && abs(worldY(first.lat, z) - worldY(second.lat, z)) < h - 90 } ?: 4
        val cx = (worldX(first.lng, zoom) + worldX(second?.lng ?: first.lng, zoom)) / 2 - w / 2
        val cy = (worldY(first.lat, zoom) + worldY(second?.lat ?: first.lat, zoom)) / 2 - h / 2
        for (x in floor(cx / TILE).toInt()..floor((cx + w) / TILE).toInt()) for (y in floor(cy / TILE).toInt()..floor((cy + h) / TILE).toInt()) key(zoom, x, y) {
            // Measured without limits: a tile larger than the map would otherwise be centred in it, away from the pins.
            AsyncImage(tile(context, zoom, x, y), null, Modifier.offset((x * TILE - cx).dp, (y * TILE - cy).dp).wrapContentSize(Alignment.TopStart, unbounded = true).size(TILE.dp))
        }
        if (line && second != null) Canvas(Modifier.fillMaxSize()) {
            fun at(p: MapPin) = Offset((worldX(p.lng, zoom) - cx).dp.toPx(), (worldY(p.lat, zoom) - cy).dp.toPx())
            drawLine(Brand.DeepGreen, at(first), at(second), 3.dp.toPx(), StrokeCap.Round, PathEffect.dashPathEffect(floatArrayOf(8.dp.toPx(), 8.dp.toPx())))
        }
        listOfNotNull(second, first).forEach { Pin(it.icon, it.color, (worldX(it.lng, zoom) - cx).dp, (worldY(it.lat, zoom) - cy).dp) }
        Text("© OpenStreetMap", Modifier.align(Alignment.BottomEnd).background(Color.White.copy(alpha = .8f)).padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall)
    }
}
@Composable
private fun Pin(icon: ImageVector, color: Color, x: Dp, y: Dp) = Box(Modifier.offset(x - 17.dp, y - 17.dp).size(34.dp).clip(CircleShape).background(color).border(2.dp, Color.White, CircleShape), Alignment.Center) { Icon(icon, null, Modifier.size(20.dp), Color.White) }

/** OpenStreetMap asks every app to say its name. */
internal fun tile(context: android.content.Context, zoom: Int, x: Int, y: Int) = ImageRequest.Builder(context).data("https://tile.openstreetmap.org/$zoom/$x/$y.png")
    .httpHeaders(NetworkHeaders.Builder().set("User-Agent", "SukoonMart-Android (com.sukoonmart.customer)").build()).build()
