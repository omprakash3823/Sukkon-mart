package com.sukoonmart.customer

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Person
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
import com.sukoonmart.core.ui.AppIcons
import com.sukoonmart.core.ui.AppNavBar
import com.sukoonmart.core.ui.InboxScreen
import com.sukoonmart.core.ui.Loading
import com.sukoonmart.core.ui.LoginScreen
import com.sukoonmart.core.ui.NavTab
import com.sukoonmart.core.ui.OfflineBar
import com.sukoonmart.core.ui.SukoonTheme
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
        // The app is always light, so the phone's own icons stay dark, also when the phone is in dark mode.
        enableEdgeToEdge(SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT), SystemBarStyle.light(0xE6FFFFFF.toInt(), 0x801B1B1B.toInt()))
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
    var asking by rememberSaveable { mutableStateOf(false) }
    // Logged out (by choice, or because the session ended): the next person must not see this cart or address. Only the area stays, so that the app opens again without asking for it.
    // A guest who was never logged in keeps theirs, also when they log in.
    LaunchedEffect(token) { if (token != null) { store.known = true; asking = false } else if (store.known) { store.clear(); asking = true } }
    val target by tapped.collectAsStateWithLifecycle()
    // Delivering needs no address, so this comes before choosing one.
    val rider by store.rider.collectAsStateWithLifecycle()
    val riding by session.riding.collectAsStateWithLifecycle()
    val ready by store.ready.collectAsStateWithLifecycle()
    /** Opened from the profile: then there is a way back. */
    var visiting by rememberSaveable { mutableStateOf(false) }
    val side = { to: String -> visiting = false; if (to == "rider") session.setRiding(true) else session.setSelling(to == "vendor"); asking = true }
    LaunchedEffect(token) { if (token != null) store.loadMine() }
    LaunchedEffect(rider) { if (rider && store.place.value == null && !selling) session.setRiding(true) }
    var shopTaps by remember { mutableIntStateOf(0) }
    var shopProducts by remember { mutableStateOf(false) }
    LaunchedEffect(target, token) {
        val to = target ?: return@LaunchedEffect
        if (token == null) { tapped.value = null; return@LaunchedEffect }
        if (to.side == "rider") session.setRiding(true) else session.setSelling(to.side == "shop")
        if (to.side == "rider") tapped.value = null
        if (to.side == "shop") { shopTaps++; shopProducts = to.productId != null; tapped.value = null } // an order to open is cleared by Shop, once it is on screen
    }
    val t = token
    when {
        t == null && selling -> LoginScreen("vendor", side)
        t == null && riding -> LoginScreen("rider", side)
        t == null && asking -> LoginScreen("user", side) { asking = false }
        t != null && selling -> VendorHome(t, shopTaps, shopProducts)
        riding -> RiderScreen(onBack = if (visiting) ({ visiting = false; session.setRiding(false) }) else null, onShop = { visiting = false; session.setRiding(false) })
        place == null && t != null && !ready -> Loading()
        place == null -> LocationScreen(onDone = {}, onBack = null, onLogin = if (t == null) ({ asking = true }) else null)
        else -> Shop(target?.takeIf { it.side == "customer" }, { visiting = true; session.setRiding(true) }) { tapped.value = null }
    }
}

/** The route each tab opens. */
private val tabs = listOf(
    "home" to NavTab("Home", Icons.Outlined.Home), "category/0" to NavTab("Categories", AppIcons.Grid),
    "orders" to NavTab("Orders", AppIcons.Receipt), "profile" to NavTab("Profile", Icons.Outlined.Person),
)
private const val MOVE = 220 // milliseconds from one screen to the next
/** Opens the login page, and comes back to the page it was called from. */
val LocalLogin = staticCompositionLocalOf<() -> Unit> { {} }
@Composable
fun isLoggedIn(): Boolean = LocalContext.current.sukoon.session.token.collectAsStateWithLifecycle().value != null

private const val SEARCH = "search?q={q}"
private val idArg = listOf(navArgument("id") { type = NavType.IntType })

