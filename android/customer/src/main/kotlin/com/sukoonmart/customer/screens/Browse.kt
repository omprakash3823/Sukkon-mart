package com.sukoonmart.customer.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import com.sukoonmart.core.data.Pager
import com.sukoonmart.core.net.Category
import com.sukoonmart.core.net.Product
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
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.background(Brush.verticalGradient(listOf(Color(0xFFD3EFBF), Color.White))).statusBarsPadding().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).clip(MaterialTheme.shapes.small).clickable(onClickLabel = "Change location") { nav.navigate("addresses") }) {
                    Text(load.data?.area?.let { "Delivery in ${it.etaMinutes} minutes" } ?: "Sukoon Mart", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(place?.label.orEmpty(), Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                        Icon(Icons.Default.KeyboardArrowDown, null)
                    }
                }
                Image(painterResource(com.sukoonmart.core.R.drawable.logo_mark), "Sukoon Mart", Modifier.size(48.dp))
            }
            Row(
                Modifier.padding(top = 10.dp).fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.medium).clickable { nav.navigate("search") }.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) { Icon(Icons.Default.Search, null, tint = Brand.Green); Text("Search for milk, bread, soap…", Modifier.padding(start = 10.dp), color = Brand.Muted) }
        }
        LoadContent(load, { vm.home.refresh() }) { home ->
            PullToRefreshBox(load.loading, { vm.home.refresh() }, Modifier.fillMaxSize()) {
                if (home.sections.isEmpty()) LazyColumn(Modifier.fillMaxSize()) { item { Message("No stores here yet", "We are adding shops in your area. Try another location.", Modifier.fillParentMaxSize(), "Change location") { nav.navigate("location") } } }
                else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 20.dp)) {
                    item { Heading("Shop by category") }
                    items(home.categories.chunked(4)) { row ->
                        Row(Modifier.padding(horizontal = 12.dp)) {
                            row.forEach { c -> CategoryTile(c, Modifier.weight(1f)) { nav.navigate("category/${c.id}") } }
                            repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                    if (home.deals.isNotEmpty()) item {
                        Column(Modifier.padding(top = 16.dp).background(Brand.PeachTint).padding(bottom = 12.dp)) { Heading("Best deals today"); ProductRow(home.deals, open) }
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

@Composable
private fun Heading(text: String, action: String? = null, onAction: () -> Unit = {}) = Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = 16.dp, end = 8.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(text, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    if (action != null) TextButton(onAction) { Text(action) }
}
@Composable
private fun ProductRow(products: List<Product>, open: (Product) -> Unit) = LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    items(products, key = { it.id }) { ProductCard(it, Modifier.width(138.dp)) { open(it) } }
}
@Composable
private fun CategoryTile(c: Category, modifier: Modifier, onClick: () -> Unit) = Column(modifier.clip(MaterialTheme.shapes.medium).clickable(onClick = onClick).padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(MaterialTheme.shapes.large).background(Brand.LeafTint)) { NetImage(c.imageUrl, null, Modifier.fillMaxSize().padding(2.dp)) }
    Text(c.name, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
}

@Composable
private fun ProductGrid(pager: Pager<Product>, empty: String, modifier: Modifier = Modifier, columns: Int = 2, open: (Product) -> Unit) {
    val s by pager.state.collectAsStateWithLifecycle()
    when {
        s.items.isEmpty() && s.loading -> Loading(modifier)
        s.items.isEmpty() && s.error != null -> Message("That didn't load", s.error!!, modifier, "Try again") { pager.refresh() }
        s.items.isEmpty() -> Message(empty, modifier = modifier)
        else -> LazyVerticalGrid(GridCells.Fixed(columns), modifier.fillMaxSize(), contentPadding = PaddingValues(10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(s.items, key = { it.id }) { ProductCard(it) { open(it) } }
            if (s.hasMore) item(span = { GridItemSpan(maxLineSpan) }) {
                if (s.error != null) TextButton({ pager.more() }) { Text("Load more") }
                else { LaunchedEffect(s.items.size) { pager.more() }; Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { CircularProgressIndicator() } }
            }
        }
    }
}

/** Blinkit-style: categories down the left, products on the right. */
@Composable
fun CategoryScreen(nav: NavHostController, vm: CategoryVm = viewModel()) {
    val cats by vm.categories.state.collectAsStateWithLifecycle()
    val selected by vm.selected.collectAsStateWithLifecycle()
    LaunchedEffect(cats.data) { if (selected == 0) cats.data?.firstOrNull()?.let { vm.select(it.id) } }
    Column(Modifier.fillMaxSize()) {
        BackBar(cats.data?.firstOrNull { it.id == selected }?.name ?: "Categories", { nav.popBackStack() }) { IconButton({ nav.navigate("search") }) { Icon(Icons.Default.Search, tr("Search")) } }
        LoadContent(cats, { vm.categories.refresh() }) { list ->
            Row(Modifier.fillMaxSize()) {
                LazyColumn(Modifier.width(88.dp).fillMaxHeight().background(Brand.Canvas)) {
                    items(list, key = { it.id }) { c ->
                        val on = c.id == selected
                        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).background(if (on) Color.White else Color.Transparent).clickable { vm.select(c.id) }) {
                            Column(Modifier.weight(1f).padding(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                NetImage(c.imageUrl, null, Modifier.size(52.dp))
                                Text(c.name, style = MaterialTheme.typography.labelSmall, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                            Box(Modifier.width(4.dp).fillMaxHeight().background(if (on) Brand.Green else Color.Transparent))
                        }
                    }
                }
                ProductGrid(vm.products, "Nothing here yet", Modifier.weight(1f)) { nav.navigate("product/${it.id}") }
            }
        }
    }
}

@Composable
fun SearchScreen(nav: NavHostController, vm: SearchVm = viewModel()) {
    val q by vm.query.collectAsStateWithLifecycle()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (vm.query.value.isEmpty()) focus.requestFocus() }
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        OutlinedTextField(q, { vm.query.value = it.take(60) }, Modifier.fillMaxWidth().padding(12.dp).focusRequester(focus), placeholder = { Text("Search products or shops") }, singleLine = true, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), leadingIcon = { IconButton({ nav.popBackStack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
            trailingIcon = { if (q.isNotEmpty()) IconButton({ vm.query.value = "" }) { Icon(Icons.Default.Close, tr("Clear")) } })
        if (q.isBlank()) Message("What do you need?", "Search by product, category or shop name")
        else ProductGrid(vm.results, "No match for \"$q\"", columns = 3) { nav.navigate("product/${it.id}") }
    }
}

@Composable
fun ProductScreen(nav: NavHostController, vm: ProductVm = viewModel()) {
    val load by vm.product.state.collectAsStateWithLifecycle()
    Column(Modifier.fillMaxSize()) {
        BackBar("", { nav.popBackStack() }) { IconButton({ nav.navigate("search") }) { Icon(Icons.Default.Search, tr("Search")) } }
        LoadContent(load, { vm.product.refresh() }) { p ->
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                NetImage(p.imageUrl, p.name, Modifier.fillMaxWidth().aspectRatio(1.15f))
                Text(p.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text(p.unit, color = Brand.Muted)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        PriceRow(p.price, p.mrp, big = true)
                        if (p.discountPercent > 0) Text("${p.discountPercent}% off, you save ${rupees(p.mrp - p.price)}", color = Brand.DeepOrange, fontWeight = FontWeight.SemiBold)
                        Text("Inclusive of all taxes", style = MaterialTheme.typography.bodySmall, color = Brand.Muted)
                    }
                    CartQty(p, Modifier.widthIn(min = 110.dp), 46.dp)
                }
                when {
                    !p.vendorOpen -> StatusPill("rejected", p.opensAt?.let { "Store is closed, opens at $it" } ?: "Store is closed right now")
                    p.stock == 0 -> StatusPill("rejected", "Out of stock")
                    p.stock <= 5 -> StatusPill("placed", "Only ${p.stock} left")
                    else -> StatusPill("delivered", "In stock")
                }
                Panel { Text("Sold by", color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(p.vendorName, fontWeight = FontWeight.Bold); Text(p.categoryName, color = Brand.Muted); if (p.fssai.isNotBlank()) Text("FSSAI ${p.fssai}", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                val details = listOfNotNull(
                    when (p.foodType) { "veg" -> "Food type" to "Veg"; "nonveg" -> "Food type" to "Non-veg"; else -> null }, "Net quantity" to p.unit, "MRP (all taxes included)" to rupees(p.mrp),
                    "Maker, packer or importer" to p.manufacturer, "Country of origin" to p.originCountry, "Best before" to p.shelfLife, "Use by" to p.expiresOn?.let(::dayLabel).orEmpty(),
                ).filter { it.second.isNotBlank() }
                Text("Product details", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Panel { details.forEach { (name, value) -> Column(Modifier.padding(vertical = 4.dp)) { Text(name, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); Text(value) } } }
                if (p.description.isNotBlank()) { Text("About this product", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold); Text(p.description) }
            }
        }
    }
}

@Composable
fun LocationScreen(onDone: () -> Unit, onBack: (() -> Unit)?, vm: LocationVm = viewModel()) {
    val areas by vm.areas.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var pin by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar("Where should we deliver?", onBack)
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                UseLocationButton(Modifier.fillMaxWidth().height(52.dp), { vm.error.value = it }) { p ->
                    if (p.pincode.length == 6) { pin = p.pincode; vm.choose(p.pincode, p.line.ifBlank { p.city }.ifBlank { null }, p.lat, p.lng, onDone) } else vm.error.value = "Found you, but not your pincode. Please type it."
                }
                Field(pin, { pin = it }, "Or enter your pincode", Modifier.padding(top = 12.dp), KeyboardType.Number, 6, digitsOnly = true)
                ErrorText(error)
                PrimaryButton("Continue", { vm.choose(pin, null, onDone = onDone) }, Modifier.fillMaxWidth().padding(top = 8.dp), pin.length == 6, busy)
                Text("Areas we serve", Modifier.padding(top = 20.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                if (areas.data == null) if (areas.error != null) { ErrorText(areas.error); TextButton({ vm.areas.refresh() }) { Text("Try again") } } else LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 12.dp))
            }
            items(areas.data.orEmpty(), key = { it.id }) { a ->
                Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = !busy) { vm.choose(a.pincode, null, onDone = onDone) }) {
                    Text(a.name, fontWeight = FontWeight.Bold); Text("${a.city} ${a.pincode} · about ${a.etaMinutes} min", color = Brand.Muted)
                }
            }
        }
    }
}
