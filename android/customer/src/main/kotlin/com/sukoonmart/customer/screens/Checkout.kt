package com.sukoonmart.customer.screens

import android.content.ActivityNotFoundException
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
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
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
fun CartScreen(nav: NavHostController, vm: CartVm = viewModel()) {
    val cart by vm.store.cart.collectAsStateWithLifecycle()
    val place by vm.store.place.collectAsStateWithLifecycle()
    val load by vm.quote.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val method by vm.method.collectAsStateWithLifecycle()
    val note by vm.note
    val checkPhone by vm.checkPhone.collectAsStateWithLifecycle()
    val order = { vm.placeOrder { o -> nav.navigate("order/${o.id}") { popUpTo("home") }; if (o.needsPayment) nav.navigate("pay/${o.id}") } }
    if (checkPhone) PhoneCheckDialog({ vm.checkPhone.value = false }) { vm.checkPhone.value = false; order() }
    val coupon by vm.coupon.collectAsStateWithLifecycle()
    val slot by vm.slot.collectAsStateWithLifecycle()
    val useWallet by vm.useWallet.collectAsStateWithLifecycle()
    val options by vm.options.state.collectAsStateWithLifecycle()
    val gstBill by vm.gstBill.collectAsStateWithLifecycle()
    val buyerGstin by vm.buyerGstin
    val buyerName by vm.buyerName
    val buyerAddress by vm.buyerAddress
    val gstReady = !gstBill || (buyerGstin.length == 15 && buyerName.trim().length >= 3 && Regex("\\b[1-9]\\d{5}\\b").containsMatchIn(buyerAddress))
    Column(Modifier.fillMaxSize().background(Brand.Canvas).imePadding()) {
        BackBar("Your cart", { nav.popBackStack() })
        if (cart.isEmpty()) { Message("Your cart is empty", "Add a few things and they will show up here.", action = "Start shopping") { nav.openTab("home") }; return@Column }
        LoadContent(load, { vm.quote.refresh() }, Modifier.weight(1f)) { q ->
            val methods = listOfNotNull("cod".takeIf { q.codEnabled }, "online".takeIf { q.onlineEnabled }, "upi".takeIf { q.upiEnabled })
            LaunchedEffect(methods) { if (method !in methods) methods.firstOrNull()?.let { vm.method.value = it } }
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val shops = cart.values.groupBy { it.product.vendorName }
                items(shops.entries.toList(), key = { it.key }) { (shop, lines) ->
                    Panel {
                        Text(shop, fontWeight = FontWeight.Bold)
                        Text("Delivery in about ${q.etaMinutes} minutes", style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                        lines.forEach { line ->
                            val p = line.product
                            val problem = q.items.firstOrNull { it.productId == p.id && it.qty == line.qty }?.problem
                            Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                NetImage(p.imageUrl, null, Modifier.size(56.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(p.name, fontWeight = FontWeight.SemiBold); Text(p.label, style = MaterialTheme.typography.bodySmall, color = Brand.Muted); PriceRow(p.price, p.mrp)
                                    if (problem != null) Text(problem, color = Brand.Red, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
                                }
                                if (problem != null && !p.available || problem == "No longer available here") TextButton({ vm.store.setQty(p, 0) }) { Text("Remove") } else CartQty(p)
                            }
                        }
                    }
                }
                item { CouponPanel(q, coupon, options.data?.coupons.orEmpty(), load.loading) { vm.coupon.value = it } }
                item {
                    Panel {
                        Text("Bill", fontWeight = FontWeight.Bold)
                        AmountRow("Items", rupees(q.subtotal))
                        AmountRow("Delivery fee", if (q.deliveryFee == 0) "FREE" else rupees(q.deliveryFee))
                        q.freeAbove?.takeIf { q.deliveryFee > 0 }?.let { Text("Add ${rupees(it - q.subtotal)} more for free delivery", color = Brand.DeepOrange, style = MaterialTheme.typography.bodySmall) }
                        if (q.discount > 0) AmountRow("Coupon ${q.coupon?.code.orEmpty()}", "-" + rupees(q.discount), color = Brand.DeepGreen)
                        if (q.walletUsable > 0 || useWallet) Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Use ${rupees(q.walletUsable)} from your wallet", Modifier.weight(1f), color = Brand.DeepGreen, fontWeight = FontWeight.SemiBold)
                            Switch(useWallet, { vm.useWallet.value = it })
                        }
                        if (q.wallet > 0) AmountRow("Wallet", "-" + rupees(q.wallet), color = Brand.DeepGreen)
                        HorizontalDivider(Modifier.padding(vertical = 6.dp))
                        AmountRow("To pay", rupees(q.total), strong = true)
                        if (q.savings > 0) Text("You save ${rupees(q.savings)} on this order", color = Brand.DeepGreen, fontWeight = FontWeight.SemiBold)
                    }
                }
                item {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(if (place?.addressId == null) "Add a delivery address" else "Delivering to", fontWeight = FontWeight.Bold)
                                Text(place?.label.orEmpty(), color = Brand.Muted)
                            }
                            TextButton({ nav.navigate("addresses") }) { Text(if (place?.addressId == null) "Choose" else "Change") }
                        }
                    }
                }
                options.data?.slots?.takeIf { it.isNotEmpty() }?.let { slots -> item { SlotPanel(slots, slot, q.needsSlot || slot != null && cart.values.any { !it.product.vendorOpen }) { vm.slot.value = it } } }
                item {
                    Panel {
                        Text("Pay with", fontWeight = FontWeight.Bold)
                        if (q.codEnabled) PayOption("Cash on delivery", "Pay when your order arrives", method == "cod") { vm.method.value = "cod" }
                        q.codLimit?.let { Text("Cash on delivery is only for orders up to ${rupees(it)}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        if (q.onlineEnabled) PayOption("Pay online", "UPI, card or net banking. Your order starts at once.", method == "online") { vm.method.value = "online" }
                        if (methods.isEmpty()) Text("No payment method is available right now", color = Brand.Red)
                        if (q.upiEnabled) PayOption(if (q.onlineEnabled) "UPI transfer" else "UPI", "Pay by QR or any UPI app, then share the UTR", method == "upi") { vm.method.value = "upi" }
                        Field(note, { vm.note.value = it }, "Note for the store (optional)", max = 200)
                    }
                }
                item {
                    Panel {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text("Buying for a business?", fontWeight = FontWeight.Bold); Text("Get a bill with your GSTIN", style = MaterialTheme.typography.bodySmall, color = Brand.Muted) }
                            Switch(gstBill, vm::wantGstBill)
                        }
                        if (gstBill) {
                            Field(buyerGstin, { vm.buyerGstin.value = it }, "Your GSTIN", max = 15, capitals = true)
                            Field(buyerName, { vm.buyerName.value = it }, "Business name", max = 120)
                            Field(buyerAddress, { vm.buyerAddress.value = it }, "Registered address with pincode", max = 250)
                        }
                    }
                }
            }
            Column(Modifier.background(MaterialTheme.colorScheme.surface).navigationBarsPadding().padding(12.dp)) {
                ErrorText(error)
                if (q.subtotal < q.minOrder) Text("Minimum order here is ${rupees(q.minOrder)}", Modifier.padding(bottom = 6.dp), color = Brand.DeepOrange)
                if (q.needsSlot) Text(if (slot == null) "A shop is closed now. Choose a delivery time above." else "A shop is closed at this time. Choose another delivery time above.", Modifier.padding(bottom = 6.dp), color = Brand.DeepOrange)
                if (!gstReady) Text("Enter your 15-character GSTIN, business name and registered address with pincode", Modifier.padding(bottom = 6.dp), color = Brand.DeepOrange)
                if (place?.addressId == null) PrimaryButton("Choose delivery address", { nav.navigate("addresses") }, Modifier.fillMaxWidth())
                else PrimaryButton(if (method != "cod") "Continue to pay ${rupees(q.total)}" else "Place order · ${rupees(q.total)}", { order() }, Modifier.fillMaxWidth(), q.canCheckout && method in methods && gstReady && !load.loading && load.error == null, busy || load.loading)
                ErrorText(load.error)
            }
        }
    }
}

