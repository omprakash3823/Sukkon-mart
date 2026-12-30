package com.sukoonmart.vendor

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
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
    var adding by remember { mutableStateOf(false) }
    var paying by remember { mutableStateOf<Rider?>(null) }
    var rating by remember { mutableStateOf<Rider?>(null) }
    var sending by remember { mutableStateOf<Rider?>(null) }
    BackHandler(onBack = onClose)
    LaunchedEffect(Unit) { vm.riders.refresh() }
    rating?.let { r -> RateDialog(r, { rating = null }) { rating = null; vm.setRate(r, it) } }
    sending?.let { r -> PayDialog(r, { sending = null }) { amount, note -> sending = null; vm.payRider(r, amount, note) } }
    if (adding) AddRiderDialog(busy, error, { adding = false }) { name, phone -> vm.addRider(name, phone) { adding = false } }
    paying?.let { r -> CashDialog(r, { paying = null }) { paying = null; vm.takeCash(r, it) } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Delivery people", onClose)
        LoadContent(load, { vm.riders.refresh() }) { list ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    if (!adding) ErrorText(error)
                    if (canAdd) PrimaryButton("Add a person", { vm.error.value = null; adding = true }, Modifier.fillMaxWidth())
                    if (list.isEmpty()) Text("Nobody yet. Without anyone here, you deliver your orders yourself.", Modifier.padding(vertical = 12.dp), color = Brand.Muted)
                }
                items(list, key = { it.id }) { r ->
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(r.name, fontWeight = FontWeight.Bold); Text("+91 ${r.phone}", color = Brand.Muted) }
                            Switch(r.isActive, { vm.setRiderActive(r, it) }, enabled = !busy)
                        }
                        Text("${r.openOrders} open · ${r.delivered} delivered", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(if (r.payPerDelivery > 0) "Earns ${rupees(r.payPerDelivery)} per delivery" else "Pay per delivery is not set", Modifier.weight(1f))
                            TextButton({ rating = r }, enabled = !busy) { Text("Change") }
                        }
                        if (r.payDue > 0) Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("You owe them ${rupees(r.payDue)}", Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                            TextButton({ sending = r }, enabled = !busy) { Text("I have paid") }
                        }
                        if (r.cash > 0) Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Has ${rupees(r.cash)} of your cash", Modifier.weight(1f), color = Brand.DeepOrange, fontWeight = FontWeight.SemiBold)
                            TextButton({ paying = r }, enabled = !busy) { Text("Cash received") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AddRiderDialog(busy: Boolean, error: String?, onDismiss: () -> Unit, onAdd: (String, String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    AlertDialog(onDismiss, { TextButton({ onAdd(name.trim(), phone) }, enabled = !busy && name.isNotBlank() && phone.length == 10) { Text("Add") } }, dismissButton = { TextButton(onDismiss) { Text("Go back") } },
        title = { Text("Add a person") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("They first sign up in this app as a customer, with their own mobile number.")
                Field(name, { name = it }, "Name (customers see it)", max = 60)
                Field(phone, { phone = it }, "Mobile number", keyboard = KeyboardType.Phone, max = 10, digitsOnly = true)
                ErrorText(error)
            }
        })
}
@Composable
private fun CashDialog(r: Rider, onDismiss: () -> Unit, onSave: (Int) -> Unit) {
    var amount by remember { mutableStateOf(plainRupees(r.cash)) }
    val paise = parseRupees(amount)
    AlertDialog(onDismiss, { TextButton({ onSave(paise!!) }, enabled = paise != null && paise <= r.cash) { Text("Save") } }, dismissButton = { TextButton(onDismiss) { Text("Go back") } },
        title = { Text("Cash from ${r.name}") }, text = { Field(amount, { amount = it }, "Amount you received", keyboard = KeyboardType.Decimal, max = 10, prefix = "₹") })
}

@Composable
private fun RateDialog(r: Rider, onDismiss: () -> Unit, onSave: (Int) -> Unit) {
    var amount by remember { mutableStateOf(if (r.payPerDelivery > 0) plainRupees(r.payPerDelivery) else "") }
    val paise = parseRupees(amount.ifBlank { "0" })
    AlertDialog(onDismiss, { TextButton({ onSave(paise!!) }, enabled = paise != null) { Text("Save") } }, dismissButton = { TextButton(onDismiss) { Text("Go back") } },
        title = { Text("Pay per delivery: ${r.name}") }, text = { Field(amount, { amount = it }, "Amount for each delivery", keyboard = KeyboardType.Decimal, max = 10, prefix = "₹", help = "For deliveries from now on. Leave empty for someone with a salary.") })
}
@Composable
private fun PayDialog(r: Rider, onDismiss: () -> Unit, onSave: (Int, String) -> Unit) {
    var amount by remember { mutableStateOf(plainRupees(r.payDue)) }
    var note by remember { mutableStateOf("") }
    val paise = parseRupees(amount)
    AlertDialog(onDismiss, { TextButton({ onSave(paise!!, note.trim()) }, enabled = paise != null && paise in 1..r.payDue && note.isNotBlank()) { Text("Save") } }, dismissButton = { TextButton(onDismiss) { Text("Go back") } },
        title = { Text("Pay ${r.name}") }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Give or send the money first, then write it down here.")
                Field(amount, { amount = it }, "Amount you paid", keyboard = KeyboardType.Decimal, max = 10, prefix = "₹")
                Field(note, { note = it }, "UTR, or: cash", max = 200)
            }
        })
}

