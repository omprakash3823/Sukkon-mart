package com.sukoonmart.vendor

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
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
    val dash by vm.dashboard.state.collectAsStateWithLifecycle()
    // Which question is open, and about which order. Only its id, so that it survives turning the phone and shows the newest state.
    var ask by rememberSaveable { mutableStateOf("") }
    var about by rememberSaveable { mutableIntStateOf(0) }
    val open = { what: String, o: VendorOrder -> ask = what; about = o.id; if (what == "handover") vm.error.value = null }
    val close = { ask = "" }
    s.items.firstOrNull { it.id == about }?.let { o ->
        when (ask) {
            "failed" -> NotDeliveredSheet(o.code, close) { problem, note -> vm.failed(o, problem, note) }
            "rider" -> RiderSheet(vm, o, close)
            "handover" -> {
                var code by rememberSaveable { mutableStateOf("") }
                FormSheet("Give the goods away?", "Give the goods", close, { vm.handOver(o, code, close) }, code.length == 4, busy) {
                    Text("Ask ${o.rider?.name.orEmpty()} for the pickup code. It is in their app, on this order.", color = Brand.Muted)
                    CodeField(code, { code = it }, "Pickup code", length = 4)
                    ErrorText(error)
                }
            }
            "cancel" -> ConfirmDialog(if (o.status == "placed") "Reject ${o.code}?" else "Cancel ${o.code}?", "The items go back into your stock and the customer is told why.", "Confirm", close, "Reason") { vm.cancel(o, it) }
            "remove" -> RemoveItemsSheet(o, close) { items, outOfStock, reason -> vm.removeItems(o, items, outOfStock, reason) }
            "delivered" -> DeliveredSheet(o.collectCash, o.needsCode, close) { code -> vm.advance(o, "delivered", code) }
        }
    }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Orders", null) { BellButton("shop", onNews) }
        PrimaryTabRow(tabs.indexOfFirst { it.first == tab }, containerColor = Color.White) { tabs.forEach { (key, label) -> Tab(key == tab, { vm.openTab(key) }, text = {
            val n = if (key == "new") dash.data?.newOrders ?: 0 else 0
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) { Text(label, maxLines = 1); if (n > 0) Badge(containerColor = Brand.DeepOrange, contentColor = Color.White) { Text("$n") } }
        }) } }
        if (!notificationsAllowed()) Panel(Modifier.padding(start = 12.dp, end = 12.dp, top = 12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                Icon(AppIcons.Alert, null, tint = Brand.Red)
                Column(Modifier.weight(1f)) { Text("Notifications are off", color = Brand.Red, style = MaterialTheme.typography.titleSmall); Text("Your phone will not ring for new orders.", style = MaterialTheme.typography.bodySmall) }
                TextButton({ openNotificationSettings(context) }) { Text("Turn on") }
            }
        }
        if (error != null && ask != "handover") Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        when {
            s.items.isEmpty() && s.loading -> SkeletonList()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again", icon = AppIcons.Alert, tone = Tone.Attention) { vm.orders.refresh() }
            s.items.isEmpty() -> Message(when (tab) { "new" -> "No new orders"; "active" -> "Nothing in progress"; else -> "No past orders" }, if (tab == "new") "Keep the app open. New orders appear here by themselves." else "", icon = AppIcons.Receipt)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(s.items, key = { it.id }) { o ->
                    OrderCard(o, busy, { open(it, o) }, { vm.riders.refresh(quiet = true); open("rider", o) }, vm::moveReturn, { vm.bill(o) { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }) { to -> if (to == "delivered") open("delivered", o) else vm.advance(o, to) }
                }
                if (s.hasMore) item { TextButton({ vm.orders.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text("Show older orders") } }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OrderCard(o: VendorOrder, busy: Boolean, onAsk: (String) -> Unit, onRider: () -> Unit, onReturn: (ReturnInfo, String) -> Unit, onBill: () -> Unit, onNext: (String) -> Unit) = Panel {
    val context = LocalContext.current
    val type = MaterialTheme.typography
    val gap = Modifier.padding(top = Space.s)
    var details by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Text(o.code, style = type.titleMedium, fontWeight = FontWeight.Bold); Text(formatTime(o.createdAt), color = Brand.Muted, style = type.bodySmall) }
        StatusPill(o.status)
    }
    // What must be known first.
    if (o.status == "placed") o.acceptBy?.let { Notice("Accept before ${formatTime(it)}, or it is cancelled", Tone.Bad, gap, AppIcons.Clock) }
    if (o.slotStart != null && o.slotEnd != null) Notice("Deliver ${slotLabel(o.slotStart!!, o.slotEnd!!)}", Tone.Info, gap, AppIcons.Clock)
    if (o.status == "packed") o.deliveryProblem?.let { Notice("Not delivered: ${notDeliveredLabel(it)}. Call the customer, then send it again or cancel it.", Tone.Bad, gap) }
    if (o.cancelReason.isNotBlank()) Notice("Reason: ${o.cancelReason}", Tone.Bad, gap)
    if (o.note.isNotBlank()) Notice("Note: ${o.note}", Tone.Attention, gap, AppIcons.Chat)
    Column(Modifier.padding(vertical = Space.m), Arrangement.spacedBy(Space.s)) {
        o.items.forEach { i ->
            Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                NetImage(i.imageUrl, null, Modifier.size(40.dp))
                Column(Modifier.weight(1f)) { Text("${i.qty} × ${i.name}", style = type.titleSmall); Text(i.unit, color = Brand.Muted, style = type.bodySmall) }
                Text(rupees(i.lineTotal), style = type.bodyMedium)
            }
        }
        o.removals.orEmpty().forEach { Text("Removed: ${it.qty} × ${it.name}", color = Brand.Muted, style = type.bodySmall) }
    }
    HorizontalDivider(color = Brand.Line)
    // The money: what to collect and what is earned. The rest folds open.
    Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).clickable(onClickLabel = tr("Money details"), role = Role.Button) { details = !details }.heightIn(min = 48.dp), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
        FlowRow(Modifier.weight(1f).padding(vertical = Space.s), Arrangement.spacedBy(Space.s), Arrangement.spacedBy(Space.xs), Alignment.CenterVertically) {
            Text("You earn ${rupees(o.vendorEarning)}", color = Brand.DeepGreen, style = type.titleSmall, fontWeight = FontWeight.Bold)
            if (o.collectCash > 0 && o.status !in listOf("cancelled", "delivered", "refunded")) Pill("Collect ${rupees(o.collectCash)} cash", Tone.Attention)
            else if (o.paymentMethod != "cod") Pill(if (o.paymentMethod == "online") "Paid online" else "Paid by UPI", Tone.Good)
        }
        Icon(Icons.Default.KeyboardArrowDown, tr(if (details) "Hide" else "Show"), Modifier.rotate(if (details) 180f else 0f), Brand.Muted)
    }
    if (details) Column(Modifier.padding(bottom = Space.s), Arrangement.spacedBy(Space.xs)) {
        AmountRow("Your items", rupees(o.subtotal))
        if (o.commission > 0) AmountRow("Commission (${o.commissionBps / 100.0}%)", "-" + rupees(o.commission))
        if (o.commissionGst > 0) AmountRow("GST on commission", "-" + rupees(o.commissionGst))
        AmountRow("You earn", rupees(o.vendorEarning), strong = true, color = Brand.DeepGreen)
        if (o.discount > 0) Text("The customer used a coupon of ${rupees(o.discount)}. Sukoon Mart pays that, so you earn the same.", color = Brand.Muted, style = type.bodySmall)
        if (o.wallet > 0) Text("The customer paid ${rupees(o.wallet)} from their wallet. Sukoon Mart pays that, so you earn the same.", color = Brand.Muted, style = type.bodySmall)
        if (o.buyerGstin.isNotBlank()) Text("GST bill for ${o.buyerName}, ${o.buyerGstin}", color = Brand.Muted, style = type.bodySmall)
    }
    if (o.refundedSubtotal > 0) Notice("Refunded to the customer: ${rupees(o.refundedSubtotal)} of items. See Earnings.", Tone.Attention, gap)
    o.complaints.orEmpty().forEach { c ->
        Issue("Customer's problem: ${problemLabel(c.kind)}", c.detail, if (c.hasPhoto) "/api/v1/vendor/problems/${c.id}/photo" else null) {
            Text(if (c.status == "open") "Sukoon Mart decides about this. Call the customer if you can solve it." else "Answer: ${c.reply}", color = Brand.Muted, style = type.bodySmall)
        }
    }
    o.returns.orEmpty().filter { it.status != "withdrawn" }.forEach { r ->
        Issue("${returnKind(r.kind)}: ${r.items}", r.detail, if (r.hasPhoto) "/api/v1/vendor/returns/${r.id}/photo" else null) {
            Text(returnLabel(r.status, r.kind), style = type.titleSmall)
            if (r.isOpen) {
                Text("${o.address.recipient}, ${o.address.oneLine}", color = Brand.Muted, style = type.bodySmall)
                val (to, label) = when { r.status == "requested" -> "approved" to "Approve"; r.status == "approved" -> "collected" to "I have collected it"; r.kind == "replace" -> "done" to "New one given"; else -> null to "" }
                if (to != null) PrimaryButton(label, { onReturn(r, to) }, Modifier.fillMaxWidth(), !busy)
                SecondaryButton("Call customer", { dial(context, o.address.phone) }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Phone)
                Text(if (r.status == "collected" && r.kind == "return") "Sukoon Mart now gives the money back." else "If this is not right, contact Sukoon Mart. Only they can decline it.", color = Brand.Muted, style = type.bodySmall)
            }
        }
    }
    next[o.status]?.let { (to, label) ->
        HorizontalDivider(color = Brand.Line)
        Row(Modifier.padding(vertical = Space.s), Arrangement.spacedBy(Space.xs), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(o.address.recipient, style = type.titleSmall); Text(o.address.oneLine, color = Brand.Muted, style = type.bodySmall) }
            RoundButton(Icons.Default.LocationOn, "Show the way") { openMap(context, o.address.lat, o.address.lng, o.address.oneLine) }
            RoundButton(Icons.Default.Call, "Call ${o.address.recipient}") { dial(context, o.address.phone) }
        }
        if (o.status != "placed") Row(horizontalArrangement = Arrangement.spacedBy(Space.xs), verticalAlignment = Alignment.CenterVertically) {
            Icon(AppIcons.Scooter, null, Modifier.size(20.dp), Brand.Muted)
            Text(o.rider?.let { "Delivery person: ${it.name}" } ?: if (o.asked > 0) "Waiting for a delivery person to accept. Asked nearby: ${o.asked}" else "You deliver this yourself", Modifier.weight(1f).padding(start = Space.xs), style = type.bodyMedium)
            if (o.rider?.own != false) TextButton(onRider, enabled = !busy) { Text(if (o.rider == null) "Give to someone" else "Change") }
            o.rider?.let { r -> RoundButton(Icons.Default.Call, "Call ${r.name}") { dial(context, r.phone) } }
        }
        if (o.needsPickup && o.handedAt == null) PrimaryButton("Enter the pickup code", { onAsk("handover") }, Modifier.fillMaxWidth().padding(top = Space.xs), !busy)
        else if (o.needsPickup) {
            Notice("Given to ${o.rider?.name.orEmpty()}. The order is on its way once they add a photo.", Tone.Good, Modifier.padding(vertical = Space.xs))
            TextButton({ onNext(to) }, Modifier.fillMaxWidth(), enabled = !busy) { Text("They have left without a photo") }
        } else PrimaryButton(label, { onNext(to) }, Modifier.fillMaxWidth().padding(top = Space.xs), !busy)
        FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            TextButton({ onAsk("cancel") }, enabled = !busy) { Text(if (o.status == "placed") "Reject" else "Cancel", color = Brand.Red) }
            if (o.status == "out_for_delivery") TextButton({ onAsk("failed") }, enabled = !busy) { Text("Could not deliver", color = Brand.Red) }
            if (o.status in listOf("placed", "accepted", "packed") && o.failedDeliveries == 0 && o.items.sumOf { it.qty } > 1) TextButton({ onAsk("remove") }, enabled = !busy) { Text("Something not available?") }
        }
    }
    if (o.hasPickupPhoto) {
        var photo by rememberSaveable { mutableStateOf(false) }
        TextButton({ photo = !photo }) { Text(if (photo) "Hide the pickup photo" else "Show the pickup photo") }
        if (photo) AsyncImage(imageUrl("/api/v1/vendor/orders/${o.id}/pickup-photo"), tr("Photo of the goods"), Modifier.fillMaxWidth().heightIn(max = 240.dp).clip(MaterialTheme.shapes.medium))
    }
    if (o.status in listOf("out_for_delivery", "delivered", "refunded")) SecondaryButton("Bill (PDF)", onBill, Modifier.fillMaxWidth().padding(top = Space.xs), enabled = !busy, icon = AppIcons.Document)
}
/** Something the customer is not happy with. */
@Composable
private fun Issue(title: String, detail: String, photo: String?, more: @Composable ColumnScope.() -> Unit) = Column(Modifier.padding(top = Space.s, bottom = Space.s).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.PeachTint).padding(Space.m), Arrangement.spacedBy(Space.s)) {
    Text(title, color = Brand.Red, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold); Text(detail, style = MaterialTheme.typography.bodyMedium)
    if (photo != null) AsyncImage(imageUrl(photo), tr("Photo from the customer"), Modifier.height(160.dp).clip(MaterialTheme.shapes.medium))
    more()
}

