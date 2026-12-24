package com.sukoonmart.customer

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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.*
import androidx.navigation.navArgument
import com.sukoonmart.core.sukoon
import com.sukoonmart.core.ui.LoginScreen
import com.sukoonmart.core.ui.SukoonTheme
import com.sukoonmart.customer.screens.*
import com.sukoonmart.vendor.VendorHome

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { SukoonTheme { Surface { Root() } } }
    }
}

@Composable
private fun Root() {
    val context = LocalContext.current
    val store = remember { Store.get(context) }
    val session = context.sukoon.session
    val token by session.token.collectAsStateWithLifecycle()
    val selling by session.selling.collectAsStateWithLifecycle()
    val place by store.place.collectAsStateWithLifecycle()
    // Logged out (by choice, or because the session ended): the next person must not see this cart or address.
    LaunchedEffect(token) { if (token == null) store.clear() }
    val t = token
    when {
        t == null -> LoginScreen(selling, session::setSelling)
        selling -> VendorHome(t)
        place == null -> LocationScreen(onDone = {}, onBack = null)
        else -> Shop()
    }
}

private data class Tab(val route: String, val label: String, val icon: androidx.compose.ui.graphics.vector.ImageVector)
private val tabs = listOf(
    Tab("home", "Home", Icons.Default.Home), Tab("category/0", "Categories", Icons.Default.Menu),
    Tab("orders", "Orders", Icons.AutoMirrored.Filled.List), Tab("profile", "Profile", Icons.Default.Person),
)
private val idArg = listOf(navArgument("id") { type = NavType.IntType })

@Composable
private fun Shop() {
    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    val current = tabs.firstOrNull { it.route == route || (route == "category/{id}" && it.route.startsWith("category")) }
    Scaffold(
        contentWindowInsets = WindowInsets(0),
        bottomBar = {
            Column {
                if (route in setOf("home", "category/{id}", "search", "product/{id}")) CartBar(navBarBelow = current != null) { nav.navigate("cart") }
                if (current != null) NavigationBar {
                    tabs.forEach { t -> NavigationBarItem(t == current, { nav.openTab(t.route) }, { Icon(t.icon, null) }, label = { Text(t.label) }) }
                }
            }
        },
    ) { pad ->
        NavHost(nav, "home", Modifier.padding(pad).consumeWindowInsets(pad)) {
            composable("home") { HomeScreen(nav) }
            composable("category/{id}", idArg) { CategoryScreen(nav) }
            composable("search") { SearchScreen(nav) }
            composable("product/{id}", idArg) { ProductScreen(nav) }
            composable("location") { LocationScreen({ nav.popBackStack() }, { nav.popBackStack() }) }
            composable("cart") { CartScreen(nav) }
            composable("addresses") { AddressesScreen(nav) }
            composable("orders") { OrdersScreen(nav) }
            composable("order/{id}", idArg) { OrderScreen(nav) }
            composable("pay/{id}", idArg) { PayScreen(nav) }
            composable("profile") { ProfileScreen(nav) }
        }
    }
}

fun NavHostController.openTab(route: String) = navigate(route) {
    popUpTo("home") { inclusive = route == "home" }
    launchSingleTop = true
}
