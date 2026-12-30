package com.sukoonmart.customer.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.net.Product
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.Store
import kotlin.math.min

@Composable
fun CartQty(product: Product, modifier: Modifier = Modifier, height: androidx.compose.ui.unit.Dp = 36.dp) {
    val context = LocalContext.current
    val store = remember { Store.get(context) }
    val cart by store.cart.collectAsStateWithLifecycle()
    QtyButton(cart[product.id]?.qty ?: 0, if (product.available) min(product.stock, Store.MAX_QTY) else 0, { store.setQty(product, it) }, modifier, height, product.name)
}

@Composable
fun WishButton(product: Product, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val store = remember { Store.get(context) }
    val marks by store.marks.collectAsStateWithLifecycle()
    val on = product.id in marks.wished
    IconButton({ store.setWished(product.id, !on) }, modifier) { Icon(if (on) Icons.Default.Favorite else Icons.Default.FavoriteBorder, tr(if (on) "Remove from wish list" else "Add to wish list"), tint = if (on) Brand.Red else Brand.Muted) }
}

/** After "Order again": says what is not in the cart, then opens it. */
@Composable
fun MissingDialog(missing: List<String>, onClose: () -> Unit) = AlertDialog(onClose, { TextButton(onClose) { Text("View cart") } }, title = { Text("Some items are not available") }, text = {
    Column { Text("The rest is in your cart. Not available now:"); missing.forEach { Text("• $it") } }
})

@Composable
fun ProductCard(product: Product, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val type = MaterialTheme.typography
    Column(modifier.clip(MaterialTheme.shapes.medium).clickable(onClickLabel = "View ${product.name}", onClick = onClick).padding(4.dp)) {
        Box {
            NetImage(product.imageUrl, null, Modifier.fillMaxWidth().aspectRatio(1f))
            if (product.discountPercent > 0) Text(
                "${product.discountPercent}% OFF", Modifier.clip(androidx.compose.foundation.shape.RoundedCornerShape(topStart = 12.dp, bottomEnd = 10.dp)).background(Brand.DeepOrange).padding(horizontal = 7.dp, vertical = 2.dp),
                Color.White, style = type.labelSmall, fontWeight = FontWeight.Bold,
            )
            WishButton(product, Modifier.align(Alignment.TopEnd))
        }
        Text(product.name, Modifier.padding(top = 6.dp), style = type.bodyMedium, fontWeight = FontWeight.SemiBold, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(product.label, style = type.bodySmall, color = Brand.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(if (product.vendorOpen) product.vendorName else "${product.vendorName} (closed)", style = type.labelSmall, color = Brand.Green, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Box(Modifier.padding(vertical = 4.dp)) { PriceRow(product.price, product.mrp) }
        Rating(product.ratingAvg, product.ratingCount, Modifier.padding(bottom = 4.dp))
        val context = LocalContext.current
        val cart by remember { Store.get(context) }.cart.collectAsStateWithLifecycle()
        // With more sizes the customer chooses first, on the product's page.
        if (product.options > 1 && product.available && product.id !in cart) OutlinedButton(onClick, Modifier.fillMaxWidth().height(36.dp), contentPadding = PaddingValues(horizontal = 6.dp)) { Text("${product.options} options", style = type.labelLarge, fontWeight = FontWeight.Bold, maxLines = 1) }
        else CartQty(product, Modifier.fillMaxWidth())
    }
}

/** Sticky "3 items · ₹210 · View cart" strip. */
@Composable
fun CartBar(navBarBelow: Boolean, onOpen: () -> Unit) {
    val context = LocalContext.current
    val cart by remember { Store.get(context) }.cart.collectAsStateWithLifecycle()
    if (cart.isEmpty()) return
    val count = cart.values.sumOf { it.qty }
    Row(
        Modifier.fillMaxWidth().then(if (navBarBelow) Modifier else Modifier.navigationBarsPadding()).padding(horizontal = 12.dp, vertical = 8.dp).clip(MaterialTheme.shapes.large)
            .background(Brand.Green).clickable(onClick = onOpen).padding(horizontal = 18.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(if (count == 1) "1 item" else "$count items", color = Color.White, style = MaterialTheme.typography.labelMedium)
            Text(rupees(cart.values.sumOf { it.product.price * it.qty }), color = Color.White, fontWeight = FontWeight.Bold)
        }
        Text("View cart", color = Color.White, fontWeight = FontWeight.Bold)
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = Color.White)
    }
}
