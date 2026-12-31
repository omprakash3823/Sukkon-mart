package com.sukoonmart.vendor

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.net.ImportResult
import com.sukoonmart.core.net.Rider
import com.sukoonmart.core.net.VendorOrder
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text

/** The shop's own delivery people, and the cash they carry. */
@Composable
fun RidersScreen(vm: ShopVm, canAdd: Boolean, onClose: () -> Unit) {
    val load by vm.riders.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    // Which sheet is open, and about whom. Only the id, so that it survives turning the phone.
    var ask by rememberSaveable { mutableStateOf("") }
    var about by rememberSaveable { mutableIntStateOf(0) }
    val open = { what: String, r: Rider -> ask = what; about = r.id }
    val close = { ask = "" }
    BackHandler(onBack = onClose)
    LaunchedEffect(Unit) { vm.riders.refresh() }
    if (ask == "add") AddRiderSheet(busy, error, close) { name, phone -> vm.addRider(name, phone, close) }
    load.data?.firstOrNull { it.id == about }?.let { r ->
        when (ask) {
            "rate" -> RateSheet(r, close) { close(); vm.setRate(r, it) }
            "pay" -> PaySheet(r, close) { amount, note -> close(); vm.payRider(r, amount, note) }
            "cash" -> CashSheet(r, close) { close(); vm.takeCash(r, it) }
        }
    }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Delivery people", onClose)
        LoadContent(load, { vm.riders.refresh() }, waiting = { SkeletonList() }) { list ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    if (ask != "add") ErrorText(error)
                    if (canAdd) PrimaryButton("Add a person", { vm.error.value = null; ask = "add" }, Modifier.fillMaxWidth(), icon = Icons.Default.Add)
                    if (list.isEmpty()) Text("Nobody yet. Without anyone here, you deliver your orders yourself.", Modifier.padding(vertical = Space.m), color = Brand.Muted)
                }
                items(list, key = { it.id }) { r ->
                    Panel {
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(44.dp).clip(CircleShape).background(if (r.isActive) Brand.LeafTint else Tone.Neutral.tint), Alignment.Center) { Icon(AppIcons.Scooter, null, tint = if (r.isActive) Brand.DeepGreen else Brand.Muted) }
                            Column(Modifier.weight(1f)) { Text(r.name, style = MaterialTheme.typography.titleMedium); Text("+91 ${r.phone}", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium); Text("${r.openOrders} open · ${r.delivered} delivered", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                            Switch(r.isActive, { vm.setRiderActive(r, it) }, enabled = !busy)
                        }
                        HorizontalDivider(Modifier.padding(top = Space.m), color = Brand.Line)
                        MoneyRow(if (r.payPerDelivery > 0) "Earns ${rupees(r.payPerDelivery)} per delivery" else "Pay per delivery is not set", "Change", !busy) { open("rate", r) }
                        if (r.payDue > 0) MoneyRow("You owe them ${rupees(r.payDue)}", "I have paid", !busy, Brand.Ink) { open("pay", r) }
                        if (r.cash > 0) MoneyRow("Has ${rupees(r.cash)} of your cash", "Cash received", !busy, Brand.DeepOrange) { open("cash", r) }
                    }
                }
            }
        }
    }
}
@Composable
private fun MoneyRow(text: String, action: String, enabled: Boolean, color: Color = Brand.Muted, onAction: () -> Unit) = Row(verticalAlignment = Alignment.CenterVertically) {
    Text(text, Modifier.weight(1f), color, MaterialTheme.typography.bodyMedium, if (color == Brand.Muted) null else FontWeight.SemiBold)
    TextButton(onAction, enabled = enabled) { Text(action) }
}

