package com.sukoonmart.customer

import android.content.Context
import androidx.core.content.edit
import com.sukoonmart.core.net.AppJson
import com.sukoonmart.core.net.CartItem
import com.sukoonmart.core.net.CustomerApi
import com.sukoonmart.core.net.Product
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable

/** Where to deliver. [addressId] stays null until a saved address is chosen. With [lat] and [lng] the server measures the distance to each shop exactly. */
@Serializable data class DeliverTo(val pincode: String, val label: String, val addressId: Int? = null, val lat: Double? = null, val lng: Double? = null)
@Serializable data class CartLine(val product: Product, val qty: Int)

/** Cart and chosen location, saved on the phone. Prices here are for display only: the server re-prices every order. */
class Store private constructor(context: Context) {
    private val prefs = context.getSharedPreferences("store", Context.MODE_PRIVATE)
    private inline fun <reified T> load(key: String): T? = prefs.getString(key, null)?.let { runCatching { AppJson.decodeFromString<T>(it) }.getOrNull() }

    private val _cart = MutableStateFlow<Map<Int, CartLine>>(load<List<CartLine>>("cart").orEmpty().associateBy { it.product.id })
    val cart: StateFlow<Map<Int, CartLine>> = _cart
    private val _place = MutableStateFlow(load<DeliverTo>("place"))
    val place: StateFlow<DeliverTo?> = _place

    fun setQty(product: Product, qty: Int) {
        _cart.update { if (qty <= 0) it - product.id else it + (product.id to CartLine(product, qty.coerceAtMost(MAX_QTY))) }
        saveCart()
    }
    fun clearCart() { _cart.value = emptyMap(); saveCart() }
    fun setPlace(place: DeliverTo?) {
        _place.value = place
        prefs.edit { if (place == null) remove("place") else putString("place", AppJson.encodeToString(place)) }
    }
    fun clear() { clearCart(); setPlace(null) }
    private fun saveCart() = prefs.edit { putString("cart", AppJson.encodeToString(_cart.value.values.toList())) }

    companion object {
        const val MAX_QTY = 50
        @Volatile private var instance: Store? = null
        fun get(context: Context) = instance ?: synchronized(this) { instance ?: Store(context.applicationContext).also { instance = it } }
        private var apiInstance: CustomerApi? = null
        fun api(context: Context): CustomerApi = apiInstance ?: context.sukoon.client.create<CustomerApi>().also { apiInstance = it }
    }
}
fun Map<Int, CartLine>.toItems() = values.map { CartItem(it.product.id, it.qty) }
