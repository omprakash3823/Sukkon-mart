package com.sukoonmart.core.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.data.Place
import com.sukoonmart.core.data.placeAt
import kotlin.math.log2
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Closer than this a house can be told from the next one. */
private const val HOUSE_ZOOM = 16.0
private val CameraSaver = listSaver<Camera?, Double>({ it?.let { c -> listOf(c.x, c.y, c.zoom) } ?: emptyList() }, { l -> if (l.size == 3) Camera(l[0], l[1], l[2]) else null })

/**
 * The map moves under a pin that stays in the middle. [at] is the place chosen before. Without it the map opens at [near], for example the middle of the pincode,
 * and must then be moved, so that nobody saves that by mistake.
 */
@Composable
fun PickPlace(at: Pair<Double, Double>?, near: suspend () -> Pair<Double, Double>?, onBack: () -> Unit, onPick: (Place) -> Unit) {
    val context = LocalContext.current
    val dp = LocalDensity.current.density.toDouble()
    var own by rememberSaveable(stateSaver = CameraSaver) { mutableStateOf(at?.let { cameraAt(it.first, it.second, 17.5) }) }
    var touched by rememberSaveable { mutableStateOf(at != null) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    var picking by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<Place?>(null) }
    LaunchedEffect(Unit) { if (own == null) { val p = near(); if (own == null) own = p?.let { cameraAt(it.first, it.second, 14.0) } ?: cameraAt(22.8, 79.5, 5.0) } } // else all of India
    val (finding, find) = findMe({ error = it }) { error = null; own = cameraAt(it.lat, it.lng, 17.5); touched = true }
    BackHandler(onBack = onBack)
    // The address under the pin, once the map rests.
    LaunchedEffect(own, touched) { found = null; val c = own; if (c != null && touched && c.zoom >= HOUSE_ZOOM) { delay(700); found = placeAt(context, c.lat, c.lng) } }
    Column(Modifier.fillMaxSize().background(Color.White)) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().clipToBounds().background(Brand.Line).semantics { contentDescription = tr("Map to choose your place") }) {
            val w = constraints.maxWidth.toDouble(); val h = constraints.maxHeight.toDouble()
            fun move(x: Double, y: Double, panX: Double, panY: Double, closer: Double) { own?.let { own = it.moved(x, y, panX, panY, closer, w, h, dp); error = null } }
            own?.let { c ->
                Box(Modifier.fillMaxSize()
                    .pointerInput(w, h) { detectTransformGestures { mid, pan, zoom, _ -> touched = true; move(mid.x.toDouble(), mid.y.toDouble(), pan.x.toDouble(), pan.y.toDouble(), log2(zoom.toDouble())) } }
                    .pointerInput(w, h) { detectTapGestures(onDoubleTap = { touched = true; move(it.x.toDouble(), it.y.toDouble(), 0.0, 0.0, 1.0) }) }) { Tiles(c, w, h) }
                // Its tip is on the place. The dot shows exactly where.
                Box(Modifier.align(Alignment.Center).size(8.dp).clip(CircleShape).background(Brand.Ink))
                Icon(Icons.Default.LocationOn, null, Modifier.align(Alignment.Center).offset(y = (-24).dp).size(56.dp), Brand.DeepOrange)
            } ?: CircularProgressIndicator(Modifier.align(Alignment.Center))
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(Space.m), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                MapButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", onClick = onBack)
                Text("Move the map until the pin is on your door", Modifier.weight(1f).shadow(4.dp, MaterialTheme.shapes.medium).background(Color.White, MaterialTheme.shapes.medium).padding(Space.m), style = MaterialTheme.typography.titleSmall)
            }
            Column(Modifier.align(Alignment.BottomEnd).padding(Space.m), Arrangement.spacedBy(Space.s)) {
                MapButton(Icons.Default.Add, "Zoom in") { move(w / 2, h / 2, 0.0, 0.0, 1.0) }
                MapButton(AppIcons.Minus, "Zoom out") { move(w / 2, h / 2, 0.0, 0.0, -1.0) }
            }
            Text("© OpenStreetMap", Modifier.align(Alignment.BottomStart).background(Color.White.copy(alpha = .8f)).padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall)
        }
        BottomActionBar {
            val c = own; val close = c != null && c.zoom >= HOUSE_ZOOM
            ErrorText(error)
            Text(if (!touched) "Move the map to your house, or use your current location." else if (!close) "The map is too far away. Come closer, then put the pin on your house." else found?.let { listOf(it.line, it.city, it.pincode).filter(String::isNotBlank).joinToString(", ") }?.ifBlank { null } ?: "The delivery person comes to this pin.",
                Modifier.padding(bottom = Space.s), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
            SecondaryButton(if (finding) "Finding you…" else "Use my current location", find, Modifier.fillMaxWidth().padding(bottom = Space.s), enabled = !finding, icon = AppIcons.Target)
            // Never a dead button while the map is far away: it brings the map closer itself.
            if (c != null && !close) PrimaryButton("Come closer", { own = c.copy(zoom = 17.0); error = null }, Modifier.fillMaxWidth(), icon = Icons.Default.Add)
            else PrimaryButton("Deliver to this pin", {
                // Pressed before the address was there: wait for it a moment, because the form is filled from it.
                if (c != null) scope.launch {
                    picking = true
                    val place = found?.takeIf { it.lat == c.lat && it.lng == c.lng } ?: scope.async { placeAt(context, c.lat, c.lng) }.let { look -> withTimeoutOrNull(5_000) { look.await() } }
                    onPick(place ?: Place(c.lat, c.lng, "", "", ""))
                }
            }, Modifier.fillMaxWidth(), touched && close, picking)
        }
    }
}
