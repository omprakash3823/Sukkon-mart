package com.sukoonmart.customer.screens

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import com.sukoonmart.core.net.*
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.*

/** In place of a page that belongs to an account. */
@Composable
fun GuestPage(title: String, body: String, icon: ImageVector, onBack: (() -> Unit)? = null) = Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
    val login = LocalLogin.current
    BackBar(title, onBack)
    Message("Log in to see this", body, action = "Log in or sign up", icon = icon) { login() }
}

/** The profile of someone who only looks around. */
@Composable
fun GuestProfile(nav: NavHostController) {
    val session = LocalContext.current.sukoon.session
    val login = LocalLogin.current
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Profile", null)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(Space.m), Arrangement.spacedBy(Space.l)) {
            Section(Icons.Outlined.Person, "Welcome to Sukoon Mart", body = "Log in to order, follow your deliveries and save what you like. Your cart stays as it is.") {
                PrimaryButton("Log in or sign up", login, Modifier.fillMaxWidth().padding(top = Space.m))
            }
            SettingsGroup("Shopping") {
                SettingsRow(Icons.Outlined.LocationOn, "Change location") { nav.navigate("location") }
                SettingsRow(AppIcons.Tag, "Coupons") { nav.navigate("coupons") }
            }
            SettingsGroup("Settings") {
                SettingsRow(AppIcons.Chat, "Help and support") { nav.navigate("support") }
                SettingsRow(AppIcons.Language, if (Lang.hindi) "Use in English" else "हिंदी में देखें") { session.setHindi(!Lang.hindi) }
                SettingsRow(AppIcons.Shop, "Sell on Sukoon Mart") { session.setSelling(true) }
            }
            SettingsGroup("Legal") { LegalLinks(Modifier.padding(horizontal = Space.s, vertical = Space.xs)) }
        }
    }
}

/** Opens the phone's own page with the notifications of this app. */
fun openNotificationSettings(context: android.content.Context) = runCatching { context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)) }.isSuccess

private val questions = listOf(
    "Where is my order?" to "Open Your orders and choose the order. You see each shop's part there. Once it is on its way you also see who brings it, and where they are if they share it.",
    "How do I cancel an order?" to "Open the order and press Cancel order. This works until a shop has accepted it. After that, please call the shop or us.",
    "Something is missing, wrong or damaged" to "Open the order and press Report a problem. Choose what happened and add a photo. You find our answer on this page and in the order.",
    "How do I return a product?" to "Open the delivered order and press Return or replace. The button is there as long as the product can still be returned.",
    "When do I get my money back?" to "You see every refund on this page. If you paid by UPI, add your UPI ID for refunds in your profile so that we can send it.",
    "I paid, but the order says it is not paid" to "Payments by UPI transfer are checked by hand. If it takes long, open the order, press Report a problem and choose Problem with the payment.",
    "What is the delivery code?" to "Some orders have a 4-digit code. Tell it to the delivery person only after you have received your order.",
)

