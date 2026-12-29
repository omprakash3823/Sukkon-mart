package com.sukoonmart.vendor

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.net.VendorOrder
import com.sukoonmart.core.ui.*

private val tabs = listOf("new" to "New", "active" to "In progress", "done" to "Past")
private val next = mapOf("placed" to ("accepted" to "Accept order"), "accepted" to ("packed" to "Mark packed"), "packed" to ("out_for_delivery" to "Send for delivery"), "out_for_delivery" to ("delivered" to "Mark delivered"))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrdersTab(vm: ShopVm) {
    val s by vm.orders.state.collectAsStateWithLifecycle()
    val tab by vm.tab.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var cancelling by remember { mutableStateOf<VendorOrder?>(null) }
    var delivering by remember { mutableStateOf<VendorOrder?>(null) }
    cancelling?.let { o -> ConfirmDialog(if (o.status == "placed") "Reject ${o.code}?" else "Cancel ${o.code}?", "The items go back into your stock and the customer is told why.", "Confirm", { cancelling = null }, "Reason") { vm.cancel(o, it) } }
    delivering?.let { o -> ConfirmDialog("Order delivered?", if (o.collectCash > 0) "Make sure you have collected ${rupees(o.collectCash)} in cash." else "This order is already paid by UPI.", "Yes, delivered", { delivering = null }) { vm.advance(o, "delivered") } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Orders", null)
        PrimaryTabRow(tabs.indexOfFirst { it.first == tab }) { tabs.forEach { (key, label) -> Tab(key == tab, { vm.openTab(key) }, text = { Text(label) }) } }
        if (error != null) Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        when {
            s.items.isEmpty() && s.loading -> Loading()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again") { vm.orders.refresh() }
            s.items.isEmpty() -> Message(when (tab) { "new" -> "No new orders"; "active" -> "Nothing in progress"; else -> "No past orders" }, if (tab == "new") "Keep the app open. New orders appear here by themselves." else "")
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(s.items, key = { it.id }) { o -> OrderCard(o, busy, { cancelling = o }, { vm.bill(o) { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }) { to -> if (to == "delivered") delivering = o else vm.advance(o, to) } }
                if (s.hasMore) item { TextButton({ vm.orders.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text("Show older orders") } }
            }
        }
    }
}

@Composable
private fun OrderCard(o: VendorOrder, busy: Boolean, onCancel: () -> Unit, onBill: () -> Unit, onNext: (String) -> Unit) = Panel {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Column { Text(o.code, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); Text(formatTime(o.createdAt), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
        StatusPill(o.status)
    }
    Spacer(Modifier.height(8.dp))
    o.items.forEach { AmountRow("${it.qty} × ${it.name} (${it.unit})", rupees(it.lineTotal)) }
    HorizontalDivider(Modifier.padding(vertical = 8.dp))
    AmountRow("Your items", rupees(o.subtotal))
    if (o.commission > 0) AmountRow("Commission (${o.commissionBps / 100.0}%)", "-" + rupees(o.commission))
    AmountRow("You earn", rupees(o.vendorEarning), strong = true, color = Brand.DeepGreen)
    if (o.collectCash > 0 && o.status !in listOf("cancelled", "delivered", "refunded")) StatusPill("placed", "Collect ${rupees(o.collectCash)} cash")
    else if (o.paymentMethod == "upi") StatusPill("delivered", "Paid by UPI")
    if (o.note.isNotBlank()) Text("Note: ${o.note}", Modifier.padding(top = 6.dp), color = Brand.DeepOrange)
    if (o.cancelReason.isNotBlank()) Text("Reason: ${o.cancelReason}", Modifier.padding(top = 6.dp), color = Brand.Red)
    if (o.status in listOf("out_for_delivery", "delivered", "refunded")) TextButton(onBill, enabled = !busy) { Text("Bill (PDF)") }
    next[o.status]?.let { (to, label) ->
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(o.address.recipient, fontWeight = FontWeight.SemiBold); Text(o.address.oneLine, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
            IconButton({ context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${o.address.phone}".toUri())) }) { Icon(Icons.Default.Call, "Call ${o.address.recipient}", tint = Brand.Green) }
        }
        Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            TextButton(onCancel, enabled = !busy) { Text(if (o.status == "placed") "Reject" else "Cancel", color = Brand.Red) }
            PrimaryButton(label, { onNext(to) }, Modifier.weight(1f), !busy)
        }
    }
}
