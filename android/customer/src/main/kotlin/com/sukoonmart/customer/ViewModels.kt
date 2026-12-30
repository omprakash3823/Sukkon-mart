package com.sukoonmart.customer

import android.app.Application
import android.net.Uri
import androidx.compose.runtime.mutableStateOf
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import com.sukoonmart.core.data.Loader
import com.sukoonmart.core.data.Pager
import com.sukoonmart.core.data.imagePart
import com.sukoonmart.core.net.*
import com.sukoonmart.core.sukoon
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import okhttp3.RequestBody.Companion.toRequestBody

/** Shared plumbing: the API, the cart/location store, and one-off actions with a busy flag and error text. */
abstract class BaseVm(app: Application) : AndroidViewModel(app) {
    protected val api = Store.api(app)
    val store = Store.get(app)
    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy
    val error = MutableStateFlow<String?>(null)

    protected fun action(onError: (Exception) -> Unit = {}, block: suspend () -> Unit) {
        if (_busy.value) return
        _busy.value = true; error.value = null
        viewModelScope.launch {
            try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { error.value = e.userMessage(); onError(e) } finally { _busy.value = false }
        }
    }
    /** Puts an old order in the cart, on top of what is there, at today's prices. Hands back what cannot be bought now. */
    fun orderAgain(orderId: Int, onDone: (missing: List<String>) -> Unit) = action {
        val r = api.orderAgain(orderId, pincode(), place?.lat, place?.lng)
        if (r.items.isEmpty()) { error.value = "Nothing from this order can be bought right now. The shop may be closed or out of stock."; return@action }
        r.items.forEach { store.setQty(it.product, maxOf(it.qty, store.cart.value[it.product.id]?.qty ?: 0)) }
        onDone(r.missing)
    }
    protected val place get() = store.place.value
    protected fun pincode() = store.place.value?.pincode ?: "000000"
}

class LocationVm(app: Application) : BaseVm(app) {
    val areas = Loader(viewModelScope) { api.areas() }.also { it.refresh() }
    fun choose(pincode: String, label: String?, lat: Double? = null, lng: Double? = null, onDone: () -> Unit) = action {
        val r = api.checkArea(pincode)
        val area = r.area
        if (area == null) error.value = "We don't deliver to $pincode yet. Try one of the areas below."
        else { store.setPlace(DeliverTo(pincode, label ?: "${area.name}, ${area.city}", lat = lat, lng = lng)); onDone() }
    }
}

class HomeVm(app: Application) : BaseVm(app) {
    val home = Loader(viewModelScope) { api.home(pincode(), place?.lat, place?.lng) }
    init { viewModelScope.launch { store.place.filterNotNull().distinctUntilChangedBy { Triple(it.pincode, it.lat, it.lng) }.collect { home.reset(); home.refresh() } } }
}

class CategoryVm(app: Application, state: SavedStateHandle) : BaseVm(app) {
    val selected = MutableStateFlow(state.get<Int>("id") ?: 0)
    val categories = Loader(viewModelScope) { app.sukoon.account.categories() }.also { it.refresh() }
    val products = Pager(viewModelScope) { api.products(pincode(), categoryId = selected.value, page = it, lat = place?.lat, lng = place?.lng) }.also { it.refresh() }
    fun select(id: Int) { if (id != selected.value) { selected.value = id; products.refresh(clear = true) } }
}

@OptIn(FlowPreview::class)
class SearchVm(app: Application) : BaseVm(app) {
    val query = MutableStateFlow("")
    val results = Pager(viewModelScope) { if (query.value.isBlank()) Page(emptyList()) else api.products(pincode(), q = query.value.trim(), page = it, lat = place?.lat, lng = place?.lng) }
    init { viewModelScope.launch { query.debounce(300).distinctUntilChanged().collect { results.refresh(clear = true) } } }
}

class ProductVm(app: Application, state: SavedStateHandle) : BaseVm(app) {
    private val id = state.get<Int>("id")!!
    val product = Loader(viewModelScope) { api.product(id) }.also { it.refresh() }
}

class CartVm(app: Application) : BaseVm(app) {
    val quote = Loader(viewModelScope) {
        val items = store.cart.value.toItems()
        api.quote(QuoteRequest(pincode(), items, place?.lat, place?.lng)).also { q ->
            // Refresh the saved copy so prices shown on other screens match the server.
            q.items.forEach { line -> line.product?.let { p -> store.cart.value[p.id]?.let { if (it.product != p) store.setQty(p, it.qty) } } }
        }
    }
    val method = MutableStateFlow("cod")
    // Typed text is Compose state, not a flow: a flow answers a moment late, and fast typing then loses letters.
    val note = mutableStateOf("")
    /** The server wants the mobile number confirmed before it takes this order. */
    val checkPhone = MutableStateFlow(false)
    val gstBill = MutableStateFlow(false)
    val buyerGstin = mutableStateOf("")
    val buyerName = mutableStateOf("")
    val buyerAddress = mutableStateOf("")
    /** Offers the business used last time. It only fills gaps, and failing to load it must not block the cart. */
    fun wantGstBill(on: Boolean) {
        gstBill.value = on
        if (on && buyerGstin.value.isBlank()) viewModelScope.launch {
            val u = runCatching { getApplication<Application>().sukoon.account.me() }.getOrNull() ?: return@launch
            if (buyerGstin.value.isBlank() && buyerName.value.isBlank() && buyerAddress.value.isBlank()) { buyerGstin.value = u.businessGstin; buyerName.value = u.businessName; buyerAddress.value = u.businessAddress }
        }
    }
    // Reused until the server gives a definite answer, so retrying after a timeout cannot order twice.
    private var key = UUID.randomUUID().toString()

