package com.sukoonmart.customer.screens

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.sukoonmart.core.net.*
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.*

@Composable
fun OrdersScreen(nav: NavHostController, vm: OrdersVm = viewModel()) {
    val s by vm.orders.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var missing by remember { mutableStateOf(emptyList<String>()) }
    if (missing.isNotEmpty()) MissingDialog(missing) { missing = emptyList(); nav.navigate("cart") }
    LaunchedEffect(Unit) { vm.orders.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Your orders", null) { BellButton("customer") { nav.navigate("news") } }
        Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        when {
            s.items.isEmpty() && s.loading -> Loading()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again") { vm.orders.refresh() }
            s.items.isEmpty() -> Message("No orders yet", "Your orders will show up here.", action = "Start shopping") { nav.openTab("home") }
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(s.items, key = { it.id }) { o ->
                    Panel(Modifier.clip(MaterialTheme.shapes.large).clickable { nav.navigate("order/${o.id}") }) {
                        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Text(o.code, fontWeight = FontWeight.Bold); StatusPill(o.status, headline(o)) }
                        val items = o.vendorOrders.flatMap { it.items }
                        Row(Modifier.padding(vertical = 10.dp), Arrangement.spacedBy(6.dp)) { items.take(5).forEach { NetImage(it.imageUrl, it.name, Modifier.size(46.dp)) } }
                        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) { Text(formatTime(o.createdAt), color = Brand.Muted); Text("${items.sumOf { it.qty }} items · ${rupees(o.total)}", fontWeight = FontWeight.SemiBold) }
                        if (!o.isOpen) TextButton({ vm.orderAgain(o.id) { gone -> if (gone.isEmpty()) nav.navigate("cart") else missing = gone } }, enabled = !busy) { Text("Order again") }
                    }
                }
                if (s.hasMore) item { TextButton({ vm.orders.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text(if (s.loading) "Loading…" else "Show older orders") } }
            }
        }
    }
}
private fun headline(o: Order) = if (o.status == "awaiting_payment" && o.paymentStatus == "submitted") "Checking payment" else statusLabel(o.status)

