package com.sukoonmart.customer.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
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
    var sorting by rememberSaveable { mutableStateOf(false) }
    var filtering by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Space.m), Arrangement.spacedBy(Space.s), Alignment.CenterVertically) {
        FilterChip(f.sort != "relevance", { sorting = true }, { Text(if (f.sort == "relevance") "Sort" else sorts.first { it.first == f.sort }.second) }, leadingIcon = { Icon(AppIcons.Sort, null, Modifier.size(18.dp)) })
        FilterChip(f.count > 0, { filtering = true }, { Text(if (f.count > 0) "Filters (${f.count})" else "Filters") }, leadingIcon = { Icon(AppIcons.Filter, null, Modifier.size(18.dp)) })
        FilterChip(f.inStock, { vm.filter(f.copy(inStock = !f.inStock)) }, { Text("In stock") })
        f.brand?.let { FilterChip(true, { vm.filter(f.copy(brand = null)) }, { Text(it) }, trailingIcon = { Icon(Icons.Default.Close, tr("Remove"), Modifier.size(18.dp)) }) }
    }
    if (sorting) ChoiceSheet("Sort", sorts, f.sort, { sorting = false }) { vm.filter(f.copy(sort = it)) }
    if (filtering) FilterSheet(f, brands, { filtering = false }) { filtering = false; vm.filter(it) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterSheet(now: Filters, brands: List<String>, onClose: () -> Unit, onApply: (Filters) -> Unit) {
    var brand by rememberSaveable { mutableStateOf(now.brand) }
    var discount by rememberSaveable { mutableStateOf(now.minDiscount) }
    var inStock by rememberSaveable { mutableStateOf(now.inStock) }
    var from by rememberSaveable { mutableStateOf(now.minPrice?.let(::plainRupees).orEmpty()) }
    var to by rememberSaveable { mutableStateOf(now.maxPrice?.let(::plainRupees).orEmpty()) }
    FormSheet("Filters", "Show products", onClose, { onApply(Filters(now.sort, brand, parseRupees(from), parseRupees(to), discount, inStock)) }, other = "Clear all", onOther = { onApply(Filters(now.sort)) }) {
        Text("Price", fontWeight = FontWeight.Bold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Field(from, { from = it }, "From", Modifier.weight(1f), KeyboardType.Number, 6, digitsOnly = true, prefix = "₹")
            Field(to, { to = it }, "Up to", Modifier.weight(1f), KeyboardType.Number, 6, digitsOnly = true, prefix = "₹")
        }
        Text("Discount", fontWeight = FontWeight.Bold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf(10, 20, 30, 50).forEach { d -> FilterChip(discount == d, { discount = d.takeIf { discount != d } }, { Text("$d% or more") }) } }
        if (brands.isNotEmpty()) {
            Text("Brand", fontWeight = FontWeight.Bold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { brands.forEach { b -> FilterChip(brand == b, { brand = b.takeIf { brand != b } }, { Text(b) }) } }
        }
        Row(Modifier.toggleable(inStock, role = Role.Switch) { inStock = it }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) { Text("Only what is in stock", Modifier.weight(1f)); Switch(inStock, null) }
    }
}
