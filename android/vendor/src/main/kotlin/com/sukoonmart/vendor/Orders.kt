package com.sukoonmart.vendor

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import com.sukoonmart.core.net.ItemQty
import com.sukoonmart.core.net.ReturnInfo
import com.sukoonmart.core.net.imageUrl
import com.sukoonmart.core.net.VendorOrder
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import coil3.compose.AsyncImage

private val tabs = listOf("new" to "New", "active" to "In progress", "done" to "Past")
private val next = mapOf("placed" to ("accepted" to "Accept order"), "accepted" to ("packed" to "Mark packed"), "packed" to ("out_for_delivery" to "Send for delivery"), "out_for_delivery" to ("delivered" to "Mark delivered"))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrdersTab(vm: ShopVm, onNews: () -> Unit) {
    val s by vm.orders.state.collectAsStateWithLifecycle()
    val tab by vm.tab.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var cancelling by remember { mutableStateOf<VendorOrder?>(null) }
    var removing by remember { mutableStateOf<VendorOrder?>(null) }
    var delivering by remember { mutableStateOf<VendorOrder?>(null) }
    var failing by remember { mutableStateOf<VendorOrder?>(null) }
    failing?.let { o -> NotDeliveredDialog(o.code, { failing = null }) { problem, note -> vm.failed(o, problem, note) } }
    var giving by remember { mutableStateOf<VendorOrder?>(null) }
    giving?.let { o -> RiderDialog(vm, o) { giving = null } }
    cancelling?.let { o -> ConfirmDialog(if (o.status == "placed") "Reject ${o.code}?" else "Cancel ${o.code}?", "The items go back into your stock and the customer is told why.", "Confirm", { cancelling = null }, "Reason") { vm.cancel(o, it) } }
    removing?.let { o -> RemoveItemsDialog(o, { removing = null }) { items, outOfStock, reason -> vm.removeItems(o, items, outOfStock, reason) } }
    delivering?.let { o -> DeliveredDialog(o, { delivering = null }) { code -> vm.advance(o, "delivered", code) } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Orders", null) { BellButton("shop", onNews) }
        PrimaryTabRow(tabs.indexOfFirst { it.first == tab }) { tabs.forEach { (key, label) -> Tab(key == tab, { vm.openTab(key) }, text = { Text(label) }) } }
        if (!notificationsAllowed()) Panel(Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp)) {
            Text("Notifications are off", color = Brand.Red, fontWeight = FontWeight.Bold)
            Text("Your phone will not ring for new orders.")
            TextButton({ openNotificationSettings(context) }) { Text("Turn on") }
        }
        if (error != null) Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        when {
            s.items.isEmpty() && s.loading -> Loading()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again") { vm.orders.refresh() }
            s.items.isEmpty() -> Message(when (tab) { "new" -> "No new orders"; "active" -> "Nothing in progress"; else -> "No past orders" }, if (tab == "new") "Keep the app open. New orders appear here by themselves." else "")
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(s.items, key = { it.id }) { o -> OrderCard(o, busy, { failing = o }, { cancelling = o }, { removing = o }, { vm.riders.refresh(quiet = true); giving = o }, vm::moveReturn, { vm.bill(o) { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }) { to -> if (to == "delivered") delivering = o else vm.advance(o, to) } }
                if (s.hasMore) item { TextButton({ vm.orders.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text("Show older orders") } }
            }
        }
    }
}

