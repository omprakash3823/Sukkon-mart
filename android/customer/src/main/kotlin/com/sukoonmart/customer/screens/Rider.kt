package com.sukoonmart.customer.screens

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.sukoonmart.core.net.RiderOrder
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.RiderVm
import com.sukoonmart.customer.RidingService

/** For delivery people: what to collect where, and where to bring it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RiderScreen(vm: RiderVm = viewModel(), onBack: () -> Unit) {
    val me by vm.me.state.collectAsStateWithLifecycle()
    val open by vm.open.state.collectAsStateWithLifecycle()
    val done by vm.done.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var past by remember { mutableStateOf(false) }
    var page by remember { mutableStateOf("") }
    var failing by remember { mutableStateOf<RiderOrder?>(null) }
    if (page == "earnings") { RiderEarningsScreen(vm) { page = "" }; return }
    if (page == "news") { InboxScreen("rider", { page = "" }) { page = "" }; return }
    failing?.let { o -> NotDeliveredDialog(o.code, { failing = null }) { problem, note -> vm.failed(o, problem, note) } }
    var delivering by remember { mutableStateOf<RiderOrder?>(null) }
    BackHandler(onBack = onBack)
    AskForNotifications()
    Poll(15) { vm.refresh(quiet = true) }
    LaunchedEffect(past) { if (past) vm.done.refresh() }
    delivering?.let { o -> HandOverDialog(o, { delivering = null }) { code -> vm.move(o, "delivered", code) } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("My deliveries", onBack) { BellButton("rider") { page = "news" } }
        PrimaryTabRow(if (past) 1 else 0) { Tab(!past, { past = false }, text = { Text("To deliver") }); Tab(past, { past = true }, text = { Text("Delivered") }) }
        me.data?.let { m -> Panel(Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp)) {
            if (m.cash != 0) AmountRow("Cash you have to hand over", rupees(m.cash), strong = true)
            Row(verticalAlignment = Alignment.CenterVertically) { Text("To be paid to you: ${rupees(m.payDue)}", Modifier.weight(1f)); TextButton({ page = "earnings" }) { Text("Earnings") } }
            SharePlace(open.data.orEmpty().any { it.status == "out_for_delivery" }) { vm.error.value = it }
        } }
        Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        if (!past) LoadContent(open, { vm.refresh() }) { list ->
            if (list.isEmpty()) Message("Nothing to deliver now", "New deliveries appear here by themselves.")
            else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { items(list, key = { it.id }) { o -> Job(o, busy, { vm.move(o, "out_for_delivery") }, { vm.error.value = null; failing = o }) { delivering = o } } }
        } else when {
            done.items.isEmpty() && done.loading -> Loading()
            done.items.isEmpty() && done.error != null -> Message("That didn't load", done.error!!, action = "Try again") { vm.done.refresh() }
            done.items.isEmpty() -> Message("Nothing delivered yet")
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(done.items, key = { it.id }) { o ->
                    Panel {
                        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { Text("${o.code} · ${o.storeName}", Modifier.weight(1f), fontWeight = FontWeight.Bold); if (o.collectCash > 0) Text(rupees(o.collectCash)) }
                        o.deliveredAt?.let { Text(formatTime(it), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                    }
                }
                if (done.hasMore) item { TextButton({ vm.done.more() }, Modifier.fillMaxWidth(), enabled = !done.loading) { Text("Show older orders") } }
            }
        }
    }
}

@Composable
private fun Job(o: RiderOrder, busy: Boolean, onLeave: () -> Unit, onFailed: () -> Unit, onDelivered: () -> Unit) = Panel {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Text(o.code, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); StatusPill(o.status) }
    if (o.slotStart != null && o.slotEnd != null) Text("Deliver ${slotLabel(o.slotStart!!, o.slotEnd!!)}", Modifier.padding(top = 4.dp), color = Brand.DeepOrange, fontWeight = FontWeight.SemiBold)
    Stop("Collect from", o.storeName, o.storeAddress, { openMap(context, o.storeLat, o.storeLng, o.storeAddress) }) { dial(context, o.storePhone) }
    o.address?.let { a -> Stop("Bring to", a.recipient, a.oneLine, { openMap(context, a.lat, a.lng, a.oneLine) }) { dial(context, a.phone) } }
    Text(o.items, Modifier.padding(top = 8.dp))
    if (o.note.isNotBlank()) Text("Note: ${o.note}", Modifier.padding(top = 6.dp), color = Brand.DeepOrange)
    Box(Modifier.padding(top = 8.dp)) { if (o.collectCash > 0) StatusPill("placed", "Collect ${rupees(o.collectCash)} cash") else StatusPill("delivered", "Already paid") }
    if (o.status == "packed") o.deliveryProblem?.let { Text("Not delivered: ${notDeliveredLabel(it)}. Ask the shop if you should try again.", Modifier.padding(top = 8.dp), color = Brand.Red) }
    when (o.status) {
        "packed" -> PrimaryButton("I have it, on my way", onLeave, Modifier.fillMaxWidth().padding(top = 10.dp), !busy)
        "out_for_delivery" -> Column {
            PrimaryButton("Mark delivered", onDelivered, Modifier.fillMaxWidth().padding(top = 10.dp), !busy)
            TextButton(onFailed, Modifier.fillMaxWidth(), enabled = !busy) { Text("Could not deliver", color = Brand.Red) }
        }
        else -> Text("The shop is still packing this order.", Modifier.padding(top = 8.dp), color = Brand.Muted)
    }
}
@Composable
private fun Stop(what: String, name: String, address: String, onMap: () -> Unit, onCall: () -> Unit) = Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) { Text(what, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(name, fontWeight = FontWeight.SemiBold); Text(address, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
    IconButton(onMap) { Icon(Icons.Default.LocationOn, tr("Show the way"), tint = Brand.Green) }
    IconButton(onCall) { Icon(Icons.Default.Call, tr("Call $name"), tint = Brand.Green) }
}

@Composable
private fun HandOverDialog(o: RiderOrder, onDismiss: () -> Unit, onDelivered: (String?) -> Unit) {
    var code by remember { mutableStateOf("") }
    AlertDialog(onDismiss, { TextButton({ onDismiss(); onDelivered(code.takeIf { o.needsCode }) }, enabled = !o.needsCode || code.length == 4) { Text("Yes, delivered") } },
        dismissButton = { TextButton(onDismiss) { Text("Go back") } }, title = { Text("Order delivered?") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (o.collectCash > 0) "Make sure you have collected ${rupees(o.collectCash)} in cash." else "This order is already paid.")
                if (o.needsCode) Field(code, { code = it }, "Delivery code", keyboard = KeyboardType.Number, max = 4, digitsOnly = true, help = "Ask the customer. It is in their app, on the order's page.")
            }
        })
}

/** The delivery person decides. It only runs while an order is on the way. */
@Composable
private fun SharePlace(onTheWay: Boolean, onError: (String) -> Unit) {
    val context = LocalContext.current
    var on by remember { mutableStateOf(RidingService.wanted(context)) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.any { it }) { RidingService.setWanted(context, true); on = true } else onError("Location permission is off. Turn it on in your phone's settings.")
    }
    LaunchedEffect(on, onTheWay) { if (on && onTheWay) RidingService.start(context) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Text("Show customers where I am", fontWeight = FontWeight.SemiBold); Text("Only while an order is on the way, also when you use another app.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
        Switch(on, { if (it) ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) else { RidingService.setWanted(context, false); on = false } })
    }
}

@Composable
private fun RiderEarningsScreen(vm: RiderVm, onBack: () -> Unit) {
    val load by vm.earnings.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    LaunchedEffect(Unit) { vm.earnings.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Earnings", onBack)
        LoadContent(load, { vm.earnings.refresh() }) { e ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item { Panel {
                    AmountRow("To be paid to you", rupees(e.due), strong = true, color = Brand.DeepGreen)
                    AmountRow("Earned today", rupees(e.today)); AmountRow("Last 7 days", rupees(e.week)); AmountRow("This month", rupees(e.month))
                } }
                if (e.items.isEmpty()) item { Text("Nothing here yet. The shop or Sukoon Mart decides what you earn per delivery.", color = Brand.Muted) }
                items(e.items, key = { it.id }) { p ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(if (p.amount > 0) "Delivery" else "Paid to you", fontWeight = FontWeight.SemiBold); Text(listOfNotNull(p.orderCode, p.worksFor.ifBlank { null }, p.note.ifBlank { null }, formatTime(p.createdAt)).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        Text((if (p.amount > 0) "+" else "") + rupees(p.amount), fontWeight = FontWeight.Bold, color = if (p.amount > 0) Brand.DeepGreen else Brand.Ink)
                    }
                }
            }
        }
    }
}
