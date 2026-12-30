package com.sukoonmart.vendor

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.sukoonmart.core.ui.*
import com.sukoonmart.core.ui.Text

/** The selling side of the app. Keyed by login, so a second shop on the same phone never sees the first shop's data. [openOrders] goes up each time an order notification is tapped. */
@Composable
fun VendorHome(token: String, openOrders: Int = 0, products: Boolean = false) = Shop(viewModel(key = "shop-$token"), openOrders, products)

@Composable
private fun Shop(vm: ShopVm, openOrders: Int, products: Boolean) {
    val load by vm.shop.state.collectAsStateWithLifecycle()
    LoadContent(load, { vm.shop.refresh() }) { result ->
        val shop = result.vendor
        when (shop?.status) {
            null -> ShopForm(vm, null, onClose = null, onLogout = { vm.logout() })
            "pending" -> { Poll(20) { vm.shop.refresh(quiet = true) }; Waiting("Your shop is being reviewed", "We will approve ${shop.storeName} soon. This page updates by itself.", vm) }
            "rejected" -> {
                var retry by rememberSaveable { mutableStateOf(false) }
                if (retry) ShopForm(vm, shop, onClose = { retry = false }, register = true)
                else Column { Message("Your application was not approved", shop.statusNote, Modifier.weight(1f), "Edit and apply again") { retry = true }; LogoutButton(vm) }
            }
            else -> Tabs(vm, openOrders, products)
        }
    }
}
@Composable private fun Waiting(title: String, body: String, vm: ShopVm) = Column { Message(title, body, Modifier.weight(1f)); LogoutButton(vm) }
@Composable private fun LogoutButton(vm: ShopVm) = Column(Modifier.fillMaxWidth().navigationBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
    TextButton({ vm.logout() }) { Text("Log out", color = Brand.Red) }
    DeleteAccountButton(shop = true)
}

@Composable
private fun Tabs(vm: ShopVm, openOrders: Int, products: Boolean) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    LaunchedEffect(openOrders) { if (openOrders > 0) { tab = if (products) 1 else 0; vm.openTab("new"); vm.pollOrders() } }
    var news by rememberSaveable { mutableStateOf(false) }
    if (news) { InboxScreen("shop", { n -> tab = if (n.productId != null) 1 else 0; news = false }) { news = false }; return }
    AskForNotifications()
    val dash by vm.dashboard.state.collectAsStateWithLifecycle()
    Poll(15) { vm.pollOrders() }
    val tabs = listOf("Orders" to Icons.AutoMirrored.Filled.List, "Products" to Icons.Default.ShoppingCart, "Earnings" to Icons.Default.Star, "My shop" to Icons.Default.Home)
    Scaffold(contentWindowInsets = WindowInsets(0), bottomBar = {
        NavigationBar {
            tabs.forEachIndexed { i, (label, icon) ->
                NavigationBarItem(i == tab, { vm.error.value = null; tab = i }, label = { Text(label) }, icon = {
                    BadgedBox({ val n = dash.data?.newOrders ?: 0; if (i == 0 && n > 0) Badge(containerColor = Brand.DeepOrange) { Text("$n") } }) { Icon(icon, null) }
                })
            }
        }
    }) { pad ->
        Box(Modifier.padding(pad).consumeWindowInsets(pad)) {
            when (tab) { 0 -> OrdersTab(vm) { news = true }; 1 -> ProductsTab(vm); 2 -> EarningsTab(vm); else -> ShopTab(vm) }
        }
    }
}