@Composable
private fun OrderCard(o: VendorOrder, busy: Boolean, onFailed: () -> Unit, onCancel: () -> Unit, onRemove: () -> Unit, onRider: () -> Unit, onReturn: (ReturnInfo, String) -> Unit, onBill: () -> Unit, onNext: (String) -> Unit) = Panel {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Column { Text(o.code, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); Text(formatTime(o.createdAt), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
        StatusPill(o.status)
    }
    if (o.slotStart != null && o.slotEnd != null) Text("Deliver ${slotLabel(o.slotStart!!, o.slotEnd!!)}", Modifier.padding(top = 6.dp), color = Brand.DeepOrange, fontWeight = FontWeight.Bold)
    if (o.status == "packed") o.deliveryProblem?.let { Text("Not delivered: ${notDeliveredLabel(it)}. Call the customer, then send it again or cancel it.", Modifier.padding(top = 6.dp), color = Brand.Red, fontWeight = FontWeight.SemiBold) }
    Spacer(Modifier.height(8.dp))
    o.items.forEach { AmountRow("${it.qty} × ${it.name} (${it.unit})", rupees(it.lineTotal)) }
    o.removals.orEmpty().forEach { Text("Removed: ${it.qty} × ${it.name}", color = Brand.Muted) }
    if (o.status in listOf("placed", "accepted", "packed") && o.failedDeliveries == 0 && o.items.sumOf { it.qty } > 1) TextButton(onRemove, enabled = !busy) { Text("Something not available?") }
    HorizontalDivider(Modifier.padding(vertical = 8.dp))
    AmountRow("Your items", rupees(o.subtotal))
    if (o.commission > 0) AmountRow("Commission (${o.commissionBps / 100.0}%)", "-" + rupees(o.commission))
    if (o.commissionGst > 0) AmountRow("GST on commission", "-" + rupees(o.commissionGst))
    AmountRow("You earn", rupees(o.vendorEarning), strong = true, color = Brand.DeepGreen)
    if (o.collectCash > 0 && o.status !in listOf("cancelled", "delivered", "refunded")) StatusPill("placed", "Collect ${rupees(o.collectCash)} cash")
    else if (o.paymentMethod != "cod") StatusPill("delivered", if (o.paymentMethod == "online") "Paid online" else "Paid by UPI")
    if (o.discount > 0) Text("The customer used a coupon of ${rupees(o.discount)}. Sukoon Mart pays that, so you earn the same.", Modifier.padding(top = 6.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    if (o.wallet > 0) Text("The customer paid ${rupees(o.wallet)} from their wallet. Sukoon Mart pays that, so you earn the same.", Modifier.padding(top = 6.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    if (o.refundedSubtotal > 0) Text("Refunded to the customer: ${rupees(o.refundedSubtotal)} of items. See Earnings.", Modifier.padding(top = 6.dp), color = Brand.DeepOrange)
    if (o.buyerGstin.isNotBlank()) Text("GST bill for ${o.buyerName}, ${o.buyerGstin}", Modifier.padding(top = 6.dp), color = Brand.Muted)
    if (o.note.isNotBlank()) Text("Note: ${o.note}", Modifier.padding(top = 6.dp), color = Brand.DeepOrange)
    if (o.cancelReason.isNotBlank()) Text("Reason: ${o.cancelReason}", Modifier.padding(top = 6.dp), color = Brand.Red)
    o.complaints.orEmpty().forEach { c ->
        Column(Modifier.padding(top = 8.dp).fillMaxWidth().background(Brand.PeachTint, MaterialTheme.shapes.medium).padding(12.dp)) {
            Text("Customer's problem: ${problemLabel(c.kind)}", color = Brand.Red, fontWeight = FontWeight.Bold); Text(c.detail)
            if (c.hasPhoto) AsyncImage(imageUrl("/api/v1/vendor/problems/${c.id}/photo"), tr("Photo from the customer"), Modifier.padding(top = 8.dp).height(160.dp))
            Text(if (c.status == "open") "Sukoon Mart decides about this. Call the customer if you can solve it." else "Answer: ${c.reply}", Modifier.padding(top = 4.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
    o.returns.orEmpty().filter { it.status != "withdrawn" }.forEach { r ->
        Column(Modifier.padding(top = 8.dp).fillMaxWidth().background(Brand.PeachTint, MaterialTheme.shapes.medium).padding(12.dp)) {
            Text("${returnKind(r.kind)}: ${r.items}", color = Brand.Red, fontWeight = FontWeight.Bold); Text(r.detail)
            if (r.hasPhoto) AsyncImage(imageUrl("/api/v1/vendor/returns/${r.id}/photo"), tr("Photo from the customer"), Modifier.padding(top = 8.dp).height(160.dp))
            Text(returnLabel(r.status, r.kind), Modifier.padding(top = 4.dp), fontWeight = FontWeight.SemiBold)
            if (r.isOpen) {
                Text("${o.address.recipient}, ${o.address.oneLine}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                Row {
                    TextButton({ dial(context, o.address.phone) }) { Text("Call customer") }
                    when {
                        r.status == "requested" -> TextButton({ onReturn(r, "approved") }, enabled = !busy) { Text("Approve") }
                        r.status == "approved" -> TextButton({ onReturn(r, "collected") }, enabled = !busy) { Text("I have collected it") }
                        r.kind == "replace" -> TextButton({ onReturn(r, "done") }, enabled = !busy) { Text("New one given") }
                    }
                }
                Text(if (r.status == "collected" && r.kind == "return") "Sukoon Mart now gives the money back." else "If this is not right, contact Sukoon Mart. Only they can decline it.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    if (o.status in listOf("out_for_delivery", "delivered", "refunded")) TextButton(onBill, enabled = !busy) { Text("Bill (PDF)") }
    if (o.status == "placed") o.acceptBy?.let { Text("Accept before ${formatTime(it)}, or it is cancelled", Modifier.padding(top = 6.dp), color = Brand.Red, fontWeight = FontWeight.SemiBold) }
    next[o.status]?.let { (to, label) ->
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(o.address.recipient, fontWeight = FontWeight.SemiBold); Text(o.address.oneLine, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
            IconButton({ openMap(context, o.address.lat, o.address.lng, o.address.oneLine) }) { Icon(Icons.Default.LocationOn, tr("Show the way"), tint = Brand.Green) }
            IconButton({ dial(context, o.address.phone) }) { Icon(Icons.Default.Call, tr("Call ${o.address.recipient}"), tint = Brand.Green) }
        }
        if (o.status != "placed") Row(verticalAlignment = Alignment.CenterVertically) {
            Text(o.rider?.let { "Delivery person: ${it.name}" } ?: "You deliver this yourself", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
            o.rider?.let { r -> IconButton({ dial(context, r.phone) }) { Icon(Icons.Default.Call, tr("Call ${r.name}"), tint = Brand.Green) } }
            if (o.rider?.own != false) TextButton(onRider, enabled = !busy) { Text(if (o.rider == null) "Give to someone" else "Change") }
        }
        Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            TextButton(onCancel, enabled = !busy) { Text(if (o.status == "placed") "Reject" else "Cancel", color = Brand.Red) }
            PrimaryButton(label, { onNext(to) }, Modifier.weight(1f), !busy)
        }
        if (o.status == "out_for_delivery") TextButton(onFailed, enabled = !busy) { Text("Could not deliver", color = Brand.Red) }
    }
}

@Composable
private fun DeliveredDialog(o: VendorOrder, onDismiss: () -> Unit, onDelivered: (String?) -> Unit) {
    var code by remember { mutableStateOf("") }
    AlertDialog(onDismiss, { TextButton({ onDismiss(); onDelivered(code.takeIf { o.needsCode }) }, enabled = !o.needsCode || code.length == 4) { Text("Yes, delivered") } },
        dismissButton = { TextButton(onDismiss) { Text("Go back") } }, title = { Text("Order delivered?") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (o.collectCash > 0) "Make sure you have collected ${rupees(o.collectCash)} in cash." else "This order is already paid.")
                if (o.needsCode) Field(code, { code = it }, "Delivery code", keyboard = KeyboardType.Number, max = 4, digitsOnly = true, help = "Ask the customer. It is in their app, on the order's page.")
            }
        })
}

/** The rest of the order still goes out. Removing everything is a cancellation, so that is not offered here. */
@Composable
private fun RemoveItemsDialog(o: VendorOrder, onDismiss: () -> Unit, onRemove: (List<ItemQty>, Boolean, String) -> Unit) {
    val counts = remember { mutableStateMapOf<Int, Int>() }
    var outOfStock by remember { mutableStateOf(true) }
    var reason by remember { mutableStateOf("Not available") }
    val total = counts.values.sum()
    AlertDialog(onDismiss, {
        TextButton({ onDismiss(); onRemove(counts.filterValues { it > 0 }.map { ItemQty(it.key, it.value) }, outOfStock, reason.trim()) }, enabled = total > 0 && total < o.items.sumOf { it.qty } && reason.isNotBlank()) { Text("Remove") }
    }, dismissButton = { TextButton(onDismiss) { Text("Go back") } }, title = { Text("What is not available?") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
            Text(if (o.paymentMethod == "cod") "The customer will pay less." else "The customer gets this money back.")
            o.items.forEach { i ->
                val n = counts[i.id] ?: 0
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text(i.name); Text("Ordered: ${i.qty}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                    TextButton({ counts[i.id] = n - 1 }, enabled = n > 0) { Text("−") }
                    Text("$n", fontWeight = FontWeight.Bold)
                    TextButton({ counts[i.id] = n + 1 }, enabled = n < i.qty) { Text("+") }
                }
            }
            if (total == o.items.sumOf { it.qty }) Text("That is the whole order. Go back and cancel it instead.", color = Brand.Red)
            Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(outOfStock, { outOfStock = it }); Text("Out of stock: set my stock to 0") }
            Field(reason, { reason = it }, "Reason (shown to the customer)", max = 200)
        }
    })
}