@Composable
fun OrderScreen(nav: NavHostController, vm: OrderVm = viewModel()) {
    val load by vm.order.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var confirm by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<ShopOrder?>(null) }
    var missing by remember { mutableStateOf(emptyList<String>()) }
    if (missing.isNotEmpty()) MissingDialog(missing) { missing = emptyList(); nav.navigate("cart") }
    var returning by remember { mutableStateOf<ShopOrder?>(null) }
    var rating by remember { mutableStateOf<OrderItem?>(null) }
    returning?.let { ReturnDialog(it, vm, busy, error) { returning = null } }
    rating?.let { i -> ReviewDialog(i.productId, i.name, { rating = null }) { rating = null } }
    problem?.let { ProblemDialog(it, vm, busy, error) { problem = null } }
    if (load.data?.isOpen == true) AskForNotifications()
    Poll(12) { if (load.data?.isOpen != false) vm.order.refresh(quiet = load.data != null) }
    if (confirm) ConfirmDialog("Cancel this order?", "This cancels every item in the order.", "Cancel order", { confirm = false }) { vm.cancel("Cancelled by customer") }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar(load.data?.code ?: "Order", { nav.popBackStack() })
        LoadContent(load, { vm.order.refresh() }) { o ->
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(if (o.status == "cancelled") Brand.Red else Brand.Green).padding(18.dp)) {
                    Text(headline(o), color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text(when {
                        o.needsPayment -> "Pay ${rupees(o.total)} to confirm your order"
                        o.status == "awaiting_payment" -> "We are confirming your payment. This page updates by itself."
                        o.isOpen && o.slotStart != null && o.slotEnd != null -> "Arrives ${slotLabel(o.slotStart!!, o.slotEnd!!)}"
                        o.isOpen -> "Usually delivered within ${o.etaMinutes} minutes"
                        else -> "Ordered ${formatTime(o.createdAt)}"
                    }, color = Color.White)
                }
                if (o.needsPayment) PrimaryButton(if (o.paymentMethod == "online") "Pay ${rupees(o.total)} now" else "Pay ${rupees(o.total)} by UPI", { nav.navigate("pay/${o.id}") }, Modifier.fillMaxWidth())
                if (problem == null && returning == null) ErrorText(error)
                if (o.needsRefundUpi) Panel {
                    Text("Where should we send your refund?", color = Brand.DeepOrange, fontWeight = FontWeight.Bold)
                    RefundUpiField("", busy, vm::setRefundUpi)
                }
                o.vendorOrders.forEach { s -> ShopPart(s, o.address, busy, { vm.error.value = null; returning = s }, vm::withdrawReturn, { rating = it }) { vm.error.value = null; problem = s } }
                if (!o.isOpen) PrimaryButton("Order again", { vm.orderAgain(o.id) { gone -> if (gone.isEmpty()) nav.navigate("cart") else missing = gone } }, Modifier.fillMaxWidth(), busy = busy)
                Panel {
                    Text("Bill", fontWeight = FontWeight.Bold)
                    AmountRow("Items", rupees(o.subtotal)); AmountRow("Delivery fee", if (o.deliveryFee == 0) "FREE" else rupees(o.deliveryFee)); if (o.discount > 0) AmountRow("Coupon ${o.couponCode}", "-" + rupees(o.discount), color = Brand.DeepGreen); if (o.wallet > 0) AmountRow("Wallet", "-" + rupees(o.wallet), color = Brand.DeepGreen); AmountRow("Total", rupees(o.total), strong = true)
                    if (o.payable != o.total && o.payable > 0) AmountRow("After changes", rupees(o.payable), strong = true)
                    Text(when (o.paymentMethod) { "cod" -> "Cash on delivery"; "online" -> "Paid online" + (o.payment?.let { " · ${it.utr}" } ?: ""); else -> "UPI" + (o.payment?.let { " · UTR ${it.utr}" } ?: "") }, color = Brand.Muted)
                }
                if (o.vendorOrders.any { it.status in listOf("out_for_delivery", "delivered", "refunded") })
                    OutlinedButton({ vm.bill { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }, Modifier.fillMaxWidth(), enabled = !busy) { Text("Download bill (PDF)") }
                Panel { Text("Delivery address", fontWeight = FontWeight.Bold); Text("${o.address.recipient}, ${o.address.phone}"); Text(o.address.oneLine, color = Brand.Muted) }
                if (o.supportPhone.isNotBlank()) OutlinedButton({ context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${o.supportPhone}".toUri())) }, Modifier.fillMaxWidth()) { Icon(Icons.Default.Call, null); Text(" Call support") }
                if (o.supportWhatsapp.isNotBlank()) OutlinedButton({ if (!openWhatsApp(context, o.supportWhatsapp, "Order ${o.code}: ")) vm.error.value = "No app found to open WhatsApp." }, Modifier.fillMaxWidth()) { Text("WhatsApp support") }
                val live = o.vendorOrders.filter { it.status != "cancelled" }
                if (o.paymentStatus != "submitted" && live.isNotEmpty() && live.all { it.status == "placed" || it.status == "awaiting_payment" })
                    TextButton({ confirm = true }, Modifier.fillMaxWidth(), enabled = !busy) { Text("Cancel order", color = Brand.Red) }
            }
        }
    }
}

private val steps = listOf("placed", "accepted", "packed", "out_for_delivery", "delivered")

