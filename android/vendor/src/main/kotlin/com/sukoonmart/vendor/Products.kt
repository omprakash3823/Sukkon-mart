package com.sukoonmart.vendor

import android.net.Uri
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import com.sukoonmart.core.net.imageUrl
import androidx.activity.compose.BackHandler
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
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.sukoonmart.core.net.ProductInput
import com.sukoonmart.core.net.VendorProduct
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text

private const val MOST_PHOTOS = 7
/** The server counts the same number as low. */
private const val LOW = 5

@Composable
fun ProductsTab(vm: ShopVm) {
    val load by vm.products.state.collectAsStateWithLifecycle()
    val shop by vm.shop.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var q by rememberSaveable { mutableStateOf("") }
    var show by rememberSaveable { mutableStateOf("all") }
    // What is open instead of the list: "import", "add", "edit" or "like" (another size or colour), the last two of the product [about].
    var page by rememberSaveable { mutableStateOf("") }
    var about by rememberSaveable { mutableIntStateOf(0) }
    val canSell = shop.data?.vendor?.status == "approved"
    LaunchedEffect(Unit) { vm.products.refresh(); vm.categories.refresh() }
    val close = { page = "" }
    val chosen = load.data?.firstOrNull { it.id == about }
    when {
        page == "import" -> { ImportScreen(vm, close); return }
        page == "add" -> { key("add") { ProductForm(vm, null, null, {}, close) }; return }
        page == "edit" && chosen != null -> { key("edit") { ProductForm(vm, chosen, null, { page = "like" }, close) }; return }
        page == "like" && chosen != null -> { key("like") { ProductForm(vm, null, chosen, {}, close) }; return }
    }
    Scaffold(contentWindowInsets = WindowInsets(0), containerColor = Brand.Canvas, topBar = { BackBar("Products", null) { if (canSell) TextButton({ vm.error.value = null; vm.importCheck.value = null; page = "import" }) { Text("Excel upload") } } }, floatingActionButton = {
        if (canSell) ExtendedFloatingActionButton({ vm.error.value = null; page = "add" }, containerColor = Brand.Green, contentColor = Color.White) { Icon(Icons.Default.Add, null); Text("Add product", Modifier.padding(start = Space.s)) }
    }) { pad ->
        Column(Modifier.padding(pad)) {
            Field(q, { q = it }, "Search your products", Modifier.background(Color.White).padding(horizontal = Space.m).padding(bottom = Space.s), icon = Icons.Default.Search)
            Box(Modifier.padding(horizontal = Space.l)) { ErrorText(error) }
            LoadContent(load, { vm.products.refresh() }, waiting = { SkeletonList() }) { all ->
                val kinds = listOf("all" to "All", "low" to "Low stock", "hidden" to "Hidden").map { (k, label) -> Triple(k, label, all.filter { p -> when (k) { "low" -> p.stock <= LOW; "hidden" -> !p.isActive || p.isBlocked; else -> true } }) }
                if (all.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Space.m), Arrangement.spacedBy(Space.s)) {
                    kinds.forEach { (k, label, some) -> FilterChip(show == k, { show = k }, { Text("$label · ${some.size}") }) }
                }
                val list = kinds.first { it.first == show }.third.filter { listOf(it.name, it.brand, it.label).any { t -> t.contains(q.trim(), ignoreCase = true) } }
                if (list.isEmpty()) Message(if (all.isEmpty()) "Add your first product" else if (q.isBlank()) "No products here" else "No match for \"$q\"", if (all.isEmpty()) "Customers nearby will see it straight away." else "", icon = AppIcons.Box)
                else LazyColumn(contentPadding = PaddingValues(Space.m, Space.s, Space.m, 90.dp), verticalArrangement = Arrangement.spacedBy(Space.s)) {
                    items(list, key = { it.id }) { p -> ProductRow(p, canSell, busy, { vm.error.value = null; about = p.id; page = "edit" }) { vm.changeStock(p, it) } }
                }
            }
        }
    }
}

