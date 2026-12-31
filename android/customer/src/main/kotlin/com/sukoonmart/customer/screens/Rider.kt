package com.sukoonmart.customer.screens

import android.Manifest
import android.content.ActivityNotFoundException
import android.location.Location
import android.net.Uri
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.core.content.FileProvider
import coil3.compose.AsyncImage
import com.sukoonmart.core.net.RiderOrder
import com.sukoonmart.core.net.RiderState
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.RiderVm
import com.sukoonmart.customer.RidingService
import java.io.File

/** For delivery people: what to collect where, and where to bring it. Without [onBack] this is the whole app for them. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RiderScreen(vm: RiderVm = viewModel(), onBack: (() -> Unit)?, onShop: () -> Unit) {
    val here by vm.here.collectAsStateWithLifecycle()
    val me by vm.me.state.collectAsStateWithLifecycle()
    val open by vm.open.state.collectAsStateWithLifecycle()
    val done by vm.done.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var past by rememberSaveable { mutableStateOf(false) }
    var page by rememberSaveable { mutableStateOf("") }
    // Which question is open, and about which order. Only its id, so that it survives turning the phone and shows the newest state.
    var ask by rememberSaveable { mutableStateOf("") }
    var about by rememberSaveable { mutableIntStateOf(0) }
    if (page == "earnings") { RiderEarningsScreen(vm) { page = "" }; return }
    if (page == "news") { InboxScreen("rider", { page = "" }) { page = "" }; return }
    BackHandler(onBack != null) { onBack?.invoke() }
    if (me.data?.isRider == false) { NotARider(vm, onShop); return }
    AskForNotifications()
    // The shop is typing the code right now: do not let the delivery person wait.
    val atShop = open.data.orEmpty().any { it.status == "packed" && it.pickupCheck && !it.handed }
    Poll(if (atShop) 5 else 15, atShop) { vm.refresh(quiet = true) }
    LaunchedEffect(past) { if (past) vm.done.refresh() }
    // Not inside the list: it must keep running when its line is scrolled away.
    val (sharing, share) = sharePlace(open.data.orEmpty().any { it.status == "out_for_delivery" }) { vm.error.value = it }
    val context = LocalContext.current
    var located by remember { mutableStateOf(RidingService.mayLocate(context)) }
    val askPlace = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted -> located = granted.values.any { it }; if (!located) vm.error.value = "Location permission is off. Turn it on in your phone's settings." }
    val locate = { askPlace.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
    val working = open.data.orEmpty().isNotEmpty()
    Poll(20, working) { located = RidingService.mayLocate(context); if (working && located) vm.locate() }
    LaunchedEffect(located) { if (working && located) vm.locate() }
    open.data?.firstOrNull { it.id == about }?.let { o ->
        when (ask) {
            "delivered" -> DeliveredSheet(o.collectCash, o.needsCode, { ask = "" }) { code -> vm.move(o, "delivered", code) }
            "start" -> StartSheet(o, busy, error, { ask = "" }) { photo, show -> share(show); vm.start(o, photo) { ask = "" } }
            "failed" -> NotDeliveredSheet(o.code, { ask = "" }) { problem, note -> vm.failed(o, problem, note) }
        }
    }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("My deliveries", onBack) { BellButton("rider") { page = "news" } }
        PrimaryTabRow(if (past) 1 else 0, containerColor = Color.White) { Tab(!past, { past = false }, text = { Text("To deliver") }); Tab(past, { past = true }, text = { Text("Delivered") }) }
        if (error != null && ask != "start") Box(Modifier.padding(horizontal = Space.l)) { ErrorText(error) }
        key(past) { LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
            val jobs = open.data.orEmpty()
            if (past || jobs.isEmpty()) me.data?.let { m -> item("me") { Summary(m, sharing, share) { page = "earnings" } } }
            if (!past) {
                val list = open.data
                if (jobs.isNotEmpty() && !located) item("place") { Panel {
                    Text("How far is it?", style = MaterialTheme.typography.titleSmall)
                    Text("Allow your location to see how far the shop and the customer are from you.", Modifier.padding(top = Space.xs, bottom = Space.m), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                    SecondaryButton("Allow location", locate, Modifier.fillMaxWidth(), icon = Icons.Outlined.LocationOn)
                } }
                when {
                    list == null && open.error != null -> item { Message("That didn't load", open.error!!, Modifier.fillParentMaxHeight(.6f), "Try again", AppIcons.Alert, Tone.Attention) { vm.refresh() } }
                    list == null -> item { SkeletonList(Modifier.fillParentMaxHeight(.6f), 3) }
                    list.isEmpty() -> item { Message("Nothing to deliver now", "New deliveries appear here by themselves.", Modifier.fillParentMaxHeight(.6f), icon = AppIcons.Scooter) }
                    else -> items(list, key = { it.id }) { o -> Job(o, here, busy, { if (o.pickupCheck) { vm.error.value = null; about = o.id; ask = "start" } else vm.move(o, "out_for_delivery") }, { vm.error.value = null; about = o.id; ask = "failed" }) { about = o.id; ask = "delivered" } }
                }
            } else when {
                done.items.isEmpty() && done.loading -> item { SkeletonList(Modifier.fillParentMaxHeight(.6f), 3) }
                done.items.isEmpty() && done.error != null -> item { Message("That didn't load", done.error!!, Modifier.fillParentMaxHeight(.6f), "Try again", AppIcons.Alert, Tone.Attention) { vm.done.refresh() } }
                done.items.isEmpty() -> item { Message("Nothing delivered yet", modifier = Modifier.fillParentMaxHeight(.6f), icon = AppIcons.Box) }
                else -> {
                    items(done.items, key = { it.id }) { o ->
                        Panel { Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(36.dp).clip(CircleShape).background(Brand.LeafTint), Alignment.Center) { Icon(Icons.Default.Check, null, Modifier.size(20.dp), Brand.DeepGreen) }
                            Column(Modifier.weight(1f)) { Text("${o.code} · ${o.storeName}", style = MaterialTheme.typography.titleSmall); o.deliveredAt?.let { Text(formatTime(it), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) } }
                            if (o.collectCash > 0) Text(rupees(o.collectCash), fontWeight = FontWeight.Bold)
                        } }
                    }
                    if (done.hasMore) item { TextButton({ vm.done.more() }, Modifier.fillMaxWidth(), enabled = !done.loading) { Text("Show older orders") } }
                }
            }
            // With work to do, the work comes first.
            if (!past && jobs.isNotEmpty()) me.data?.let { m -> item("me") { Summary(m, sharing, share) { page = "earnings" } } }
            if (onBack == null) item("leave") { Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.large)) {
                SettingsRow(AppIcons.Bag, "Shop as a customer", onClick = onShop)
                SettingsRow(AppIcons.Logout, "Log out", danger = true, onClick = { vm.logout() })
            } }
        } }
    }
}

/** The rider's money, and whether customers may see where they are. */
@Composable
private fun Summary(m: RiderState, sharing: Boolean, onShare: (Boolean) -> Unit, onEarnings: () -> Unit) = Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.large)) {
    val amount: @Composable (Int, Color) -> Unit = { n, color -> Text(rupees(n), color = color, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold) }
    if (m.cash != 0) SettingsRow(AppIcons.Bag, "Cash you have to hand over", end = { amount(m.cash, Brand.DeepOrange) })
    SettingsRow(AppIcons.Wallet, "Earnings", body = "To be paid to you: ${rupees(m.payDue)}", onClick = onEarnings)
    SettingsRow(Icons.Outlined.LocationOn, "Show customers where I am", Modifier.toggleable(sharing, role = Role.Switch, onValueChange = onShare), "Only while an order is on the way, also when you use another app.", end = { Switch(sharing, null) })
}

