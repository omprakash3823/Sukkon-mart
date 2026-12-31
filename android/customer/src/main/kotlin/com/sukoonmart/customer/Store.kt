package com.sukoonmart.customer

import android.content.Context
import androidx.core.content.edit
import com.sukoonmart.core.net.AppJson
import com.sukoonmart.core.net.CartItem
import com.sukoonmart.core.net.CustomerApi
import com.sukoonmart.core.net.Marks
import com.sukoonmart.core.net.Product
import com.sukoonmart.core.net.userMessage
import com.sukoonmart.core.sukoon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable

/** Where to deliver. [addressId] stays null until a saved address is chosen. With [lat] and [lng] the server measures the distance to each shop exactly. */
@Serializable data class DeliverTo(val pincode: String, val label: String, val addressId: Int? = null, val lat: Double? = null, val lng: Double? = null)
@Serializable data class CartLine(val product: Product, val qty: Int)

/** Cart and chosen location, saved on the phone. Prices here are for display only: the server re-prices every order. */
class Store private constructor(private val context: Context) {
    private val prefs = context.getSharedPreferences("store", Context.MODE_PRIVATE)
    private inline fun <reified T> load(key: String): T? = prefs.getString(key, null)?.let { runCatching { AppJson.decodeFromString<T>(it) }.getOrNull() }

    private val _cart = MutableStateFlow<Map<Int, CartLine>>(load<List<CartLine>>("cart").orEmpty().associateBy { it.product.id })
    val cart: StateFlow<Map<Int, CartLine>> = _cart
    private val _place = MutableStateFlow(load<DeliverTo>("place"))
    val place: StateFlow<DeliverTo?> = _place

    fun setQty(product: Product, qty: Int) {
        _cart.update { if (qty <= 0) it - product.id else it + (product.id to CartLine(product, qty.coerceAtMost(product.maxPerCustomer ?: MAX_QTY))) }
        saveCart()
    }
    fun clearCart() { _cart.value = emptyMap(); saveCart() }
    fun setPlace(place: DeliverTo?) {
        _place.value = place
        prefs.edit { if (place == null) remove("place") else putString("place", AppJson.encodeToString(place)) }
    }
    private val _recent = MutableStateFlow(load<List<String>>("recent").orEmpty())
    /** What was searched for on this phone, the newest first. It never leaves the phone. */
    val recent: StateFlow<List<String>> = _recent
    fun addRecent(text: String) { val t = text.trim(); if (t.length >= 2) setRecent((listOf(t) + _recent.value.filterNot { it.equals(t, ignoreCase = true) }).take(8)) }
    fun clearRecent() = setRecent(emptyList())
    private fun setRecent(list: List<String>) { _recent.value = list; prefs.edit { putString("recent", AppJson.encodeToString(list)) } }
    /** Someone was logged in on this phone. What is saved is theirs then, and not a guest's. */
    var known: Boolean
        get() = prefs.getBoolean("known", false)
        set(on) = prefs.edit { putBoolean("known", on) }

    /** The key of an order that the server has not answered yet. It outlives the app, so that trying again after a lost connection cannot order twice. */
    fun orderKey(): String {
        val saved = prefs.getString("orderKey", null)
        if (saved != null && System.currentTimeMillis() - prefs.getLong("orderKeyAt", 0) in 0..KEY_LIVES) return saved
        return java.util.UUID.randomUUID().toString().also { prefs.edit(commit = true) { putString("orderKey", it); putLong("orderKeyAt", System.currentTimeMillis()) } }
    }
    fun orderAnswered() = prefs.edit { remove("orderKey"); remove("orderKeyAt") }

    fun clear() { known = false; orderAnswered(); clearCart(); clearRecent(); RidingService.setWanted(context, false); _place.value?.takeIf { it.addressId != null }?.let { setPlace(DeliverTo(it.pincode, it.pincode, lat = it.lat, lng = it.lng)) }; _marks.value = Marks(); _rider.value = false; _ready.value = false }

    /** Saved and awaited products, kept by the server. Every heart in the app shows this one copy. */
    private val _marks = MutableStateFlow(Marks())
    val marks: StateFlow<Marks> = _marks
    private val _rider = MutableStateFlow(false)
    private val _ready = MutableStateFlow(false)
    /** After logging in: the saved addresses have been looked at, so without a place we have to ask for one. */
    val ready: StateFlow<Boolean> = _ready
    /** This person delivers orders. */
    val rider: StateFlow<Boolean> = _rider
    val markError = MutableStateFlow<String?>(null)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    /** After logging in and at every start. Without internet the hearts simply stay empty until the next time. */
    suspend fun loadMine() {
        if (_place.value?.addressId == null) {
            try {
                val here = _place.value; val saved = api(context).addresses()
                // The address used before, so that nobody is asked again after logging in.
                val a = if (here == null) saved.firstOrNull { it.serviceable } else saved.firstOrNull { it.pincode == here.pincode && here.lat != null && it.lat == here.lat && it.lng == here.lng }
                if (a != null && _place.value == here) setPlace(DeliverTo(a.pincode, "${a.label} · ${a.line1}", a.id, a.lat, a.lng))
            } catch (e: CancellationException) { throw e } catch (_: Exception) {}
        }
        _ready.value = true
        try { _marks.value = api(context).marks(); _rider.value = api(context).rider().isRider } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }
    private fun change(block: suspend () -> Marks) = scope.launch {
        markError.value = null
        try { _marks.value = block() } catch (e: CancellationException) { throw e } catch (e: Exception) { markError.value = e.userMessage() }
    }
    fun setWished(id: Int, on: Boolean) = change { if (on) api(context).mark("wishlist", id) else api(context).unmark("wishlist", id) }
    fun setWaiting(id: Int, on: Boolean) = change { if (on) api(context).mark("stock-alerts", id) else api(context).unmark("stock-alerts", id) }
    private fun saveCart() = prefs.edit { putString("cart", AppJson.encodeToString(_cart.value.values.toList())) }

    companion object {
        const val MAX_QTY = 50
        private const val KEY_LIVES = 30 * 60_000L // later, the same cart is a new order
        @Volatile private var instance: Store? = null
        fun get(context: Context) = instance ?: synchronized(this) { instance ?: Store(context.applicationContext).also { instance = it } }
        private var apiInstance: CustomerApi? = null
        fun api(context: Context): CustomerApi = apiInstance ?: context.sukoon.client.create<CustomerApi>().also { apiInstance = it }
    }
}
fun Map<Int, CartLine>.toItems() = values.map { CartItem(it.product.id, it.qty) }
