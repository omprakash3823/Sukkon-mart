package com.sukoonmart.vendor

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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

@Composable
fun ProductsTab(vm: ShopVm) {
    val load by vm.products.state.collectAsStateWithLifecycle()
    val shop by vm.shop.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var q by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<VendorProduct?>(null) }
    var adding by remember { mutableStateOf(false) }
    val canSell = shop.data?.vendor?.status == "approved"
    LaunchedEffect(Unit) { vm.products.refresh(); vm.categories.refresh() }
    if (adding || editing != null) { ProductForm(vm, editing) { adding = false; editing = null }; return }
    Scaffold(contentWindowInsets = WindowInsets(0), containerColor = Brand.Canvas, topBar = { BackBar("Products", null) }, floatingActionButton = {
        if (canSell) ExtendedFloatingActionButton({ vm.error.value = null; adding = true }, containerColor = Brand.DeepOrange, contentColor = androidx.compose.ui.graphics.Color.White) { Icon(Icons.Default.Add, null); Text("  Add product") }
    }) { pad ->
        Column(Modifier.padding(pad)) {
            Field(q, { q = it }, "Search your products", Modifier.padding(horizontal = 12.dp))
            Box(Modifier.padding(horizontal = 16.dp)) { ErrorText(error) }
            LoadContent(load, { vm.products.refresh() }) { all ->
                val list = all.filter { it.name.contains(q.trim(), ignoreCase = true) }
                if (list.isEmpty()) Message(if (all.isEmpty()) "Add your first product" else "No match for \"$q\"", if (all.isEmpty()) "Customers nearby will see it straight away." else "")
                else LazyColumn(contentPadding = PaddingValues(12.dp, 12.dp, 12.dp, 90.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(list, key = { it.id }) { p ->
                        Panel(Modifier.clip(MaterialTheme.shapes.large).clickable(enabled = canSell, onClickLabel = "Edit") { vm.error.value = null; editing = p }) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                NetImage(p.imageUrl, null, Modifier.size(60.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(p.name, fontWeight = FontWeight.Bold); Text(p.unit, color = Brand.Muted, style = MaterialTheme.typography.bodySmall); PriceRow(p.price, p.mrp)
                                    if (p.isBlocked) StatusPill("rejected", "Blocked by admin") else if (!p.isActive) StatusPill("hidden", "Hidden")
                                }
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(if (p.stock == 0) "Out of stock" else "Stock", style = MaterialTheme.typography.labelSmall, color = if (p.stock <= 5) Brand.Red else Brand.Muted)
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        TextButton({ vm.changeStock(p, -1) }, Modifier.width(44.dp), enabled = !busy && canSell && p.stock > 0, contentPadding = PaddingValues(0.dp)) { Text("−", style = MaterialTheme.typography.titleLarge) }
                                        Text("${p.stock}", fontWeight = FontWeight.Bold, color = if (p.stock <= 5) Brand.Red else Brand.Ink)
                                        IconButton({ vm.changeStock(p, 1) }, Modifier.width(44.dp), enabled = !busy && canSell) { Icon(Icons.Default.Add, "Add one ${p.name} to stock") }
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
private fun ProductForm(vm: ShopVm, p: VendorProduct?, onClose: () -> Unit) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val cats by vm.categories.state.collectAsStateWithLifecycle()
    var name by remember { mutableStateOf(p?.name.orEmpty()) }
    var unit by remember { mutableStateOf(p?.unit.orEmpty()) }
    var mrp by remember { mutableStateOf(p?.let { plainRupees(it.mrp) }.orEmpty()) }
    var price by remember { mutableStateOf(p?.let { plainRupees(it.price) }.orEmpty()) }
    var stock by remember { mutableStateOf(p?.stock?.toString().orEmpty()) }
    var about by remember { mutableStateOf(p?.description.orEmpty()) }
    var category by remember { mutableStateOf(p?.categoryId) }
    val shop = vm.shop.state.collectAsStateWithLifecycle().value.data?.vendor
    val needsGst = shop?.chargesGst == true
    var hsn by remember { mutableStateOf(p?.hsn.orEmpty()) }
    var gst by remember { mutableStateOf(p?.gstBps) }
    var visible by remember { mutableStateOf(p?.isActive ?: true) }
    var photo by remember { mutableStateOf<Uri?>(null) }
    var menu by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { if (it != null) photo = it }
    BackHandler(onBack = onClose)
    if (deleting && p != null) ConfirmDialog("Delete ${p.name}?", "Customers will no longer see it. Past orders are kept.", "Delete", { deleting = false }) { vm.deleteProduct(p, onClose) }
    val mrpP = parseRupees(mrp); val priceP = parseRupees(price)
    val priceError = if (mrpP != null && priceP != null && priceP > mrpP) "Selling price can't be more than MRP" else null
    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(if (p == null) "Add product" else "Edit product", onClose) { if (p != null) IconButton({ deleting = true }) { Icon(Icons.Default.Delete, "Delete product", tint = Brand.Red) } }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                if (photo != null) AsyncImage(photo, "Product photo", Modifier.size(96.dp).clip(MaterialTheme.shapes.medium)) else NetImage(p?.imageUrl, null, Modifier.size(96.dp))
                OutlinedButton({ pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { Text(if (photo == null && p?.imageUrl == null) "Add photo" else "Change photo") }
            }
            Field(name, { name = it }, "Product name", max = 120)
            ExposedDropdownMenuBox(menu, { menu = it }) {
                OutlinedTextField(cats.data?.firstOrNull { it.id == category }?.name.orEmpty(), {}, Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable), readOnly = true, label = { Text("Category") }, shape = MaterialTheme.shapes.medium, trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(menu) })
                ExposedDropdownMenu(menu, { menu = false }) { cats.data.orEmpty().forEach { c -> DropdownMenuItem({ Text(c.name) }, { category = c.id; menu = false }) } }
            }
            Field(unit, { unit = it }, "Unit / size, e.g. 500 g", max = 40)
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
            Row(verticalAlignment = Alignment.CenterVertically) { Text("Show to customers", Modifier.weight(1f)); Switch(visible, { visible = it }) }
        }
        Column(Modifier.padding(16.dp)) {
            ErrorText(error ?: cats.error)
            PrimaryButton("Save product", { vm.saveProduct(p, ProductInput(category!!, name.trim(), about.trim(), unit.trim(), mrpP!!, priceP!!, stock.toInt(), p?.imageUrl, visible, hsn, gst), photo, onClose) }, Modifier.fillMaxWidth(),
                name.isNotBlank() && unit.isNotBlank() && category != null && mrpP != null && priceP != null && priceError == null && stock.isNotEmpty() && (!needsGst || (hsn.length in listOf(4, 6, 8) && gst != null)), busy)
        }
    }
}