    @OptIn(FlowPreview::class)
    private val watcher = viewModelScope.launch {
        combine(store.cart.map { it.toItems() }, store.place) { a, b -> a to b }.distinctUntilChanged().debounce(150)
            .collect { (items, to) -> if (items.isNotEmpty() && to != null) quote.refresh() }
    }

    fun placeOrder(onPlaced: (Order) -> Unit) {
        val q = quote.state.value.data ?: return
        val addressId = store.place.value?.addressId ?: return
        action(onError = { if (it is retrofit2.HttpException && it.code() < 500) { key = UUID.randomUUID().toString(); if (it.apiCode == "phone_unverified") { error.value = null; checkPhone.value = true } else quote.refresh() } }) {
            val order = api.placeOrder(PlaceOrder(addressId, q.items.map { CartItem(it.productId, it.qty) }, method.value, q.total, key, note.value,
                if (gstBill.value) buyerGstin.value.trim() else "", if (gstBill.value) buyerName.value.trim() else "", if (gstBill.value) buyerAddress.value.trim() else ""))
            key = UUID.randomUUID().toString()
            store.clearCart()
            onPlaced(order)
        }
    }
}

class AddressVm(app: Application) : BaseVm(app) {
    val addresses = Loader(viewModelScope) { api.addresses() }.also { it.refresh() }
    fun select(a: Address) = store.setPlace(DeliverTo(a.pincode, "${a.label} · ${a.line1}", a.id, a.lat, a.lng))
    fun save(id: Int?, input: AddressInput, onDone: () -> Unit) = action {
        val saved = if (id == null) api.addAddress(input) else api.updateAddress(id, input)
        if (saved.serviceable && (id == null || store.place.value?.addressId == id)) select(saved)
        else if (store.place.value?.addressId == id && id != null) store.setPlace(DeliverTo(saved.pincode, saved.label, lat = saved.lat, lng = saved.lng))
        addresses.refresh(); onDone()
    }
    fun delete(a: Address) = action {
        api.deleteAddress(a.id)
        store.place.value?.takeIf { it.addressId == a.id }?.let { store.setPlace(DeliverTo(a.pincode, a.pincode)) }
        addresses.refresh()
    }
}

class OrdersVm(app: Application) : BaseVm(app) {
    val orders = Pager(viewModelScope) { api.orders(it) }
}

class OrderVm(app: Application, state: SavedStateHandle) : BaseVm(app) {
    private val id = state.get<Int>("id")!!
    val order = Loader(viewModelScope) { api.order(id) }
    fun cancel(reason: String) = action({ order.refresh() }) { order.set(api.cancelOrder(id, ReasonInput(reason))) }
    fun bill(open: (String) -> Unit) = action { open(api.bill(id).path) }
    fun payOnline(open: (String) -> Unit) = action { open(api.payOnline(id).url) }
    /** Quietly asks whether the payment has arrived. Without internet it simply asks again later. */
    fun checkPaid() { viewModelScope.launch { try { order.set(api.checkPaid(id)) } catch (e: CancellationException) { throw e } catch (_: Exception) {} } }
    fun report(part: Int, kind: String, detail: String, image: Uri?, onDone: () -> Unit) = action {
        val photo = image?.let { imagePart(getApplication(), it) ?: run { error.value = "That image couldn't be opened. Please choose another."; return@action } }
        order.set(api.reportProblem(id, part.toString().toRequestBody(), kind.toRequestBody(), detail.toRequestBody(), photo))
        onDone()
    }
    fun pay(utr: String, image: Uri?, onDone: () -> Unit) = action {
        val part = image?.let { imagePart(getApplication(), it) ?: run { error.value = "That image couldn't be opened. Please choose another."; return@action } }
        order.set(api.submitPayment(id, utr.toRequestBody(), part))
        onDone()
    }
}

class ProfileVm(app: Application) : BaseVm(app) {
    private val account = app.sukoon.account
    val user = Loader(viewModelScope) { account.me() }.also { it.refresh() }
    fun save(name: String, onDone: () -> Unit) = action { user.set(account.updateMe(ProfileUpdate(name))); onDone() }
    fun logout() = viewModelScope.launch {
        runCatching { account.logout() }
        getApplication<Application>().sukoon.session.logout()
    }
}