@Composable
fun SupportScreen(nav: NavHostController, vm: SupportVm = viewModel()) {
    val load by vm.support.state.collectAsStateWithLifecycle()
    val config by vm.config.state.collectAsStateWithLifecycle()
    val guest = !isLoggedIn()
    val context = LocalContext.current
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(guest) { vm.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Help and support", { nav.popBackStack() })
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(Space.m), Arrangement.spacedBy(Space.l)) {
            ErrorText(error)
            val whatsapp = config.data?.supportWhatsapp.orEmpty(); val phone = config.data?.supportPhone.orEmpty()
            SettingsGroup("Get help") {
                if (!guest) SettingsRow(AppIcons.Alert, "Problem with an order", body = "Choose the order, then press Report a problem") { nav.openTab("orders") }
                if (whatsapp.isNotBlank()) SettingsRow(AppIcons.Chat, "WhatsApp support") { if (!openWhatsApp(context, whatsapp, "")) error = "No app found to open WhatsApp." }
                if (phone.isNotBlank()) SettingsRow(Icons.Outlined.Phone, "Call support", body = phone) { dial(context, phone) }
                SettingsRow(AppIcons.Document, "Contact us") { openBill(context, "/contact") }
            }
            if (!guest) load.data.let { s ->
                if (s == null) { if (load.error != null) Panel { ErrorText(load.error); TextButton({ vm.refresh() }) { Text("Try again") } } else LinearProgressIndicator(Modifier.fillMaxWidth()) }
                else {
                    if (s.problems.isNotEmpty()) Requests("Problems you reported") { s.problems.forEach { p ->
                        Request(problemLabel(p.kind), "Problem no. ${p.id} · ${p.orderCode} · ${formatTime(p.createdAt)}", when (p.status) { "open" -> "We are looking into it"; "solved" -> "Solved"; else -> "Closed" }, if (p.status == "open") Tone.Attention else Tone.Good, p.detail, p.reply) { nav.navigate("order/${p.orderId}") }
                    } }
                    if (s.returns.isNotEmpty()) Requests("Returns and replacements") { s.returns.forEach { r ->
                        Request(returnKind(r.kind), "Request no. ${r.id} · ${r.orderCode} · ${formatTime(r.createdAt)}", returnLabel(r.status, r.kind), if (r.status == "declined") Tone.Bad else if (r.status == "done") Tone.Good else Tone.Attention, r.items.orEmpty(), r.reply) { nav.navigate("order/${r.orderId}") }
                    } }
                    if (s.refunds.isNotEmpty()) Requests("Refunds") { s.refunds.forEach { f ->
                        Request("Refund of ${rupees(f.amount)}", "${f.orderCode} · ${formatTime(f.createdAt)}", when (f.status) { "processed" -> "Sent"; "pending" -> "Being processed"; else -> "Closed" }, if (f.status == "pending") Tone.Attention else Tone.Good, f.detail, if (f.reference.isBlank()) "" else tr("Reference") + ": " + f.reference) { nav.navigate("order/${f.orderId}") }
                    } }
                }
            }
            SettingsGroup("Common questions") { questions.forEach { (q, a) ->
                var open by rememberSaveable(q) { mutableStateOf(false) }
                Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { open = !open }.heightIn(min = 52.dp).padding(horizontal = Space.l, vertical = Space.m), Arrangement.spacedBy(Space.xs)) {
                    Text(q, style = MaterialTheme.typography.titleSmall)
                    if (open) Text(a, color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                }
            } }
        }
    }
}
@Composable
private fun Requests(title: String, content: @Composable ColumnScope.() -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(Space.s)) { SectionHeader(title); content() }
@Composable
private fun Request(title: String, about: String, state: String, tone: Tone, detail: String, reply: String, onOpen: () -> Unit) = Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(role = Role.Button, onClick = onOpen)) {
    Column(verticalArrangement = Arrangement.spacedBy(Space.xs)) {
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        Text(about, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        Pill(state, tone)
        if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
        if (reply.isNotBlank()) Text(reply, color = Brand.DeepGreen, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
    }
}

/** What a coupon gives and when it can be used. */
internal fun couponTerms(c: Coupon) = listOfNotNull(if (c.kind == "percent") "${plainRupees(c.value)}% off" else "${rupees(c.value)} off", c.maxDiscount?.let { "at most ${rupees(it)}" }, c.minSubtotal.takeIf { it > 0 }?.let { "from ${rupees(it)}" }, "first order only".takeIf { c.firstOrderOnly }, c.endsOn?.let { "until ${dayLabel(it)}" }).joinToString(" · ")

@Composable
fun CouponsScreen(nav: NavHostController, vm: CouponsVm = viewModel()) {
    val load by vm.coupons.state.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Coupons", { nav.popBackStack() })
        LoadContent(load, { vm.coupons.refresh() }, waiting = { SkeletonList() }) { list ->
            if (list.isEmpty()) Message("No coupons right now", "When there is an offer, you find it here and in your cart.", action = "Start shopping", icon = AppIcons.Tag) { nav.openTab("home") }
            else LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
                items(list, key = { it.code }) { c -> Section(AppIcons.Tag, c.code, body = c.title.ifBlank { null }) { Text(couponTerms(c), color = Brand.Muted, style = MaterialTheme.typography.bodyMedium) } }
                item { Text("Choose a coupon in your cart to use it.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
            }
        }
    }
}

@Composable
fun MyReviewsScreen(nav: NavHostController, vm: MyReviewsVm = viewModel()) {
    val load by vm.reviews.state.collectAsStateWithLifecycle()
    var rating by rememberSaveable(stateSaver = jsonSaver<RatedProduct?>()) { mutableStateOf(null) }
    LaunchedEffect(Unit) { vm.reviews.refresh() }
    rating?.let { p -> ReviewDialog(p.productId, p.name, { rating = null }) { rating = null; vm.reviews.refresh() } }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("My reviews", { nav.popBackStack() })
        LoadContent(load, { vm.reviews.refresh() }, waiting = { SkeletonList() }) { r ->
            if (r.mine.isEmpty() && r.waiting.isEmpty()) Message("Nothing to rate yet", "After a delivery you can rate the products here.", action = "Start shopping", icon = Icons.Outlined.Star) { nav.openTab("home") }
            else LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(Space.s)) {
                if (r.waiting.isNotEmpty()) item { SectionHeader("Rate what you received") }
                items(r.waiting, key = { "w${it.productId}" }) { p -> Rated(p, "Rate it") { rating = p } }
                if (r.mine.isNotEmpty()) item { SectionHeader("What you wrote") }
                items(r.mine, key = { "m${it.productId}" }) { p -> Rated(p, "Change my review") { rating = p } }
            }
        }
    }
}
@Composable
private fun Rated(p: RatedProduct, action: String, onClick: () -> Unit) = Panel {
    Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
        NetImage(p.imageUrl, null, Modifier.size(52.dp))
        Column(Modifier.weight(1f)) {
            Text(p.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (p.rating > 0) Stars(p.rating)
            if (p.body.isNotBlank()) Text(p.body, style = MaterialTheme.typography.bodyMedium)
            TextButton(onClick, contentPadding = PaddingValues(0.dp)) { Text(action) }
        }
    }
}

