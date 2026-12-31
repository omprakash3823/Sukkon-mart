package com.sukoonmart.customer.screens

import android.os.SystemClock
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.sukoonmart.core.net.Banner
import com.sukoonmart.core.net.Category
import com.sukoonmart.core.net.StoreInfo
import com.sukoonmart.core.net.Product
import com.sukoonmart.core.net.imageUrl
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.*
import com.sukoonmart.customer.openTab

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(nav: NavHostController, vm: HomeVm = viewModel()) {
    val load by vm.home.state.collectAsStateWithLifecycle()
    val place by vm.store.place.collectAsStateWithLifecycle()
    val open = { p: Product -> nav.navigate("product/${p.id}") }
    val guest = !isLoggedIn()
    val across = if (LocalDensity.current.fontScale > 1.2f) 3 else 4 // with large text, four names do not fit
    OnReturn(60_000) { vm.home.refresh(quiet = true) }
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.background(Brush.verticalGradient(listOf(Color(0xFFD3EFBF), Color.White))).statusBarsPadding().padding(start = Space.l, end = Space.l, top = 6.dp, bottom = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(painterResource(com.sukoonmart.core.R.drawable.logo_mark), "Sukoon Mart", Modifier.size(44.dp))
                Column(Modifier.weight(1f).padding(start = Space.s).clip(MaterialTheme.shapes.small).clickable(onClickLabel = tr("Change location")) { nav.navigate(if (guest) "location" else "addresses") }.heightIn(min = 48.dp), Arrangement.Center) {
                    Text(load.data?.area?.let { "Delivery in ${it.etaMinutes} minutes" } ?: "Sukoon Mart", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.LocationOn, null, Modifier.size(16.dp), Brand.Green)
                        Text(place?.label.orEmpty(), Modifier.padding(start = 2.dp).weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                        Icon(Icons.Default.KeyboardArrowDown, null, Modifier.size(20.dp))
                    }
                }
                if (guest) LocalLogin.current.let { login -> TextButton(login) { Text("Log in") } } else BellButton("customer") { nav.navigate("news") }
            }
            Row(
                Modifier.padding(top = Space.s).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.medium).clickable(role = Role.Button) { nav.navigate("search") }.heightIn(min = 48.dp).padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) { Icon(Icons.Default.Search, null, tint = Brand.Green); Text("Search for milk, bread, soap…", Modifier.padding(start = 10.dp), color = Brand.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        LoadContent(load, { vm.home.refresh() }, waiting = { SkeletonHome() }) { home ->
            PullToRefreshBox(load.loading, { vm.home.refresh() }, Modifier.fillMaxSize()) {
                if (home.sections.isEmpty()) LazyColumn(Modifier.fillMaxSize()) { item { Message("No stores here yet", "We are adding shops in your area. Try another location.", Modifier.fillParentMaxSize(), "Change location", AppIcons.Shop) { nav.navigate("location") } } }
                else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 20.dp)) {
                    if (home.banners.isNotEmpty()) item { Banners(home.banners) { b ->
                        when (b.linkType) { "category" -> nav.navigate("category/${b.linkValue}"); "product" -> nav.navigate("product/${b.linkValue}"); "search" -> nav.navigate("search?q=" + android.net.Uri.encode(b.linkValue)) }
                    } }
                    item { Heading("Shop by category", "See all") { nav.navigate("category/0") } }
                    items(home.categories.chunked(across)) { row ->
                        Row(Modifier.padding(horizontal = 12.dp)) {
                            row.forEach { c -> CategoryTile(c, Modifier.weight(1f)) { nav.navigate("category/${c.id}") } }
                            repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                    shelf("Buy again", home.buyAgain, open)
                    if (home.deals.isNotEmpty()) item {
                        Column(Modifier.padding(top = Space.m).background(Brand.PeachTint).padding(bottom = Space.l)) { Heading("Best deals today"); ProductRow(home.deals, open) }
                    }
                    shelf("Best sellers", home.bestSellers, open)
                    shelf("Popular this week", home.trending, open)
                    shelf("You may like", home.recommended, open)
                    if (home.stores.isNotEmpty()) item {
                        Heading("Shops near you")
                        LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(home.stores, key = { it.id }) { s -> StoreCard(s) { nav.navigate("store/${s.id}") } } }
                    }
                    items(home.sections, key = { it.category.id }) { s ->
                        Heading(s.category.name, "See all") { nav.navigate("category/${s.category.id}") }
                        ProductRow(s.products, open)
                    }
                }
            }
        }
    }
}