@Composable
private fun CouponPanel(q: Quote, code: String, offers: List<Coupon>, loading: Boolean, onUse: (String) -> Unit) = Panel {
    var typed by rememberSaveable { mutableStateOf("") }
    Text("Coupon", fontWeight = FontWeight.Bold)
    if (code.isNotEmpty()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(code, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
            TextButton({ typed = ""; onUse("") }) { Text("Remove") }
        }
        if (!loading) q.coupon?.let { c -> if (c.problem != null) ErrorText(c.problem) else Text("You save ${rupees(q.discount)} with this coupon", color = Brand.DeepGreen, fontWeight = FontWeight.SemiBold) }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Field(typed, { typed = it.filterNot(Char::isWhitespace) }, "Coupon code", Modifier.weight(1f), max = 20, capitals = true)
            TextButton({ onUse(typed.uppercase()) }, enabled = typed.length >= 3) { Text("Use") }
        }
        offers.forEach { c ->
            Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(c.code, fontWeight = FontWeight.SemiBold)
                    if (c.title.isNotBlank()) Text(c.title, style = MaterialTheme.typography.bodySmall)
                    val off = if (c.kind == "percent") "${plainRupees(c.value)}% off" else "${rupees(c.value)} off"
                    Text(listOfNotNull(off, c.maxDiscount?.let { "at most ${rupees(it)}" }, c.minSubtotal.takeIf { it > 0 }?.let { "from ${rupees(it)}" }, "first order only".takeIf { c.firstOrderOnly }, c.endsOn?.let { "until ${dayLabel(it)}" }).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                }
                TextButton({ onUse(c.code) }) { Text("Use") }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SlotPanel(slots: List<Slot>, chosen: Slot?, closed: Boolean, onChoose: (Slot?) -> Unit) = Panel {
    Text("When should it come?", fontWeight = FontWeight.Bold)
    if (!closed || chosen == null) FilterChip(chosen == null, { onChoose(null) }, { Text("As soon as possible") }, enabled = !closed)
    slots.groupBy { it.date }.forEach { (date, list) ->
        Text(when (date) { java.time.LocalDate.now().toString() -> "Today"; java.time.LocalDate.now().plusDays(1).toString() -> "Tomorrow"; else -> dayLabel(date) }, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            list.forEach { s -> FilterChip(chosen?.id == s.id && chosen.date == s.date, { onChoose(s) }, { Text(slotLabel(s.startsAt, s.endsAt).substringAfter(", ") + if (s.isFull) " (full)" else "") }, enabled = !s.isFull) }
        }
    }
}

@Composable
private fun PayOption(title: String, body: String, selected: Boolean, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().selectable(selected, role = Role.RadioButton, onClick = onClick).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically,
) { RadioButton(selected, null, Modifier.padding(end = 10.dp)); Column { Text(title, fontWeight = FontWeight.SemiBold); Text(body, style = MaterialTheme.typography.bodySmall, color = Brand.Muted) } }

/** The payment itself happens on Razorpay's page in the browser. This screen waits for the server to see the money. */
@Composable
private fun OnlinePay(o: Order, busy: Boolean, error: String?, vm: OrderVm, onClose: () -> Unit) {
    val context = LocalContext.current
    var opened by rememberSaveable { mutableStateOf(false) }
    val close by rememberUpdatedState(onClose)
    LaunchedEffect(o.needsPayment) { if (!o.needsPayment) close() }
    if (!o.needsPayment) return
    Poll(4) { vm.checkPaid() }
    Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Panel {
            Text("Pay ${rupees(o.total)}", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("Order ${o.code}" + (o.paymentDueAt?.let { " · pay before ${formatTime(it)}" } ?: ""), color = Brand.Muted)
            Text("A secure Razorpay page opens in your browser. Pay there by UPI, card or net banking and then come back to this app.", Modifier.padding(top = 10.dp))
            ErrorText(error)
            PrimaryButton(if (opened) "Open the payment page again" else "Pay now", { vm.payOnline { url -> if (openLink(context, url)) opened = true else vm.error.value = "No browser found on this phone." } }, Modifier.fillMaxWidth().padding(top = 12.dp), busy = busy)
        }
        if (opened) Panel {
            Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp); Text("Waiting for your payment…", Modifier.padding(start = 12.dp), fontWeight = FontWeight.SemiBold) }
            Text("This page goes on by itself. If money left your account but the order is cancelled, you get it back.", Modifier.padding(top = 8.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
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
    LaunchedEffect(Unit) { vm.order.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas).imePadding()) {
        BackBar(if (load.data?.paymentMethod == "online") "Pay online" else "Pay by UPI", { nav.popBackStack() })
        LoadContent(load, { vm.order.refresh() }) { o ->
            if (o.paymentMethod == "online") { OnlinePay(o, busy, error, vm) { nav.popBackStack() }; return@LoadContent }
            val upi = o.upi
            if (!o.needsPayment || upi == null) { Message("No payment needed", "This order is ${statusLabel(o.status).lowercase()}.", action = "View order") { nav.popBackStack() }; return@LoadContent }
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (o.paymentStatus == "rejected") Panel { Text("Your last payment was not accepted", color = Brand.Red, fontWeight = FontWeight.Bold); Text(o.payment?.note.orEmpty()) }
                Panel {
                    Text("Step 1: Pay ${rupees(o.total)}", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("Order ${o.code}" + (o.paymentDueAt?.let { " · pay before ${formatTime(it)}" } ?: ""), color = Brand.Muted)
                    AsyncImage(imageUrl(upi.qrUrl ?: "/api/v1/orders/${o.id}/upi-qr.png"), "UPI QR code", Modifier.padding(vertical = 12.dp).size(220.dp).align(Alignment.CenterHorizontally))
                    SelectionContainer(Modifier.align(Alignment.CenterHorizontally)) { Text(upi.id, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center) }
                    Text(upi.name, Modifier.align(Alignment.CenterHorizontally), color = Brand.Muted)
                    OutlinedButton({
                        try { context.startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, upi.uri.toUri()), "Pay with")) } catch (_: ActivityNotFoundException) { vm.error.value = "No UPI app found on this phone. Scan the QR code instead." }
                    }, Modifier.fillMaxWidth().padding(top = 10.dp)) { Text("Open a UPI app") }
                }
                Panel {
                    Text("Step 2: Tell us you paid", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Field(utr, { utr = it }, "UTR / reference number", Modifier.padding(top = 8.dp), KeyboardType.Ascii, 24, help = "The 12-digit number on your UPI receipt", capitals = true)
                    shot?.let { AsyncImage(it, "Your screenshot", Modifier.padding(vertical = 8.dp).height(160.dp).clip(MaterialTheme.shapes.medium)) }
                    OutlinedButton({ pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth()) { Text(if (shot == null) "Add payment screenshot" else "Change screenshot") }
                    ErrorText(error)
                    PrimaryButton("Submit payment details", { vm.pay(utr.trim(), shot) { nav.popBackStack() } }, Modifier.fillMaxWidth().padding(top = 8.dp), utr.trim().length >= 10, busy)
                    Text("We check every payment by hand. Your order starts once it is confirmed.", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                }
            }
        }
    }
}