@Composable
private fun ShopPart(s: ShopOrder, address: Address, busy: Boolean, onReturn: () -> Unit, onWithdraw: (Int) -> Unit, onRate: (OrderItem) -> Unit, onProblem: () -> Unit) = Panel {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Text(s.storeName, Modifier.weight(1f), fontWeight = FontWeight.Bold); StatusPill(s.status) }
    if (s.cancelReason.isNotBlank()) Text("Reason: ${s.cancelReason}", color = Brand.Red)
    s.refunds.orEmpty().forEach { if (it.detail.isNotBlank()) Text("Refunded: ${it.detail}", color = Brand.Muted); Text(when (it.status) { "processed" -> "Refund of ${rupees(it.amount)} sent · ref ${it.reference}"; "pending" -> "Refund of ${rupees(it.amount)} is being processed"; else -> "Refund closed: ${it.reference}" }, color = Brand.DeepOrange, fontWeight = FontWeight.SemiBold) }
    if (s.status == "packed") s.deliveryProblem?.let { Text("We could not deliver your order: ${notDeliveredLabel(it)}. Please call the shop.", Modifier.padding(top = 6.dp), color = Brand.Red, fontWeight = FontWeight.SemiBold) }
    s.deliveryCode?.let { code ->
        Column(Modifier.padding(top = 10.dp).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.LeafTint).padding(12.dp)) {
            Text("Delivery code", color = Brand.Muted)
            Text(code.toList().joinToString(" "), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("Tell it to the delivery person only after you have received your order.", style = MaterialTheme.typography.bodySmall)
        }
    }
    s.rider?.let { r ->
        val context = LocalContext.current
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text("Delivery person", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(r.name, fontWeight = FontWeight.SemiBold) }
            IconButton({ dial(context, r.phone) }) { Icon(Icons.Default.Call, tr("Call ${r.name}"), tint = Brand.Green) }
        }
        r.place?.let { RiderMap(it, address.lat, address.lng, Modifier.padding(top = 8.dp)) }
    }
    val at = steps.indexOf(s.status)
    if (at >= 0) Column(Modifier.padding(vertical = 10.dp)) {
        steps.forEachIndexed { i, step ->
            val done = i <= at
            Row(Modifier.height(34.dp), verticalAlignment = Alignment.Top) {
                Column(Modifier.width(24.dp).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(18.dp).clip(CircleShape).background(if (done) Brand.Green else Brand.Line), Alignment.Center) { if (done) Icon(Icons.Default.Check, tr("Done"), Modifier.size(13.dp), Color.White) }
                    if (i < steps.lastIndex) Box(Modifier.width(2.dp).weight(1f).background(if (i < at) Brand.Green else Brand.Line))
                }
                Text(statusLabel(step), Modifier.weight(1f).padding(start = 8.dp), color = if (done) Brand.Ink else Brand.Muted, fontWeight = if (i == at) FontWeight.Bold else FontWeight.Normal)
                Text(s.events.lastOrNull { it.status == step }?.let { formatTime(it.createdAt) }.orEmpty(), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    s.items.forEach { i ->
        AmountRow("${i.qty} × ${i.name} (${i.unit})", rupees(i.lineTotal))
        if (s.status == "delivered" && i.productId > 0) TextButton({ onRate(i) }, contentPadding = PaddingValues(0.dp)) { Text("Rate this product") }
    }
    s.removals.orEmpty().forEach { Text("Removed by the shop: ${it.qty} × ${it.name} (${rupees(it.amount)}). ${it.reason}", Modifier.padding(top = 4.dp), color = Brand.DeepOrange) }
    s.complaints.orEmpty().forEach { c ->
        Column(Modifier.padding(top = 10.dp).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.PeachTint).padding(12.dp)) {
            Text("You reported: ${problemLabel(c.kind)}", fontWeight = FontWeight.SemiBold); Text(c.detail)
            Text(if (c.status == "open") "We are looking into it and will answer here." else "Answer: ${c.reply}", Modifier.padding(top = 4.dp), color = if (c.status == "open") Brand.Muted else Brand.DeepGreen, fontWeight = FontWeight.SemiBold)
        }
    }
    s.returns.orEmpty().filter { it.status != "withdrawn" }.forEach { r ->
        Column(Modifier.padding(top = 10.dp).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.LeafTint).padding(12.dp)) {
            Text(returnKind(r.kind), fontWeight = FontWeight.SemiBold); Text(r.items)
            Text(returnLabel(r.status, r.kind), color = if (r.status == "declined") Brand.Red else Brand.DeepGreen, fontWeight = FontWeight.SemiBold)
            if (r.reply.isNotBlank()) Text("Answer: ${r.reply}")
            if (r.status in listOf("requested", "approved")) TextButton({ onWithdraw(r.id) }, enabled = !busy) { Text("I want to keep it") }
        }
    }
    if (s.returnUntil != null && s.returns.orEmpty().none { it.isOpen }) TextButton(onReturn) { Text("Return or replace") }
    if (s.status in steps && s.complaints.orEmpty().none { it.status == "open" }) TextButton(onProblem) { Text("Report a problem") }
}

@Composable
private fun ProblemDialog(s: ShopOrder, vm: OrderVm, busy: Boolean, error: String?, onClose: () -> Unit) {
    var kind by remember { mutableStateOf("") }
    var detail by remember { mutableStateOf("") }
    var photo by remember { mutableStateOf<Uri?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) photo = it }
    AlertDialog({ if (!busy) onClose() }, { TextButton({ vm.report(s.id, kind, detail.trim(), photo, onClose) }, enabled = !busy && kind.isNotEmpty() && detail.isNotBlank()) { Text(if (busy) "Please wait…" else "Send") } },
        dismissButton = { TextButton(onClose, enabled = !busy) { Text("Go back") } }, title = { Text("What went wrong?") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(6.dp)) {
                (if (s.status == "delivered") listOf("missing", "wrong", "damaged", "expired", "late", "other") else listOf("late", "other")).forEach { k ->
                    Row(Modifier.fillMaxWidth().selectable(kind == k, role = Role.RadioButton) { kind = k }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) { RadioButton(kind == k, null, Modifier.padding(end = 10.dp)); Text(problemLabel(k)) }
                }
                Field(detail, { detail = it }, "Tell us more: which product, and what is wrong?", singleLine = false, max = 1000)
                photo?.let { AsyncImage(it, null, Modifier.height(120.dp).clip(MaterialTheme.shapes.medium)) }
                OutlinedButton({ pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(if (photo == null) "Add a photo (optional)" else "Change photo") }
                ErrorText(error)
            }
        })
}

