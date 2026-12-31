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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.sukoonmart.core.net.*
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.*

@Composable
fun OrdersScreen(nav: NavHostController, vm: OrdersVm = viewModel()) {
    val s by vm.orders.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var missing by rememberSaveable(stateSaver = jsonSaver<List<String>>()) { mutableStateOf(emptyList()) }
    if (missing.isNotEmpty()) MissingDialog(missing) { missing = emptyList(); nav.navigate("cart") }
    LaunchedEffect(Unit) { vm.orders.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Your orders", null) { BellButton("customer") { nav.navigate("news") } }
        Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
        when {
            s.items.isEmpty() && s.loading -> SkeletonList()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again", icon = AppIcons.Alert, tone = Tone.Attention) { vm.orders.refresh() }
            s.items.isEmpty() -> Message("No orders yet", "Your orders will show up here.", action = "Start shopping", icon = AppIcons.Receipt) { nav.openTab("home") }
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(s.items, key = { it.id }) { o ->
                    OrderCard(o, busy, { nav.navigate("order/${o.id}") }, { nav.navigate("pay/${o.id}") }) { vm.orderAgain(o.id) { gone -> if (gone.isEmpty()) nav.navigate("cart") else missing = gone } }
                }
                if (s.hasMore) item { TextButton({ vm.orders.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text(if (s.loading) "Loading…" else "Show older orders") } }
            }
        }
    }
}
@Composable
private fun OrderCard(o: Order, busy: Boolean, onOpen: () -> Unit, onPay: () -> Unit, onAgain: () -> Unit) = Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(role = Role.Button, onClick = onOpen)) {
    val items = o.vendorOrders.flatMap { it.items }
    val count = items.sumOf { it.qty }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Text(o.code, style = MaterialTheme.typography.titleMedium); Text(formatTime(o.createdAt), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
        StatusPill(o.status, headline(o))
    }
    val at = steps.indexOf(o.status)
    if (o.isOpen && at >= 0) Row(Modifier.padding(top = Space.m), Arrangement.spacedBy(Space.xs)) { steps.indices.forEach { Box(Modifier.weight(1f).height(5.dp).clip(CircleShape).background(if (it <= at) Brand.Green else Brand.Line)) } }
    Row(Modifier.padding(vertical = Space.m), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        items.take(5).forEach { NetImage(it.imageUrl, it.name, Modifier.size(46.dp)) }
        if (items.size > 5) Text("+${items.size - 5}", color = Brand.Muted, style = MaterialTheme.typography.titleSmall)
    }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
        Text((if (count == 1) "1 item" else "$count items") + " · " + rupees(o.total), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
        if (!o.isOpen) SecondaryButton("Order again", onAgain, enabled = !busy)
        else if (o.needsPayment) PrimaryButton("Pay ${rupees(o.total)} now", onPay)
        else Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = Brand.Muted)
    }
}
internal fun headline(o: Order) = if (o.status == "awaiting_payment" && o.paymentStatus == "submitted") "Checking payment" else statusLabel(o.status)

