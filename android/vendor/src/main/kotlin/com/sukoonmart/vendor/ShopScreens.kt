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
import com.sukoonmart.core.net.BankInput
import com.sukoonmart.core.net.RangeInfo
import com.sukoonmart.core.net.Shop
import com.sukoonmart.core.net.ShopInput
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import kotlin.math.abs

private fun entryName(type: String) = when (type) {
    "sale" -> "Sale"; "commission" -> "Commission"; "cod_cash_held" -> "Cash you collected"; "sale_reversal" -> "Sale refunded"
    "commission_reversal" -> "Commission returned"; "commission_gst" -> "GST on commission"; "commission_gst_reversal" -> "GST on commission returned"
    "tcs" -> "TCS (claim it on the GST portal)"; "tcs_reversal" -> "TCS returned"; "payout" -> "Paid to you"; "settlement" -> "You paid Sukoon Mart"
    "range_fee" -> "Long-distance charge"; "range_fee_gst" -> "GST on long-distance charge"; else -> type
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
                        if (d.balance < 0) Text("This is commission, its GST, delivery fees from cash orders you collected and any long-distance charge.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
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
    var riding by remember { mutableStateOf(false) }
    if (riding) { RidersScreen(vm, vm.shop.state.collectAsStateWithLifecycle().value.data?.vendor?.status == "approved") { riding = false }; return }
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
                    Column(Modifier.weight(1f)) { Text(if (s.openNow && s.isOpen) "Open for orders" else "Closed", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(if (!s.isOpen) "Customers can see your products but can't order" else if (s.openNow) "Customers can order now" else "Opens by itself at ${clockLabel(s.openTime.orEmpty())}", color = Brand.Muted) }
                    Switch(s.isOpen, { vm.setOpen(it) }, enabled = !busy)
                }
            }
            HoursPanel(vm, s, busy)
            Panel {
                Text(s.storeName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(s.ownerName); Text("${s.address}, ${s.pincode}", color = Brand.Muted)
                AmountRow("Commission", "${s.effectiveCommissionBps / 100.0}%"); AmountRow("Payout UPI", s.payoutUpi.ifBlank { "Not added" }); AmountRow("Bank account", if (s.bankAccount.isBlank()) "Not added" else "•••• ${s.bankAccount.takeLast(4)}, ${s.bankIfsc}")
                if (s.gstin.isNotBlank()) AmountRow("GSTIN", s.gstin); if (s.gstEnrolment.isNotBlank()) AmountRow("GST enrolment", s.gstEnrolment); if (s.fssai.isNotBlank()) AmountRow("FSSAI", s.fssai)
                TextButton({ vm.error.value = null; editing = true }) { Text("Edit shop details") }
            }
            Panel {
                Text("Delivery people", fontWeight = FontWeight.Bold)
                Text("People who deliver for your shop. Give them an order, and they see it in their app.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                TextButton({ vm.error.value = null; riding = true }) { Text("Manage delivery people") }
            }
            DistancePanel(vm, s, busy) { vm.error.value = null; editing = true }
            LanguageButton()
            TextButton({ vm.logout() }) { Text("Log out", color = Brand.Red) }
            if (!s.isPlatformStore) DeleteAccountButton(shop = true)
            LegalLinks()
        }
    }
}

