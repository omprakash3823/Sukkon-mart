package com.sukoonmart.customer.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sukoonmart.core.net.Product
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text
import com.sukoonmart.customer.LocalLogin
import com.sukoonmart.customer.Store
import com.sukoonmart.customer.isLoggedIn
import kotlin.math.min

/** What stands on the button of something that cannot be bought. */
internal fun whyNot(p: Product) = if (p.stock <= 0) "Sold out" else if (!p.here) "Not available" else "Closed"

@Composable
fun CartQty(product: Product, modifier: Modifier = Modifier, height: androidx.compose.ui.unit.Dp = 40.dp) {
    val context = LocalContext.current
    val store = remember { Store.get(context) }
    val cart by store.cart.collectAsStateWithLifecycle()
    QtyButton(cart[product.id]?.qty ?: 0, if (product.available) min(product.stock, product.maxPerCustomer ?: Store.MAX_QTY) else 0, { store.setQty(product, it) }, modifier, height, product.name, whyNot(product))
}

@Composable
fun WishButton(product: Product, modifier: Modifier = Modifier, onPhoto: Boolean = false) {
    val context = LocalContext.current
    val store = remember { Store.get(context) }
    val marks by store.marks.collectAsStateWithLifecycle()
    val on = product.id in marks.wished
    val guest = !isLoggedIn(); val login = LocalLogin.current
    IconButton({ if (guest) login() else store.setWished(product.id, !on) }, modifier) {
        val back = if (onPhoto) Modifier.size(30.dp).clip(CircleShape).background(Color.White.copy(alpha = .9f)).padding(5.dp) else Modifier
        Icon(if (on) Icons.Default.Favorite else Icons.Default.FavoriteBorder, tr(if (on) "Remove from wish list" else "Add to wish list"), back, if (on) Brand.Red else Brand.Muted)
    }
}

/** After "Order again": says what is not in the cart, then opens it. */
@Composable
fun MissingDialog(missing: List<String>, onClose: () -> Unit) = AlertDialog(onClose, { TextButton(onClose) { Text("View cart") } }, title = { Text("Some items are not available") }, text = {
    Column { Text("The rest is in your cart. Not available now:"); missing.forEach { Text("• $it") } }
})

/** Every line has its place, also when there is nothing to say on it, so that the prices and buttons of a row line up. */
@Composable
fun ProductCard(product: Product, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val type = MaterialTheme.typography
    val context = LocalContext.current
    val cart by remember { Store.get(context) }.cart.collectAsStateWithLifecycle()
    Column(modifier.clip(MaterialTheme.shapes.medium).background(Color.White).border(1.dp, Brand.Line, MaterialTheme.shapes.medium).clickable(onClickLabel = tr("View ${product.name}"), onClick = onClick).padding(6.dp)) {
        Box {
            NetImage(product.imageUrl, null, Modifier.fillMaxWidth().aspectRatio(1f).alpha(if (product.available) 1f else .45f))
            if (product.discountPercent > 0) Text(
                "${product.discountPercent}% OFF", Modifier.clip(RoundedCornerShape(topStart = 12.dp, bottomEnd = 10.dp)).background(Brand.DeepOrange).padding(horizontal = 6.dp, vertical = 2.dp),
                Color.White, style = type.labelSmall.copy(fontSize = 11.sp), fontWeight = FontWeight.Bold, maxLines = 1,
            )
            WishButton(product, Modifier.align(Alignment.TopEnd), onPhoto = true)
            if (product.ratingCount > 0) Rating(product.ratingAvg, product.ratingCount, Modifier.align(Alignment.BottomStart).padding(4.dp).clip(MaterialTheme.shapes.small).background(Color.White.copy(alpha = .92f)).padding(horizontal = 5.dp, vertical = 1.dp))
        }
        Column(Modifier.padding(horizontal = 2.dp)) {
            Text(product.name, Modifier.padding(top = 6.dp), style = type.titleSmall, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(listOf(product.label, product.brand).filter { it.isNotBlank() }.joinToString(" · "), style = type.bodySmall, color = Brand.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (!product.here) "Not sold at your address" else if (product.vendorOpen) product.vendorName else "Closed · ${product.vendorName}", style = type.labelSmall, color = if (product.here && product.vendorOpen) Brand.Muted else Brand.Red, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Box(Modifier.padding(top = 4.dp, bottom = 6.dp)) { PriceRow(product.price, product.mrp) }
        }
        // With more sizes the customer chooses first, on the product's page.
        if (product.options > 1 && product.available && product.id !in cart) OutlinedButton(onClick, Modifier.fillMaxWidth().height(40.dp), shape = MaterialTheme.shapes.small, border = BorderStroke(1.dp, Brand.Green), contentPadding = PaddingValues(horizontal = 6.dp)) { Text("${product.options} options", color = Brand.DeepGreen, style = type.labelLarge, fontWeight = FontWeight.Bold, maxLines = 1) }
        else CartQty(product, Modifier.fillMaxWidth())
    }
}

/** Slim "3 items · ₹210 · View cart" strip. It slides in with the first product and out with the last. */
@Composable
fun CartBar(navBarBelow: Boolean, onOpen: () -> Unit) {
    val context = LocalContext.current
    val cart by remember { Store.get(context) }.cart.collectAsStateWithLifecycle()
    var shown by remember { mutableStateOf(cart.values.toList()) } // while it slides out, it still says what it said
    if (cart.isNotEmpty()) shown = cart.values.toList()
    AnimatedVisibility(cart.isNotEmpty(), enter = expandVertically(tween(200)) + fadeIn(tween(200)), exit = shrinkVertically(tween(200)) + fadeOut(tween(200))) {
        val count = shown.sumOf { it.qty }
        Row(
            Modifier.fillMaxWidth().then(if (navBarBelow) Modifier else Modifier.navigationBarsPadding()).padding(horizontal = Space.m, vertical = 6.dp).clip(MaterialTheme.shapes.medium)
                .background(Brand.Green).clickable(role = Role.Button, onClick = onOpen).heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = Space.s),
            Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
        ) {
            Icon(AppIcons.Bag, null, Modifier.size(22.dp), Color.White)
            Text((if (count == 1) "1 item" else "$count items") + " · " + rupees(shown.sumOf { it.product.price * it.qty }), Modifier.weight(1f), Color.White, MaterialTheme.typography.titleSmall)
            Text("View cart", color = Color.White, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = Color.White)
        }
    }
}