@Composable
private fun ReturnDialog(s: ShopOrder, vm: OrderVm, busy: Boolean, error: String?, onClose: () -> Unit) {
    val counts = remember { mutableStateMapOf<Int, Int>() }
    var kind by remember { mutableStateOf("return") }
    var detail by remember { mutableStateOf("") }
    var photo by remember { mutableStateOf<Uri?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) photo = it }
    val chosen = counts.filterValues { it > 0 }.map { ItemQty(it.key, it.value) }
    AlertDialog({ if (!busy) onClose() }, { TextButton({ vm.requestReturn(s.id, kind, detail.trim(), chosen, photo, onClose) }, enabled = !busy && chosen.isNotEmpty() && detail.isNotBlank()) { Text(if (busy) "Please wait…" else "Send") } },
        dismissButton = { TextButton(onClose, enabled = !busy) { Text("Go back") } }, title = { Text("Return or replace") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(6.dp)) {
                s.returnUntil?.let { Text("Possible until ${formatTime(it)}. Keep the product unused, with its tags and packing.", color = Brand.Muted) }
                listOf("return" to "I want my money back", "replace" to "I want a new one").forEach { (k, label) ->
                    Row(Modifier.fillMaxWidth().selectable(kind == k, role = Role.RadioButton) { kind = k }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) { RadioButton(kind == k, null, Modifier.padding(end = 10.dp)); Text(label) }
                }
                s.items.forEach { i ->
                    val n = counts[i.id] ?: 0; val left = i.qty - i.refundedQty
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(i.name); Text(if (!i.isReturnable) "Cannot be returned" else i.unit, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        if (i.isReturnable && left > 0) { TextButton({ counts[i.id] = n - 1 }, enabled = n > 0) { Text("−") }; Text("$n", fontWeight = FontWeight.Bold); TextButton({ counts[i.id] = n + 1 }, enabled = n < left) { Text("+") } }
                    }
                }
                Field(detail, { detail = it }, "Why?", singleLine = false, max = 500)
                photo?.let { AsyncImage(it, null, Modifier.height(120.dp).clip(MaterialTheme.shapes.medium)) }
                OutlinedButton({ pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(if (photo == null) "Add a photo (optional)" else "Change photo") }
                ErrorText(error)
            }
        })
}

@Composable
fun AddressesScreen(nav: NavHostController, vm: AddressVm = viewModel()) {
    val load by vm.addresses.state.collectAsStateWithLifecycle()
    val place by vm.store.place.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf<Address?>(null) }
    var deleting by remember { mutableStateOf<Address?>(null) }
    editing?.let { a -> AddressForm(vm, a, place?.pincode.orEmpty(), onClose = { editing = null }, onSaved = { editing = null; if (a.id == 0 && vm.store.place.value?.addressId != null) nav.popBackStack() }); return }
    deleting?.let { a -> ConfirmDialog("Delete this address?", a.oneLine, "Delete", { deleting = null }) { vm.delete(a) } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Delivery address", { nav.popBackStack() })
        ErrorText(error)
        LoadContent(load, { vm.addresses.refresh() }) { list ->
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { PrimaryButton("Add new address", { editing = Address() }, Modifier.fillMaxWidth()) }
                items(list, key = { it.id }) { a ->
                    Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = a.serviceable) { vm.select(a); nav.popBackStack() }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Text(a.label, fontWeight = FontWeight.Bold); if (a.id == place?.addressId) StatusPill("approved", "Selected") }
                                Text("${a.recipient}, ${a.phone}"); Text(a.oneLine, color = Brand.Muted)
                                if (!a.serviceable) Text("We don't deliver here yet", color = Brand.Red)
                            }
                            IconButton({ editing = a }) { Icon(Icons.Default.Edit, tr("Edit ${a.label}"), tint = Brand.Green) }
                            IconButton({ deleting = a }) { Icon(Icons.Default.Delete, tr("Delete ${a.label}"), tint = Brand.Muted) }
                        }
                    }
                }
                item { TextButton({ nav.navigate("location") }, Modifier.fillMaxWidth()) { Text("Just browse another area") } }
            }
        }
    }
}