/** With hours, the shop opens and closes by itself every day. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HoursPanel(vm: ShopVm, s: Shop, busy: Boolean) {
    var opens by remember(s.openTime) { mutableStateOf(s.openTime ?: "09:00") }
    var closes by remember(s.closeTime) { mutableStateOf(s.closeTime ?: "21:00") }
    var on by remember(s.openTime) { mutableStateOf(s.openTime != null) }
    var picking by remember { mutableStateOf<String?>(null) }
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text("Open and close by itself", fontWeight = FontWeight.Bold); Text("Every day at the times you choose. The switch above still closes the shop at any time.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
            Switch(on, { on = it; if (!it && s.openTime != null) vm.setHours(null, null) }, enabled = !busy)
        }
        if (on) {
            Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp)) {
                OutlinedButton({ picking = "opens" }, Modifier.weight(1f)) { Text("Opens ${clockLabel(opens)}") }
                OutlinedButton({ picking = "closes" }, Modifier.weight(1f)) { Text("Closes ${clockLabel(closes)}") }
            }
            if (opens == closes) ErrorText("Opening and closing time cannot be the same")
            else if (opens != s.openTime || closes != s.closeTime) Button({ vm.setHours(opens, closes) }, enabled = !busy) { Text("Save times") }
        }
    }
    picking?.let { which ->
        val (hour, minute) = (if (which == "opens") opens else closes).split(":").map(String::toInt)
        val time = rememberTimePickerState(hour, minute, is24Hour = false)
        AlertDialog({ picking = null }, { TextButton({ val t = "%02d:%02d".format(java.util.Locale.ROOT, time.hour, time.minute); if (which == "opens") opens = t else closes = t; picking = null }) { Text("OK") } },
            dismissButton = { TextButton({ picking = null }) { Text("Go back") } }, title = { Text(if (which == "opens") "When do you open?" else "When do you close?") }, text = { Column(Modifier.verticalScroll(rememberScrollState())) { TimePicker(time) } })
    }
}

/** How far the shop delivers, and asking for more than every shop gets. */
@Composable
private fun DistancePanel(vm: ShopVm, s: Shop, busy: Boolean, onEdit: () -> Unit) {
    var applying by remember { mutableStateOf(false) }
    var stopping by remember { mutableStateOf<RangeInfo?>(null) }
    val active = s.range.active
    val request = s.range.request
    Panel {
        Text("Delivery distance", fontWeight = FontWeight.Bold)
        if (s.isPlatformStore) Text("Sukoon Mart decides in Settings how far its own store delivers.")
        else if (s.lat == null) {
            Text("Add your shop's location. Until then your distance of ${s.reachKm} km is measured from the middle of ${s.pincode}.", color = Brand.DeepOrange)
            TextButton(onEdit) { Text("Add location") }
        } else {
            var km by remember(s.reachKm) { mutableIntStateOf(s.reachKm) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Up to $km km from your shop", Modifier.weight(1f))
                TextButton({ km-- }, enabled = km > 1 && !busy) { Text("−") }
                TextButton({ km++ }, enabled = km < s.limitKm && !busy) { Text("+") }
            }
            if (km != s.reachKm) Button({ vm.setDistance(km) }, enabled = !busy) { Text("Save $km km") }
            if (active != null) {
                Text(if (active.monthlyFee == 0) "You may deliver up to ${active.km} km, free of charge." else "You may deliver up to ${active.km} km for ${monthly(active)}." + (active.nextChargeOn?.let { " Next charge: ${dayName(it)}." } ?: ""), color = Brand.Muted)
                TextButton({ stopping = active }, enabled = !busy) { Text("Stop long distance", color = Brand.Red) }
            }
            when (request?.status) {
                "pending" -> { Text("You asked for ${request.km} km. Sukoon Mart will check it.", color = Brand.DeepOrange); TextButton({ vm.stopRange(request) }, enabled = !busy) { Text("Cancel request") } }
                "offered" -> {
                    Text("Approved: up to ${request.km} km for ${monthly(request)}", fontWeight = FontWeight.Bold, color = Brand.DeepGreen)
                    Text("The first month is taken from your balance today, then every month until you stop. A month that has started is not returned.", style = MaterialTheme.typography.bodySmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Button({ vm.acceptRange(request) }, enabled = !busy) { Text("Agree and start") }; TextButton({ vm.stopRange(request) }, enabled = !busy) { Text("No, thanks") } }
                }
                else -> {
                    if (request != null) Text("Your request for ${request.km} km was not approved: ${request.note}", color = Brand.Red)
                    if (s.status == "approved") { Text("Every shop can deliver up to ${s.freeKm} km. To go further, apply here. Sukoon Mart decides the monthly charge.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); OutlinedButton({ applying = true }, enabled = !busy) { Text("Apply for a longer distance") } }
                }
            }
        }
        HorizontalDivider(Modifier.padding(vertical = 6.dp))
        if (s.areas.isEmpty()) Text("No delivery area is within your distance yet, so customers can't see your products.", color = Brand.DeepOrange)
        else { Text("Areas you reach", style = MaterialTheme.typography.bodySmall, color = Brand.Muted); s.areas.forEach { Text("${it.name} (${it.pincode})") } }
    }
    if (applying) {
        var km by remember { mutableStateOf("") }
        var reason by remember { mutableStateOf("") }
        val n = km.toIntOrNull() ?: 0
        AlertDialog({ applying = false }, { TextButton({ applying = false; vm.applyRange(n, reason.trim()) }, enabled = n > s.freeKm) { Text("Apply") } },
            dismissButton = { TextButton({ applying = false }) { Text("Go back") } }, title = { Text("Deliver further") }, text = {
                Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                    Text("Sukoon Mart will tell you the monthly charge. Nothing is taken until you agree.")
                    Field(km, { km = it }, "Distance in km", keyboard = KeyboardType.Number, max = 3, digitsOnly = true, help = "More than ${s.freeKm} km, measured in a straight line")
                    Field(reason, { reason = it }, "Why? (optional)", max = 300, singleLine = false)
                }
            })
    }
    stopping?.let { r ->
        AlertDialog({ stopping = null }, { TextButton({ stopping = null; vm.stopRange(r) }) { Text("Stop", color = Brand.Red) } }, dismissButton = { TextButton({ stopping = null }) { Text("Go back") } },
            title = { Text("Stop long distance?") }, text = { Text("You will deliver up to ${s.freeKm} km again from now." + if (r.monthlyFee > 0) " There are no more charges, but the current month is not returned." else "") })
    }
}
private fun monthly(r: RangeInfo) = "${rupees(r.monthlyFee)} a month" + if (r.monthlyGst > 0) " + ${rupees(r.monthlyGst)} GST" else ""
private fun dayName(iso: String) = java.time.LocalDate.parse(iso).format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.ENGLISH))

