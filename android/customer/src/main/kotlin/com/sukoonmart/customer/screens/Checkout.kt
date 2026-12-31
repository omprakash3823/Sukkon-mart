package com.sukoonmart.customer.screens

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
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
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.*
import kotlinx.coroutines.delay

@Composable
fun CartScreen(nav: NavHostController, vm: CartVm = viewModel()) {
    val cart by vm.store.cart.collectAsStateWithLifecycle()
    val place by vm.store.place.collectAsStateWithLifecycle()
    val load by vm.quote.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val method by vm.method.collectAsStateWithLifecycle()
    val note by vm.note
    val checkPhone by vm.checkPhone.collectAsStateWithLifecycle()
    /** The order that was just placed and needs nothing more. It is confirmed for a moment, then its page opens. */
    var placed by rememberSaveable { mutableIntStateOf(0) }
    val open = { id: Int -> nav.navigate("order/$id") { popUpTo("home") } }
    val order = { vm.placeOrder { o -> if (o.needsPayment) { open(o.id); nav.navigate("pay/${o.id}") } else placed = o.id } }
    if (placed != 0) { OrderPlaced { open(placed) }; return }
    if (checkPhone) PhoneCheckDialog({ vm.checkPhone.value = false }) { vm.checkPhone.value = false; order() }
    val coupon by vm.coupon.collectAsStateWithLifecycle()
    val slot by vm.slot.collectAsStateWithLifecycle()
    val later by vm.later.collectAsStateWithLifecycle()
    val useWallet by vm.useWallet.collectAsStateWithLifecycle()
    val options by vm.options.state.collectAsStateWithLifecycle()
    val changed by vm.changed.collectAsStateWithLifecycle()
    val guest = !isLoggedIn(); val login = LocalLogin.current
    val toPlace = { nav.navigate(if (guest) "location" else "addresses") }
    val gstBill by vm.gstBill.collectAsStateWithLifecycle()
    val buyerGstin by vm.buyerGstin
    val buyerName by vm.buyerName
    val buyerAddress by vm.buyerAddress
    val gstReady = !gstBill || (buyerGstin.length == 15 && buyerName.trim().length >= 3 && Regex("\\b[1-9]\\d{5}\\b").containsMatchIn(buyerAddress))
    Column(Modifier.fillMaxSize().background(Brand.Canvas).imePadding()) {
        BackBar("Your cart", { nav.popBackStack() })
        if (cart.isEmpty()) { Message("Your cart is empty", "Add a few things and they will show up here.", action = "Start shopping", icon = AppIcons.Bag) { nav.openTab("home") }; return@Column }
        LoadContent(load, { vm.quote.refresh() }, Modifier.weight(1f), { SkeletonList(Modifier.weight(1f)) }) { q ->
            val methods = listOfNotNull("cod".takeIf { q.codEnabled }, "online".takeIf { q.onlineEnabled }, "upi".takeIf { q.upiEnabled })
            // Only a chosen time is possible while a shop is closed.
            val closed = q.needsSlot || slot != null && cart.values.any { !it.product.vendorOpen }
            LaunchedEffect(closed) { if (closed && !later) vm.schedule() }
            LaunchedEffect(methods) { if (method !in methods) methods.firstOrNull()?.let { vm.method.value = it } }
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
                q.freeAbove?.takeIf { q.subtotal > 0 }?.let { item { FreeDelivery(q.subtotal, it, q.deliveryFee == 0) } }
                changed.filterKeys { it in cart }.values.takeIf { it.isNotEmpty() }?.let { list -> item { Notice(tr("Prices changed since you added these") + ": " + list.joinToString(", ") { "${it.name} ${rupees(it.was)} → ${rupees(it.now)}" }, Tone.Attention) } }
                val shops = cart.values.groupBy { it.product.vendorName }
                items(shops.entries.toList(), key = { it.key }) { (shop, lines) -> ShopLines(shop, lines, q) { vm.store.setQty(it, 0) } }
                item { WhenPanel(options, q.etaMinutes, later, slot, closed, vm::getNow, vm::schedule) { vm.slot.value = it } }
                item {
                    Panel {
                        PanelTitle(Icons.Outlined.LocationOn, if (place?.addressId == null && !guest) "Add a delivery address" else "Delivering to", if (place?.addressId == null && !guest) "Choose" else "Change") { toPlace() }
                        Text(place?.label.orEmpty(), color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                        Field(note, { vm.note.value = it }, "Note for the store (optional)", Modifier.padding(top = Space.s), max = 200)
                        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.spacedBy(Space.s)) {
                            listOf("Leave it at the door", "Call when you arrive", "Please don't ring the bell").map { tr(it) }.forEach { wish ->
                                val on = wish in note
                                FilterChip(on, { vm.note.value = if (on) note.replace(wish, "").replace(". .", ".").trim(' ', '.') else listOf(note.trim().trimEnd('.'), wish).filter { it.isNotBlank() }.joinToString(". ").take(200) }, { Text(wish) })
                            }
                        }
                    }
                }
                item { CouponPanel(q, coupon, options.data?.coupons.orEmpty(), load.loading) { vm.coupon.value = it } }
                item {
                    Panel {
                        PanelTitle(AppIcons.Wallet, "Pay with")
                        Column(Modifier.padding(top = Space.s), Arrangement.spacedBy(Space.s)) {
                            if (q.walletUsable > 0 || useWallet) Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.LeafTint).toggleable(useWallet, role = Role.Switch) { vm.useWallet.value = it }.padding(horizontal = Space.m, vertical = Space.xs), verticalAlignment = Alignment.CenterVertically) {
                                Text("Use ${rupees(q.walletUsable)} from your wallet", Modifier.weight(1f), Brand.DeepGreen, MaterialTheme.typography.titleSmall)
                                Switch(useWallet, null, Modifier.padding(vertical = Space.xs))
                            }
                            if (q.codEnabled) PayOption(AppIcons.Box, "Cash on delivery", "Pay when your order arrives", method == "cod") { vm.method.value = "cod" }
                            q.codLimit?.let { Text("Cash on delivery is only for orders up to ${rupees(it)}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                            if (q.onlineEnabled) PayOption(AppIcons.Bank, "Pay online", "UPI, card or net banking. Your order starts at once.", method == "online") { vm.method.value = "online" }
                            if (q.upiEnabled) PayOption(AppIcons.Receipt, if (q.onlineEnabled) "UPI transfer" else "UPI", "Pay by QR or any UPI app, then share the UTR", method == "upi") { vm.method.value = "upi" }
                            if (methods.isEmpty()) Text("No payment method is available right now", color = Brand.Red)
                        }
                    }
                }
                item {
                    Panel {
                        Row(Modifier.toggleable(gstBill, role = Role.Switch, onValueChange = vm::wantGstBill), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                            Icon(AppIcons.Document, null, tint = Brand.Green)
                            Column(Modifier.weight(1f)) { Text("Buying for a business?", style = MaterialTheme.typography.titleSmall); Text("Get a bill with your GSTIN", style = MaterialTheme.typography.bodySmall, color = Brand.Muted) }
                            Switch(gstBill, null)
                        }
                        AnimatedVisibility(gstBill) {
                            Column(Modifier.padding(top = Space.s), Arrangement.spacedBy(Space.xs)) {
                                Field(buyerGstin, { vm.buyerGstin.value = it }, "Your GSTIN", max = 15, capitals = true)
                                Field(buyerName, { vm.buyerName.value = it }, "Business name", max = 120)
                                Field(buyerAddress, { vm.buyerAddress.value = it }, "Registered address with pincode", max = 250)
                            }
                        }
                    }
                }
                item { Bill(q) }
            }
            BottomActionBar {
                ErrorText(error)
                ErrorText(load.error)
                // Only the first thing that is still in the way, so that it is clear what to do next.
                val missing = when {
                    !q.needsSlot && q.items.any { it.problem != null } -> "Some products cannot be bought now. Change or remove them above."
                    q.needsSlot -> if (slot == null) "A shop is closed now. Choose a delivery time above." else "A shop is closed at this time. Choose another delivery time above."
                    later && slot == null -> "Choose a delivery time above, or Get it now."
                    q.subtotal < q.minOrder -> "Minimum order here is ${rupees(q.minOrder)}"
                    methods.isEmpty() -> "No payment method is available right now"
                    !gstReady -> "Enter your 15-character GSTIN, business name and registered address with pincode"
                    else -> null
                }
                if (missing != null && load.error == null) Notice(missing, Tone.Attention, Modifier.padding(bottom = Space.s))
                Row(horizontalArrangement = Arrangement.spacedBy(Space.l), verticalAlignment = Alignment.CenterVertically) {
                    // Faded while it may not be right any more.
                    Column(Modifier.alpha(if (load.loading || load.error != null) .4f else 1f)) { Text("To pay", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(rupees(q.total), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1) }
                    if (load.error != null) PrimaryButton("Try again", { vm.quote.refresh() }, Modifier.weight(1f), busy = load.loading)
                    else if (guest) PrimaryButton("Log in to order", login, Modifier.weight(1f))
                    else if (place?.addressId == null) PrimaryButton("Choose delivery address", { nav.navigate("addresses") }, Modifier.weight(1f))
                    else if (place?.lat == null) PrimaryButton("Set your place on the map", { nav.navigate("addresses") }, Modifier.weight(1f)) // saved before the map was asked for
                    else PrimaryButton(if (method != "cod") "Continue to pay" else "Place order", { order() }, Modifier.weight(1f), q.canCheckout && (!later || slot != null) && method in methods && gstReady && !load.loading, busy || load.loading)
                }
            }
        }
    }
}

