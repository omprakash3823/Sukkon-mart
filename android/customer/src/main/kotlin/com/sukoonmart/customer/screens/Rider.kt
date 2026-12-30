package com.sukoonmart.customer.screens

import androidx.activity.compose.BackHandler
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
    var delivering by remember { mutableStateOf<RiderOrder?>(null) }
    BackHandler(onBack = onBack)
    AskForNotifications()
    Poll(15) { vm.refresh(quiet = true) }
    LaunchedEffect(past) { if (past) vm.done.refresh() }
    delivering?.let { o -> HandOverDialog(o, { delivering = null }) { code -> vm.move(o, "delivered", code) } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("My deliveries", onBack)
        PrimaryTabRow(if (past) 1 else 0) { Tab(!past, { past = false }, text = { Text("To deliver") }); Tab(past, { past = true }, text = { Text("Delivered") }) }
        me.data?.cash?.takeIf { it != 0 }?.let { Panel(Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp)) { AmountRow("Cash you have to hand over", rupees(it), strong = true) } }
        Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        if (!past) LoadContent(open, { vm.refresh() }) { list ->
            if (list.isEmpty()) Message("Nothing to deliver now", "New deliveries appear here by themselves.")
            else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { items(list, key = { it.id }) { o -> Job(o, busy, { vm.move(o, "out_for_delivery") }) { delivering = o } } }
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
private fun Job(o: RiderOrder, busy: Boolean, onLeave: () -> Unit, onDelivered: () -> Unit) = Panel {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Text(o.code, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); StatusPill(o.status) }
    if (o.slotStart != null && o.slotEnd != null) Text("Deliver ${slotLabel(o.slotStart!!, o.slotEnd!!)}", Modifier.padding(top = 4.dp), color = Brand.DeepOrange, fontWeight = FontWeight.SemiBold)
    Stop("Collect from", o.storeName, o.storeAddress, { openMap(context, o.storeLat, o.storeLng, o.storeAddress) }) { dial(context, o.storePhone) }
    o.address?.let { a -> Stop("Bring to", a.recipient, a.oneLine, { openMap(context, a.lat, a.lng, a.oneLine) }) { dial(context, a.phone) } }
    Text(o.items, Modifier.padding(top = 8.dp))
    if (o.note.isNotBlank()) Text("Note: ${o.note}", Modifier.padding(top = 6.dp), color = Brand.DeepOrange)
    Box(Modifier.padding(top = 8.dp)) { if (o.collectCash > 0) StatusPill("placed", "Collect ${rupees(o.collectCash)} cash") else StatusPill("delivered", "Already paid") }
    when (o.status) {
        "packed" -> PrimaryButton("I have it, on my way", onLeave, Modifier.fillMaxWidth().padding(top = 10.dp), !busy)
        "out_for_delivery" -> PrimaryButton("Mark delivered", onDelivered, Modifier.fillMaxWidth().padding(top = 10.dp), !busy)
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