@Composable
private fun ProductRow(p: VendorProduct, canSell: Boolean, busy: Boolean, onEdit: () -> Unit, onStock: (Int) -> Unit) = Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = canSell, onClickLabel = tr("Edit"), onClick = onEdit)) {
    val low = p.stock <= LOW
    Row(horizontalArrangement = Arrangement.spacedBy(Space.m), verticalAlignment = Alignment.CenterVertically) {
        NetImage(p.imageUrl, null, Modifier.size(64.dp).alpha(if (p.isActive && !p.isBlocked) 1f else .5f))
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(p.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis); Text(p.label, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); PriceRow(p.price, p.mrp); p.costPrice?.let { ProfitText(p.price, it) }; Rating(p.ratingAvg, p.ratingCount)
            if (p.isBlocked) StatusPill("rejected", "Blocked by admin") else if (p.expiresOn != null && p.expiresOn!! < java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).toString()) StatusPill("rejected", "Past its use-by date") else if (!p.isActive) StatusPill("hidden", "Hidden")
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(if (p.stock == 0) "Out of stock" else "Stock", style = MaterialTheme.typography.labelMedium, color = if (low) Brand.Red else Brand.Muted)
            Row(Modifier.padding(top = Space.xs).clip(MaterialTheme.shapes.small).border(1.dp, if (low) Brand.Red else Brand.Line, MaterialTheme.shapes.small), verticalAlignment = Alignment.CenterVertically) {
                IconButton({ onStock(-1) }, Modifier.width(48.dp).semantics { contentDescription = tr("Take one ${p.name} out of stock") }, enabled = !busy && canSell && p.stock > 0) { Text("−", style = MaterialTheme.typography.titleLarge) }
                Text("${p.stock}", Modifier.widthIn(min = 22.dp), fontWeight = FontWeight.Bold, color = if (low) Brand.Red else Brand.Ink, textAlign = TextAlign.Center)
                IconButton({ onStock(1) }, Modifier.width(48.dp), enabled = !busy && canSell) { Icon(Icons.Default.Add, tr("Add one ${p.name} to stock"), tint = Brand.Green) }
            }
        }
    }
}

/** What is left of the price after paying for the goods. */
@Composable
private fun ProfitText(price: Int, cost: Int) = Text(if (price < cost) "Loss ${rupees(cost - price)}" else "Profit ${rupees(price - cost)} (${(price - cost) * 100L / price}%)", color = if (price < cost) Brand.Red else Brand.Green, style = MaterialTheme.typography.bodySmall)

