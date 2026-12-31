package com.sukoonmart.customer.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Home
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.sukoonmart.core.net.Order
import com.sukoonmart.core.net.ShopOrder
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.Road
import kotlinx.coroutines.delay

/** A map over the whole screen with a sheet on it that can be pulled up. [map] is told how much the sheet covers. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MapWithSheet(onBack: () -> Unit, map: @Composable (covered: Dp) -> Unit, buttons: @Composable RowScope.() -> Unit = {}, sheet: @Composable ColumnScope.() -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val peek = maxHeight * .46f; val tallest = maxHeight * .88f
    BottomSheetScaffold({
        Column(Modifier.fillMaxWidth().heightIn(min = peek, max = tallest).verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = Space.m, end = Space.m, bottom = Space.l), Arrangement.spacedBy(Space.m), content = sheet)
    }, sheetPeekHeight = peek, sheetContainerColor = Brand.Canvas, sheetShadowElevation = 8.dp) {
        Box(Modifier.fillMaxSize()) {
            map(peek)
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(Space.m), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
                MapButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", onClick = onBack)
                Spacer(Modifier.weight(1f))
                buttons()
            }
        }
    }
}

/** An order that comes right away is followed on the map from the start, one for a chosen time once it is on its way. */
internal fun showsLive(o: Order): Boolean = o.isOpen && o.status != "awaiting_payment" && (o.slotStart == null || o.vendorOrders.any { it.status == "out_for_delivery" }) &&
    (o.address.lat != null && o.address.lng != null || o.vendorOrders.any { it.rider?.place != null || it.storeLat != null && it.storeLng != null })

/** [minutes] is what Google says for the road. Without it: what the shop promised, counted from when it got the order. */
private fun arrival(o: Order, minutes: Int?): String {
    if (minutes != null) return "Arriving in about $minutes min" // by road, in today's traffic
    if (o.slotStart != null && o.slotEnd != null) return "Arrives ${slotLabel(o.slotStart!!, o.slotEnd!!)}"
    val from = o.vendorOrders.flatMap { it.events }.filter { it.status == "placed" }.minOfOrNull { it.createdAt } ?: o.createdAt
    val left = o.etaMinutes - (secondsSince(from) ?: 0).coerceAtLeast(0) / 60
    return if (left > 0) "Arriving in about $left min" else "Taking a little longer than usual"
}

/** The order on a map: the shop, the address and, once they are on the way, who brings it. [details] is everything else. */
@Composable
internal fun LiveOrder(o: Order, roads: Map<Int, Road>, onBack: () -> Unit, details: @Composable ColumnScope.() -> Unit) {
    val open = o.vendorOrders.filter { it.status in steps && it.status != "delivered" }
    val home = if (o.address.lat != null && o.address.lng != null) MapPin(o.address.lat!!, o.address.lng!!, Icons.Default.Home, Brand.DeepOrange) else null
    MapWithSheet(onBack, { covered ->
        val coming = open.mapNotNull { s -> s.rider?.place?.let { p -> key(s.id) { val (lat, lng) = gliding(p.lat, p.lng); s.id to MapPin(lat, lng, AppIcons.Scooter, Brand.Green) } } }
        val riders = coming.map { it.second }
        val shops = open.filter { it.rider?.place == null }.mapNotNull { s -> if (s.storeLat != null && s.storeLng != null) MapPin(s.storeLat!!, s.storeLng!!, AppIcons.Shop, Brand.Ink) else null }
        TripMap(riders + listOfNotNull(home) + shops, if (riders.isEmpty()) "Map with the shop and your address" else "Map with the delivery person", legs = home?.let { h -> coming.map { (id, at) -> Leg(at, h, roads[id]) } + shops.map { Leg(it, h) } }.orEmpty(), live = riders.isNotEmpty(), bottom = covered)
    }) {
        val now by produceState(0) { while (true) { delay(15_000); value++ } } // goes on counting without news from the server
        Panel {
            Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(remember(o, now, roads) { arrival(o, open.mapNotNull { s -> roads[s.id]?.takeIf { s.rider?.place != null }?.minutesLeft() }.minOrNull()) }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("${headline(o)} · ${o.code}", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                }
                Box(Modifier.size(44.dp).clip(CircleShape).background(Brand.Green), Alignment.Center) { Icon(statusIcon(o), null, tint = Color.White) }
            }
            val at = steps.indexOf(o.status)
            if (at >= 0) Row(Modifier.fillMaxWidth().padding(top = Space.m), Arrangement.spacedBy(Space.xs)) {
                steps.forEachIndexed { i, _ -> Box(Modifier.weight(1f).height(5.dp).clip(CircleShape).background(if (i <= at) Brand.Green else Brand.Line)) }
            }
        }
        open.filter { it.rider != null || it.deliveryCode != null }.forEach { s ->
            Panel {
                Bringer(s)
                s.rider?.let { r ->
                    val p = r.place
                    val road = roads[s.id]
                    val far = if (p != null && road != null) wayLabel(road, now) else if (p != null && home != null) distanceLabel(straightKm(p.lat, p.lng, home.lat, home.lng)) else null
                    val seen = remember(p, now) { p?.let { seenLabel(it.seenAt) } }
                    Text(if (p == null) "Their location is not shared right now. You can call them." else listOfNotNull(far, seen).joinToString(" · "), Modifier.padding(top = Space.s), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                }
                DeliveryCode(s, Modifier.padding(top = Space.m))
            }
        }
        details()
    }
}

/** "7 min · 2.1 km by road". [now] changes when the minutes should be counted again. */
@Composable
internal fun wayLabel(r: Road, now: Int): String { val m = remember(r, now) { r.minutesLeft() }; return "$m min · ${"%.1f".format(java.util.Locale.ENGLISH, r.way.meters / 1000.0)} km by road" }

/** Who brings this part of the order, with a button to call them. */
@Composable
internal fun Bringer(s: ShopOrder, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val r = s.rider ?: return
    Row(modifier, Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).clip(CircleShape).background(Brand.LeafTint), Alignment.Center) { Icon(AppIcons.Scooter, null, tint = Brand.DeepGreen) }
        Column(Modifier.weight(1f)) { Text("Delivery person", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(r.name, style = MaterialTheme.typography.titleSmall) }
        FilledTonalIconButton({ dial(context, r.phone) }, Modifier.size(48.dp), colors = IconButtonDefaults.filledTonalIconButtonColors(Brand.LeafTint, Brand.DeepGreen)) { Icon(Icons.Default.Call, tr("Call ${r.name}")) }
    }
}

/** What the customer says at the door, once they have their order. */
@Composable
internal fun DeliveryCode(s: ShopOrder, modifier: Modifier = Modifier) {
    val code = s.deliveryCode ?: return
    Column(modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.LeafTint).padding(Space.l), horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Delivery code", color = Brand.DeepGreen, style = MaterialTheme.typography.titleSmall)
        Text(code.toList().joinToString(" "), color = Brand.DeepGreen, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
        Text("Tell it to the delivery person only after you have received your order.", style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
    }
}