@Composable
fun ShopForm(vm: ShopVm, s: Shop?, onClose: (() -> Unit)?, register: Boolean = s == null, onLogout: (() -> Unit)? = null) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var f by remember { mutableStateOf(ShopInput(s?.storeName.orEmpty(), s?.ownerName.orEmpty(), s?.address.orEmpty(), s?.pincode.orEmpty(), s?.lat, s?.lng, s?.gstin.orEmpty(), s?.fssai.orEmpty(), s?.payoutUpi.orEmpty(), s?.gstEnrolment.orEmpty(), BankInput(s?.bankHolder.orEmpty(), s?.bankAccount.orEmpty(), s?.bankIfsc.orEmpty()))) }
    if (onClose != null) BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(if (register) "Register your shop" else "Edit shop", onClose) { if (onLogout != null) TextButton(onLogout) { Text("Log out") } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (register) Text("Fill this in once. We will check it and approve your shop.", color = Brand.Muted)
            Field(f.storeName, { f = f.copy(storeName = it) }, "Shop name", max = 80)
            Field(f.ownerName, { f = f.copy(ownerName = it) }, "Owner's name", max = 80)
            UseLocationButton(Modifier.fillMaxWidth(), { vm.error.value = it }) { p -> f = f.copy(address = f.address.ifBlank { listOf(p.line, p.city).filter(String::isNotBlank).joinToString(", ") }, pincode = p.pincode.ifBlank { f.pincode }, lat = p.lat, lng = p.lng) }
            Text(if (f.lat == null) "Press this while you are at the shop. Your delivery distance is measured from here." else "Location saved. Press again at the shop if it has moved.", color = if (f.lat == null) Brand.DeepOrange else Brand.Muted, style = MaterialTheme.typography.bodySmall)
            Field(f.address, { f = f.copy(address = it) }, "Shop address", singleLine = false)
            Field(f.pincode, { f = f.copy(pincode = it) }, "Pincode", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
            Field(f.payoutUpi, { f = f.copy(payoutUpi = it.trim()) }, "Your UPI ID for payouts (optional)", keyboard = KeyboardType.Email, max = 80)
            Text("Bank account for payouts (optional)", fontWeight = FontWeight.SemiBold)
            Field(f.bank.holder, { f = f.copy(bank = f.bank.copy(holder = it)) }, "Name on the account", max = 80)
            Field(f.bank.account, { f = f.copy(bank = f.bank.copy(account = it)) }, "Account number", keyboard = KeyboardType.Number, max = 18, digitsOnly = true)
            Field(f.bank.ifsc, { f = f.copy(bank = f.bank.copy(ifsc = it)) }, "IFSC code", capitals = true, max = 11, help = "11 letters and digits, on your cheque book or in your bank's app")
            if (!f.bank.empty && !f.bank.complete) Text("Fill in all three, or leave all three empty.", color = Brand.DeepOrange, style = MaterialTheme.typography.bodySmall)
            // Checked by the admin before approval, so they are fixed afterwards.
            if (s?.status == "approved" || s?.status == "suspended") Text("GST number: ${f.gstin.ifBlank { f.gstEnrolment.ifBlank { "not added" } }}. Contact Sukoon Mart to change it.", color = Brand.Muted)
            else {
                Field(f.gstin, { f = f.copy(gstin = it) }, "GSTIN, if registered", capitals = true, max = 15, help = "15 letters and digits from your GST certificate")
                if (f.gstin.isBlank()) Field(f.gstEnrolment, { f = f.copy(gstEnrolment = it) }, "GST enrolment number, if not registered", capitals = true, max = 20, help = "Free on the GST portal with your PAN. You need this or a GSTIN to sell.")
            }
            Field(f.fssai, { f = f.copy(fssai = it) }, "FSSAI number", keyboard = KeyboardType.Number, max = 14, digitsOnly = true, help = "14 digits. You need it to sell food, and customers see it. Leave empty if you sell no food.")
            if (onLogout != null) DeleteAccountButton() // someone who decides not to open a shop
        }
        Column(Modifier.navigationBarsPadding().padding(16.dp)) {
            ErrorText(error)
            PrimaryButton(if (register) "Send for approval" else "Save", { vm.saveShop(register, f) { onClose?.invoke() } }, Modifier.fillMaxWidth(), f.storeName.isNotBlank() && f.ownerName.isNotBlank() && f.address.isNotBlank() && f.pincode.length == 6 && (f.fssai.isEmpty() || f.fssai.length == 14 || f.fssai == s?.fssai) && (f.bank.empty || f.bank.complete), busy)
        }
    }
}