/** Photos that are saved have an address, new ones a [Uri]. */
private val photoSaver = listSaver<List<Any>, String>({ l -> l.map { (if (it is Uri) "new " else "old ") + it } }, { l -> l.map { if (it.startsWith("new ")) Uri.parse(it.drop(4)) else it.drop(4) } })

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProductForm(vm: ShopVm, saved: VendorProduct?, like: VendorProduct?, onAnother: () -> Unit, onClose: () -> Unit) {
    val p = saved ?: like // what the fields start with
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val cats by vm.categories.state.collectAsStateWithLifecycle()
    var name by rememberSaveable { mutableStateOf(p?.name.orEmpty()) }
    var unit by rememberSaveable { mutableStateOf(saved?.unit.orEmpty()) }
    var color by rememberSaveable { mutableStateOf(p?.color.orEmpty()) }
    var brand by rememberSaveable { mutableStateOf(p?.brand.orEmpty()) }
    var mrp by rememberSaveable { mutableStateOf(p?.let { plainRupees(it.mrp) }.orEmpty()) }
    var price by rememberSaveable { mutableStateOf(p?.let { plainRupees(it.price) }.orEmpty()) }
    var cost by rememberSaveable { mutableStateOf(saved?.costPrice?.let { plainRupees(it) }.orEmpty()) }
    var limit by rememberSaveable { mutableStateOf(saved?.maxPerCustomer?.toString().orEmpty()) }
    var stock by rememberSaveable { mutableStateOf(saved?.stock?.toString().orEmpty()) }
    var about by rememberSaveable { mutableStateOf(p?.description.orEmpty()) }
    var category by rememberSaveable { mutableStateOf(p?.categoryId) }
    val shop = vm.shop.state.collectAsStateWithLifecycle().value.data?.vendor
    val needsGst = shop?.chargesGst == true
    var hsn by rememberSaveable { mutableStateOf(p?.hsn.orEmpty()) }
    var gst by rememberSaveable { mutableStateOf(p?.gstBps) }
    var maker by rememberSaveable { mutableStateOf(p?.manufacturer.orEmpty()) }
    var origin by rememberSaveable { mutableStateOf(p?.originCountry.orEmpty()) }
    var shelfLife by rememberSaveable { mutableStateOf(p?.shelfLife.orEmpty()) }
    var foodType by rememberSaveable { mutableStateOf(p?.foodType.orEmpty()) }
    var expires by rememberSaveable { mutableStateOf(p?.expiresOn.orEmpty()) }
    var pickDay by rememberSaveable { mutableStateOf(false) }
    val isFood = cats.data?.firstOrNull { it.id == category }?.isFood == true
    val noLicence = isFood && shop?.fssai.isNullOrBlank()
    var visible by rememberSaveable { mutableStateOf(p?.isActive ?: true) }
    var photos by rememberSaveable(stateSaver = photoSaver) { mutableStateOf<List<Any>>(listOfNotNull(p?.imageUrl) + p?.images.orEmpty()) }
    var menu by remember { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MOST_PHOTOS)) { photos = (photos + it).take(MOST_PHOTOS) }
    BackHandler(onBack = onClose)
    if (deleting && saved != null) ConfirmDialog("Delete ${saved.name}?", "Customers will no longer see it. Past orders are kept.", "Delete", { deleting = false }) { vm.deleteProduct(saved, onClose) }
    if (pickDay) {
        val day = rememberDatePickerState(if (expires.isEmpty()) null else java.time.LocalDate.parse(expires).toEpochDay() * 86_400_000L)
        DatePickerDialog({ pickDay = false }, { TextButton({ day.selectedDateMillis?.let { expires = java.time.LocalDate.ofEpochDay(it / 86_400_000L).toString() }; pickDay = false }) { Text("OK") } }, dismissButton = { TextButton({ pickDay = false }) { Text("Go back") } }) { DatePicker(day) }
    }
    val mrpP = parseRupees(mrp); val priceP = parseRupees(price)
    val costP = parseRupees(cost); val limitN = limit.toIntOrNull()
    val limitError = if (limit.isNotEmpty() && limitN !in 1..50) "The limit can be from 1 to 50" else null
    val priceError = if (mrpP != null && priceP != null && priceP > mrpP) "Selling price can't be more than MRP" else null
    Column(Modifier.fillMaxSize().background(Brand.Canvas).imePadding()) {
        BackBar(if (like != null) "Another size or colour" else if (saved == null) "Add product" else "Edit product", onClose) { if (saved != null) IconButton({ deleting = true }) { Icon(Icons.Default.Delete, tr("Delete product"), tint = Brand.Red) } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Space.m), verticalArrangement = Arrangement.spacedBy(Space.m)) {
            if (like != null) Notice("Enter the new size or colour, its price and its stock.", Tone.Info)
            Section(AppIcons.Camera, "Photos") {
                Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                    photos.forEachIndexed { i, photo ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Box {
                                AsyncImage(if (photo is String) imageUrl(photo) else photo, tr("Photo ${i + 1}"), Modifier.size(96.dp).clip(MaterialTheme.shapes.medium).background(Brand.Canvas))
                                IconButton({ photos = photos.filterIndexed { n, _ -> n != i } }, Modifier.align(Alignment.TopEnd).size(48.dp)) { Icon(Icons.Default.Close, tr("Remove photo"), Modifier.background(Color.White, CircleShape).padding(3.dp), tint = Brand.Red) }
                            }
                            if (i == 0) Text("Main photo", Modifier.padding(vertical = 12.dp), color = Brand.Muted, style = MaterialTheme.typography.labelSmall)
                            else TextButton({ photos = listOf(photo) + photos.filterIndexed { n, _ -> n != i } }) { Text("Make main") }
                        }
                    }
                    if (photos.size < MOST_PHOTOS) SecondaryButton(if (photos.isEmpty()) "Add photos" else "Add more photos", { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, icon = if (photos.isEmpty()) AppIcons.Camera else null)
                }
            }
            if (saved != null) SecondaryButton("Add another size or colour", onAnother, Modifier.fillMaxWidth(), enabled = !busy, icon = Icons.Default.Add)
            Section(AppIcons.Box, "Basics") {
                Field(name, { name = it }, "Product name", max = 120)
                Field(brand, { brand = it }, "Brand (optional)", max = 60)
                ExposedDropdownMenuBox(menu, { menu = it }) {
                    OutlinedTextField(cats.data?.firstOrNull { it.id == category }?.name.orEmpty(), {}, Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable), readOnly = true, label = { Text("Category") }, shape = MaterialTheme.shapes.medium, colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = Color.White, focusedContainerColor = Color.White), trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(menu) })
                    ExposedDropdownMenu(menu, { menu = false }) { cats.data.orEmpty().forEach { c -> DropdownMenuItem({ Text(c.name) }, { category = c.id; menu = false }) } }
                }
                if (noLicence) Notice("To sell food, first add your 14-digit FSSAI number under My shop > Edit shop details.", Tone.Bad)
                Field(unit, { unit = it }, "Unit / size, e.g. 500 g", max = 40)
                Field(color, { color = it }, "Colour (optional)", max = 40)
                Field(about, { about = it }, "Description (optional)", singleLine = false, max = 2000)
            }
            Section(AppIcons.Tag, "Price and stock") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Field(mrp, { mrp = it }, "MRP", Modifier.weight(1f), KeyboardType.Decimal, 9, prefix = "₹")
                    Field(price, { price = it }, "Selling price", Modifier.weight(1f), KeyboardType.Decimal, 9, prefix = "₹")
                }
                ErrorText(priceError)
                Field(cost, { cost = it }, "Buying price (optional)", keyboard = KeyboardType.Decimal, max = 9, prefix = "₹", help = "What you pay for one. Customers never see it.")
                if (priceP != null && priceP > 0 && costP != null) ProfitText(priceP, costP)
                if (needsGst) {
                    Field(hsn, { hsn = it }, "HSN code", keyboard = KeyboardType.Number, max = 8, digitsOnly = true, help = "4, 6 or 8 digits, from your purchase bill")
                    Text("GST included in the price", color = Brand.Muted)
                    @OptIn(ExperimentalLayoutApi::class)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        (shop.gstRates + listOfNotNull(p?.gstBps)).distinct().sorted().forEach { r -> FilterChip(gst == r, { gst = r }, { Text("${plainRupees(r)}%") }) }
                    }
                }
                Field(stock, { stock = it }, "Stock available", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
                Field(limit, { limit = it }, "Limit per customer and day (optional)", keyboard = KeyboardType.Number, max = 2, digitsOnly = true, help = "For offers, so that one customer cannot buy everything")
                ErrorText(limitError)
            }
            Section(AppIcons.Document, "Details from the pack", body = "Customers must be able to read these before they buy. Leave out what is not on the pack.") {
                if (isFood) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("veg" to "Veg", "nonveg" to "Non-veg").forEach { (k, label) -> FilterChip(foodType == k, { foodType = if (foodType == k) "" else k }, { Text(label) }) } }
                Field(maker, { maker = it }, "Maker, packer or importer, with address", singleLine = false, max = 300)
                Field(origin, { origin = it }, "Country of origin", max = 60)
                Field(shelfLife, { shelfLife = it }, "Best before, e.g. 6 months from packing", max = 80)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text(if (expires.isEmpty()) "No use-by date" else "Use by ${dayLabel(expires)}"); Text("After this day customers can't buy it any more", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                    if (expires.isNotEmpty()) TextButton({ expires = "" }) { Text("Remove") }
                    TextButton({ pickDay = true }) { Text("Choose") }
                }
            }
            Panel { Row(Modifier.fillMaxWidth().toggleable(visible, role = Role.Switch) { visible = it }, verticalAlignment = Alignment.CenterVertically) { Text("Show to customers", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Switch(visible, null) } }
        }
        BottomActionBar {
            ErrorText(error ?: cats.error)
            PrimaryButton("Save product", { vm.saveProduct(saved, ProductInput(category!!, name.trim(), about.trim(), unit.trim(), mrpP!!, priceP!!, stock.toInt(), null, visible, hsn, gst, maker.trim(), origin.trim(), shelfLife.trim(), if (isFood) foodType else "", expires, color.trim(), brand.trim(), emptyList(), like?.groupId, costP, limitN), photos, { photos = it }, onClose) }, Modifier.fillMaxWidth(),
                name.isNotBlank() && unit.isNotBlank() && category != null && mrpP != null && priceP != null && priceError == null && limitError == null && (cost.isBlank() || costP != null) && stock.isNotEmpty() && (!needsGst || (hsn.length in listOf(4, 6, 8) && gst != null)) && !noLicence, busy)
        }
    }
}
