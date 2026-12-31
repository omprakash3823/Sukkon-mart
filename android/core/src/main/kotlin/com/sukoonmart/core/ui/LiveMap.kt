package com.sukoonmart.core.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import kotlin.math.*

/** The middle of the map, as parts (0 to 1) of the whole world, and how close it is. */
internal data class Camera(val x: Double, val y: Double, val zoom: Double) {
    val lng get() = x * 360 - 180
    val lat get() = Math.toDegrees(atan(sinh(PI * (1 - 2 * y))))
    /** After fingers at ([atX], [atY]) moved and zoomed on a map of [w] by [h] pixels. The place under the fingers stays under them. */
    fun moved(atX: Double, atY: Double, panX: Double, panY: Double, closer: Double, w: Double, h: Double, dp: Double): Camera {
        val to = (zoom + closer).coerceIn(FARTHEST, NEAREST); val old = worldPx(zoom, dp); val new = worldPx(to, dp)
        return Camera((x + (atX - w / 2) / old - (atX + panX - w / 2) / new).coerceIn(0.0, 1.0), (y + (atY - h / 2) / old - (atY + panY - h / 2) / new).coerceIn(0.0, 1.0), to)
    }
}
internal fun cameraAt(lat: Double, lng: Double, zoom: Double) = Camera(partX(lng), partY(lat), zoom)
private fun worldPx(zoom: Double, dp: Double) = 256 * dp * 2.0.pow(zoom)
private const val NEAREST = 18.0
private const val FARTHEST = 4.0
private fun partX(lng: Double) = (lng + 180) / 360
private fun partY(lat: Double): Double { val r = Math.toRadians(lat.coerceIn(-85.0, 85.0)); return (1 - ln(tan(r) + 1 / cos(r)) / PI) / 2 }

/**
 * A map that fills its place and can be moved and zoomed. Until someone moves it, it keeps all [pins] in view; the first one is on top and [live] makes it pulse.
 * [lines] are dashed because they are not the road. [bottom] is what a sheet covers.
 */