@Composable
private fun AddressForm(vm: AddressVm, a: Address, pincode: String, onClose: () -> Unit, onSaved: () -> Unit) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var f by remember { mutableStateOf(AddressInput(a.label.ifBlank { "Home" }, a.recipient, a.phone, a.line1, a.landmark, a.city, a.pincode.ifBlank { pincode }, a.lat, a.lng)) }
    androidx.activity.compose.BackHandler(onBack = onClose)
    LaunchedEffect(Unit) { vm.error.value = null }
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(if (a.id == 0) "New address" else "Edit address", onClose)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            UseLocationButton(Modifier.fillMaxWidth(), { vm.error.value = it }) { p -> f = f.copy(line1 = f.line1.ifBlank { p.line }, city = p.city.ifBlank { f.city }, pincode = p.pincode.ifBlank { f.pincode }, lat = p.lat, lng = p.lng) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("Home", "Work", "Other").forEach { l -> FilterChip(f.label == l, { f = f.copy(label = l) }, { Text(l) }) } }
            Field(f.line1, { f = f.copy(line1 = it) }, "House no., building, street", singleLine = false)
            Field(f.landmark, { f = f.copy(landmark = it) }, "Landmark (optional)", max = 120)
            Field(f.city, { f = f.copy(city = it) }, "City", max = 60)
            Field(f.pincode, { f = f.copy(pincode = it) }, "Pincode", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
            Field(f.recipient, { f = f.copy(recipient = it) }, "Receiver's name", max = 80)
            Field(f.phone, { f = f.copy(phone = it) }, "Receiver's mobile", keyboard = KeyboardType.Phone, max = 10, digitsOnly = true)
        }
        Column(Modifier.navigationBarsPadding().padding(16.dp)) {
            ErrorText(error)
            PrimaryButton("Save address", { vm.save(a.id.takeIf { it != 0 }, f, onSaved) }, Modifier.fillMaxWidth(), f.line1.isNotBlank() && f.city.isNotBlank() && f.pincode.length == 6 && f.recipient.isNotBlank() && f.phone.length == 10, busy)
        }
    }
}

@Composable
fun ProfileScreen(nav: NavHostController, onRide: () -> Unit, vm: ProfileVm = viewModel()) {
    val rider by vm.store.rider.collectAsStateWithLifecycle()
    val config by vm.config.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val load by vm.user.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var saved by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar("Profile", null)
        LoadContent(load, { vm.user.refresh() }) { u ->
            var name by remember(u) { mutableStateOf(u.name) }
            Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("+91 ${u.phone}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text(u.email, color = Brand.Muted)
                Field(name, { name = it; saved = false }, "Your name", max = 80)
                ErrorText(error)
                PrimaryButton(if (saved) "Saved" else "Save", { vm.save(name.trim()) { saved = true } }, Modifier.fillMaxWidth(), name.isNotBlank() && name != u.name, busy)
                HorizontalDivider(Modifier.padding(vertical = 6.dp))
                TextButton({ nav.navigate("addresses") }) { Icon(Icons.Default.LocationOn, null); Text("  Delivery addresses") }
                TextButton({ nav.openTab("orders") }) { Icon(Icons.Default.ShoppingCart, null); Text("  Your orders") }
                TextButton({ nav.navigate("news") }) { Icon(Icons.Default.Notifications, null); Text("  Notifications") }
                TextButton({ nav.navigate("wallet") }) { Icon(Icons.Default.Star, null); Text("  Wallet and invitations") }
                TextButton({ nav.navigate("wishlist") }) { Icon(Icons.Default.Favorite, null); Text("  Wish list") }
                if (rider) TextButton(onRide) { Icon(Icons.Default.Place, null); Text("  My deliveries") }
                config.data?.supportWhatsapp?.takeIf { it.isNotBlank() }?.let { n -> TextButton({ if (!openWhatsApp(context, n, "")) vm.error.value = "No app found to open WhatsApp." }) { Icon(Icons.Default.Email, null); Text("  WhatsApp support") } }
                config.data?.supportPhone?.takeIf { it.isNotBlank() }?.let { n -> TextButton({ dial(context, n) }) { Icon(Icons.Default.Call, null); Text("  Call support") } }
                HorizontalDivider(Modifier.padding(vertical = 6.dp))
                RefundUpiField(u.refundUpi, busy, vm::setRefundUpi)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text("Tell me about offers", fontWeight = FontWeight.SemiBold); Text("News about your orders always comes.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                    Switch(u.wantsOffers, vm::setOffers, enabled = !busy)
                }
                HorizontalDivider(Modifier.padding(vertical = 6.dp))
                LanguageButton()
                TextButton({ vm.logout() }) { Text("Log out", color = Brand.Red) }
                DeleteAccountButton()
                LegalLinks()
            }
        }
    }
}