@Composable
private fun OrderPlaced(onDone: () -> Unit) {
    val done by rememberUpdatedState(onDone)
    var shown by remember { mutableStateOf(false) }
    val size by animateFloatAsState(if (shown) 1f else .8f, spring(Spring.DampingRatioMediumBouncy), label = "placed")
    LaunchedEffect(Unit) { shown = true; delay(1600); done() }
    BackHandler { done() }
    Message("Order placed", "You can follow it on the next page.", Modifier.background(Color.White).graphicsLayer { scaleX = size; scaleY = size }, icon = Icons.Default.Check)
}

/** What a card is about, with something like "Change" at the end. */
@Composable
private fun PanelTitle(icon: ImageVector, text: String, action: String? = null, onAction: () -> Unit = {}) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
    Icon(icon, null, tint = Brand.Green)
    Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    if (action != null) TextButton(onAction) { Text(action) }
}

/** How much is still missing for free delivery. */
@Composable
private fun FreeDelivery(subtotal: Int, from: Int, free: Boolean) = Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(if (free) Brand.LeafTint else Brand.PeachTint).padding(horizontal = Space.l, vertical = Space.m), Arrangement.spacedBy(Space.s)) {
    val ink = if (free) Brand.DeepGreen else Brand.DeepOrange
    Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
        Icon(AppIcons.Scooter, null, tint = ink)
        Text(if (free) "You get free delivery" else "Add ${rupees(from - subtotal)} more for free delivery", color = ink, style = MaterialTheme.typography.titleSmall)
    }
    if (!free) LinearProgressIndicator({ (subtotal.toFloat() / from).coerceIn(0f, 1f) }, Modifier.fillMaxWidth(), color = Brand.DeepOrange, trackColor = Color.White, drawStopIndicator = {})
}

