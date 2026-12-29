package com.sukoonmart.vendor

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.net.Shop
import com.sukoonmart.core.net.ShopInput
import com.sukoonmart.core.ui.*
import kotlin.math.abs

private fun entryName(type: String) = when (type) {
    "sale" -> "Sale"; "commission" -> "Commission"; "cod_cash_held" -> "Cash you collected"; "sale_reversal" -> "Sale refunded"
    "commission_reversal" -> "Commission returned"; "commission_gst" -> "GST on commission"; "commission_gst_reversal" -> "GST on commission returned"
    "tcs" -> "TCS (claim it on the GST portal)"; "tcs_reversal" -> "TCS returned"; "payout" -> "Paid to you"; "settlement" -> "You paid Sukoon Mart"; else -> type
}

@Composable
fun EarningsTab(vm: ShopVm) {
    val load by vm.dashboard.state.collectAsStateWithLifecycle()
    val ledger by vm.ledger.state.collectAsStateWithLifecycle()
    val bills by vm.commissionBills.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(Unit) { vm.dashboard.refresh(); vm.ledger.refresh(); vm.commissionBills.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Earnings", null)
        LoadContent(load, { vm.dashboard.refresh() }) { d ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Brand.Green).padding(18.dp)) {
                        Text("Your earnings", color = Color.White); Text(rupees(d.totalEarnings), color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                        Text("Sales ${rupees(d.totalSales)} − commission and its GST ${rupees(d.totalCommission)}", color = Color.White)
                    }
                }
                item {
                    Panel {
                        AmountRow("Sales today", rupees(d.todaySales)); AmountRow("Products", "${d.products}"); AmountRow("Low or out of stock", "${d.lowStock}", color = if (d.lowStock > 0) Brand.Red else Color.Unspecified)
                        HorizontalDivider(Modifier.padding(vertical = 6.dp))
                        AmountRow(when { d.balance > 0 -> "Sukoon Mart owes you"; d.balance < 0 -> "You owe Sukoon Mart"; else -> "Balance" }, rupees(abs(d.balance)), strong = true, color = if (d.balance < 0) Brand.DeepOrange else Brand.DeepGreen)
                        if (d.balance < 0) Text("This is commission, its GST and delivery fees from cash orders you collected.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (!bills.data.isNullOrEmpty()) item {
                    Panel {
                        Text("Commission bills", fontWeight = FontWeight.Bold)
                        Text("Your accountant can claim back the GST on these.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                        ErrorText(error)
                        bills.data.orEmpty().forEach { b ->
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text("${b.period} · ${if (b.kind == "credit_note") "credit note" else "bill"} · ${rupees(b.total)}", Modifier.weight(1f))
                                TextButton({ vm.commissionBill(b) { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }, enabled = !busy) { Text("PDF") }
                            }
                        }
                    }
                }
                item { Text("Statement", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold) }
                if (ledger.items.isEmpty()) item { if (ledger.error != null) ErrorText(ledger.error) else Text(if (ledger.loading) "Loading…" else "Entries appear after your first delivery.", color = Brand.Muted) }
                items(ledger.items, key = { it.id }) { e ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(entryName(e.type), fontWeight = FontWeight.SemiBold); Text(listOfNotNull(e.orderCode, e.note.ifBlank { null }, formatTime(e.createdAt)).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        Text((if (e.amount > 0) "+" else "") + rupees(e.amount), fontWeight = FontWeight.Bold, color = if (e.amount > 0) Brand.DeepGreen else Brand.Ink)
                    }
                }
                if (ledger.hasMore) item { TextButton({ vm.ledger.more() }, Modifier.fillMaxWidth()) { Text("Show older entries") } }
            }
        }
    }
}