@Composable
fun RiderDialog(vm: ShopVm, o: VendorOrder, onClose: () -> Unit) {
    val load by vm.riders.state.collectAsStateWithLifecycle()
    val people = load.data.orEmpty().filter { it.isActive }
    AlertDialog(onClose, { TextButton(onClose) { Text("Go back") } }, title = { Text("Who delivers ${o.code}?") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (load.data == null && load.error == null) LinearProgressIndicator(Modifier.fillMaxWidth())
            ErrorText(load.error)
            if (load.data != null && people.isEmpty()) Text("Add people first under My shop > Delivery people.")
            (listOf(null) + people).forEach { r ->
                Row(Modifier.fillMaxWidth().selectable(o.rider?.id == r?.id, role = Role.RadioButton) { vm.assignRider(o, r?.id); onClose() }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(o.rider?.id == r?.id, null, Modifier.padding(end = 10.dp)); Text(r?.let { "${it.name} · ${it.openOrders} open" } ?: "I deliver it myself")
                }
            }
        }
    })
}

/** Many products at once. The file is only checked first; nothing changes before the shop agrees. */
@Composable
fun ImportScreen(vm: ShopVm, onClose: () -> Unit) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val check by vm.importCheck.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var file by remember { mutableStateOf<Uri?>(null) }
    var result by remember { mutableStateOf<ImportResult?>(null) }
    // Phones name these files in many ways, so any file can be chosen and the server decides.
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { if (it != null) { file = it; result = null; vm.importCheck.value = null; vm.importProducts(it, check = true) } }
    BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Excel upload", onClose)
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                Panel {
                    Text("Add many products at once", fontWeight = FontWeight.Bold)
                    Text("1. Download the example file and fill in your products, one in each row.")
                    Text("Write each category exactly as it is named in this app.")
                    Text("2. Choose the file here. You first see what will happen.")
                    Text("The same file with new prices or stock changes your products. Add photos afterwards.", Modifier.padding(top = 6.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                    TextButton({ if (!openBill(context, "/site/products-example.xlsx")) vm.error.value = "No browser found on this phone." }) { Text("Download the example file") }
                    PrimaryButton(if (file == null) "Choose file" else "Choose another file", { pick.launch("*/*") }, Modifier.fillMaxWidth(), busy = busy)
                    ErrorText(error)
                }
            }
            (result ?: check)?.let { r ->
                item {
                    Panel {
                        val done = result != null
                        Text(if (done) "Finished" else "This will happen", fontWeight = FontWeight.Bold)
                        AmountRow(if (done) "Added" else "New products", "${r.added}"); AmountRow(if (done) "Changed" else "Products to change", "${r.changed}"); AmountRow("Rows with a mistake", "${r.problems.size}")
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