@Composable
private fun ShopLines(shop: String, lines: List<CartLine>, q: Quote, onRemove: (Product) -> Unit) = Panel {
    PanelTitle(AppIcons.Shop, shop)
    Text("Delivery in about ${q.etaMinutes} minutes", Modifier.padding(start = 36.dp), style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
    lines.forEachIndexed { i, line ->
        val p = line.product
        val problem = q.items.firstOrNull { it.productId == p.id && it.qty == line.qty }?.problem
        if (i > 0) HorizontalDivider(Modifier.padding(top = Space.m), color = Brand.Line)
        Row(Modifier.padding(top = Space.m), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
            NetImage(p.imageUrl, null, Modifier.size(60.dp).alpha(if (problem == null) 1f else .5f))
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(p.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(p.label, style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                PriceRow(p.price, p.mrp)
                if (problem != null) Text(problem, color = Brand.Red, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
            }
            if (problem != null && !p.available || problem == "No longer available here") TextButton({ onRemove(p) }) { Text("Remove", color = Brand.Red) } else CartQty(p, Modifier.width(108.dp))
        }
    }
}

/** From the full price down to what is paid. All amounts come from the server. */
@Composable
private fun Bill(q: Quote) = Panel {
    PanelTitle(AppIcons.Receipt, "Bill")
    Spacer(Modifier.height(Space.s))
    val offMrp = q.savings - q.discount // savings counts the coupon too
    if (offMrp > 0) { AmountRow("MRP total", rupees(q.subtotal + offMrp)); AmountRow("Discount on MRP", "-" + rupees(offMrp), color = Brand.DeepGreen) }
    else AmountRow("Items", rupees(q.subtotal))
    if (q.discount > 0) AmountRow("Coupon ${q.coupon?.code.orEmpty()}", "-" + rupees(q.discount), color = Brand.DeepGreen)
    AmountRow("Delivery fee", if (q.deliveryFee == 0) "FREE" else rupees(q.deliveryFee), color = if (q.deliveryFee == 0) Brand.DeepGreen else Color.Unspecified)
    if (q.wallet > 0) AmountRow("Wallet", "-" + rupees(q.wallet), color = Brand.DeepGreen)
    HorizontalDivider(Modifier.padding(vertical = Space.s), color = Brand.Line)
    AmountRow("To pay", rupees(q.total), strong = true)
    if (q.savings > 0) Notice("You save ${rupees(q.savings)} on this order", Tone.Good, Modifier.padding(top = Space.s), AppIcons.Tag)
}

@Composable
private fun CouponPanel(q: Quote, code: String, offers: List<Coupon>, loading: Boolean, onUse: (String) -> Unit) = Panel {
    var typed by rememberSaveable { mutableStateOf("") }
    var all by rememberSaveable { mutableStateOf(false) }
    if (code.isNotEmpty()) {
        PanelTitle(AppIcons.Tag, code, "Remove") { typed = ""; onUse("") }
        if (!loading) q.coupon?.let { c -> if (c.problem != null) ErrorText(c.problem) else Text("You save ${rupees(q.discount)} with this coupon", color = Brand.DeepGreen, style = MaterialTheme.typography.titleSmall) }
    } else {
        PanelTitle(AppIcons.Tag, "Coupon")
        Row(Modifier.padding(top = Space.xs), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.s)) {
            Field(typed, { typed = it.filterNot(Char::isWhitespace) }, "Coupon code", Modifier.weight(1f), max = 20, capitals = true)
            TextButton({ onUse(typed.uppercase()) }, enabled = typed.length >= 3) { Text("Use") }
        }
        (if (all) offers else offers.take(2)).forEach { c ->
            Row(Modifier.padding(top = Space.s).fillMaxWidth().clip(MaterialTheme.shapes.medium).border(1.dp, Brand.Line, MaterialTheme.shapes.medium).padding(start = Space.m, top = Space.s, bottom = Space.s, end = Space.xs), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(c.code, color = Brand.DeepGreen, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    if (c.title.isNotBlank()) Text(c.title, style = MaterialTheme.typography.bodySmall)
                    Text(couponTerms(c), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                }
                TextButton({ onUse(c.code) }) { Text("Use") }
            }
        }
        if (!all && offers.size > 2) TextButton({ all = true }, Modifier.align(Alignment.CenterHorizontally)) { Text("See all offers") }
    }
}

/** Right away, or at a time the customer chooses. */
@Composable
private fun WhenPanel(options: com.sukoonmart.core.data.Load<CheckoutOptions>, eta: Int, later: Boolean, chosen: Slot?, closed: Boolean, onNow: () -> Unit, onLater: () -> Unit, onChoose: (Slot) -> Unit) = Panel {
    val slots = options.data?.slots
    PanelTitle(AppIcons.Clock, "When should it come?")
    Row(Modifier.fillMaxWidth().padding(top = Space.s).height(IntrinsicSize.Min), Arrangement.spacedBy(Space.s)) {
        WhenCard(AppIcons.Scooter, "Get it now", if (closed) "A shop is closed now" else "In about $eta minutes, live on the map", !later, !closed, Modifier.weight(1f), onNow)
        WhenCard(AppIcons.Clock, "Schedule delivery", if (slots?.isEmpty() == true) "No delivery times right now" else chosen?.let { slotLabel(it.startsAt, it.endsAt) } ?: "Choose a day and time", later, slots?.isEmpty() != true, Modifier.weight(1f), onLater)
    }
    if (later && slots == null) { if (options.loading) LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = Space.m)) else ErrorText(options.error) }
    if (later) slots.orEmpty().groupBy { it.date }.forEach { (date, list) ->
        Text(when (date) { java.time.LocalDate.now().toString() -> "Today"; java.time.LocalDate.now().plusDays(1).toString() -> "Tomorrow"; else -> dayLabel(date) }, Modifier.padding(top = Space.m), color = Brand.Muted, style = MaterialTheme.typography.titleSmall)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Space.s)) {
            list.forEach { s -> FilterChip(chosen?.id == s.id && chosen.date == s.date, { onChoose(s) }, { Text(slotLabel(s.startsAt, s.endsAt).substringAfter(", ") + if (s.isFull) " (full)" else "") }, enabled = !s.isFull) }
        }
    }
}
@Composable
private fun WhenCard(icon: ImageVector, title: String, body: String, selected: Boolean, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) = Column(
    modifier.fillMaxHeight().alpha(if (enabled) 1f else .5f).clip(MaterialTheme.shapes.medium).background(if (selected) Brand.LeafTint else Color.White).border(if (selected) 2.dp else 1.dp, if (selected) Brand.Green else Brand.Line, MaterialTheme.shapes.medium)
        .selectable(selected, enabled = enabled, role = Role.RadioButton, onClick = onClick).padding(Space.m),
    Arrangement.spacedBy(Space.xs),
) {
    Icon(icon, null, tint = Brand.Green)
    Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
    Text(body, style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
}

@Composable
private fun PayOption(icon: ImageVector, title: String, body: String, selected: Boolean, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(if (selected) Brand.LeafTint else Color.White).border(if (selected) 2.dp else 1.dp, if (selected) Brand.Green else Brand.Line, MaterialTheme.shapes.medium)
        .selectable(selected, role = Role.RadioButton, onClick = onClick).heightIn(min = 56.dp).padding(horizontal = Space.m, vertical = 10.dp),
    Arrangement.spacedBy(Space.m), Alignment.CenterVertically,
) {
    Icon(icon, null, tint = Brand.Green)
    Column(Modifier.weight(1f)) { Text(title, style = MaterialTheme.typography.titleSmall); Text(body, style = MaterialTheme.typography.bodySmall, color = Brand.Muted) }
    RadioButton(selected, null)
}

/** The payment itself happens on Razorpay's page in the browser. This screen waits for the server to see the money. */
@Composable
private fun OnlinePay(o: Order, busy: Boolean, error: String?, vm: OrderVm) {
    val context = LocalContext.current
    var opened by rememberSaveable { mutableStateOf(false) }
    Poll(4) { vm.checkPaid() }
    Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Panel {
            Text("Pay ${rupees(o.total)}", style = MaterialTheme.typography.headlineMedium)
            Text("Order ${o.code}" + (o.paymentDueAt?.let { " · pay before ${formatTime(it)}" } ?: ""), color = Brand.Muted)
            Text("A secure Razorpay page opens in your browser. Pay there by UPI, card or net banking and then come back to this app.", Modifier.padding(top = 10.dp))
            ErrorText(error)
            PrimaryButton(if (opened) "Open the payment page again" else "Pay now", { vm.payOnline { url -> if (openLink(context, url)) opened = true else vm.error.value = "No browser found on this phone." } }, Modifier.fillMaxWidth().padding(top = 12.dp), busy = busy)
        }
        if (opened) Panel {
            Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp); Text("Waiting for your payment…", Modifier.padding(start = 12.dp), fontWeight = FontWeight.SemiBold) }
            Text("Did the payment fail? Open the payment page again.", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall)
            Text("This page goes on by itself. If money left your account but the order is cancelled, you get it back.", Modifier.padding(top = 8.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** How a payment stands once there is nothing more to pay. It says only what the server has confirmed. */
@Composable
private fun PayResult(o: Order, onOpen: () -> Unit) = when {
    o.status == "cancelled" -> Message("This order was cancelled", "It was not paid in time, or it was cancelled. If money left your account, you get it back.", action = "View order", icon = Icons.Default.Close, tone = Tone.Bad, onAction = onOpen)
    o.status == "awaiting_payment" -> Message("We are checking your payment", "Thank you. Your order starts once we have confirmed it. We will tell you.", action = "View order", icon = AppIcons.Clock, tone = Tone.Attention, onAction = onOpen)
    else -> Message("Payment received", "Your order has been sent to the shop.", action = "View order", icon = Icons.Default.Check, onAction = onOpen)
}

@Composable
fun PayScreen(nav: NavHostController, vm: OrderVm = viewModel()) {
    val load by vm.order.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var utr by rememberSaveable { mutableStateOf("") }
    var shot by rememberSaveable { mutableStateOf<Uri?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) shot = it }
    // The time to pay can run out while this page is open.
    Poll(15) { vm.order.refresh(quiet = load.data != null) }
    Column(Modifier.fillMaxSize().background(Brand.Canvas).imePadding()) {
        BackBar(if (load.data?.paymentMethod == "online") "Pay online" else "Pay by UPI", { nav.popBackStack() })
        LoadContent(load, { vm.order.refresh() }, waiting = { SkeletonList() }) { o ->
            if (!o.needsPayment) { PayResult(o) { nav.popBackStack() }; return@LoadContent }
            if (o.paymentMethod == "online") { OnlinePay(o, busy, error, vm); return@LoadContent }
            val upi = o.upi
            if (upi == null) { Message("UPI is not available right now", "Please try again later or contact us.", action = "View order", icon = AppIcons.Alert, tone = Tone.Attention) { nav.popBackStack() }; return@LoadContent }
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (o.paymentStatus == "rejected") { Notice("Your last payment was not accepted", Tone.Bad); o.payment?.note?.takeIf { it.isNotBlank() }?.let { Panel { Text(it) } } }
                Panel {
                    Text("Step 1: Pay ${rupees(o.total)}", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("Order ${o.code}" + (o.paymentDueAt?.let { " · pay before ${formatTime(it)}" } ?: ""), color = Brand.Muted)
                    AsyncImage(imageUrl(upi.qrUrl ?: "/api/v1/orders/${o.id}/upi-qr.png"), "UPI QR code", Modifier.padding(vertical = Space.m).border(1.dp, Brand.Line, MaterialTheme.shapes.medium).padding(Space.m).size(208.dp).align(Alignment.CenterHorizontally))
                    SelectionContainer(Modifier.align(Alignment.CenterHorizontally)) { Text(upi.id, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center) }
                    Text(upi.name, Modifier.align(Alignment.CenterHorizontally), color = Brand.Muted)
                    SecondaryButton("Open a UPI app", {
                        try { context.startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, upi.uri.toUri()), "Pay with")) } catch (_: ActivityNotFoundException) { vm.error.value = "No UPI app found on this phone. Scan the QR code instead." }
                    }, Modifier.fillMaxWidth().padding(top = Space.m))
                }
                Panel {
                    Text("Step 2: Tell us you paid", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Field(utr, { utr = it }, "UTR / reference number", Modifier.padding(top = 8.dp), KeyboardType.Ascii, 24, help = "The 12-digit number on your UPI receipt", capitals = true)
                    shot?.let { AsyncImage(it, "Your screenshot", Modifier.padding(vertical = 8.dp).height(160.dp).clip(MaterialTheme.shapes.medium)) }
                    SecondaryButton(if (shot == null) "Add payment screenshot" else "Change screenshot", { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth().padding(top = Space.xs), icon = AppIcons.Camera)
                    ErrorText(error)
                    PrimaryButton("Submit payment details", { vm.pay(utr.trim(), shot) {} }, Modifier.fillMaxWidth().padding(top = 8.dp), utr.trim().length >= 10, busy)
                    Text("We check every payment by hand. Your order starts once it is confirmed.", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                }
            }
        }
    }
}