/** A row that is only there when it has something in it. */
private fun androidx.compose.foundation.lazy.LazyListScope.shelf(title: String, products: List<Product>, open: (Product) -> Unit) { if (products.isNotEmpty()) item(title) { Heading(title); ProductRow(products, open) } }
@Composable
private fun StoreCard(s: StoreInfo, onClick: () -> Unit) = Panel(Modifier.width(190.dp).clip(MaterialTheme.shapes.large).clickable(role = Role.Button, onClick = onClick)) {
    Icon(AppIcons.Shop, null, tint = Brand.Green)
    Text(s.storeName, Modifier.padding(top = Space.xs), style = MaterialTheme.typography.titleSmall, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
    Text(if (s.products == 1) "1 product" else "${s.products} products", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
    if (s.isOpen) s.rating?.let { Rating(it, s.ratingCount) } ?: Text("Open now", color = Brand.DeepGreen, style = MaterialTheme.typography.bodySmall)
    else Text(s.opensAt?.let { "Closed, opens at $it" } ?: "Closed now", color = Brand.Red, style = MaterialTheme.typography.bodySmall)
}

/** Wide pictures from the admin. They move by themselves, until someone touches them. */
@Composable
private fun Banners(list: List<Banner>, onOpen: (Banner) -> Unit) {
    val pages = rememberPagerState { list.size }
    val touched by pages.interactionSource.collectIsDraggedAsState()
    var still by remember { mutableStateOf(false) }
    if (touched) still = true
    LaunchedEffect(still, list.size) { while (!still && list.size > 1) { kotlinx.coroutines.delay(5000); pages.animateScrollToPage((pages.currentPage + 1) % list.size) } }
    Column(Modifier.padding(top = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        HorizontalPager(pages, contentPadding = PaddingValues(horizontal = 16.dp), pageSpacing = 10.dp) { i ->
            val b = list[i]
            AsyncImage(imageUrl(b.imageUrl), b.title, Modifier.fillMaxWidth().aspectRatio(2.4f).clip(MaterialTheme.shapes.large).background(Brand.LeafTint).clickable(enabled = b.linkType != "none") { onOpen(b) }, contentScale = ContentScale.Crop)
        }
        if (list.size > 1) Dots(list.size, pages.currentPage)
    }
}
@Composable
internal fun Dots(count: Int, at: Int) = Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) { repeat(count) { Box(Modifier.size(if (it == at) 9.dp else 7.dp).clip(CircleShape).background(if (it == at) Brand.Green else Brand.Line)) } }

/** Prices and stock may have changed while the customer looked at other pages: does [refresh] on coming back after more than [after] milliseconds. */
@Composable
private fun OnReturn(after: Long, refresh: () -> Unit) {
    var loadedAt by rememberSaveable { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(Unit) { if (SystemClock.elapsedRealtime() - loadedAt > after) { loadedAt = SystemClock.elapsedRealtime(); refresh() } }
}
@Composable
private fun Heading(text: String, action: String? = null, onAction: () -> Unit = {}) = SectionHeader(text, Modifier.padding(start = Space.l, end = Space.s, top = 6.dp), action, onAction)
@Composable
internal fun ProductRow(products: List<Product>, open: (Product) -> Unit) = LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    items(products, key = { it.id }) { ProductCard(it, Modifier.width(146.dp)) { open(it) } }
}
@Composable
private fun CategoryTile(c: Category, modifier: Modifier, onClick: () -> Unit) = Column(modifier.clip(MaterialTheme.shapes.medium).clickable(onClick = onClick).padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(MaterialTheme.shapes.large).background(Brand.LeafTint)) { NetImage(c.imageUrl, null, Modifier.fillMaxSize().padding(2.dp)) }
    Text(c.name, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
}

/** [none] is shown when there are no products at all. When only the filters leave nothing, it offers to remove those. */
@Composable
internal fun ProductGrid(vm: ProductListVm, nav: NavHostController, onOpen: () -> Unit = {}, none: @Composable () -> Unit) {
    val s by vm.products.state.collectAsStateWithLifecycle()
    val filters by vm.filters.collectAsStateWithLifecycle()
    when {
        s.items.isEmpty() && s.loading -> SkeletonGrid()
        s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, action = "Try again", icon = AppIcons.Alert, tone = Tone.Attention) { vm.products.refresh() }
        s.items.isEmpty() && filters.count > 0 -> Message("No products match these filters", action = "Clear filters", icon = AppIcons.Filter) { vm.filter(Filters(filters.sort)) }
        s.items.isEmpty() -> none()
        else -> LazyVerticalGrid(GridCells.Adaptive(120.dp).let { if (LocalConfiguration.current.screenWidthDp < 600) GridCells.Fixed(2) else it }, Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(Space.s), horizontalArrangement = Arrangement.spacedBy(Space.s), verticalArrangement = Arrangement.spacedBy(Space.s)) {
            items(s.items, key = { it.id }) { p -> ProductCard(p) { onOpen(); nav.navigate("product/${p.id}") } }
            if (s.hasMore) item(span = { GridItemSpan(maxLineSpan) }) {
                if (s.error != null) TextButton({ vm.products.more() }) { Text("Load more") }
                else { LaunchedEffect(s.items.size) { vm.products.more() }; Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { CircularProgressIndicator() } }
            }
        }
    }
}

/** Categories down the left, products on the right. As a main [tab] there is nothing to go back to. */
@Composable
fun CategoryScreen(nav: NavHostController, tab: Boolean, vm: CategoryVm = viewModel()) {
    val cats by vm.categories.state.collectAsStateWithLifecycle()
    val selected by vm.selected.collectAsStateWithLifecycle()
    val side = rememberLazyListState()
    OnReturn(300_000) { vm.products.refresh() } // not sooner: it goes back to the first page
    LaunchedEffect(cats.data) { if (selected == 0) cats.data?.firstOrNull()?.let { vm.select(it.id) } }
    // Opened from the start page, the chosen one may be far down.
    LaunchedEffect(cats.data) { val at = cats.data.orEmpty().indexOfFirst { it.id == selected }; if (at > 3 && side.firstVisibleItemIndex == 0) side.scrollToItem(at - 1) }
    Column(Modifier.fillMaxSize()) {
        BackBar(cats.data?.firstOrNull { it.id == selected }?.name ?: "Categories", if (tab) null else ({ nav.popBackStack() })) { IconButton({ nav.navigate("search") }) { Icon(Icons.Default.Search, tr("Search")) } }
        LoadContent(cats, { vm.categories.refresh() }) { list ->
            Row(Modifier.fillMaxSize()) {
                LazyColumn(Modifier.width(if (LocalDensity.current.fontScale > 1.2f) 96.dp else 84.dp).fillMaxHeight().background(Brand.Canvas), side) {
                    items(list, key = { it.id }) { c ->
                        val on = c.id == selected
                        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).background(if (on) Color.White else Color.Transparent).selectable(on, role = Role.Tab) { vm.select(c.id) }) {
                            Box(Modifier.width(4.dp).fillMaxHeight().clip(RoundedCornerShape(topEnd = 4.dp, bottomEnd = 4.dp)).background(if (on) Brand.Green else Color.Transparent))
                            Column(Modifier.weight(1f).padding(start = 2.dp, end = 6.dp, top = 10.dp, bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Box(Modifier.size(52.dp).clip(CircleShape).background(if (on) Brand.LeafTint else Color.White), Alignment.Center) { AsyncOrLogo(c.imageUrl, Modifier.size(38.dp)) }
                                Text(c.name, Modifier.padding(top = 4.dp), if (on) Brand.DeepGreen else Brand.Ink, MaterialTheme.typography.labelSmall, if (on) FontWeight.Bold else FontWeight.Normal, TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                Column(Modifier.weight(1f)) {
                    FilterBar(vm)
                    ProductGrid(vm, nav) { Message("Nothing here yet", icon = AppIcons.Box) }
                }
            }
        }
    }
}
@Composable
private fun AsyncOrLogo(path: String?, modifier: Modifier) = if (path == null) Image(painterResource(com.sukoonmart.core.R.drawable.logo_mark), null, modifier, alpha = .35f) else AsyncImage(imageUrl(path), null, modifier, contentScale = ContentScale.Fit)

@Composable
fun SearchScreen(nav: NavHostController, vm: SearchVm = viewModel()) {
    val q by vm.query.collectAsStateWithLifecycle()
    val cats by vm.categories.state.collectAsStateWithLifecycle()
    val recent by vm.store.recent.collectAsStateWithLifecycle()
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) { if (vm.query.value.isEmpty()) focus.requestFocus() }
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        OutlinedTextField(q, { vm.query.value = it.take(60) }, Modifier.fillMaxWidth().padding(Space.m).focusRequester(focus), placeholder = { Text("Search products or shops", maxLines = 1, overflow = TextOverflow.Ellipsis) }, singleLine = true, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { vm.store.addRecent(q); keyboard?.hide() }), leadingIcon = { IconButton({ nav.popBackStack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
            trailingIcon = { if (q.isNotEmpty()) IconButton({ vm.query.value = ""; focus.requestFocus() }) { Icon(Icons.Default.Close, tr("Clear")) } })
        if (q.isBlank()) Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = Space.l)) {
            if (recent.isNotEmpty()) {
                SectionHeader("Recent searches", action = "Clear") { vm.store.clearRecent() }
                recent.forEach { r ->
                    Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).clickable(role = Role.Button) { vm.query.value = r; keyboard?.hide() }.heightIn(min = 48.dp), Arrangement.spacedBy(Space.m), Alignment.CenterVertically) {
                        Icon(AppIcons.Clock, null, Modifier.size(20.dp), Brand.Muted); Text(r, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            cats.data?.takeIf { it.isNotEmpty() }?.let { SectionHeader("Shop by category", Modifier.padding(top = Space.s)); CategoryChips(it, nav) }
        } else {
            // A category with this name is often a shorter way than a long list.
            val fits = cats.data.orEmpty().filter { q.trim().length >= 2 && it.name.contains(q.trim(), ignoreCase = true) }.take(3)
            if (fits.isNotEmpty()) Box(Modifier.padding(horizontal = Space.m)) { CategoryChips(fits, nav) }
            FilterBar(vm)
            ProductGrid(vm, nav, { vm.store.addRecent(q) }) { Message("No match for \"$q\"", "Check the spelling, or look through the categories.", action = "See all categories", icon = Icons.Default.Search) { nav.openTab("category/0") } }
        }
    }
}
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CategoryChips(list: List<Category>, nav: NavHostController) = FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s)) {
    list.forEach { c -> AssistChip({ nav.navigate("category/${c.id}") }, { Text(c.name) }, leadingIcon = { AsyncOrLogo(c.imageUrl, Modifier.size(20.dp)) }) }
}

@Composable
fun LocationScreen(onDone: () -> Unit, onBack: (() -> Unit)?, onLogin: (() -> Unit)? = null, vm: LocationVm = viewModel()) {
    val areas by vm.areas.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var pin by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar("Where should we deliver?", onBack)
        LazyColumn(Modifier.fillMaxSize().navigationBarsPadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                UseLocationButton(Modifier.fillMaxWidth().height(52.dp), { vm.error.value = it }) { p ->
                    if (p.pincode.length == 6) { pin = p.pincode; vm.choose(p.pincode, p.line.ifBlank { p.city }.ifBlank { null }, p.lat, p.lng, onDone) } else vm.error.value = "Found you, but not your pincode. Please type it."
                }
                Field(pin, { pin = it }, "Or enter your pincode", Modifier.padding(top = 12.dp), KeyboardType.Number, 6, digitsOnly = true, icon = Icons.Outlined.LocationOn)
                ErrorText(error)
                PrimaryButton("Continue", { vm.choose(pin, null, onDone = onDone) }, Modifier.fillMaxWidth().padding(top = 8.dp), pin.length == 6, busy)
                if (onLogin != null) TextButton(onLogin, Modifier.fillMaxWidth()) { Text("Already have an account? Log in") }
                Text("Areas we serve", Modifier.padding(top = 20.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                if (areas.data == null) if (areas.error != null) { ErrorText(areas.error); TextButton({ vm.areas.refresh() }) { Text("Try again") } } else LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 12.dp))
            }
            items(areas.data.orEmpty(), key = { it.id }) { a ->
                Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = !busy) { vm.choose(a.pincode, null, onDone = onDone) }) {
                    Text(a.name, style = MaterialTheme.typography.titleSmall); Text("${a.city} ${a.pincode} · about ${a.etaMinutes} min", color = Brand.Muted, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}
