package com.sukoonmart.core.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Place
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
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

/** A small picture of the map with the delivery person, and the customer's address when its place is known. Pressing it opens the phone's map app. */
@Composable
fun RiderMap(rider: RiderPlace, homeLat: Double?, homeLng: Double?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    Column(modifier) {
        PlacesMap(MapPin(rider.lat, rider.lng, Icons.Default.Place, Brand.Green), if (homeLat != null && homeLng != null) MapPin(homeLat, homeLng, Icons.Default.Home, Brand.DeepOrange) else null, "Map with the delivery person") { openMap(context, rider.lat, rider.lng, "") }
        Text("Seen at ${formatTime(rider.seenAt).substringAfter(", ")}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    }
}

/** A small picture of the map with one or two places on it, [first] on top. */
@Composable
fun PlacesMap(first: MapPin, second: MapPin?, what: String, modifier: Modifier = Modifier, height: Dp = 220.dp, onClick: () -> Unit) {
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
        listOfNotNull(second, first).forEach { Pin(it.icon, it.color, (worldX(it.lng, zoom) - cx).dp, (worldY(it.lat, zoom) - cy).dp) }
        Text("© OpenStreetMap", Modifier.align(Alignment.BottomEnd).background(Color.White.copy(alpha = .8f)).padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall)
    }
}
@Composable
private fun Pin(icon: ImageVector, color: Color, x: Dp, y: Dp) = Box(Modifier.offset(x - 17.dp, y - 17.dp).size(34.dp).clip(CircleShape).background(color).border(2.dp, Color.White, CircleShape), Alignment.Center) { Icon(icon, null, Modifier.size(20.dp), Color.White) }

/** OpenStreetMap asks every app to say its name. */
private fun tile(context: android.content.Context, zoom: Int, x: Int, y: Int) = ImageRequest.Builder(context).data("https://tile.openstreetmap.org/$zoom/$x/$y.png")
    .httpHeaders(NetworkHeaders.Builder().set("User-Agent", "SukoonMart-Android (com.sukoonmart.customer)").build()).build()