@Composable
private fun Job(o: RiderOrder, here: Location?, busy: Boolean, onLeave: () -> Unit, onFailed: () -> Unit, onDelivered: () -> Unit) = Panel {
    val context = LocalContext.current
    val gap = Modifier.padding(top = Space.m)
    val left = o.status == "out_for_delivery" // the shop is done, the customer is next
    val toShop = { openMap(context, o.storeLat, o.storeLng, o.storeAddress) }
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) { Text(o.code, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); StatusPill(o.status) }
    if (o.slotStart != null && o.slotEnd != null) Notice("Deliver ${slotLabel(o.slotStart!!, o.slotEnd!!)}", Tone.Info, gap, AppIcons.Clock)
    if (o.status == "packed") o.deliveryProblem?.let { Notice("Not delivered: ${notDeliveredLabel(it)}. Ask the shop if you should try again.", Tone.Bad, gap) }
    Stop(AppIcons.Shop, "Collect from", o.storeName, o.storeAddress, !left, o.address != null, { toShop() }) { dial(context, o.storePhone) }
    o.address?.let { a ->
        val toCustomer = { openMap(context, a.lat, a.lng, a.oneLine) }
        Stop(Icons.Outlined.Home, "Bring to", a.recipient, a.oneLine, left, false, { toCustomer() }) { dial(context, a.phone) }
        val shop = if (o.storeLat != null && o.storeLng != null) MapPin(o.storeLat!!, o.storeLng!!, AppIcons.Shop, Brand.Green) else null
        val home = if (a.lat != null && a.lng != null) MapPin(a.lat!!, a.lng!!, Icons.Default.Home, Brand.DeepOrange) else null
        val me = here?.let { MapPin(it.latitude, it.longitude, AppIcons.Scooter, Brand.Ink) }
        val goal = if (left) home else shop
        // From here to the next stop. Without this phone's place: from the shop to the customer.
        if (goal != null && (me ?: shop) != null) PlacesMap(me ?: shop!!, if (me != null) goal else home, "Show the way", gap, if (left) 240.dp else 180.dp, line = me != null) { if (left) toCustomer() else toShop() }
        if (goal != null && me != null) Row(Modifier.padding(top = Space.s), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
            Text(if (left) "To the customer" else "To the shop", style = MaterialTheme.typography.titleSmall)
            Text(distanceLabel(straightKm(me.lat, me.lng, goal.lat, goal.lng)), Modifier.weight(1f), Brand.Muted, MaterialTheme.typography.bodySmall)
        }
        SecondaryButton(if (left) "Show the way to the customer" else "Show the way to the shop", { if (left) toCustomer() else toShop() }, gap.fillMaxWidth(), icon = Icons.Default.LocationOn)
    }
    Text(o.items, gap, style = MaterialTheme.typography.bodyMedium)
    if (o.note.isNotBlank()) Notice("Note: ${o.note}", Tone.Attention, gap, AppIcons.Chat)
    // The money is the one thing that must not be missed at the door.
    val tone = if (o.collectCash > 0) Tone.Attention else Tone.Good
    Row(gap.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(tone.tint).padding(Space.m), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
        Icon(if (o.collectCash > 0) AppIcons.Wallet else Icons.Default.Check, null, tint = tone.ink)
        Text(if (o.collectCash > 0) "Collect ${rupees(o.collectCash)} cash" else "Already paid", color = tone.ink, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    }
    if (o.pickupCheck) o.pickupCode?.let { code ->
        Column(gap.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Brand.LeafTint).padding(Space.m), Arrangement.spacedBy(Space.xs), Alignment.CenterHorizontally) {
            Text("Your pickup code", style = MaterialTheme.typography.titleSmall)
            androidx.compose.material3.Text(code.toList().joinToString(" "), color = Brand.DeepGreen, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
            Text("Tell it to the shop when you collect the goods.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
    when (o.status) {
        "packed" -> if (!o.pickupCheck) PrimaryButton("I have it, on my way", onLeave, gap.fillMaxWidth(), !busy, icon = AppIcons.Scooter)
        else if (o.handed) {
            Notice("The shop has given you the goods. Add a photo of them to start.", Tone.Good, gap)
            PrimaryButton("Photo of the goods", onLeave, gap.fillMaxWidth(), !busy, icon = AppIcons.Camera)
        } else Text("Once the shop has typed in your code, you add a photo of the goods here.", gap, color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        "out_for_delivery" -> {
            PrimaryButton("Mark delivered", onDelivered, gap.fillMaxWidth(), !busy, icon = Icons.Default.Check)
            TextButton(onFailed, Modifier.fillMaxWidth(), enabled = !busy) { Text("Could not deliver", color = Brand.Red) }
        }
        else -> Text("The shop is still packing this order.", gap, color = Brand.Muted)
    }
}
/** A photo of what was collected. With it the delivery starts. */
@Composable
private fun StartSheet(o: RiderOrder, busy: Boolean, error: String?, onDismiss: () -> Unit, onStart: (Uri, Boolean) -> Unit) {
    val context = LocalContext.current
    // Saved, because the phone may close this app while the camera is open.
    var photo by rememberSaveable { mutableStateOf<Uri?>(null) }
    var taking by rememberSaveable { mutableStateOf<Uri?>(null) }
    var show by rememberSaveable { mutableStateOf(true) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> if (ok) photo = taking }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) photo = it }
    val take = {
        val dir = File(context.cacheDir, "pickup").apply { mkdirs() }
        dir.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000 }?.forEach { it.delete() }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", File(dir, "${o.id}-${System.currentTimeMillis()}.jpg"))
        taking = uri
        try { camera.launch(uri) } catch (_: ActivityNotFoundException) { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) } // no camera app
    }
    FormSheet("Photo of the goods", "Start delivery", onDismiss, { photo?.let { onStart(it, show) } }, photo != null, busy) {
        Text("Take one photo with all the goods in it. Only the shop and Sukoon Mart can see it.", color = Brand.Muted)
        photo?.let { AsyncImage(it, tr("Photo of the goods"), Modifier.fillMaxWidth().heightIn(max = 220.dp).clip(MaterialTheme.shapes.medium)) }
        SecondaryButton(if (photo == null) "Take a photo" else "Take another photo", take, Modifier.fillMaxWidth(), enabled = !busy, icon = AppIcons.Camera)
        Row(Modifier.fillMaxWidth().toggleable(show, enabled = !busy, role = Role.Switch) { show = it }.heightIn(min = 56.dp), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text("Show the customer where I am", style = MaterialTheme.typography.titleSmall); Text("Until the order is delivered, also when you use another app.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
            Switch(show, null)
        }
        ErrorText(error)
    }
}

/** Logged in on the delivery side, but nobody has added this person yet. */
@Composable
private fun NotARider(vm: RiderVm, onShop: () -> Unit) = Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
    Poll(20) { vm.refresh(quiet = true) } // it opens by itself once they are added
    BackBar("My deliveries", null) { TextButton({ vm.logout() }) { Text("Log out") } }
    Message("You are not a delivery person yet", "Ask the shop or Sukoon Mart to add the mobile number of this account. This page then opens by itself.", action = "Shop as a customer", icon = AppIcons.Scooter, tone = Tone.Attention, onAction = onShop)
}
/** One end of the way. A line leads from the shop to the customer; the [next] stop stands out. */
@Composable
private fun Stop(icon: ImageVector, what: String, name: String, address: String, next: Boolean, line: Boolean, onMap: () -> Unit, onCall: () -> Unit) = Row(Modifier.padding(top = if (what == "Collect from") Space.m else 0.dp).height(IntrinsicSize.Min), Arrangement.spacedBy(Space.m)) {
    Column(Modifier.fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(36.dp).clip(CircleShape).background(if (next) Brand.Green else Tone.Neutral.tint), Alignment.Center) { Icon(icon, null, Modifier.size(20.dp), if (next) Color.White else Brand.Muted) }
        if (line) Box(Modifier.width(2.dp).weight(1f).background(Brand.Line))
    }
    Column(Modifier.weight(1f).padding(bottom = if (line) Space.l else 0.dp)) { Text(what, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(name, style = MaterialTheme.typography.titleSmall); Text(address, color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
    Row(horizontalArrangement = Arrangement.spacedBy(Space.xs)) { RoundButton(Icons.Default.LocationOn, "Show the way", onMap); RoundButton(Icons.Default.Call, "Call $name", onCall) }
}

/** The delivery person decides. It only runs while an order is on the way. */
@Composable
private fun sharePlace(onTheWay: Boolean, onError: (String) -> Unit): Pair<Boolean, (Boolean) -> Unit> {
    val context = LocalContext.current
    var on by remember { mutableStateOf(RidingService.wanted(context)) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted.values.any { it }) { RidingService.setWanted(context, true); on = true } else onError("Location permission is off. Turn it on in your phone's settings.")
    }
    Poll(30, on, onTheWay) { if (on && onTheWay) RidingService.start(context) } // again when the phone has stopped it
    return on to { want -> if (want) ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) else { RidingService.setWanted(context, false); on = false } }
}