@Composable
private fun AddRiderSheet(busy: Boolean, error: String?, onDismiss: () -> Unit, onAdd: (String, String) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    FormSheet("Add a person", "Add", onDismiss, { onAdd(name.trim(), phone) }, name.isNotBlank() && phone.length == 10, busy) {
        Text("They first sign up in this app as a customer, with their own mobile number.", color = Brand.Muted)
        Field(name, { name = it }, "Name (customers see it)", max = 60, icon = Icons.Outlined.Person)
        Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, digitsOnly = true, icon = Icons.Outlined.Phone)
        ErrorText(error)
    }
}
@Composable
private fun CashSheet(r: Rider, onDismiss: () -> Unit, onSave: (Int) -> Unit) {
    var amount by rememberSaveable { mutableStateOf(plainRupees(r.cash)) }
    val paise = parseRupees(amount)
    FormSheet("Cash from ${r.name}", "Save", onDismiss, { onSave(paise!!) }, paise != null && paise <= r.cash) { Field(amount, { amount = it }, "Amount you received", keyboard = KeyboardType.Decimal, max = 10, prefix = "₹") }
}
@Composable
private fun RateSheet(r: Rider, onDismiss: () -> Unit, onSave: (Int) -> Unit) {
    var amount by rememberSaveable { mutableStateOf(if (r.payPerDelivery > 0) plainRupees(r.payPerDelivery) else "") }
    val paise = parseRupees(amount.ifBlank { "0" })
    FormSheet("Pay per delivery: ${r.name}", "Save", onDismiss, { onSave(paise!!) }, paise != null) {
        Field(amount, { amount = it }, "Amount for each delivery", keyboard = KeyboardType.Decimal, max = 10, prefix = "₹", help = "For deliveries from now on. Leave empty for someone with a salary.")
    }
}
@Composable
private fun PaySheet(r: Rider, onDismiss: () -> Unit, onSave: (Int, String) -> Unit) {
    var amount by rememberSaveable { mutableStateOf(plainRupees(r.payDue)) }
    var note by rememberSaveable { mutableStateOf("") }
    val paise = parseRupees(amount)
    FormSheet("Pay ${r.name}", "Save", onDismiss, { onSave(paise!!, note.trim()) }, paise != null && paise in 1..r.payDue && note.isNotBlank()) {
        Text("Give or send the money first, then write it down here.", color = Brand.Muted)
        Field(amount, { amount = it }, "Amount you paid", keyboard = KeyboardType.Decimal, max = 10, prefix = "₹")
        Field(note, { note = it }, "UTR, or: cash", max = 200)
    }
}

@Composable
fun RiderSheet(vm: ShopVm, o: VendorOrder, onClose: () -> Unit) {
    val load by vm.riders.state.collectAsStateWithLifecycle()
    val people = load.data.orEmpty().filter { it.isActive }
    ChoiceSheet<Int?>("Who delivers ${o.code}?", listOf(null to "I deliver it myself") + people.map { it.id to "${it.name} · ${it.openOrders} open" }, o.rider?.id, onClose, {
        if (load.data == null && load.error == null) LinearProgressIndicator(Modifier.fillMaxWidth())
        ErrorText(load.error)
        if (load.data != null && people.isEmpty()) Text("Add people first under My shop > Delivery people.", color = Brand.Muted)
    }) { vm.assignRider(o, it) }
}

/** Many products at once. The file is only checked first; nothing changes before the shop agrees. */
@Composable
fun ImportScreen(vm: ShopVm, onClose: () -> Unit) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val check by vm.importCheck.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var file by rememberSaveable { mutableStateOf<Uri?>(null) }
    var result by remember { mutableStateOf<ImportResult?>(null) }
    // Phones name these files in many ways, so any file can be chosen and the server decides.
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { if (it != null) { file = it; result = null; vm.importCheck.value = null; vm.importProducts(it, check = true) } }
    BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Excel upload", onClose)
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                Section(AppIcons.Document, "Add many products at once") {
                    Text("1. Download the example file and fill in your products, one in each row.", style = MaterialTheme.typography.bodyMedium)
                    Text("Write each category exactly as it is named in this app.", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                    SecondaryButton("Download the example file", { if (!openBill(context, "/site/products-example.xlsx")) vm.error.value = "No browser found on this phone." }, Modifier.fillMaxWidth())
                    Text("Photos: paste a picture on the row of the product, or write a link to it in the Photo column.", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                    Text("2. Choose the file here. You first see what will happen.", Modifier.padding(top = Space.s), style = MaterialTheme.typography.bodyMedium)
                    PrimaryButton(if (file == null) "Choose file" else "Choose another file", { pick.launch("*/*") }, Modifier.fillMaxWidth(), busy = busy)
                    ErrorText(error)
                    Text("The same file with new prices or stock changes your products.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                }
            }
            (result ?: check)?.let { r ->
                item {
                    Panel {
                        val done = result != null
                        Text(if (done) "Finished" else "This will happen", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        AmountRow(if (done) "Added" else "New products", "${r.added}"); AmountRow(if (done) "Changed" else "Products to change", "${r.changed}"); if (r.photos > 0) AmountRow("New photos", "${r.photos}"); AmountRow("Rows with a mistake", "${r.problems.size}")
                        if (done && r.photos > 0) Text("Photos from links arrive in the next minutes. You get a message when they are ready.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                        if (!done && r.added + r.changed > 0) {
                            if (r.problems.isNotEmpty()) Text("Rows with a mistake are left out. You can correct them and choose the file again.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                            PrimaryButton("Save ${r.added + r.changed} products", { file?.let { f -> vm.importProducts(f, check = false) { result = it } } }, Modifier.fillMaxWidth().padding(top = 8.dp), busy = busy)
                        }
                    }
                }
                items(r.problems) { p -> Panel { Text("Row ${p.row}" + if (p.name.isNotBlank()) " · ${p.name}" else "", fontWeight = FontWeight.SemiBold); Text(p.message, color = Brand.Red) } }
            }
        }
    }
}