@Composable
private fun Shop(open: Tapped?, onRide: () -> Unit, onOpened: () -> Unit) {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val current = tabs.indexOfFirst { (to, _) -> to == route || (route == "category/{id}" && to.startsWith("category")) }
    val guest = !isLoggedIn()
    val context = LocalContext.current
    val cart by remember { Store.get(context) }.cart.collectAsStateWithLifecycle()
    CompositionLocalProvider(LocalLogin provides { nav.navigate("login") { launchSingleTop = true } }) { Scaffold(
        contentWindowInsets = WindowInsets(0),
        bottomBar = {
            Column {
                val withCart = route in setOf("home", "category/{id}", SEARCH, "wishlist", "store/{id}")
                OfflineBar(last = current < 0 && !(withCart && cart.isNotEmpty()))
                if (withCart) CartBar(navBarBelow = current >= 0) { nav.navigate("cart") }
                if (current >= 0) AppNavBar(tabs.map { it.second }, current) { nav.switchTab(tabs[it].first) }
            }
        },
    ) { pad ->
        NavHost(nav, "home", Modifier.padding(pad).consumeWindowInsets(pad),
            enterTransition = { fadeIn(tween(MOVE)) + slideInHorizontally(tween(MOVE)) { it / 12 } }, exitTransition = { fadeOut(tween(MOVE)) },
            popEnterTransition = { fadeIn(tween(MOVE)) }, popExitTransition = { fadeOut(tween(MOVE)) + slideOutHorizontally(tween(MOVE)) { it / 12 } },
        ) {
            composable("home") { HomeScreen(nav) }
            composable("category/{id}", idArg) { CategoryScreen(nav, tab = it.arguments?.getInt("id") == 0) }
            composable(SEARCH, listOf(navArgument("q") { type = NavType.StringType; defaultValue = "" })) { SearchScreen(nav) }
            composable("wishlist") { WishlistScreen(nav) }
            composable("reviews/{id}", idArg) { ReviewsScreen(nav) }
            composable("product/{id}", idArg) { ProductScreen(nav) }
            composable("location") { LocationScreen({ nav.popBackStack() }, { nav.popBackStack() }) }
            composable("cart") { CartScreen(nav) }
            composable("login") {
                val session = LocalContext.current.sukoon.session
                // Also after turning the phone: with a login there is nothing to do here.
                LaunchedEffect(guest) { if (!guest) nav.popBackStack("login", inclusive = true) }
                if (guest) LoginScreen("user", { if (it == "rider") session.setRiding(true) else session.setSelling(it == "vendor") }) { nav.popBackStack("login", inclusive = true) }
            }
            composable("support") { SupportScreen(nav) }
            composable("coupons") { CouponsScreen(nav) }
            composable("my-reviews") { MyReviewsScreen(nav) }
            composable("store/{id}", idArg) { StoreScreen(nav) }
            composable("addresses") { AddressesScreen(nav) }
            composable("news") { InboxScreen("customer", { n -> n.orderId?.let { nav.navigate("order/$it") } ?: n.productId?.let { nav.navigate("product/$it") } }) { nav.popBackStack() } }
            composable("wallet") { WalletScreen(nav) }
            composable("orders") { if (guest) GuestPage("Your orders", "You find your orders and deliveries here.", AppIcons.Receipt) else OrdersScreen(nav) }
            composable("order/{id}", idArg) { OrderScreen(nav) }
            composable("pay/{id}", idArg) { PayScreen(nav) }
            composable("profile") { if (guest) GuestProfile(nav) else ProfileScreen(nav, onRide) }
        }
    } }
    LaunchedEffect(open) { // after NavHost, which must exist before anything can be opened
        if (open == null) return@LaunchedEffect
        open.orderId?.let { nav.navigate("order/$it") { popUpTo("home"); launchSingleTop = false } }
        open.productId?.let { nav.navigate("product/$it") { popUpTo("home") } }
        onOpened()
    }
}

/** From one tab to another: each comes back the way it was left. A category opened from the start page is not a tab, so it is not kept. */
private fun NavHostController.switchTab(route: String) {
    val passing = currentBackStackEntry?.let { it.destination.route == "category/{id}" && it.arguments?.getInt("id") != 0 } == true
    navigate(route) {
        popUpTo("home") { saveState = !passing }
        launchSingleTop = true
        restoreState = true
    }
}
/** From a button such as "Start shopping": the tab starts afresh. */
fun NavHostController.openTab(route: String) = navigate(route) {
    popUpTo("home") { inclusive = route == "home" }
    launchSingleTop = true
}