/** The rest of the order still goes out. Removing everything is a cancellation, so that is not offered here. */
@Composable
private fun RemoveItemsSheet(o: VendorOrder, onDismiss: () -> Unit, onRemove: (List<ItemQty>, Boolean, String) -> Unit) {
    // How many of each item, in the order of the list.
    var counts by rememberSaveable { mutableStateOf(IntArray(o.items.size)) }
    var outOfStock by rememberSaveable { mutableStateOf(true) }
    var reason by rememberSaveable { mutableStateOf("Not available") }
    val total = counts.sum(); val all = o.items.sumOf { it.qty }
    FormSheet("What is not available?", "Remove", onDismiss, { onDismiss(); onRemove(o.items.mapIndexedNotNull { n, i -> counts.getOrElse(n) { 0 }.takeIf { it > 0 }?.let { ItemQty(i.id, it) } }, outOfStock, reason.trim()) }, total > 0 && total < all && reason.isNotBlank()) {
        Text(if (o.paymentMethod == "cod") "The customer will pay less." else "The customer gets this money back.", color = Brand.Muted)
        o.items.forEachIndexed { n, i ->
            Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                NetImage(i.imageUrl, null, Modifier.size(44.dp))
                Column(Modifier.weight(1f)) { Text(i.name, style = MaterialTheme.typography.titleSmall); Text("Ordered: ${i.qty}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                CountPicker(counts.getOrElse(n) { 0 }, 0..i.qty, i.name) { new -> counts = counts.copyOf(o.items.size).also { it[n] = new } }
            }
        }
        if (total >= all) ErrorText("That is the whole order. Go back and cancel it instead.")
        Row(Modifier.fillMaxWidth().toggleable(outOfStock, role = Role.Checkbox) { outOfStock = it }.heightIn(min = 48.dp), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) { Checkbox(outOfStock, null); Text("Out of stock: set my stock to 0") }
        Field(reason, { reason = it }, "Reason (shown to the customer)", max = 200)
    }
}