@Composable
private fun RiderEarningsScreen(vm: RiderVm, onBack: () -> Unit) {
    val load by vm.earnings.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    LaunchedEffect(Unit) { vm.earnings.refresh() }
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Earnings", onBack)
        LoadContent(load, { vm.earnings.refresh() }, waiting = { SkeletonList() }) { e ->
            LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
                item {
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(Brand.Green).padding(20.dp), Arrangement.spacedBy(Space.xs)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalAlignment = Alignment.CenterVertically) { Icon(AppIcons.Wallet, null, tint = Color.White); Text("To be paid to you", color = Color.White, style = MaterialTheme.typography.titleSmall) }
                        Text(rupees(e.due), color = Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                    }
                }
                item { Panel {
                    AmountRow("Earned today", rupees(e.today)); AmountRow("Last 7 days", rupees(e.week)); AmountRow("This month", rupees(e.month))
                } }
                if (e.items.isEmpty()) item { Text("Nothing here yet. The shop or Sukoon Mart decides what you earn per delivery.", color = Brand.Muted) }
                items(e.items, key = { it.id }) { p ->
                    Panel { Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) { Text(if (p.amount > 0) "Delivery" else "Paid to you", style = MaterialTheme.typography.titleSmall); Text(listOfNotNull(p.orderCode, p.worksFor.ifBlank { null }, p.note.ifBlank { null }, formatTime(p.createdAt)).joinToString(" · "), color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                        Text((if (p.amount > 0) "+" else "") + rupees(p.amount), fontWeight = FontWeight.Bold, color = if (p.amount > 0) Brand.DeepGreen else Brand.Ink)
                    } }
                }
            }
        }
    }
}
