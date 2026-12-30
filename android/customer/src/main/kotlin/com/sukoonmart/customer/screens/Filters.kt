package com.sukoonmart.customer.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.Filters
import com.sukoonmart.customer.ProductListVm

private val sorts = listOf("relevance" to "Best match", "price_low" to "Price: low to high", "price_high" to "Price: high to low", "discount" to "Biggest discount", "rating" to "Best rated", "newest" to "Newest")

@Composable
fun FilterBar(vm: ProductListVm) {
    val f by vm.filters.collectAsStateWithLifecycle()
    val brands by vm.brands.collectAsStateWithLifecycle()
    var sorting by remember { mutableStateOf(false) }
    var filtering by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Box {
            FilterChip(f.sort != "relevance", { sorting = true }, { Text(if (f.sort == "relevance") "Sort" else sorts.first { it.first == f.sort }.second) })
            DropdownMenu(sorting, { sorting = false }) { sorts.forEach { (k, label) -> DropdownMenuItem({ Text(label, fontWeight = if (k == f.sort) FontWeight.Bold else null) }, { sorting = false; vm.filter(f.copy(sort = k)) }) } }
        }
        FilterChip(f.count > 0, { filtering = true }, { Text(if (f.count > 0) "Filters (${f.count})" else "Filters") })
        FilterChip(f.inStock, { vm.filter(f.copy(inStock = !f.inStock)) }, { Text("In stock") })
        f.brand?.let { FilterChip(true, { vm.filter(f.copy(brand = null)) }, { Text("$it ✕") }) }
    }
    if (filtering) FilterSheet(f, brands, { filtering = false }) { filtering = false; vm.filter(it) }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun FilterSheet(now: Filters, brands: List<String>, onClose: () -> Unit, onApply: (Filters) -> Unit) {
    var f by remember { mutableStateOf(now) }
    var from by remember { mutableStateOf(now.minPrice?.let(::plainRupees).orEmpty()) }
    var to by remember { mutableStateOf(now.maxPrice?.let(::plainRupees).orEmpty()) }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).imePadding().padding(horizontal = 20.dp).padding(bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Price", fontWeight = FontWeight.Bold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Field(from, { from = it }, "From", Modifier.weight(1f), KeyboardType.Number, 6, digitsOnly = true, prefix = "₹")
                Field(to, { to = it }, "Up to", Modifier.weight(1f), KeyboardType.Number, 6, digitsOnly = true, prefix = "₹")
            }
            Text("Discount", fontWeight = FontWeight.Bold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf(10, 20, 30, 50).forEach { d -> FilterChip(f.minDiscount == d, { f = f.copy(minDiscount = d.takeIf { f.minDiscount != d }) }, { Text("$d% or more") }) } }
            if (brands.isNotEmpty()) {
                Text("Brand", fontWeight = FontWeight.Bold)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { brands.forEach { b -> FilterChip(f.brand == b, { f = f.copy(brand = b.takeIf { f.brand != b }) }, { Text(b) }) } }
            }
            Row(verticalAlignment = Alignment.CenterVertically) { Text("Only what is in stock", Modifier.weight(1f)); Switch(f.inStock, { f = f.copy(inStock = it) }) }
            Row(Modifier.padding(top = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                TextButton({ onApply(Filters(f.sort)) }) { Text("Clear all") }
                PrimaryButton("Show products", { onApply(f.copy(minPrice = parseRupees(from), maxPrice = parseRupees(to))) }, Modifier.weight(1f))
            }
        }
    }
}
