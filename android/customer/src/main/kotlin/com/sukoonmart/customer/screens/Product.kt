package com.sukoonmart.customer.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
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
import androidx.compose.ui.text.font.FontWeight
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
    val markError by vm.store.markError.collectAsStateWithLifecycle()
    var rating by remember { mutableStateOf(false) }
    if (rating) load.data?.let { p -> ReviewDialog(p.id, p.name, { rating = false }) { rating = false; vm.reviewed() } }
    Column(Modifier.fillMaxSize()) {
        BackBar("", { nav.popBackStack() }) { load.data?.let { WishButton(it) }; IconButton({ nav.navigate("search") }) { Icon(Icons.Default.Search, tr("Search")) } }
        LoadContent(load, { vm.product.refresh() }) { p ->
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    key(p.id) { Photos(p) }
                    if (p.brand.isNotBlank()) Text(p.brand, color = Brand.Green, fontWeight = FontWeight.SemiBold)
                    Text(p.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Rating(p.ratingAvg, p.ratingCount)
                    if (p.variants.size > 1) Options(p, vm::choose) else Text(p.label, color = Brand.Muted)
                    ErrorText(load.error ?: markError)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            PriceRow(p.price, p.mrp, big = true)
                            if (p.discountPercent > 0) Text("${p.discountPercent}% off, you save ${rupees(p.mrp - p.price)}", color = Brand.DeepOrange, fontWeight = FontWeight.SemiBold)
                            Text("Inclusive of all taxes", style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                        }
                        CartQty(p, Modifier.widthIn(min = 110.dp), 46.dp)
                    }
                    when {
                        p.stock == 0 -> { StatusPill("rejected", "Out of stock"); TellMe(p, vm.store) }
                        !p.vendorOpen -> {
                            StatusPill("rejected", p.opensAt?.let { "Store is closed, opens at $it" } ?: "Store is closed right now")
                            if (p.vendorTakesLater) Text("You can order now and choose a later delivery time in the cart.", color = Brand.DeepGreen, fontWeight = FontWeight.SemiBold)
                        }
                        p.stock <= 5 -> StatusPill("placed", "Only ${p.stock} left")
                        else -> StatusPill("delivered", "In stock")
                    }
                    Panel {
                        Text("Sold by", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                        Row(verticalAlignment = Alignment.CenterVertically) { Text(p.vendorName, fontWeight = FontWeight.Bold); p.vendorRating?.let { Text("  ★ $it", color = Brand.Muted) } }
                        Text(p.categoryName, color = Brand.Muted); if (p.fssai.isNotBlank()) Text("FSSAI ${p.fssai}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
                        Text(if (p.returnDays > 0) "Return or replace within ${p.returnDays} days" else "This product cannot be returned. You can always report a problem.", Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodySmall)
                    }
                    val details = listOfNotNull(
                        when (p.foodType) { "veg" -> "Food type" to "Veg"; "nonveg" -> "Food type" to "Non-veg"; else -> null }, "Colour" to p.color, "Net quantity" to p.unit, "MRP (all taxes included)" to rupees(p.mrp),
                        "Maker, packer or importer" to p.manufacturer, "Country of origin" to p.originCountry, "Best before" to p.shelfLife, "Use by" to p.expiresOn?.let(::dayLabel).orEmpty(),
                    ).filter { it.second.isNotBlank() }
                    Title("Product details")
                    Panel { details.forEach { (name, value) -> Column(Modifier.padding(vertical = 4.dp)) { Text(name, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(value) } } }
                    if (p.description.isNotBlank()) { Title("About this product"); Text(p.description) }
                    Row(verticalAlignment = Alignment.CenterVertically) { Title("Ratings and reviews", Modifier.weight(1f)); if (mine.data?.allowed == true) TextButton({ rating = true }) { Text(if (mine.data?.review == null) "Rate it" else "Change my review") } }
                    if (p.ratingCount == 0) Text("No ratings yet. Customers can rate it after delivery.", color = Brand.Muted)
                    p.reviews.forEach { ReviewRow(it) }
                    if (p.ratingCount > p.reviews.size) TextButton({ nav.navigate("reviews/${p.id}") }) { Text("See all reviews") }
                }
                similar.data?.takeIf { it.isNotEmpty() }?.let { list ->
                    Title("Similar products", Modifier.padding(start = 16.dp, top = 20.dp, bottom = 8.dp))
                    ProductRow(list) { nav.navigate("product/${it.id}") }
                }
            }
        }
    }
}
@Composable private fun Title(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)