@Composable
fun OrderScreen(nav: NavHostController, vm: OrderVm = viewModel()) {
    val load by vm.order.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var confirm by rememberSaveable { mutableStateOf(false) }
    // The shop's part of the order that a sheet is about, or 0. Only its id, so that the sheet survives turning the phone and always shows the newest state.
    var problem by rememberSaveable { mutableIntStateOf(0) }
    var missing by rememberSaveable(stateSaver = jsonSaver<List<String>>()) { mutableStateOf(emptyList()) }
    if (missing.isNotEmpty()) MissingDialog(missing) { missing = emptyList(); nav.navigate("cart") }
    var returning by rememberSaveable { mutableIntStateOf(0) }
    var rating by rememberSaveable(stateSaver = jsonSaver<OrderItem?>()) { mutableStateOf(null) }
    fun part(id: Int) = load.data?.vendorOrders?.firstOrNull { it.id == id }
    part(returning)?.let { ReturnDialog(it, vm, busy, error) { returning = 0 } }
    rating?.let { i -> ReviewDialog(i.productId, i.name, { rating = null }) { rating = null } }
    part(problem)?.let { ProblemDialog(it, vm, busy, error) { problem = 0 } }
    if (load.data?.isOpen == true) AskForNotifications()
    val coming = load.data?.vendorOrders.orEmpty().any { it.rider?.place != null }
    Poll(if (coming) 6 else 12, coming) { if (load.data?.isOpen != false) vm.order.refresh(quiet = load.data != null) }
    if (confirm) ConfirmDialog("Cancel this order?", "This cancels every item in the order.", "Cancel order", { confirm = false }) { vm.cancel("Cancelled by customer") }
    WhenBackOnline { vm.order.refresh() }
    val live = load.data?.takeIf(::showsLive)
    /** Everything about the order. On the live map, [LiveOrder] already says how it stands and who brings it. */
    val details: @Composable ColumnScope.(Order, Boolean) -> Unit = { o, onMap ->
                if (!onMap) Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(if (o.status == "cancelled") Brand.Red else if (o.needsPayment) Brand.DeepOrange else Brand.Green).padding(Space.l), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                    Box(Modifier.size(44.dp).clip(CircleShape).background(Color.White.copy(alpha = .18f)), Alignment.Center) { Icon(statusIcon(o), null, tint = Color.White) }
                    Column {
                        Text(headline(o), color = Color.White, style = MaterialTheme.typography.titleLarge)
                        Text(when {
                            o.needsPayment -> "Pay ${rupees(o.total)} to confirm your order"
                            o.status == "awaiting_payment" -> "We are confirming your payment. This page updates by itself."
                            o.isOpen && o.slotStart != null && o.slotEnd != null -> "Arrives ${slotLabel(o.slotStart!!, o.slotEnd!!)}"
                            o.isOpen -> "Usually delivered within ${o.etaMinutes} minutes"
                            else -> "Ordered ${formatTime(o.createdAt)}"
                        }, color = Color.White, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                if (load.error != null) Notice("This could not be updated just now, so it may be out of date.", Tone.Attention)
                if (o.needsPayment) PrimaryButton(if (o.paymentMethod == "online") "Pay ${rupees(o.total)} now" else "Pay ${rupees(o.total)} by UPI", { nav.navigate("pay/${o.id}") }, Modifier.fillMaxWidth())
                if (problem == 0 && returning == 0) ErrorText(error)
                if (o.needsRefundUpi) Panel {
                    Text("Where should we send your refund?", color = Brand.DeepOrange, fontWeight = FontWeight.Bold)
                    RefundUpiField("", busy, vm::setRefundUpi)
                }
                o.vendorOrders.forEach { s -> ShopPart(s, o.address, o.paymentMethod != "cod", busy, onMap, { vm.error.value = null; returning = s.id }, vm::withdrawReturn, { rating = it }) { vm.error.value = null; problem = s.id } }
                if (!o.isOpen) PrimaryButton("Order again", { vm.orderAgain(o.id) { gone -> if (gone.isEmpty()) nav.navigate("cart") else missing = gone } }, Modifier.fillMaxWidth(), busy = busy)
                Panel {
                    CardTitle(AppIcons.Receipt, "Bill")
                    AmountRow("Items", rupees(o.subtotal)); AmountRow("Delivery fee", if (o.deliveryFee == 0) "FREE" else rupees(o.deliveryFee), color = if (o.deliveryFee == 0) Brand.DeepGreen else Color.Unspecified)
                    if (o.discount > 0) AmountRow("Coupon ${o.couponCode}", "-" + rupees(o.discount), color = Brand.DeepGreen)
                    if (o.wallet > 0) AmountRow("Wallet", "-" + rupees(o.wallet), color = Brand.DeepGreen)
                    HorizontalDivider(Modifier.padding(vertical = Space.s), color = Brand.Line)
                    AmountRow("Total", rupees(o.total), strong = true)
                    if (o.payable != o.total && o.payable > 0) AmountRow("After changes", rupees(o.payable), strong = true)
                    Text(when (o.paymentMethod) { "cod" -> "Cash on delivery"; "online" -> "Paid online" + (o.payment?.let { " · ${it.utr}" } ?: ""); else -> "UPI" + (o.payment?.let { " · UTR ${it.utr}" } ?: "") }, color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                    if (o.vendorOrders.any { it.status in listOf("out_for_delivery", "delivered", "refunded") })
                        SecondaryButton("Download bill (PDF)", { vm.bill { path -> if (!openBill(context, path)) vm.error.value = "No app found to open the bill." } }, Modifier.fillMaxWidth().padding(top = Space.m), enabled = !busy, icon = AppIcons.Document)
                }
                Panel {
                    CardTitle(Icons.Outlined.LocationOn, "Delivery address")
                    Text("${o.address.recipient}, ${o.address.phone}", style = MaterialTheme.typography.bodyMedium); Text(o.address.oneLine, color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                }
                if (o.supportPhone.isNotBlank() || o.supportWhatsapp.isNotBlank()) SettingsGroup("Need help?") {
                    if (o.supportWhatsapp.isNotBlank()) SettingsRow(AppIcons.Chat, "WhatsApp support") { if (!openWhatsApp(context, o.supportWhatsapp, "Order ${o.code}: ")) vm.error.value = "No app found to open WhatsApp." }
                    if (o.supportPhone.isNotBlank()) SettingsRow(Icons.Outlined.Phone, "Call support", body = o.supportPhone) { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${o.supportPhone}".toUri())) }
                }
                val left = o.vendorOrders.filter { it.status != "cancelled" }
                if (o.paymentStatus != "submitted" && left.isNotEmpty() && left.all { it.status == "placed" || it.status == "awaiting_payment" })
                    SecondaryButton("Cancel order", { confirm = true }, Modifier.fillMaxWidth(), enabled = !busy, danger = true)
    }
    val roads by vm.roads.collectAsStateWithLifecycle()
    if (BuildConfig.GOOGLE_MAP) Poll(5, coming) { if (coming) vm.keepRoads() }
    if (live != null) { LiveOrder(live, roads, { nav.popBackStack() }) { details(live, true) }; return }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar(load.data?.code ?: "Order", { nav.popBackStack() }) { IconButton({ vm.order.refresh() }, enabled = !load.loading) { Icon(Icons.Default.Refresh, tr("Refresh")) } }
        LoadContent(load, { vm.order.refresh() }, waiting = { SkeletonList() }) { o ->
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) { details(o, false) }
        }
    }
}

internal fun statusIcon(o: Order) = when (o.status) {
    "delivered" -> Icons.Default.Check; "cancelled" -> Icons.Default.Close; "out_for_delivery" -> AppIcons.Scooter; "packed" -> AppIcons.Box; "accepted" -> AppIcons.Shop; "refunded" -> AppIcons.Return
    "awaiting_payment" -> AppIcons.Wallet; else -> AppIcons.Receipt
}
@Composable
private fun CardTitle(icon: ImageVector, text: String) = Row(Modifier.padding(bottom = Space.s), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
    Icon(icon, null, tint = Brand.Green); Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
}
internal val steps = listOf("placed", "accepted", "packed", "out_for_delivery", "delivered")

@Composable
private fun ShopPart(s: ShopOrder, address: Address, prepaid: Boolean, busy: Boolean, onMap: Boolean, onReturn: () -> Unit, onWithdraw: (Int) -> Unit, onRate: (OrderItem) -> Unit, onProblem: () -> Unit) = Panel {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) { 
        Icon(AppIcons.Shop, null, tint = Brand.Green)
        // The status moves below a long name.
        FlowRow(Modifier.weight(1f), Arrangement.SpaceBetween, Arrangement.spacedBy(Space.xs), Alignment.CenterVertically) { Text(s.storeName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); StatusPill(s.status) }
    }
    if (s.cancelReason.isNotBlank()) Notice("Reason: ${s.cancelReason}", Tone.Bad, Modifier.padding(top = Space.m))
    if (s.status == "packed") s.deliveryProblem?.let { Notice("We could not deliver your order: ${notDeliveredLabel(it)}. Please call the shop.", Tone.Bad, Modifier.padding(top = Space.m)) }
    val at = steps.indexOf(s.status)
    if (at >= 0) Stepper(steps.map { step -> statusLabel(step) to s.events.lastOrNull { it.status == step }?.let { formatTime(it.createdAt) }.orEmpty() }, at, Modifier.padding(top = Space.l))
    if (s.status == "accepted" || s.status == "packed" && s.deliveryProblem == null) Text(
        if (s.riderChosen) "A delivery person has been chosen. You see who it is when your order leaves the shop." else if (s.status == "accepted") "The shop is getting your order ready." else "Packed and waiting to be picked up.",
        Modifier.padding(top = Space.xs), color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
    if (!onMap) { DeliveryCode(s, Modifier.padding(top = Space.s)); Bringer(s, Modifier.padding(top = Space.m)) }
    if (!onMap) s.rider?.let { r ->
        val at = r.place
        if (at != null) RiderMap(at, address.lat, address.lng, Modifier.padding(top = Space.m))
        else Text("Their location is not shared right now. You can call them.", Modifier.padding(top = Space.s), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    }
    HorizontalDivider(Modifier.padding(top = Space.m), color = Brand.Line)
    s.items.forEach { i ->
        Row(Modifier.padding(top = Space.m), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
            NetImage(i.imageUrl, null, Modifier.size(48.dp))
            Column(Modifier.weight(1f)) {
                Text("${i.qty} × ${i.name}", style = MaterialTheme.typography.titleSmall); Text(i.unit, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                if (s.status == "delivered" && i.productId > 0) TextButton({ onRate(i) }, contentPadding = PaddingValues(0.dp)) { Text("Rate this product") }
            }
            Text(rupees(i.lineTotal), style = MaterialTheme.typography.titleSmall)
        }
    }
    s.refunds.orEmpty().forEach {
        Column(Modifier.padding(top = Space.m).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Tone.Info.tint).padding(Space.m)) {
            if (it.detail.isNotBlank()) Text("Refunded: ${it.detail}", style = MaterialTheme.typography.bodyMedium)
            Text(when (it.status) { "processed" -> "Refund of ${rupees(it.amount)} sent · ref ${it.reference}"; "pending" -> "Refund of ${rupees(it.amount)} is being processed"; else -> "Refund closed: ${it.reference}" }, color = Tone.Info.ink, style = MaterialTheme.typography.titleSmall)
        }
    }
    s.removals.orEmpty().forEach { Text("Removed by the shop: ${it.qty} × ${it.name} (${rupees(it.amount)}). ${it.reason}", Modifier.padding(top = 4.dp), color = Brand.DeepOrange) }
    s.complaints.orEmpty().forEach { c ->
        Column(Modifier.padding(top = 10.dp).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.PeachTint).padding(12.dp)) {
            Text("You reported: ${problemLabel(c.kind)}", fontWeight = FontWeight.SemiBold); Text("Problem no. ${c.id}" + if (c.createdAt.isBlank()) "" else " · ${formatTime(c.createdAt)}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(c.detail)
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
    if (s.returnUntil != null && s.returns.orEmpty().none { it.isOpen }) SecondaryButton("Return or replace", onReturn, Modifier.fillMaxWidth().padding(top = Space.m), icon = AppIcons.Return)
    if ((s.status in steps || prepaid) && s.complaints.orEmpty().none { it.status == "open" }) SecondaryButton("Report a problem", onProblem, Modifier.fillMaxWidth().padding(top = Space.s), icon = AppIcons.Alert)
}

@Composable
private fun ProblemDialog(s: ShopOrder, vm: OrderVm, busy: Boolean, error: String?, onClose: () -> Unit) {
    var kind by rememberSaveable { mutableStateOf("") }
    var detail by rememberSaveable { mutableStateOf("") }
    var photo by rememberSaveable { mutableStateOf<Uri?>(null) }
    FormSheet("What went wrong?", "Send", onClose, { vm.report(s.id, kind, detail.trim(), photo, onClose) }, kind.isNotEmpty() && detail.isNotBlank(), busy) {
        Column { (if (s.status == "delivered") listOf("missing", "wrong", "damaged", "expired", "late", "payment", "other") else if (s.status in steps) listOf("late", "payment", "other") else listOf("payment")).forEach { k -> ChoiceRow(problemLabel(k), kind == k) { kind = k } } }
        Field(detail, { detail = it }, "Tell us more: which product, and what is wrong?", singleLine = false, max = 1000)
        PhotoPick(photo, busy) { photo = it }
        ErrorText(error)
    }
}

@Composable
private fun PhotoPick(photo: Uri?, busy: Boolean, onPick: (Uri) -> Unit) {
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) onPick(it) }
    photo?.let { AsyncImage(it, null, Modifier.height(120.dp).clip(MaterialTheme.shapes.medium)) }
    SecondaryButton(if (photo == null) "Add a photo (optional)" else "Change photo", { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth(), enabled = !busy, icon = AppIcons.Camera)
}

@Composable
private fun ReturnDialog(s: ShopOrder, vm: OrderVm, busy: Boolean, error: String?, onClose: () -> Unit) {
    var counts by rememberSaveable(stateSaver = jsonSaver<Map<Int, Int>>()) { mutableStateOf(emptyMap()) }
    var kind by rememberSaveable { mutableStateOf("return") }
    var detail by rememberSaveable { mutableStateOf("") }
    var photo by rememberSaveable { mutableStateOf<Uri?>(null) }
    val chosen = counts.filterValues { it > 0 }.map { ItemQty(it.key, it.value) }
    FormSheet("Return or replace", "Send", onClose, { vm.requestReturn(s.id, kind, detail.trim(), chosen, photo, onClose) }, chosen.isNotEmpty() && detail.isNotBlank(), busy) {
        s.returnUntil?.let { Notice("Possible until ${formatTime(it)}. Keep the product unused, with its tags and packing.", Tone.Info) }
        Column { listOf("return" to "I want my money back", "replace" to "I want a new one").forEach { (k, label) -> ChoiceRow(label, kind == k) { kind = k } } }
        Text("Which products?", style = MaterialTheme.typography.titleSmall)
        s.items.forEach { i ->
            val n = counts[i.id] ?: 0; val left = i.qty - i.refundedQty
            Row(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalAlignment = Alignment.CenterVertically) {
                NetImage(i.imageUrl, null, Modifier.size(44.dp))
                Column(Modifier.weight(1f)) { Text(i.name, style = MaterialTheme.typography.titleSmall); Text(if (!i.isReturnable) "Cannot be returned" else i.unit, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                if (i.isReturnable && left > 0) {
                    IconButton({ counts = counts + (i.id to n - 1) }, Modifier.semantics { contentDescription = tr("Remove one ${i.name}") }, enabled = n > 0) { Text("−", style = MaterialTheme.typography.titleLarge) }
                    Text("$n", fontWeight = FontWeight.Bold)
                    IconButton({ counts = counts + (i.id to n + 1) }, enabled = n < left) { Icon(Icons.Default.Add, tr("Add one more ${i.name}")) }
                }
            }
        }
        Field(detail, { detail = it }, "Why?", singleLine = false, max = 500)
        PhotoPick(photo, busy) { photo = it }
        ErrorText(error)
    }
}

@Composable
fun AddressesScreen(nav: NavHostController, vm: AddressVm = viewModel()) {
    val load by vm.addresses.state.collectAsStateWithLifecycle()
    val place by vm.store.place.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var editing by rememberSaveable(stateSaver = jsonSaver<Address?>()) { mutableStateOf(null) }
    var deleting by rememberSaveable(stateSaver = jsonSaver<Address?>()) { mutableStateOf(null) }
    editing?.let { a -> AddressForm(vm, a, place?.pincode.orEmpty(), onClose = { editing = null }, onSaved = { editing = null; if ((a.id == 0 || a.lat == null) && vm.store.place.value?.addressId != null) nav.popBackStack() }); return }
    deleting?.let { a -> ConfirmDialog("Delete this address?", a.oneLine, "Delete", { deleting = null }) { vm.delete(a) } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Delivery address", { nav.popBackStack() })
        Box(Modifier.padding(horizontal = Space.m)) { ErrorText(error) }
        LoadContent(load, { vm.addresses.refresh() }, Modifier.weight(1f), { SkeletonList(Modifier.weight(1f)) }) { list ->
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (list.isEmpty()) item { Column(Modifier.fillMaxWidth().padding(vertical = Space.xl), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("No saved addresses yet", style = MaterialTheme.typography.titleMedium)
                    Text("Add one, so that the shop knows where to come.", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                } }
                items(list, key = { it.id }) { a ->
                    val on = a.id == place?.addressId
                    Panel(Modifier.clip(MaterialTheme.shapes.large).then(if (on) Modifier.border(2.dp, Brand.Green, MaterialTheme.shapes.large) else Modifier).clickable(enabled = a.serviceable) { if (a.lat == null) editing = a else { vm.select(a); nav.popBackStack() } }) {
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.m)) {
                            Icon(if (a.label == "Home") Icons.Outlined.Home else if (a.label == "Work") AppIcons.Bank else Icons.Outlined.LocationOn, null, tint = if (a.serviceable) Brand.Green else Brand.Muted)
                            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s)) { Text(a.label, style = MaterialTheme.typography.titleMedium); if (on) StatusPill("approved", "Selected") }
                                Text("${a.recipient}, ${a.phone}", style = MaterialTheme.typography.bodyMedium); Text(a.oneLine, color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                                if (!a.serviceable) Text("We don't deliver here yet", color = Brand.Red, style = MaterialTheme.typography.bodyMedium)
                                else if (a.lat == null) Text("Press here to set its place on the map", color = Brand.DeepOrange, style = MaterialTheme.typography.titleSmall)
                            }
                            IconButton({ editing = a }) { Icon(Icons.Outlined.Edit, tr("Edit ${a.label}"), tint = Brand.Green) }
                            IconButton({ deleting = a }) { Icon(Icons.Outlined.Delete, tr("Delete ${a.label}"), tint = Brand.Muted) }
                        }
                    }
                }
                item { TextButton({ nav.navigate("location") }, Modifier.fillMaxWidth()) { Text("Just browse another area") } }
            }
            BottomActionBar { PrimaryButton("Add new address", { editing = Address() }, Modifier.fillMaxWidth(), icon = Icons.Default.Add) }
        }
    }
}

/** Keeps a half-filled form when the phone is turned. */
internal inline fun <reified T> jsonSaver() = Saver<T, String>({ AppJson.encodeToString(it) }, { AppJson.decodeFromString<T>(it) })

@Composable
private fun AddressForm(vm: AddressVm, a: Address, pincode: String, onClose: () -> Unit, onSaved: () -> Unit) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var f by rememberSaveable(stateSaver = jsonSaver<AddressInput>()) { mutableStateOf(AddressInput(a.label.ifBlank { "Home" }, a.recipient, a.phone, a.house, a.landmark, a.city, a.pincode.ifBlank { pincode }, a.lat, a.lng, a.area)) }
    var picking by rememberSaveable { mutableStateOf(false) }
    /** The pincode under the pin, when the phone knows it. */
    var pinned by rememberSaveable { mutableStateOf("") }
    // Here line1 holds only the house. Area, city and pincode follow the pin, so that they always belong together; the house stays as typed.
    val take = { p: com.sukoonmart.core.data.Place -> pinned = p.pincode; f = f.copy(area = p.area.ifBlank { f.area }.take(120), city = p.city.ifBlank { f.city }.take(60), pincode = p.pincode.takeIf { it.length == 6 } ?: f.pincode, lat = p.lat, lng = p.lng) }
    val whole = { f.copy(line1 = if (f.area.isBlank() || f.line1.contains(f.area.trim(), ignoreCase = true)) f.line1.trim() else "${f.line1.trim()}, ${f.area.trim()}", area = f.area.trim()) }
    LaunchedEffect(Unit) { vm.error.value = null }
    if (picking) { PickPlace(f.lat?.let { lat -> f.lng?.let { lat to it } }, { vm.near(f.pincode) }, { picking = false }) { take(it); picking = false }; return }
    androidx.activity.compose.BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(if (a.id == 0) "New address" else "Edit address", onClose)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            UseLocationButton(Modifier.fillMaxWidth(), { vm.error.value = it }) { take(it) }
            val lat = f.lat; val lng = f.lng
            if (lat != null && lng != null) {
                PlacesMap(MapPin(lat, lng, Icons.Default.Home, Brand.DeepOrange), null, "Your place on the map", height = 160.dp) { picking = true }
                TextButton({ picking = true }, Modifier.align(Alignment.End)) { Text("Move the pin") }
            } else SecondaryButton("Choose on the map", { picking = true }, Modifier.fillMaxWidth(), icon = Icons.Outlined.LocationOn)
            if (pinned.length == 6 && f.pincode.length == 6 && pinned != f.pincode) Notice("The pin is in $pinned, but the address says ${f.pincode}. Please check both.", Tone.Attention)
            SectionHeader("Delivery address")
            Field(f.area, { f = f.copy(area = it) }, "Area, street (from the map)", singleLine = false, max = 120)
            Field(f.line1, { f = f.copy(line1 = it) }, "House no., floor, building", singleLine = false, max = 125)
            Field(f.landmark, { f = f.copy(landmark = it) }, "Landmark (optional)", max = 120)
            Field(f.city, { f = f.copy(city = it) }, "City", max = 60)
            Field(f.pincode, { f = f.copy(pincode = it) }, "Pincode", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("Home", "Work", "Other").forEach { l -> FilterChip(f.label == l, { f = f.copy(label = l) }, { Text(l) }) } }
            SectionHeader("Who receives it?")
            Field(f.recipient, { f = f.copy(recipient = it) }, "Receiver's name", max = 80, icon = Icons.Outlined.Person)
            Field(f.phone, { f = f.copy(phone = it) }, "Receiver's mobile", keyboard = KeyboardType.Phone, max = 10, digitsOnly = true, icon = Icons.Outlined.Phone)
        }
        BottomActionBar {
            ErrorText(error)
            // Without the pin nobody can be led there, so it comes first.
            PrimaryButton(if (f.lat == null) "Next: your place on the map" else "Save address", { if (f.lat == null) picking = true else vm.save(a.id.takeIf { it != 0 }, whole(), onSaved) }, Modifier.fillMaxWidth(), f.line1.isNotBlank() && f.city.isNotBlank() && f.pincode.length == 6 && f.recipient.isNotBlank() && f.phone.length == 10, busy)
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
    val session = context.sukoon.session
    /** The sheet that is open: "name", "upi" or "". */
    var sheet by rememberSaveable { mutableStateOf("") }
    val edit = { what: String -> vm.error.value = null; sheet = what }
    load.data?.let { u ->
        if (sheet == "name") NameSheet(u.name, busy, error, { sheet = "" }) { vm.save(it) { sheet = "" } }
        if (sheet == "upi") UpiSheet(u.refundUpi, busy, error, { sheet = "" }) { vm.setRefundUpi(it) { sheet = "" } }
    }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Profile", null)
        LoadContent(load, { vm.user.refresh() }, waiting = { SkeletonList() }) { u ->
            Column(Modifier.verticalScroll(rememberScrollState()).padding(Space.m), Arrangement.spacedBy(Space.l)) {
                Panel {
                    Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(56.dp).clip(CircleShape).background(Brand.LeafTint), Alignment.Center) {
                            val first = u.name.trim().firstOrNull()
                            if (first == null) Icon(Icons.Outlined.Person, null, tint = Brand.DeepGreen) else androidx.compose.material3.Text(first.uppercase(), color = Brand.DeepGreen, style = MaterialTheme.typography.headlineMedium)
                        }
                        Column(Modifier.weight(1f)) {
                            if (u.name.isNotBlank()) androidx.compose.material3.Text(u.name, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text("+91 ${u.phone}", style = MaterialTheme.typography.bodyMedium); Text(u.email, color = Brand.Muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        IconButton({ edit("name") }) { Icon(Icons.Outlined.Edit, tr("Edit your name"), tint = Brand.Green) }
                    }
                }
                if (sheet.isEmpty()) error?.let { ErrorText(it) }
                SettingsGroup("Shopping") {
                    SettingsRow(AppIcons.Receipt, "Your orders") { nav.openTab("orders") }
                    SettingsRow(Icons.Outlined.LocationOn, "Delivery addresses") { nav.navigate("addresses") }
                    SettingsRow(Icons.Outlined.FavoriteBorder, "Wish list") { nav.navigate("wishlist") }
                    SettingsRow(Icons.Outlined.Star, "My reviews") { nav.navigate("my-reviews") }
                    if (rider) SettingsRow(AppIcons.Scooter, "My deliveries", onClick = onRide)
                }
                SettingsGroup("Money") {
                    SettingsRow(AppIcons.Wallet, "Wallet and invitations") { nav.navigate("wallet") }
                    SettingsRow(AppIcons.Tag, "Coupons") { nav.navigate("coupons") }
                    SettingsRow(AppIcons.Return, "UPI ID for refunds", body = u.refundUpi.ifBlank { "Not added yet" }) { edit("upi") }
                }
                val whatsapp = config.data?.supportWhatsapp.orEmpty(); val phone = config.data?.supportPhone.orEmpty()
                SettingsGroup("Support") {
                    SettingsRow(AppIcons.Alert, "Help and support", body = "Your problems, returns and refunds") { nav.navigate("support") }
                    if (whatsapp.isNotBlank()) SettingsRow(AppIcons.Chat, "WhatsApp support") { if (!openWhatsApp(context, whatsapp, "")) vm.error.value = "No app found to open WhatsApp." }
                    if (phone.isNotBlank()) SettingsRow(Icons.Outlined.Phone, "Call support", body = phone) { dial(context, phone) }
                }
                SettingsGroup("Settings") {
                    SettingsRow(Icons.Outlined.Notifications, "Notifications") { nav.navigate("news") }
                    SettingsRow(AppIcons.Filter, "Notification settings", body = "Sound and pop-ups on this phone") { openNotificationSettings(context) }
                    SettingsRow(AppIcons.Tag, "Tell me about offers", Modifier.toggleable(u.wantsOffers, !busy, Role.Switch) { vm.setOffers(it) }, "News about your orders always comes.", end = { Switch(u.wantsOffers, null, enabled = !busy) })
                    SettingsRow(AppIcons.Language, if (Lang.hindi) "Use in English" else "हिंदी में देखें") { session.setHindi(!Lang.hindi) }
                }
                SettingsGroup("Legal") { LegalLinks(Modifier.padding(horizontal = Space.s, vertical = Space.xs)) }
                Column {
                    SecondaryButton("Log out", { vm.logout() }, Modifier.fillMaxWidth(), icon = AppIcons.Logout, danger = true)
                    Box(Modifier.fillMaxWidth(), Alignment.Center) { DeleteAccountButton() }
                }
            }
        }
    }
}

@Composable
private fun NameSheet(saved: String, busy: Boolean, error: String?, onClose: () -> Unit, onSave: (String) -> Unit) {
    var name by rememberSaveable { mutableStateOf(saved) }
    FormSheet("Edit your name", "Save", onClose, { onSave(name.trim()) }, name.isNotBlank() && name != saved, busy) { Field(name, { name = it }, "Your name", max = 80, icon = Icons.Outlined.Person); ErrorText(error) }
}
@Composable
private fun UpiSheet(saved: String, busy: Boolean, error: String?, onClose: () -> Unit, onSave: (String) -> Unit) {
    var upi by rememberSaveable { mutableStateOf(saved) }
    FormSheet("UPI ID for refunds", "Save UPI ID", onClose, { onSave(upi) }, upi != saved && validUpi(upi), busy) { UpiField(upi) { upi = it }; ErrorText(error) }
}
