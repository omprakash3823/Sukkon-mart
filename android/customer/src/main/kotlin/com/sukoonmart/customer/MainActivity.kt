package com.sukoonmart.customer

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.*
import androidx.navigation.navArgument
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.ui.InboxScreen
import com.sukoonmart.core.ui.LoginScreen
import com.sukoonmart.core.ui.SukoonTheme
import com.sukoonmart.core.ui.Text
import com.sukoonmart.core.ui.UpdateGate
import com.sukoonmart.customer.screens.*
import com.sukoonmart.vendor.VendorHome
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    private val tapped = MutableStateFlow<Tapped?>(null)
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); intent.tapped()?.let { tapped.value = it } }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) tapped.value = intent.tapped()
        enableEdgeToEdge()
        setContent { SukoonTheme { Surface { UpdateGate { Root(tapped) } } } }
    }
}

@Composable
private fun Root(tapped: MutableStateFlow<Tapped?>) {
    val context = LocalContext.current
    val store = remember { Store.get(context) }
    val session = context.sukoon.session
    val token by session.token.collectAsStateWithLifecycle()
    val selling by session.selling.collectAsStateWithLifecycle()
    val place by store.place.collectAsStateWithLifecycle()
    // Logged out (by choice, or because the session ended): the next person must not see this cart or address.
    LaunchedEffect(token) { if (token == null) store.clear() }
    val target by tapped.collectAsStateWithLifecycle()
    // Delivering needs no address, so this comes before choosing one.
    val rider by store.rider.collectAsStateWithLifecycle()
    var riding by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(token) { if (token == null) riding = false else store.loadMine() }
    LaunchedEffect(rider) { if (rider && store.place.value == null) riding = true }
    var shopTaps by remember { mutableIntStateOf(0) }
    var shopProducts by remember { mutableStateOf(false) }
    LaunchedEffect(target, token) {
        val to = target ?: return@LaunchedEffect
        if (token == null) { tapped.value = null; return@LaunchedEffect }
        session.setSelling(to.side == "shop")
        riding = to.side == "rider"
        if (to.side == "rider") tapped.value = null
        if (to.side == "shop") { shopTaps++; shopProducts = to.productId != null; tapped.value = null } // an order to open is cleared by Shop, once it is on screen
    }
    val t = token
    when {
        t == null -> LoginScreen(selling, session::setSelling)
        selling -> VendorHome(t, shopTaps, shopProducts)
        riding -> RiderScreen { riding = false }
        place == null -> LocationScreen(onDone = {}, onBack = null)
        else -> Shop(target?.takeIf { it.side == "customer" }, { riding = true }) { tapped.value = null }
    }
}

private data class Tab(val route: String, val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector)
private val tabs = listOf(
    Tab("home", "Home", Icons.Default.Home), Tab("category/0", "Categories", Icons.Default.Menu),
    Tab("orders", "Orders", Icons.AutoMirrored.Filled.List), Tab("profile", "Profile", Icons.Default.Person),
)
private const val SEARCH = "search?q={q}"
private val idArg = listOf(navArgument("id") { type = NavType.IntType })

@Composable
private fun Shop(open: Tapped?, onRide: () -> Unit, onOpened: () -> Unit) {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val current = tabs.firstOrNull { it.route == route || (route == "category/{id}" && it.route.startsWith("category")) }
    Scaffold(
        contentWindowInsets = WindowInsets(0),
        bottomBar = {
            Column {
                if (route in setOf("home", "category/{id}", SEARCH, "product/{id}", "wishlist")) CartBar(navBarBelow = current != null) { nav.navigate("cart") }
                if (current != null) NavigationBar {
                    tabs.forEach { t -> NavigationBarItem(t == current, { nav.openTab(t.route) }, { Icon(t.icon, null) }, label = { Text(t.label) }) }
                }
            }
        },
    ) { pad ->
        NavHost(nav, "home", Modifier.padding(pad).consumeWindowInsets(pad)) {
            composable("home") { HomeScreen(nav) }
            composable("category/{id}", idArg) { CategoryScreen(nav) }
            composable(SEARCH, listOf(navArgument("q") { type = NavType.StringType; defaultValue = "" })) { SearchScreen(nav) }
            composable("wishlist") { WishlistScreen(nav) }
            composable("reviews/{id}", idArg) { ReviewsScreen(nav) }
            composable("product/{id}", idArg) { ProductScreen(nav) }
            composable("location") { LocationScreen({ nav.popBackStack() }, { nav.popBackStack() }) }
            composable("cart") { CartScreen(nav) }
            composable("addresses") { AddressesScreen(nav) }
            composable("news") { InboxScreen("customer", { n -> n.orderId?.let { nav.navigate("order/$it") } ?: n.productId?.let { nav.navigate("product/$it") } }) { nav.popBackStack() } }
            composable("wallet") { WalletScreen(nav) }
            composable("orders") { OrdersScreen(nav) }
            composable("order/{id}", idArg) { OrderScreen(nav) }
            composable("pay/{id}", idArg) { PayScreen(nav) }
            composable("profile") { ProfileScreen(nav, onRide) }
        }
    }
    LaunchedEffect(open) { // after NavHost, which must exist before anything can be opened
        if (open == null) return@LaunchedEffect
        open.orderId?.let { nav.navigate("order/$it") { popUpTo("home"); launchSingleTop = false } }
        open.productId?.let { nav.navigate("product/$it") { popUpTo("home") } }
        onOpened()
    }
}

fun NavHostController.openTab(route: String) = navigate(route) {
    popUpTo("home") { inclusive = route == "home" }
    launchSingleTop = true
}
