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

/** A small picture of the map with the delivery person, and the customer's address when its place is known. Pressing it opens the phone's map app. */
@Composable
fun RiderMap(rider: RiderPlace, homeLat: Double?, homeLng: Double?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val home = if (homeLat != null && homeLng != null) homeLat to homeLng else null
    Column(modifier) {
        BoxWithConstraints(Modifier.fillMaxWidth().height(220.dp).clip(MaterialTheme.shapes.medium).background(Brand.Line).clickable { openMap(context, rider.lat, rider.lng, "") }.semantics { contentDescription = tr("Map with the delivery person") }) {
            val w = maxWidth.value; val h = maxHeight.value
            // The closest view in which both fit, with room for the pins.
            val zoom = if (home == null) 15 else (17 downTo 4).firstOrNull { z -> abs(worldX(rider.lng, z) - worldX(home.second, z)) < w - 90 && abs(worldY(rider.lat, z) - worldY(home.first, z)) < h - 90 } ?: 4
            val cx = (worldX(rider.lng, zoom) + worldX(home?.second ?: rider.lng, zoom)) / 2 - w / 2
            val cy = (worldY(rider.lat, zoom) + worldY(home?.first ?: rider.lat, zoom)) / 2 - h / 2
            for (x in floor(cx / TILE).toInt()..floor((cx + w) / TILE).toInt()) for (y in floor(cy / TILE).toInt()..floor((cy + h) / TILE).toInt()) key(zoom, x, y) {
                AsyncImage(tile(context, zoom, x, y), null, Modifier.offset((x * TILE - cx).dp, (y * TILE - cy).dp).requiredSize(TILE.dp))
            }
            home?.let { Pin(Icons.Default.Home, Brand.DeepOrange, (worldX(it.second, zoom) - cx).dp, (worldY(it.first, zoom) - cy).dp) }
            Pin(Icons.Default.Place, Brand.Green, (worldX(rider.lng, zoom) - cx).dp, (worldY(rider.lat, zoom) - cy).dp)
            Text("© OpenStreetMap", Modifier.align(Alignment.BottomEnd).background(Color.White.copy(alpha = .8f)).padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall)
        }
        Text("Seen at ${formatTime(rider.seenAt).substringAfter(", ")}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    }
}
@Composable
private fun Pin(icon: ImageVector, color: Color, x: Dp, y: Dp) = Box(Modifier.offset(x - 17.dp, y - 17.dp).size(34.dp).clip(CircleShape).background(color).border(2.dp, Color.White, CircleShape), Alignment.Center) { Icon(icon, null, Modifier.size(20.dp), Color.White) }

/** OpenStreetMap asks every app to say its name. */
private fun tile(context: android.content.Context, zoom: Int, x: Int, y: Int) = ImageRequest.Builder(context).data("https://tile.openstreetmap.org/$zoom/$x/$y.png")
    .httpHeaders(NetworkHeaders.Builder().set("User-Agent", "SukoonMart-Android (com.sukoonmart.customer)").build()).build()
