package com.sukoonmart.customer.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.sukoonmart.core.net.*
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
fun ProductScreen(nav: NavHostController, vm: ProductVm = viewModel()) {
    val load by vm.product.state.collectAsStateWithLifecycle()
    val similar by vm.similar.state.collectAsStateWithLifecycle()
    val mine by vm.mine.state.collectAsStateWithLifecycle()
    val together by vm.together.state.collectAsStateWithLifecycle()
    val shop by vm.shop.state.collectAsStateWithLifecycle()
    val place by vm.store.place.collectAsStateWithLifecycle()
    val markError by vm.store.markError.collectAsStateWithLifecycle()
    var rating by rememberSaveable { mutableStateOf(false) }
    if (rating) load.data?.let { p -> ReviewDialog(p.id, p.name, { rating = false }) { rating = false; vm.reviewed() } }
    val cart by vm.store.cart.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize()) {
        BackBar("", { nav.popBackStack() }) {
            load.data?.let { WishButton(it) }
            IconButton({ nav.navigate("search") }) { Icon(Icons.Default.Search, tr("Search")) }
            IconButton({ nav.navigate("cart") }) {
                val count = cart.values.sumOf { it.qty }
                BadgedBox({ if (count > 0) Badge(containerColor = Brand.DeepOrange, contentColor = Color.White) { Text(if (count > 99) "99+" else "$count") } }) { Icon(AppIcons.Bag, tr("View cart")) }
            }
        }
        LoadContent(load, { vm.product.refresh() }, waiting = { SkeletonProduct() }) { found ->
            val p = if (shop.data?.here == false) found.copy(here = false) else found
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = Space.l)) {
                key(p.id) { Photos(p) }
                Column(Modifier.padding(horizontal = Space.l).padding(top = Space.m), Arrangement.spacedBy(Space.s)) {
                    if (p.brand.isNotBlank()) Text(p.brand, color = Brand.Green, style = MaterialTheme.typography.titleSmall)
                    Text(p.name, style = MaterialTheme.typography.headlineSmall)
                    if (p.variants.size <= 1) Text(p.label, color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                    Rating(p.ratingAvg, p.ratingCount)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { PriceRow(p.price, p.mrp, big = true); if (p.discountPercent > 0) Pill("${p.discountPercent}% OFF", Tone.Attention) }
                    Text(listOfNotNull(if (p.mrp > p.price) "You save ${rupees(p.mrp - p.price)}" else null, "Inclusive of all taxes").joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                    when {
                        p.stock == 0 -> Pill("Out of stock", Tone.Bad)
                        !p.here -> Pill("Does not deliver to your address", Tone.Bad)
                        !p.vendorOpen -> {
                            Pill(p.opensAt?.let { "Store is closed, opens at $it" } ?: "Store is closed right now", Tone.Bad)
                            if (p.vendorTakesLater) Notice("You can order now and choose a later delivery time in the cart.", Tone.Good)
                        }
                        p.stock <= 5 -> Pill("Only ${p.stock} left", Tone.Attention)
                        else -> Pill("In stock", Tone.Good)
                    }
                    p.maxPerCustomer?.let { Text("Only $it per customer a day", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                    if (p.available) shop.data?.etaMinutes?.let { minutes ->
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalAlignment = Alignment.CenterVertically) {
                            Icon(AppIcons.Scooter, null, Modifier.size(20.dp), Brand.Green)
                            Text("Delivery in about $minutes minutes", style = MaterialTheme.typography.titleSmall)
                            Text(place?.label.orEmpty(), Modifier.weight(1f), Brand.Muted, MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    ErrorText(load.error ?: markError)
                    if (p.variants.size > 1) Options(p, vm::choose)
                    Panel(Modifier.padding(top = Space.s)) {
                        Row(Modifier.clickable(onClickLabel = tr("See this shop"), role = Role.Button) { nav.navigate("store/${p.vendorId}") }, Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                            Icon(AppIcons.Shop, null, tint = Brand.Green)
                            Column(Modifier.weight(1f)) {
                                Text("Sold by", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                                Row(verticalAlignment = Alignment.CenterVertically) { Text(p.vendorName, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleSmall); p.vendorRating?.let { Text("  ★ $it", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium) } }
                                Text(p.categoryName, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); if (p.fssai.isNotBlank()) Text("FSSAI ${p.fssai}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                            }
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = Brand.Muted)
                        }
                        HorizontalDivider(Modifier.padding(vertical = Space.m), color = Brand.Line)
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.m)) {
                            Icon(AppIcons.Return, null, tint = Brand.Green)
                            Text(if (p.returnDays > 0) "Return or replace within ${p.returnDays} days" else "This product cannot be returned. You can always report a problem.", style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    val details = listOfNotNull(
                        when (p.foodType) { "veg" -> "Food type" to "Veg"; "nonveg" -> "Food type" to "Non-veg"; else -> null }, "Colour" to p.color, "Net quantity" to p.unit, "MRP (all taxes included)" to rupees(p.mrp),
                        "Maker, packer or importer" to p.manufacturer, "Country of origin" to p.originCountry, "Best before" to p.shelfLife, "Use by" to p.expiresOn?.let(::dayLabel).orEmpty(),
                    ).filter { it.second.isNotBlank() }
                    if (p.description.isNotBlank()) Fold("About this product") { Text(p.description, style = MaterialTheme.typography.bodyMedium) }
                    // Open from the start: the law wants a buyer to see these before buying.
                    Fold("Product details") { details.forEach { (name, value) -> Column(Modifier.padding(vertical = Space.xs)) { Text(name, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(value, style = MaterialTheme.typography.bodyMedium) } } }
                    SectionHeader("Ratings and reviews", action = if (mine.data?.allowed == true) (if (mine.data?.review == null) "Rate it" else "Change my review") else null) { rating = true }
                    if (p.ratingCount == 0) Text("No ratings yet. Customers can rate it after delivery.", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                    p.reviews.forEach { ReviewRow(it) }
                    if (p.ratingCount > p.reviews.size) TextButton({ nav.navigate("reviews/${p.id}") }) { Text("See all reviews") }
                }
                together.data?.takeIf { it.isNotEmpty() }?.let { list ->
                    SectionHeader("Often bought together", Modifier.padding(start = Space.l, top = Space.m))
                    ProductRow(list) { nav.navigate("product/${it.id}") }
                }
                similar.data?.takeIf { it.isNotEmpty() }?.let { list ->
                    SectionHeader("Similar products", Modifier.padding(start = Space.l, top = Space.m))
                    ProductRow(list) { nav.navigate("product/${it.id}") }
                }
            }
            BuyBar(p, vm.store, load.loading) { nav.navigate("cart") }
        }
    }
}

/** Buying is always in reach: add it, change how many, go on to the cart, or ask for a message when it is sold out. */
@Composable
private fun BuyBar(p: Product, store: Store, loading: Boolean, onCart: () -> Unit) = BottomActionBar {
    val cart by store.cart.collectAsStateWithLifecycle()
    val inCart = p.id in cart
    if (p.stock == 0 && !inCart) TellMe(p, store)
    else Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
        if (inCart) { CartQty(p, Modifier.width(124.dp), 52.dp); PrimaryButton("View cart", onCart, Modifier.weight(1f)) }
        else {
            Column(Modifier.widthIn(max = 140.dp)) { PriceRow(p.price, p.mrp); Text(p.label, color = Brand.Muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            // Not while another size is loading: this would still add the old one.
            PrimaryButton(if (p.available) "Add to cart" else whyNot(p), { store.setQty(p, 1) }, Modifier.weight(1f), p.available && !loading, icon = AppIcons.Bag.takeIf { _ -> p.available })
        }
    }
}

/** A part of the page that can be closed to get further down. */
@Composable
private fun Fold(title: String, content: @Composable ColumnScope.() -> Unit) {
    var open by rememberSaveable { mutableStateOf(true) }
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = Brand.Line)
        Row(Modifier.fillMaxWidth().toggleable(open, role = Role.Button) { open = it }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Icon(if (open) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown, null, tint = Brand.Muted)
        }
        AnimatedVisibility(open) { Column(Modifier.padding(bottom = Space.m), content = content) }
    }
}

/** Colour first, then the sizes in that colour. What is sold out can still be opened, to ask for a message. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Options(p: Product, onChoose: (Int) -> Unit) {
    val colors = p.variants.map { it.color }.distinct()
    if (colors.size > 1) {
        Text("Colour", Modifier.padding(top = Space.s), style = MaterialTheme.typography.titleSmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalArrangement = Arrangement.spacedBy(Space.s)) {
            colors.forEach { c -> OptionBox(c.ifBlank { "Other" }, null, c == p.color, true) { p.variants.filter { it.color == c }.let { l -> l.firstOrNull { it.unit == p.unit } ?: l.firstOrNull { it.stock > 0 } ?: l.first() }.let { onChoose(it.id) } } }
        }
    } else if (p.color.isNotBlank()) Text(p.color, color = Brand.Muted)
    val sizes = p.variants.filter { it.color == p.color }
    Text("Size", Modifier.padding(top = Space.s), style = MaterialTheme.typography.titleSmall)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s), verticalArrangement = Arrangement.spacedBy(Space.s)) {
        sizes.forEach { v -> OptionBox(v.unit, if (v.stock > 0) rupees(v.price) else "Sold out", v.id == p.id, v.stock > 0) { onChoose(v.id) } }
    }
}
@Composable
private fun OptionBox(title: String, body: String?, on: Boolean, inStock: Boolean, onClick: () -> Unit) = Column(
    Modifier.clip(MaterialTheme.shapes.small).background(if (on) Brand.LeafTint else if (inStock) Color.White else Brand.Canvas).border(if (on) 2.dp else 1.dp, if (on) Brand.Green else MaterialTheme.colorScheme.outlineVariant, MaterialTheme.shapes.small)
        .selectable(on, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp).widthIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 6.dp),
    Arrangement.Center, Alignment.CenterHorizontally,
) {
    Text(title, color = if (inStock) Brand.Ink else Brand.Muted, style = MaterialTheme.typography.titleSmall)
    if (body != null) Text(body, color = Brand.Muted, style = MaterialTheme.typography.labelSmall)
}

@Composable
private fun TellMe(p: Product, store: Store) {
    val marks by store.marks.collectAsStateWithLifecycle()
    val on = p.id in marks.waiting
    if (on) AskForNotifications()
    val guest = !isLoggedIn(); val login = LocalLogin.current
    SecondaryButton(if (on) "We will tell you when it is back. Press to stop." else "Tell me when it is back", { if (guest) login() else store.setWaiting(p.id, !on) }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Notifications)
}

@Composable
private fun Photos(p: Product) {
    val photos = p.photos
    var zoomed by remember { mutableStateOf<Int?>(null) }
    if (photos.isEmpty()) { NetImage(null, p.name, Modifier.padding(horizontal = Space.l).fillMaxWidth().aspectRatio(1.1f)); return }
    val pages = rememberPagerState { photos.size }
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        HorizontalPager(pages, contentPadding = PaddingValues(horizontal = Space.l), pageSpacing = 10.dp) { i -> NetImage(photos[i], tr("Photo ${i + 1} of ${p.name}"), Modifier.fillMaxWidth().aspectRatio(1.1f).clip(MaterialTheme.shapes.medium).clickable(onClickLabel = tr("Make bigger")) { zoomed = i }) }
        if (photos.size > 1) Dots(photos.size, pages.currentPage)
    }
    zoomed?.let { ZoomDialog(photos, it, p.name) { zoomed = null } }
}

/** Full screen: two fingers or a double tap make a photo bigger, one finger moves it. At normal size a swipe shows the next one. */
@Composable
private fun ZoomDialog(photos: List<String>, start: Int, name: String, onClose: () -> Unit) = Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    val pages = rememberPagerState(start) { photos.size }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(pages, Modifier.fillMaxSize()) { i ->
            var scale by remember { mutableFloatStateOf(1f) }
            var shift by remember { mutableStateOf(Offset.Zero) }
            LaunchedEffect(pages.settledPage) { if (pages.settledPage != i) { scale = 1f; shift = Offset.Zero } }
            AsyncImage(imageUrl(photos[i]), tr("Photo ${i + 1} of $name"), Modifier.fillMaxSize()
                .pointerInput(Unit) { detectTapGestures(onDoubleTap = { if (scale > 1f) { scale = 1f; shift = Offset.Zero } else scale = 2.5f }) }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        do {
                            val e = awaitPointerEvent()
                            if (e.changes.count { it.pressed } > 1 || scale > 1f) { // otherwise the pager gets the swipe
                                scale = (scale * e.calculateZoom()).coerceIn(1f, 5f)
                                val x = size.width * (scale - 1) / 2; val y = size.height * (scale - 1) / 2
                                shift = (shift + e.calculatePan()).let { Offset(it.x.coerceIn(-x, x), it.y.coerceIn(-y, y)) }
                                e.changes.forEach { if (it.positionChanged()) it.consume() }
                            }
                        } while (e.changes.any { it.pressed })
                    }
                }
                .graphicsLayer { scaleX = scale; scaleY = scale; translationX = shift.x; translationY = shift.y }, contentScale = ContentScale.Fit)
        }
        IconButton(onClose, Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(8.dp)) { Icon(Icons.Default.Close, tr("Close"), tint = Color.White) }
        if (photos.size > 1) Text("${pages.currentPage + 1} / ${photos.size}", Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(16.dp), Color.White)
    }
}

@Composable
private fun ReviewRow(r: Review) = Panel {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) { Text(r.name, fontWeight = FontWeight.SemiBold); Stars(r.rating) }
    if (r.body.isNotBlank()) Text(r.body, Modifier.padding(top = 4.dp))
    Text(formatTime(r.createdAt), Modifier.padding(top = 4.dp), color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
}

@Composable
fun ReviewsScreen(nav: NavHostController, vm: ReviewsVm = viewModel()) {
    val s by vm.reviews.state.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize().background(Brand.Canvas)) {
        BackBar("Ratings and reviews", { nav.popBackStack() })
        when {
            s.items.isEmpty() && s.loading -> SkeletonList()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again", icon = AppIcons.Alert, tone = Tone.Attention) { vm.reviews.refresh() }
            else -> LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(s.items, key = { it.id }) { ReviewRow(it) }
                if (s.hasMore) item { TextButton({ vm.reviews.more() }, Modifier.fillMaxWidth(), enabled = !s.loading) { Text(if (s.loading) "Loading…" else "Load more") } }
            }
        }
    }
}

/** Starts with what this person wrote before, if anything. */
@Composable
fun ReviewDialog(productId: Int, name: String, onClose: () -> Unit, onSaved: () -> Unit) {
    val api = Store.api(LocalContext.current)
    val scope = rememberCoroutineScope()
    var rating by rememberSaveable { mutableIntStateOf(0) }
    var body by rememberSaveable { mutableStateOf("") }
    var loaded by rememberSaveable { mutableStateOf(false) } // turning the phone must not put the old review back over new words
    var busy by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(productId) {
        if (loaded) { busy = false; return@LaunchedEffect }
        try { api.myReview(productId).review?.let { rating = it.rating; body = it.body }; loaded = true } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false }
    }
    FormSheet("How was it?", "Send", onClose, {
        scope.launch { busy = true; error = null; try { api.saveReview(productId, ReviewInput(rating, body.trim())); onSaved() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false } }
    }, rating > 0, busy) {
        Text(name, style = MaterialTheme.typography.titleMedium)
        StarPicker(rating) { rating = it }
        Field(body, { body = it }, "Tell others about it (optional)", singleLine = false, max = 1000)
        Text("Others see your first name.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        ErrorText(error)
    }
}

@Composable
fun WishlistScreen(nav: NavHostController, vm: WishlistVm = viewModel()) {
    val load by vm.products.state.collectAsStateWithLifecycle()
    val marks by vm.store.marks.collectAsStateWithLifecycle()
    val markError by vm.store.markError.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.products.refresh() }
    Column(Modifier.fillMaxSize()) {
        BackBar("Wish list", { nav.popBackStack() })
        Box(Modifier.padding(horizontal = Space.m)) { ErrorText(markError) }
        LoadContent(load, { vm.products.refresh() }, waiting = { SkeletonGrid() }) { all ->
            val list = all.filter { it.id in marks.wished } // a heart taken off disappears at once
            if (list.isEmpty()) Message("Nothing saved yet", "Press the heart on a product to keep it here.", action = "Start shopping", icon = Icons.Outlined.FavoriteBorder) { nav.openTab("home") }
            else LazyVerticalGrid(GridCells.Fixed(2), Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(Space.m), horizontalArrangement = Arrangement.spacedBy(Space.s), verticalArrangement = Arrangement.spacedBy(Space.s)) {
                items(list, key = { it.id }) { p -> ProductCard(p) { nav.navigate("product/${p.id}") } }
            }
        }
    }
}