@Composable
fun LiveMap(pins: List<MapPin>, what: String, modifier: Modifier = Modifier, lines: List<Pair<MapPin, MapPin>> = emptyList(), live: Boolean = false, bottom: Dp = 0.dp) {
    val density = LocalDensity.current
    BoxWithConstraints(modifier.fillMaxSize().clipToBounds().background(Brand.Line).semantics { contentDescription = tr(what) }) {
        val w = constraints.maxWidth.toDouble(); val h = constraints.maxHeight.toDouble()
        val dp = density.density.toDouble(); val under = with(density) { bottom.toPx() }.toDouble(); val over = 90 * dp // the buttons at the top

        val xs = pins.map { partX(it.lng) }; val ys = pins.map { partY(it.lat) }
        val fit = remember(xs, ys, w, h, under) {
            if (pins.isEmpty()) return@remember Camera(.5, .5, FARTHEST)
            val roomX = (w - 110 * dp).coerceAtLeast(40 * dp); val roomY = (h - under - over - 70 * dp).coerceAtLeast(40 * dp)
            val zoom = min(log2(roomX / (256 * dp * max(xs.max() - xs.min(), 1e-9))), log2(roomY / (256 * dp * max(ys.max() - ys.min(), 1e-9)))).coerceIn(FARTHEST, 16.5)
            Camera((xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2 + (under - over) / 2 / worldPx(zoom, dp), zoom)
        }
        /** Where someone has moved the map to, or null while it follows the pins. */
        var own by remember { mutableStateOf<Camera?>(null) }
        var leaving by remember { mutableStateOf<Camera?>(null) }
        var back by remember { mutableFloatStateOf(1f) }
        LaunchedEffect(leaving) { if (leaving != null) { animate(0f, 1f, animationSpec = tween(500)) { v, _ -> back = v }; leaving = null } }
        val cam = own ?: leaving?.let { a -> Camera(a.x + (fit.x - a.x) * back, a.y + (fit.y - a.y) * back, a.zoom + (fit.zoom - a.zoom) * back) } ?: fit
        val now by rememberUpdatedState(cam)
        fun move(atX: Double, atY: Double, panX: Double, panY: Double, closer: Double) {
            own = (own ?: now).moved(atX, atY, panX, panY, closer, w, h, dp)
        }
        val size = worldPx(cam.zoom, dp); val left = cam.x * size - w / 2; val top = cam.y * size - h / 2
        fun at(p: MapPin) = Offset((partX(p.lng) * size - left).toFloat(), (partY(p.lat) * size - top).toFloat())

        Box(Modifier.fillMaxSize()
            .pointerInput(w, h) { detectTransformGestures { mid, pan, zoom, _ -> move(mid.x.toDouble(), mid.y.toDouble(), pan.x.toDouble(), pan.y.toDouble(), log2(zoom.toDouble())) } }
            .pointerInput(w, h) { detectTapGestures(onDoubleTap = { move(it.x.toDouble(), it.y.toDouble(), 0.0, 0.0, 1.0) }) }) {
            Tiles(cam, w, h)
            Canvas(Modifier.fillMaxSize()) {
                lines.forEach { (a, b) -> drawLine(Brand.DeepGreen, at(a), at(b), 4.dp.toPx(), StrokeCap.Round, PathEffect.dashPathEffect(floatArrayOf(10.dp.toPx(), 10.dp.toPx()))) }
            }
            pins.indices.reversed().forEach { i -> LivePin(pins[i], at(pins[i]), live && i == 0) }
        }
        Row(Modifier.align(Alignment.BottomEnd).padding(bottom = bottom).fillMaxWidth(), Arrangement.SpaceBetween, Alignment.Bottom) {
            Text("© OpenStreetMap", Modifier.background(Color.White.copy(alpha = .8f)).padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall)
            if (own != null) MapButton(AppIcons.Target, "Back to the delivery", Modifier.padding(Space.m)) { back = 0f; leaving = own; own = null }
        }
    }
}

/** The pictures that make up the map. */
@Composable
internal fun Tiles(cam: Camera, w: Double, h: Double) {
    val context = LocalContext.current; val density = LocalDensity.current
    val size = worldPx(cam.zoom, density.density.toDouble()); val left = cam.x * size - w / 2; val top = cam.y * size - h / 2
    val z = cam.zoom.roundToInt(); val count = 1 shl z; val side = size / count
    for (x in floor(left / side).toInt()..floor((left + w) / side).toInt()) for (y in floor(top / side).toInt()..floor((top + h) / side).toInt()) if (y in 0 until count) key(z, x, y) {
        // Whole pixels, shared with the next tile, so that no line shows between them.
        val x0 = (x * side - left).roundToInt(); val y0 = (y * side - top).roundToInt(); val x1 = ((x + 1) * side - left).roundToInt(); val y1 = ((y + 1) * side - top).roundToInt()
        AsyncImage(remember { tile(context, z, x.mod(count), y) }, null, Modifier.offset { IntOffset(x0, y0) }.wrapContentSize(Alignment.TopStart, unbounded = true).size(with(density) { (x1 - x0).toDp() }, with(density) { (y1 - y0).toDp() }), contentScale = ContentScale.FillBounds)
    }
}

/** A round white button that lies on a map. */
@Composable
fun MapButton(icon: ImageVector, what: String, modifier: Modifier = Modifier, onClick: () -> Unit) =
    FilledIconButton(onClick, modifier.size(48.dp).shadow(4.dp, CircleShape), colors = IconButtonDefaults.filledIconButtonColors(Color.White, Brand.Ink)) { Icon(icon, tr(what)) }

/** A pin by itself, for a map that places it. */
@Composable
fun PinPicture(p: MapPin, big: Boolean) = Box(Modifier.size(if (big) 44.dp else 34.dp).clip(CircleShape).background(p.color).border(2.dp, Color.White, CircleShape), Alignment.Center) { Icon(p.icon, null, Modifier.size(if (big) 26.dp else 20.dp), Color.White) }

@Composable
private fun LivePin(p: MapPin, at: Offset, live: Boolean) {
    val pulse = if (live) rememberInfiniteTransition(label = "pin").animateFloat(0f, 1f, infiniteRepeatable(tween(1_800, easing = LinearOutSlowInEasing)), label = "pin") else null
    val half = if (live) 22.dp else 17.dp
    Box(
        Modifier.offset { IntOffset((at.x - half.toPx()).roundToInt(), (at.y - half.toPx()).roundToInt()) }.size(half * 2)
            .drawBehind { pulse?.value?.let { drawCircle(p.color.copy(alpha = .35f * (1 - it)), size.minDimension / 2 * (1 + it)) } }
            .shadow(4.dp, CircleShape).clip(CircleShape).background(p.color).border(2.dp, Color.White, CircleShape),
        Alignment.Center,
    ) { Icon(p.icon, null, Modifier.size(half * 1.2f), Color.White) }
}