/** Colour first, then the sizes in that colour. What is sold out can still be opened, to ask for a message. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Options(p: Product, onChoose: (Int) -> Unit) {
    val colors = p.variants.map { it.color }.distinct()
    if (colors.size > 1) {
        Text("Colour", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            colors.forEach { c -> FilterChip(c == p.color, { p.variants.filter { it.color == c }.let { l -> l.firstOrNull { it.unit == p.unit } ?: l.firstOrNull { it.stock > 0 } ?: l.first() }.let { onChoose(it.id) } }, { Text(c.ifBlank { "Other" }) }) }
        }
    } else if (p.color.isNotBlank()) Text(p.color, color = Brand.Muted)
    val sizes = p.variants.filter { it.color == p.color }
    Text("Size", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        sizes.forEach { v ->
            FilterChip(v.id == p.id, { onChoose(v.id) }, {
                Column(Modifier.padding(vertical = 4.dp)) { Text(v.unit, fontWeight = FontWeight.SemiBold); Text(if (v.stock > 0) rupees(v.price) else "Sold out", color = Brand.Muted, style = MaterialTheme.typography.labelSmall) }
            })
        }
    }
}

@Composable
private fun TellMe(p: Product, store: Store) {
    val marks by store.marks.collectAsStateWithLifecycle()
    val on = p.id in marks.waiting
    if (on) AskForNotifications()
    OutlinedButton({ store.setWaiting(p.id, !on) }, Modifier.fillMaxWidth()) { Text(if (on) "We will tell you when it is back. Press to stop." else "Tell me when it is back") }
}

@Composable
private fun Photos(p: Product) {
    val photos = p.photos
    var zoomed by remember { mutableStateOf<Int?>(null) }
    if (photos.isEmpty()) { NetImage(null, p.name, Modifier.fillMaxWidth().aspectRatio(1.15f)); return }
    val pages = rememberPagerState { photos.size }
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        HorizontalPager(pages, pageSpacing = 10.dp) { i -> NetImage(photos[i], tr("Photo ${i + 1} of ${p.name}"), Modifier.fillMaxWidth().aspectRatio(1.15f).clickable(onClickLabel = tr("Make bigger")) { zoomed = i }) }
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
            s.items.isEmpty() && s.loading -> Loading()
            s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again") { vm.reviews.refresh() }
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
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
    var rating by remember { mutableIntStateOf(0) }
    var body by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(productId) {
        try { api.myReview(productId).review?.let { rating = it.rating; body = it.body } } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false }
    }
    AlertDialog(onClose, {
        TextButton({ scope.launch { busy = true; error = null; try { api.saveReview(productId, ReviewInput(rating, body.trim())); onSaved() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.userMessage() } finally { busy = false } } }, enabled = !busy && rating > 0) { Text(if (busy) "Please wait…" else "Send") }
    }, dismissButton = { TextButton(onClose) { Text("Go back") } }, title = { Text("How was it?") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
            Text(name, fontWeight = FontWeight.SemiBold)
            StarPicker(rating) { rating = it }
            Field(body, { body = it }, "Tell others about it (optional)", singleLine = false, max = 1000)
            Text("Others see your first name.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
            ErrorText(error)
        }
    })
}

@Composable
fun WishlistScreen(nav: NavHostController, vm: WishlistVm = viewModel()) {
    val load by vm.products.state.collectAsStateWithLifecycle()
    val marks by vm.store.marks.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.products.refresh() }
    Column(Modifier.fillMaxSize()) {
        BackBar("Wish list", { nav.popBackStack() })
        LoadContent(load, { vm.products.refresh() }) { all ->
            val list = all.filter { it.id in marks.wished } // a heart taken off disappears at once
            if (list.isEmpty()) Message("Nothing saved yet", "Press the heart on a product to keep it here.", action = "Start shopping") { nav.openTab("home") }
            else LazyVerticalGrid(GridCells.Fixed(2), Modifier.fillMaxSize(), contentPadding = PaddingValues(10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(list, key = { it.id }) { p -> Column { ProductCard(p) { nav.navigate("product/${p.id}") }; if (!p.here) Text("Not sold at your address", Modifier.padding(horizontal = 4.dp), color = Brand.Red, style = MaterialTheme.typography.bodySmall) } }
            }
        }
    }
}