/** One shop with everything it sells here. */
@Composable
fun StoreScreen(nav: NavHostController, vm: StoreVm = viewModel()) {
    val load by vm.shop.state.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize()) {
        BackBar(load.data?.storeName ?: "Shop", { nav.popBackStack() })
        LoadContent(load, { vm.shop.refresh() }, waiting = { SkeletonGrid() }) { s ->
            FlowRow(Modifier.fillMaxWidth().padding(horizontal = Space.l, vertical = Space.xs), Arrangement.spacedBy(Space.s), Arrangement.spacedBy(Space.xs)) {
                if (s.rating != null) Rating(s.rating, s.ratingCount)
                if (!s.here) Pill("Does not deliver to your address", Tone.Bad)
                else if (!s.isOpen) Pill(s.opensAt?.let { "Closed, opens at $it" } ?: "Closed now", Tone.Bad)
                else s.etaMinutes?.let { Pill("Delivery in about $it minutes", Tone.Good) }
                if (s.fssai.isNotBlank()) Text("FSSAI ${s.fssai}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
            }
            if (s.here) { FilterBar(vm); ProductGrid(vm, nav) { Message("Nothing here yet", icon = AppIcons.Box) } }
            else Message("Does not deliver to your address", "Look at the shops that do.", action = "Start shopping", icon = AppIcons.Shop) { nav.openTab("home") }
        }
    }
}
