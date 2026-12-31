package com.sukoonmart.vendor

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.net.AppJson
import com.sukoonmart.core.net.BankInput
import com.sukoonmart.core.net.RangeInfo
import com.sukoonmart.core.net.Shop
import com.sukoonmart.core.net.ShopInput
import com.sukoonmart.core.sukoon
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
        LoadContent(load, { vm.dashboard.refresh() }, waiting = { SkeletonList() }) { d ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
                item {
                    val owes = d.balance < 0
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(if (owes) Brand.DeepOrange else Brand.Green).padding(20.dp), Arrangement.spacedBy(Space.xs)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalAlignment = Alignment.CenterVertically) { Icon(AppIcons.Wallet, null, tint = Color.White); Text(when { d.balance > 0 -> "Sukoon Mart owes you"; owes -> "You owe Sukoon Mart"; else -> "Balance" }, color = Color.White, style = MaterialTheme.typography.titleSmall) }
                        Text(rupees(abs(d.balance)), color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                        if (owes) Text("This is commission, its GST, delivery fees from cash orders you collected and any long-distance charge.", color = Color.White, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                item {
                    Panel {
                        AmountRow("Sales today", rupees(d.todaySales), strong = true); AmountRow("Last 7 days", rupees(d.weekSales)); AmountRow("Last 30 days", rupees(d.monthSales)); AmountRow("Orders delivered in 30 days", "${d.monthOrders}")
                        HorizontalDivider(Modifier.padding(vertical = Space.s), color = Brand.Line)
                        AmountRow("Products", "${d.products}"); AmountRow("Low or out of stock", "${d.lowStock}", color = if (d.lowStock > 0) Brand.Red else Color.Unspecified)
                        HorizontalDivider(Modifier.padding(vertical = Space.s), color = Brand.Line)
                        AmountRow("Total sales", rupees(d.totalSales)); AmountRow("Commission and its GST", "-" + rupees(d.totalCommission)); AmountRow("Your earnings", rupees(d.totalEarnings), strong = true, color = Brand.DeepGreen)
                    }
                }
                if (!bills.data.isNullOrEmpty()) item {
                    Section(AppIcons.Document, "Commission bills", body = "Your accountant can claim back the GST on these.") {
                        ErrorText(error)
                        bills.data.orEmpty().forEach { b ->
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Text("${b.period} · ${if (b.kind == "credit_note") "credit note" else "bill"} · ${rupees(b.total)}", Modifier.weight(1f))
                                TextButton({ vm.commissionBill(b) { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }, enabled = !busy) { Text("PDF") }
                            }
                        }
                    }
                }
                item { SectionHeader("Statement") }
                if (ledger.items.isEmpty()) item { if (ledger.error != null) ErrorText(ledger.error) else Text(if (ledger.loading) "Loading…" else "Entries appear after your first delivery.", color = Brand.Muted) }
                items(ledger.items, key = { it.id }) { e ->
                    Panel { Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(entryName(e.type), style = MaterialTheme.typography.titleSmall); Text(listOfNotNull(e.orderCode, e.note.ifBlank { null }, formatTime(e.createdAt)).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        Text((if (e.amount > 0) "+" else "") + rupees(e.amount), fontWeight = FontWeight.Bold, color = if (e.amount > 0) Brand.DeepGreen else Brand.Ink)
                    } }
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
    /** What is open instead of this page: "riders", "edit", "distance" or "". */
    var page by rememberSaveable { mutableStateOf("") }
    val go = { to: String -> vm.error.value = null; page = to }
    val session = LocalContext.current.sukoon.session
    val s = load.data?.vendor ?: return
    LaunchedEffect(Unit) { vm.shop.refresh(quiet = true) }
    when (page) {
        "riders" -> { RidersScreen(vm, s.status == "approved") { page = "" }; return }
        "edit" -> { ShopForm(vm, s, { page = "" }); return }
        "distance" -> { DistanceScreen(vm, s, busy, error, { go("edit") }) { go("") }; return }
    }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("My shop", null)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(Space.m), verticalArrangement = Arrangement.spacedBy(Space.l)) {
            if (s.status == "suspended") Panel { Text("Your shop is suspended", color = Brand.Red, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); Text(s.statusNote); Text("You can still finish open orders.", color = Brand.Muted) }
            ErrorText(error)
            Panel {
                val open = s.openNow && s.isOpen
                Text(s.storeName, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Row(Modifier.padding(top = Space.s).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(if (open) Tone.Good.tint else Tone.Attention.tint).toggleable(s.isOpen, !busy, Role.Switch) { vm.setOpen(it) }.padding(Space.m), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(if (open) "Open for orders" else "Closed", color = if (open) Tone.Good.ink else Tone.Attention.ink, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(if (!s.isOpen) "Customers can see your products but can't order" else if (s.openNow) "Customers can order now" else "Opens by itself at ${clockLabel(s.openTime.orEmpty())}", style = MaterialTheme.typography.bodyMedium)
                    }
                    Switch(s.isOpen, null, enabled = !busy)
                }
            }
            if (!s.isPlatformStore && s.lat == null) Notice("Add your shop's location. Until then your distance of ${s.reachKm} km is measured from the middle of ${s.pincode}.", Tone.Attention)
            if (s.areas.isEmpty()) Notice("No delivery area is within your distance yet, so customers can't see your products.", Tone.Attention)
            HoursPanel(vm, s, busy)
            SettingsGroup("Delivery") {
                val offer = s.range.request?.takeIf { it.status == "offered" }
                SettingsRow(Icons.Outlined.LocationOn, "Delivery distance", body = if (offer != null) "Approved: up to ${offer.km} km for ${monthly(offer)}" else "Up to ${s.reachKm} km from your shop") { go("distance") }
                SettingsRow(AppIcons.Scooter, "Delivery people", body = "People who deliver for your shop. Give them an order, and they see it in their app.") { go("riders") }
            }
            SettingsGroup("Shop details") {
                SettingsRow(AppIcons.Shop, "Name and address", body = "${s.ownerName}, ${s.address}, ${s.pincode}") { go("edit") }
                SettingsRow(AppIcons.Wallet, "Payout UPI", body = s.payoutUpi.ifBlank { "Not added" }) { go("edit") }
                SettingsRow(AppIcons.Bank, "Bank account", body = if (s.bankAccount.isBlank()) "Not added" else "•••• ${s.bankAccount.takeLast(4)}, ${s.bankIfsc}") { go("edit") }
                if (s.gstin.isNotBlank()) SettingsRow(AppIcons.Document, "GSTIN", body = s.gstin); if (s.gstEnrolment.isNotBlank()) SettingsRow(AppIcons.Document, "GST enrolment", body = s.gstEnrolment)
                SettingsRow(AppIcons.Document, "FSSAI", body = s.fssai.ifBlank { "Not added" }) { go("edit") }
                SettingsRow(AppIcons.Tag, "Commission", end = { Text("${s.effectiveCommissionBps / 100.0}%", fontWeight = FontWeight.Bold) })
            }
            SettingsGroup("Settings") { SettingsRow(AppIcons.Language, if (Lang.hindi) "Use in English" else "हिंदी में देखें") { session.setHindi(!Lang.hindi) } }
            SettingsGroup("Legal") { LegalLinks(Modifier.padding(horizontal = Space.s, vertical = Space.xs)) }
            Column {
                SecondaryButton("Log out", { vm.logout() }, Modifier.fillMaxWidth(), icon = AppIcons.Logout, danger = true)
                if (!s.isPlatformStore) Box(Modifier.fillMaxWidth(), Alignment.Center) { DeleteAccountButton(shop = true) }
            }
        }
    }
}

@Composable
private fun DistanceScreen(vm: ShopVm, s: Shop, busy: Boolean, error: String?, onEdit: () -> Unit, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Delivery distance", onClose)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(Space.m), Arrangement.spacedBy(Space.m)) { ErrorText(error); DistancePanel(vm, s, busy, onEdit) }
    }
}

/** With hours, the shop opens and closes by itself every day. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HoursPanel(vm: ShopVm, s: Shop, busy: Boolean) {
    var opens by rememberSaveable(s.openTime) { mutableStateOf(s.openTime ?: "09:00") }
    var closes by rememberSaveable(s.closeTime) { mutableStateOf(s.closeTime ?: "21:00") }
    var on by rememberSaveable(s.openTime) { mutableStateOf(s.openTime != null) }
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text("Open and close by itself", style = MaterialTheme.typography.titleSmall); Text("Every day at the times you choose. The switch above still closes the shop at any time.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
            Switch(on, { on = it; if (!it && s.openTime != null) vm.setHours(null, null) }, enabled = !busy)
        }
        if (on) {
            Row(Modifier.padding(top = 8.dp), Arrangement.spacedBy(8.dp)) {
                SecondaryButton("Opens ${clockLabel(opens)}", { picking = "opens" }, Modifier.weight(1f))
                SecondaryButton("Closes ${clockLabel(closes)}", { picking = "closes" }, Modifier.weight(1f))
            }
            if (opens == closes) ErrorText("Opening and closing time cannot be the same")
            else if (opens != s.openTime || closes != s.closeTime) PrimaryButton("Save times", { vm.setHours(opens, closes) }, Modifier.fillMaxWidth().padding(top = Space.s), busy = busy)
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
    var applying by rememberSaveable { mutableStateOf(false) }
    var stopping by remember { mutableStateOf<RangeInfo?>(null) }
    val active = s.range.active
    val request = s.range.request
    Panel {
        if (s.isPlatformStore) Text("Sukoon Mart decides in Settings how far its own store delivers.")
        else if (s.lat == null) {
            Notice("Add your shop's location. Until then your distance of ${s.reachKm} km is measured from the middle of ${s.pincode}.", Tone.Attention)
            PrimaryButton("Add location", onEdit, Modifier.fillMaxWidth().padding(top = Space.m))
        } else {
            var km by rememberSaveable(s.reachKm) { mutableIntStateOf(s.reachKm) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Up to $km km from your shop", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                CountPicker(km, 1..s.limitKm, "km", !busy) { km = it }
            }
            if (km != s.reachKm) PrimaryButton("Save $km km", { vm.setDistance(km) }, Modifier.fillMaxWidth().padding(vertical = Space.s), busy = busy)
            if (active != null) {
                Text(if (active.monthlyFee == 0) "You may deliver up to ${active.km} km, free of charge." else "You may deliver up to ${active.km} km for ${monthly(active)}." + (active.nextChargeOn?.let { " Next charge: ${dayName(it)}." } ?: ""), color = Brand.Muted)
                TextButton({ stopping = active }, enabled = !busy) { Text("Stop long distance", color = Brand.Red) }
            }
            when (request?.status) {
                "pending" -> { Text("You asked for ${request.km} km. Sukoon Mart will check it.", color = Brand.DeepOrange); TextButton({ vm.stopRange(request) }, enabled = !busy) { Text("Cancel request") } }
                "offered" -> {
                    Text("Approved: up to ${request.km} km for ${monthly(request)}", fontWeight = FontWeight.Bold, color = Brand.DeepGreen)
                    Text("The first month is taken from your balance today, then every month until you stop. A month that has started is not returned.", style = MaterialTheme.typography.bodySmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { PrimaryButton("Agree and start", { vm.acceptRange(request) }, enabled = !busy); TextButton({ vm.stopRange(request) }, enabled = !busy) { Text("No, thanks") } }
                }
                else -> {
                    if (request != null) Text("Your request for ${request.km} km was not approved: ${request.note}", color = Brand.Red)
                    if (s.status == "approved") { Text("Every shop can deliver up to ${s.freeKm} km. To go further, apply here. Sukoon Mart decides the monthly charge.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); SecondaryButton("Apply for a longer distance", { applying = true }, Modifier.fillMaxWidth().padding(top = Space.s), enabled = !busy) }
                }
            }
        }
        HorizontalDivider(Modifier.padding(vertical = 6.dp))
        if (s.areas.isEmpty()) Text("No delivery area is within your distance yet, so customers can't see your products.", color = Brand.DeepOrange)
        else { Text("Areas you reach", style = MaterialTheme.typography.bodySmall, color = Brand.Muted); s.areas.forEach { Text("${it.name} (${it.pincode})") } }
    }
    if (applying) {
        var km by rememberSaveable { mutableStateOf("") }
        var reason by rememberSaveable { mutableStateOf("") }
        val n = km.toIntOrNull() ?: 0
        FormSheet("Deliver further", "Apply", { applying = false }, { applying = false; vm.applyRange(n, reason.trim()) }, n > s.freeKm) {
            Text("Sukoon Mart will tell you the monthly charge. Nothing is taken until you agree.", color = Brand.Muted)
            Field(km, { km = it }, "Distance in km", keyboard = KeyboardType.Number, max = 3, digitsOnly = true, help = "More than ${s.freeKm} km, measured in a straight line")
            Field(reason, { reason = it }, "Why? (optional)", max = 300, singleLine = false)
        }
    }
    stopping?.let { r ->
        AlertDialog({ stopping = null }, { TextButton({ stopping = null; vm.stopRange(r) }) { Text("Stop", color = Brand.Red) } }, dismissButton = { TextButton({ stopping = null }) { Text("Go back") } },
            title = { Text("Stop long distance?") }, text = { Text("You will deliver up to ${s.freeKm} km again from now." + if (r.monthlyFee > 0) " There are no more charges, but the current month is not returned." else "") })
    }
}
private fun monthly(r: RangeInfo) = "${rupees(r.monthlyFee)} a month" + if (r.monthlyGst > 0) " + ${rupees(r.monthlyGst)} GST" else ""
private fun dayName(iso: String) = java.time.LocalDate.parse(iso).format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.ENGLISH))

private val formSaver = Saver<ShopInput, String>({ AppJson.encodeToString(ShopInput.serializer(), it) }, { AppJson.decodeFromString(ShopInput.serializer(), it) })

@Composable
fun ShopForm(vm: ShopVm, s: Shop?, onClose: (() -> Unit)?, register: Boolean = s == null, onLogout: (() -> Unit)? = null) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var f by rememberSaveable(stateSaver = formSaver) { mutableStateOf(ShopInput(s?.storeName.orEmpty(), s?.ownerName.orEmpty(), s?.address.orEmpty(), s?.pincode.orEmpty(), s?.lat, s?.lng, s?.gstin.orEmpty(), s?.fssai.orEmpty(), s?.payoutUpi.orEmpty(), s?.gstEnrolment.orEmpty(), BankInput(s?.bankHolder.orEmpty(), s?.bankAccount.orEmpty(), s?.bankIfsc.orEmpty()))) }
    if (onClose != null) BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().background(Brand.Canvas).imePadding()) {
        BackBar(if (register) "Register your shop" else "Edit shop", onClose) { if (onLogout != null) TextButton(onLogout) { Text("Log out") } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
            if (register) Text("Fill this in once. We will check it and approve your shop.", color = Brand.Muted)
            Section(AppIcons.Shop, "Name and address") {
                Field(f.storeName, { f = f.copy(storeName = it) }, "Shop name", max = 80)
                Field(f.ownerName, { f = f.copy(ownerName = it) }, "Owner's name", max = 80)
                UseLocationButton(Modifier.fillMaxWidth(), { vm.error.value = it }) { p -> f = f.copy(address = f.address.ifBlank { listOf(p.line, p.city).filter(String::isNotBlank).joinToString(", ") }, pincode = p.pincode.ifBlank { f.pincode }, lat = p.lat, lng = p.lng) }
                Text(if (f.lat == null) "Press this while you are at the shop. Your delivery distance is measured from here." else "Location saved. Press again at the shop if it has moved.", color = if (f.lat == null) Brand.DeepOrange else Brand.Muted, style = MaterialTheme.typography.bodySmall)
                Field(f.address, { f = f.copy(address = it) }, "Shop address", singleLine = false)
                Field(f.pincode, { f = f.copy(pincode = it) }, "Pincode", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
            }
            Section(AppIcons.Bank, "Money from Sukoon Mart") {
                Field(f.payoutUpi, { f = f.copy(payoutUpi = it.trim()) }, "Your UPI ID for payouts (optional)", keyboard = KeyboardType.Email, max = 80)
                Text("Bank account for payouts (optional)", Modifier.padding(top = Space.s), style = MaterialTheme.typography.titleSmall)
                Field(f.bank.holder, { f = f.copy(bank = f.bank.copy(holder = it)) }, "Name on the account", max = 80)
                Field(f.bank.account, { f = f.copy(bank = f.bank.copy(account = it)) }, "Account number", keyboard = KeyboardType.Number, max = 18, digitsOnly = true)
                Field(f.bank.ifsc, { f = f.copy(bank = f.bank.copy(ifsc = it)) }, "IFSC code", capitals = true, max = 11, help = "11 letters and digits, on your cheque book or in your bank's app")
                if (!f.bank.empty && !f.bank.complete) Text("Fill in all three, or leave all three empty.", color = Brand.DeepOrange, style = MaterialTheme.typography.bodySmall)
            }
            Section(AppIcons.Document, "GST and FSSAI") {
                // Checked by the admin before approval, so they are fixed afterwards.
                if (s?.status == "approved" || s?.status == "suspended") Text("GST number: ${f.gstin.ifBlank { f.gstEnrolment.ifBlank { "not added" } }}. Contact Sukoon Mart to change it.", color = Brand.Muted)
                else {
                    Field(f.gstin, { f = f.copy(gstin = it) }, "GSTIN, if registered", capitals = true, max = 15, help = "15 letters and digits from your GST certificate")
                    if (f.gstin.isBlank()) Field(f.gstEnrolment, { f = f.copy(gstEnrolment = it) }, "GST enrolment number, if not registered", capitals = true, max = 20, help = "Free on the GST portal with your PAN. You need this or a GSTIN to sell.")
                }
                Field(f.fssai, { f = f.copy(fssai = it) }, "FSSAI number", keyboard = KeyboardType.Number, max = 14, digitsOnly = true, help = "14 digits. You need it to sell food, and customers see it. Leave empty if you sell no food.")
            }
            if (onLogout != null) DeleteAccountButton() // someone who decides not to open a shop
        }
        BottomActionBar {
            ErrorText(error)
            PrimaryButton(if (register) "Send for approval" else "Save", { vm.saveShop(register, f) { onClose?.invoke() } }, Modifier.fillMaxWidth(), f.storeName.isNotBlank() && f.ownerName.isNotBlank() && f.address.isNotBlank() && f.pincode.length == 6 && (f.fssai.isEmpty() || f.fssai.length == 14 || f.fssai == s?.fssai) && (f.bank.empty || f.bank.complete), busy)
        }
    }
}
