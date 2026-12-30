package com.sukoonmart.vendor

import android.net.Uri
import androidx.compose.ui.graphics.Color
import com.sukoonmart.core.net.imageUrl
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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

@Composable
fun ProductsTab(vm: ShopVm) {
    val load by vm.products.state.collectAsStateWithLifecycle()
    val shop by vm.shop.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var q by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<VendorProduct?>(null) }
    var adding by remember { mutableStateOf(false) }
    var like by remember { mutableStateOf<VendorProduct?>(null) } // another size or colour of this one
    var importing by remember { mutableStateOf(false) }
    val canSell = shop.data?.vendor?.status == "approved"
    LaunchedEffect(Unit) { vm.products.refresh(); vm.categories.refresh() }
    if (importing) { ImportScreen(vm) { importing = false }; return }
    like?.let { l -> key("like") { ProductForm(vm, null, l, {}) { like = null } }; return }
    if (adding || editing != null) { ProductForm(vm, editing, null, { like = editing; editing = null }) { adding = false; editing = null }; return }
    Scaffold(contentWindowInsets = WindowInsets(0), containerColor = Brand.Canvas, topBar = { BackBar("Products", null) { if (canSell) TextButton({ vm.error.value = null; vm.importCheck.value = null; importing = true }) { Text("Excel upload") } } }, floatingActionButton = {
        if (canSell) ExtendedFloatingActionButton({ vm.error.value = null; adding = true }, containerColor = Brand.DeepOrange, contentColor = androidx.compose.ui.graphics.Color.White) { Icon(Icons.Default.Add, null); Text("  Add product") }
    }) { pad ->
        Column(Modifier.padding(pad)) {
            Field(q, { q = it }, "Search your products", Modifier.padding(horizontal = 12.dp))
            Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
            LoadContent(load, { vm.products.refresh() }) { all ->
                val list = all.filter { listOf(it.name, it.brand, it.label).any { t -> t.contains(q.trim(), ignoreCase = true) } }
                if (list.isEmpty()) Message(if (all.isEmpty()) "Add your first product" else "No match for \"$q\"", if (all.isEmpty()) "Customers nearby will see it straight away." else "")
                else LazyColumn(contentPadding = PaddingValues(12.dp, 12.dp, 12.dp, 90.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(list, key = { it.id }) { p ->
                        Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = canSell, onClickLabel = "Edit") { vm.error.value = null; editing = p }) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                NetImage(p.imageUrl, null, Modifier.size(60.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(p.name, fontWeight = FontWeight.Bold); Text(p.label, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); PriceRow(p.price, p.mrp); Rating(p.ratingAvg, p.ratingCount)
                                    if (p.isBlocked) StatusPill("rejected", "Blocked by admin") else if (p.expiresOn != null && p.expiresOn!! < java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).toString()) StatusPill("rejected", "Past its use-by date") else if (!p.isActive) StatusPill("hidden", "Hidden")
                                }
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(if (p.stock == 0) "Out of stock" else "Stock", style = MaterialTheme.typography.labelSmall, color = if (p.stock <= 5) Brand.Red else Brand.Muted)
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        TextButton({ vm.changeStock(p, -1) }, Modifier.width(44.dp), enabled = !busy && canSell && p.stock > 0, contentPadding = PaddingValues(0.dp)) { Text("−", style = MaterialTheme.typography.titleLarge) }
                                        Text("${p.stock}", fontWeight = FontWeight.Bold, color = if (p.stock <= 5) Brand.Red else Brand.Ink)
                                        IconButton({ vm.changeStock(p, 1) }, Modifier.width(44.dp), enabled = !busy && canSell) { Icon(Icons.Default.Add, tr("Add one ${p.name} to stock")) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProductForm(vm: ShopVm, saved: VendorProduct?, like: VendorProduct?, onAnother: () -> Unit, onClose: () -> Unit) {
    val p = saved ?: like // what the fields start with
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val cats by vm.categories.state.collectAsStateWithLifecycle()
    var name by remember { mutableStateOf(p?.name.orEmpty()) }
    var unit by remember { mutableStateOf(saved?.unit.orEmpty()) }
    var color by remember { mutableStateOf(p?.color.orEmpty()) }
    var brand by remember { mutableStateOf(p?.brand.orEmpty()) }
    var mrp by remember { mutableStateOf(p?.let { plainRupees(it.mrp) }.orEmpty()) }
    var price by remember { mutableStateOf(p?.let { plainRupees(it.price) }.orEmpty()) }
    var stock by remember { mutableStateOf(saved?.stock?.toString().orEmpty()) }
    var about by remember { mutableStateOf(p?.description.orEmpty()) }
    var category by remember { mutableStateOf(p?.categoryId) }
    val shop = vm.shop.state.collectAsStateWithLifecycle().value.data?.vendor
    val needsGst = shop?.chargesGst == true
    var hsn by remember { mutableStateOf(p?.hsn.orEmpty()) }
    var gst by remember { mutableStateOf(p?.gstBps) }
    var maker by remember { mutableStateOf(p?.manufacturer.orEmpty()) }
    var origin by remember { mutableStateOf(p?.originCountry.orEmpty()) }
    var shelfLife by remember { mutableStateOf(p?.shelfLife.orEmpty()) }
    var foodType by remember { mutableStateOf(p?.foodType.orEmpty()) }
    var expires by remember { mutableStateOf(p?.expiresOn.orEmpty()) }
    var pickDay by remember { mutableStateOf(false) }
    val isFood = cats.data?.firstOrNull { it.id == category }?.isFood == true
    val noLicence = isFood && shop?.fssai.isNullOrBlank()
    var visible by remember { mutableStateOf(p?.isActive ?: true) }
    var photos by remember { mutableStateOf<List<Any>>(listOfNotNull(p?.imageUrl) + p?.images.orEmpty()) }
    var menu by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(MOST_PHOTOS)) { photos = (photos + it).take(MOST_PHOTOS) }
    BackHandler(onBack = onClose)
    if (deleting && saved != null) ConfirmDialog("Delete ${saved.name}?", "Customers will no longer see it. Past orders are kept.", "Delete", { deleting = false }) { vm.deleteProduct(saved, onClose) }
    if (pickDay) {
        val day = rememberDatePickerState(if (expires.isEmpty()) null else java.time.LocalDate.parse(expires).toEpochDay() * 86_400_000L)
        DatePickerDialog({ pickDay = false }, { TextButton({ day.selectedDateMillis?.let { expires = java.time.LocalDate.ofEpochDay(it / 86_400_000L).toString() }; pickDay = false }) { Text("OK") } }, dismissButton = { TextButton({ pickDay = false }) { Text("Go back") } }) { DatePicker(day) }
    }
    val mrpP = parseRupees(mrp); val priceP = parseRupees(price)
    val priceError = if (mrpP != null && priceP != null && priceP > mrpP) "Selling price can't be more than MRP" else null
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(if (like != null) "Another size or colour" else if (saved == null) "Add product" else "Edit product", onClose) { if (saved != null) IconButton({ deleting = true }) { Icon(Icons.Default.Delete, tr("Delete product"), tint = Brand.Red) } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.horizontalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                photos.forEachIndexed { i, photo ->
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Box {
                            AsyncImage(if (photo is String) imageUrl(photo) else photo, tr("Photo ${i + 1}"), Modifier.size(96.dp).clip(MaterialTheme.shapes.medium).background(Brand.Canvas))
                            IconButton({ photos = photos.filterIndexed { n, _ -> n != i } }, Modifier.align(Alignment.TopEnd).size(32.dp)) { Icon(Icons.Default.Close, tr("Remove photo"), Modifier.background(Color.White, CircleShape).padding(3.dp), tint = Brand.Red) }
                        }
                        if (i == 0) Text("Main photo", Modifier.padding(vertical = 12.dp), color = Brand.Muted, style = MaterialTheme.typography.labelSmall)
                        else TextButton({ photos = listOf(photo) + photos.filterIndexed { n, _ -> n != i } }) { Text("Make main") }
                    }
                }
                if (photos.size < MOST_PHOTOS) OutlinedButton({ pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { Text(if (photos.isEmpty()) "Add photos" else "Add more photos") }
            }
            if (like != null) Text("Enter the new size or colour, its price and its stock.", fontWeight = FontWeight.SemiBold)
            if (saved != null) OutlinedButton(onAnother, enabled = !busy) { Text("Add another size or colour") }
            Field(name, { name = it }, "Product name", max = 120)
            Field(brand, { brand = it }, "Brand (optional)", max = 60)
            ExposedDropdownMenuBox(menu, { menu = it }) {
                OutlinedTextField(cats.data?.firstOrNull { it.id == category }?.name.orEmpty(), {}, Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable), readOnly = true, label = { Text("Category") }, shape = MaterialTheme.shapes.medium, trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(menu) })
                ExposedDropdownMenu(menu, { menu = false }) { cats.data.orEmpty().forEach { c -> DropdownMenuItem({ Text(c.name) }, { category = c.id; menu = false }) } }
            }
            if (noLicence) Text("To sell food, first add your 14-digit FSSAI number under My shop > Edit shop details.", color = Brand.Red, fontWeight = FontWeight.SemiBold)
            Field(unit, { unit = it }, "Unit / size, e.g. 500 g", max = 40)
            Field(color, { color = it }, "Colour (optional)", max = 40)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field(mrp, { mrp = it }, "MRP", Modifier.weight(1f), KeyboardType.Decimal, 9, prefix = "₹")
                Field(price, { price = it }, "Selling price", Modifier.weight(1f), KeyboardType.Decimal, 9, prefix = "₹")
            }
            ErrorText(priceError)
            if (needsGst) {
                Field(hsn, { hsn = it }, "HSN code", keyboard = KeyboardType.Number, max = 8, digitsOnly = true, help = "4, 6 or 8 digits, from your purchase bill")
                Text("GST included in the price", color = Brand.Muted)
                @OptIn(ExperimentalLayoutApi::class)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    (shop.gstRates + listOfNotNull(p?.gstBps)).distinct().sorted().forEach { r -> FilterChip(gst == r, { gst = r }, { Text("${plainRupees(r)}%") }) }
                }
            }
            Field(stock, { stock = it }, "Stock available", keyboard = KeyboardType.Number, max = 6, digitsOnly = true)
            Field(about, { about = it }, "Description (optional)", singleLine = false, max = 2000)
            Text("Details from the pack", Modifier.padding(top = 8.dp), fontWeight = FontWeight.Bold)
            Text("Customers must be able to read these before they buy. Leave out what is not on the pack.", color = Brand.Muted, style = MaterialTheme.typography.bodySmall)
            if (isFood) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("veg" to "Veg", "nonveg" to "Non-veg").forEach { (k, label) -> FilterChip(foodType == k, { foodType = if (foodType == k) "" else k }, { Text(label) }) } }
            Field(maker, { maker = it }, "Maker, packer or importer, with address", singleLine = false, max = 300)
            Field(origin, { origin = it }, "Country of origin", max = 60)
            Field(shelfLife, { shelfLife = it }, "Best before, e.g. 6 months from packing", max = 80)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text(if (expires.isEmpty()) "No use-by date" else "Use by ${dayLabel(expires)}"); Text("After this day customers can't buy it any more", color = Brand.Muted, style = MaterialTheme.typography.bodySmall) }
                if (expires.isNotEmpty()) TextButton({ expires = "" }) { Text("Remove") }
                TextButton({ pickDay = true }) { Text("Choose") }
            }
            Row(verticalAlignment = Alignment.CenterVertically) { Text("Show to customers", Modifier.weight(1f)); Switch(visible, { visible = it }) }
        }
        Column(Modifier.padding(16.dp)) {
            ErrorText(error ?: cats.error)
            PrimaryButton("Save product", { vm.saveProduct(saved, ProductInput(category!!, name.trim(), about.trim(), unit.trim(), mrpP!!, priceP!!, stock.toInt(), null, visible, hsn, gst, maker.trim(), origin.trim(), shelfLife.trim(), if (isFood) foodType else "", expires, color.trim(), brand.trim(), emptyList(), like?.groupId), photos, { photos = it }, onClose) }, Modifier.fillMaxWidth(),
                name.isNotBlank() && unit.isNotBlank() && category != null && mrpP != null && priceP != null && priceError == null && stock.isNotEmpty() && (!needsGst || (hsn.length in listOf(4, 6, 8) && gst != null)) && !noLicence, busy)
        }
    }
}