@Composable
fun ShopTab(vm: ShopVm) {
    val load by vm.shop.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf(false) }
    val s = load.data?.vendor ?: return
    LaunchedEffect(Unit) { vm.shop.refresh(quiet = true) }
    if (editing) { ShopForm(vm, s, { editing = false }); return }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("My shop", null)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (s.status == "suspended") Panel { Text("Your shop is suspended", color = Brand.Red, fontWeight = FontWeight.Bold); Text(s.statusNote); Text("You can still finish open orders.", color = Brand.Muted) }
            ErrorText(error)
            Panel {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text(if (s.isOpen) "Open for orders" else "Closed", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); Text(if (s.isOpen) "Customers can order now" else "Customers can see your products but can't order", color = Brand.Muted) }
                    Switch(s.isOpen, { vm.setOpen(it) }, enabled = !busy)
                }
            }
            Panel {
                Text(s.storeName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(s.ownerName); Text("${s.address}, ${s.pincode}", color = Brand.Muted)
                AmountRow("Commission", "${s.effectiveCommissionBps / 100.0}%"); AmountRow("Payout UPI", s.payoutUpi.ifBlank { "Not added" })
                if (s.gstin.isNotBlank()) AmountRow("GSTIN", s.gstin); if (s.gstEnrolment.isNotBlank()) AmountRow("GST enrolment", s.gstEnrolment); if (s.fssai.isNotBlank()) AmountRow("FSSAI", s.fssai)
                TextButton({ vm.error.value = null; editing = true }) { Text("Edit shop details") }
            }
            Panel {
                Text("Delivers to", fontWeight = FontWeight.Bold)
                if (s.areas.isEmpty()) Text("No areas yet, so customers can't see your products. Ask Sukoon Mart to add your areas.", color = Brand.DeepOrange) else s.areas.forEach { Text("${it.name} (${it.pincode})") }
            }
            TextButton({ vm.logout() }) { Text("Log out", color = Brand.Red) }
        }
    }
}

@Composable
fun ShopForm(vm: ShopVm, s: Shop?, onClose: (() -> Unit)?, register: Boolean = s == null, onLogout: (() -> Unit)? = null) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var f by remember { mutableStateOf(ShopInput(s?.storeName.orEmpty(), s?.ownerName.orEmpty(), s?.address.orEmpty(), s?.pincode.orEmpty(), s?.lat, s?.lng, s?.gstin.orEmpty(), s?.fssai.orEmpty(), s?.payoutUpi.orEmpty(), s?.gstEnrolment.orEmpty())) }
    if (onClose != null) BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(if (register) "Register your shop" else "Edit shop", onClose) { if (onLogout != null) TextButton(onLogout) { Text("Log out") } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (register) Text("Fill this in once. We will check it and approve your shop.", color = Brand.Muted)
            Field(f.storeName, { f = f.copy(storeName = it) }, "Shop name", max = 80)
            Field(f.ownerName, { f = f.copy(ownerName = it) }, "Owner's name", max = 80)
            UseLocationButton(Modifier.fillMaxWidth(), { vm.error.value = it }) { p -> f = f.copy(address = f.address.ifBlank { listOf(p.line, p.city).filter(String::isNotBlank).joinToString(", ") }, pincode = p.pincode.ifBlank { f.pincode }, lat = p.lat, lng = p.lng) }
            Field(f.address, { f = f.copy(address = it) }, "Shop address", singleLine = false)
            Field(f.pincode, { f = f.copy(pincode = it) }, "Pincode", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
            Field(f.payoutUpi, { f = f.copy(payoutUpi = it.trim()) }, "Your UPI ID for payouts (optional)", keyboard = KeyboardType.Email, max = 80)
            // Checked by the admin before approval, so they are fixed afterwards.
            if (s?.status == "approved" || s?.status == "suspended") Text("GST number: ${f.gstin.ifBlank { f.gstEnrolment.ifBlank { "not added" } }}. Contact Sukoon Mart to change it.", color = Brand.Muted)
            else {
                Field(f.gstin, { f = f.copy(gstin = it) }, "GSTIN, if registered", capitals = true, max = 15, help = "15 letters and digits from your GST certificate")
                if (f.gstin.isBlank()) Field(f.gstEnrolment, { f = f.copy(gstEnrolment = it) }, "GST enrolment number, if not registered", capitals = true, max = 20, help = "Free on the GST portal with your PAN. You need this or a GSTIN to sell.")
            }
            Field(f.fssai, { f = f.copy(fssai = it) }, "FSSAI licence no. (optional)", keyboard = KeyboardType.Number, max = 14, digitsOnly = true)
        }
        Column(Modifier.navigationBarsPadding().padding(16.dp)) {
            ErrorText(error)
            PrimaryButton(if (register) "Send for approval" else "Save", { vm.saveShop(register, f) { onClose?.invoke() } }, Modifier.fillMaxWidth(), f.storeName.isNotBlank() && f.ownerName.isNotBlank() && f.address.isNotBlank() && f.pincode.length == 6, busy)
        }
    }
}
