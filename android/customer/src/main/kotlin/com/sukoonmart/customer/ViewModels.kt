package com.sukoonmart.customer

import android.app.Application
import android.location.Location
import android.net.Uri
import android.os.SystemClock
import androidx.compose.runtime.mutableStateOf
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import com.sukoonmart.core.data.Loader
import com.sukoonmart.core.data.Pager
import com.sukoonmart.core.data.currentLocation
import com.sukoonmart.core.data.exactLocation
import androidx.core.location.LocationCompat
import com.sukoonmart.core.data.imagePart
import com.sukoonmart.core.net.*
import com.sukoonmart.core.sukoon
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
    private val token = app.sukoon.session.token
    protected val loggedIn get() = token.value != null
    /** Now or as soon as someone logs in: what belongs to an account. */
    protected fun whenLoggedIn(block: () -> Unit) { viewModelScope.launch { token.filterNotNull().collect { block() } } }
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
    // Someone who logs in also gets what they bought before.
    init { viewModelScope.launch { app.sukoon.session.token.drop(1).filterNotNull().collect { home.refresh() } } }
}

/** How a list of products is sorted and narrowed down. Prices are in paise. */
data class Filters(val sort: String = "relevance", val brand: String? = null, val minPrice: Int? = null, val maxPrice: Int? = null, val minDiscount: Int? = null, val inStock: Boolean = false) {
    val count get() = listOf(brand, minPrice ?: maxPrice, minDiscount, inStock.takeIf { it }).count { it != null }
}
/** A list of products with filters. The brands to choose from come with the first page. */
abstract class ProductListVm(app: Application) : BaseVm(app) {
    val filters = MutableStateFlow(Filters())
    val brands = MutableStateFlow(emptyList<String>())
    protected suspend fun fetch(page: Int, categoryId: Int? = null, q: String? = null, vendorId: Int? = null): Page<Product> {
        val f = filters.value
        return api.products(pincode(), categoryId, q, page, place?.lat, place?.lng, f.sort, f.brand, f.minPrice, f.maxPrice, f.minDiscount, f.inStock.takeIf { it }, vendorId).also { if (page == 1) brands.value = it.brands }
    }
    abstract val products: Pager<Product>
    fun filter(f: Filters) { if (f != filters.value) { filters.value = f; products.refresh(clear = true) } }
}

class CategoryVm(app: Application, state: SavedStateHandle) : ProductListVm(app) {
    val selected = MutableStateFlow(state.get<Int>("id") ?: 0)
    val categories = Loader(viewModelScope) { app.sukoon.account.categories() }.also { it.refresh() }
    override val products = Pager(viewModelScope) { fetch(it, categoryId = selected.value.takeIf { id -> id > 0 }) }
    // The tab stays in memory, so it must follow the address: another place has other shops.
    init { viewModelScope.launch { store.place.filterNotNull().distinctUntilChangedBy { Triple(it.pincode, it.lat, it.lng) }.collect { products.refresh(clear = true) } } }
    fun select(id: Int) { if (id != selected.value) { selected.value = id; filters.value = Filters(filters.value.sort); products.refresh(clear = true) } }
}

@OptIn(FlowPreview::class)
class SearchVm(app: Application, state: SavedStateHandle) : ProductListVm(app) {
    val query = MutableStateFlow(state.get<String>("q").orEmpty())
    /** Offered before and while typing. */
    val categories = Loader(viewModelScope) { app.sukoon.account.categories() }.also { it.refresh() }
    override val products = Pager(viewModelScope) { if (query.value.isBlank()) Page(emptyList()) else fetch(it, q = query.value.trim()) }
    init { viewModelScope.launch { query.debounce(300).distinctUntilChanged().collect { filters.value = Filters(filters.value.sort); products.refresh(clear = true) } } }
}

class ProductVm(app: Application, state: SavedStateHandle) : BaseVm(app) {
    /** Changes when another size or colour is chosen. */
    val id = MutableStateFlow(state.get<Int>("id")!!)
    val product = Loader(viewModelScope) { api.product(id.value) }.also { it.refresh() }
    val similar = Loader(viewModelScope) { api.similar(id.value, pincode(), place?.lat, place?.lng) }.also { it.refresh() }
    val together = Loader(viewModelScope) { api.together(id.value, pincode(), place?.lat, place?.lng) }.also { it.refresh() }
    /** The shop, and whether it comes to this address. */
    val shop = Loader(viewModelScope) { api.store(product.state.mapNotNull { it.data }.first().vendorId, pincode(), place?.lat, place?.lng) }.also { it.refresh() }
    val mine = Loader(viewModelScope) { api.myReview(id.value) }
    init { whenLoggedIn { mine.refresh() } }
    fun choose(variant: Int) { if (variant != id.value) { id.value = variant; product.refresh() } }
    fun reviewed() { mine.refresh(); product.refresh(quiet = true) }
}

class ReviewsVm(app: Application, state: SavedStateHandle) : BaseVm(app) {
    val reviews = Pager(viewModelScope) { api.reviews(state.get<Int>("id")!!, it) }.also { it.refresh() }
}

class StoreVm(app: Application, state: SavedStateHandle) : ProductListVm(app) {
    private val id = state.get<Int>("id")!!
    val shop = Loader(viewModelScope) { api.store(id, pincode(), place?.lat, place?.lng) }.also { it.refresh() }
    override val products = Pager(viewModelScope) { fetch(it, vendorId = id) }.also { it.refresh() }
}

class CouponsVm(app: Application) : BaseVm(app) {
    val coupons = Loader(viewModelScope) { api.checkoutOptions().coupons }.also { it.refresh() }
}

class MyReviewsVm(app: Application) : BaseVm(app) {
    val reviews = Loader(viewModelScope) { app.sukoon.account.myReviews() }
}

class SupportVm(app: Application) : BaseVm(app) {
    val support = Loader(viewModelScope) { app.sukoon.account.support() }
    val config = Loader(viewModelScope) { app.sukoon.account.appConfig() }.also { it.refresh() }
    fun refresh() { if (loggedIn) support.refresh() }
}

class WishlistVm(app: Application) : BaseVm(app) {
    val products = Loader(viewModelScope) { api.wishlist(pincode(), place?.lat, place?.lng) }
}

/** What someone who delivers has to do. */
class RiderVm(app: Application) : BaseVm(app) {
    val me = Loader(viewModelScope) { api.rider() }
    val open = Loader(viewModelScope) { api.riderOrders("open", 1).items }
    val done = Pager(viewModelScope) { api.riderOrders("done", it) }
    fun refresh(quiet: Boolean = false) { me.refresh(quiet); open.refresh(quiet) }
    val earnings = Loader(viewModelScope) { api.riderEarnings() }
    /** Where this phone is, to say how far the next stop is. It stays on the phone. */
    val here = MutableStateFlow<Location?>(null)
    fun locate() { viewModelScope.launch { currentLocation(getApplication())?.takeIf { SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos < 600_000_000_000 }?.let { here.value = it } } }
    private val trip = Trip(viewModelScope)
    val roads = trip.roads
    fun keepRoad(o: RiderOrder, at: Location) = trip.keep(o.id to (o.status == "out_for_delivery"), roads.value[o.id]?.let { ahead(it.dots, Dot(at.latitude, at.longitude)).second > OFF_ROAD_METERS } == true) { api.riderWay(o.id, PlaceInput(at.latitude, at.longitude)) }
    /** The shop has given the goods. The photo starts the delivery. */
    fun start(o: RiderOrder, photo: Uri, onDone: () -> Unit) = action({ refresh() }) {
        val part = imagePart(getApplication(), photo) ?: run { error.value = "That image couldn't be opened. Please choose another."; return@action }
        api.riderStart(o.id, part); refresh(); onDone()
    }
    /** The first to accept gets it. [onDone] opens the way to the shop. */
    fun accept(o: Offer, onDone: () -> Unit) = action({ forget(o) }) { api.acceptOffer(o.id); forget(o); open.refresh(quiet = true); onDone() }
    fun decline(o: Offer) { forget(o); action { api.declineOffer(o.id) } }
    private fun forget(o: Offer) = RidingService.offers.update { list -> list.filter { it.id != o.id } }
    fun goOffline() { RidingService.setDuty(getApplication(), false); viewModelScope.launch { runCatching { api.offDuty() } } }
    fun giveBack(o: RiderOrder) = action({ refresh() }) { api.giveBack(o.id); refresh(quiet = true) }
    /** Metres count here, so it takes a few seconds. */
    fun arrive(o: RiderOrder) = action({ refresh(quiet = true) }) {
        val l = exactLocation(getApplication()) ?: run { error.value = "Couldn't find your location. Turn on location, step outside and try again."; return@action }
        here.value = l
        api.riderArrive(o.id, ArriveInput(l.latitude, l.longitude, l.accuracy.toDouble(), LocationCompat.isMock(l))); refresh(quiet = true)
    }
    fun logout() { RidingService.setDuty(getApplication(), false); viewModelScope.launch { getApplication<Application>().sukoon.let { app -> runCatching { api.offDuty() }; runCatching { app.account.logout() }; app.session.logout() } } }
    fun failed(o: RiderOrder, problem: String, note: String) = action({ refresh() }) { api.riderFailed(o.id, FailedInput(problem, note)); refresh() }
    fun move(o: RiderOrder, to: String, code: String? = null) = action({ refresh() }) { api.riderStatus(o.id, StatusInput(to, code)); refresh() }
}

/** A product that costs something else than when it went into the cart. */
data class PriceChange(val name: String, val was: Int, val now: Int)

class CartVm(app: Application) : BaseVm(app) {
    /** Said until the customer leaves the cart, so that a higher price is never a surprise. */
    val changed = MutableStateFlow<Map<Int, PriceChange>>(emptyMap())
    /** The code in use, or "". */
    val coupon = MutableStateFlow("")
    /** Null = as soon as possible. */
    val slot = MutableStateFlow<Slot?>(null)
    /** The customer wants to choose a time. Until they have, the order must not go out as one for right now. */
    val later = MutableStateFlow(false)
    fun getNow() { later.value = false; slot.value = null }
    fun schedule() { later.value = true; if (options.state.value.data == null) options.refresh() }
    val useWallet = MutableStateFlow(false)
    val options = Loader(viewModelScope) { api.checkoutOptions().also { o -> if (slot.value != null && o.slots.none { it.id == slot.value?.id && it.date == slot.value?.date && !it.isFull }) slot.value = null } }.also { it.refresh() }
    val quote = Loader(viewModelScope) {
        val items = store.cart.value.toItems()
        api.quote(QuoteRequest(pincode(), items, place?.lat, place?.lng, coupon.value, slot.value?.let { SlotChoice(it.id, it.date) }, useWallet.value)).also { q ->
            // Refresh the saved copy so prices shown on other screens match the server.
            q.items.forEach { line ->
                val now = line.product ?: return@forEach
                val first = changed.value[now.id]?.was ?: store.cart.value[now.id]?.product?.price ?: return@forEach
                changed.update { if (first == now.price) it - now.id else it + (now.id to PriceChange(now.name, first, now.price)) }
            }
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
    @OptIn(FlowPreview::class)
    private val watcher = viewModelScope.launch {
        combine(store.cart.map { it.toItems() }, store.place, coupon, slot, useWallet) { a, b, c, d, e -> Triple(a, b, Triple(c, d, e)) }.distinctUntilChanged().debounce(150)
            .collect { (items, to, _) -> if (items.isNotEmpty() && to != null) quote.refresh() }
    }

    fun placeOrder(onPlaced: (Order) -> Unit) {
        val q = quote.state.value.data ?: return
        val addressId = store.place.value?.addressId ?: return
        action(onError = { if (it is retrofit2.HttpException && it.code() < 500) { store.orderAnswered(); if (it.apiCode == "phone_unverified") { error.value = null; checkPhone.value = true } else { quote.refresh(); options.refresh(quiet = true) } } }) {
            val order = api.placeOrder(PlaceOrder(addressId, q.items.map { CartItem(it.productId, it.qty) }, method.value, q.total, store.orderKey(), note.value,
                if (gstBill.value) buyerGstin.value.trim() else "", if (gstBill.value) buyerName.value.trim() else "", if (gstBill.value) buyerAddress.value.trim() else "",
                if (q.coupon?.problem == null) q.coupon?.code.orEmpty() else "", slot.value?.let { SlotChoice(it.id, it.date) }, useWallet.value && q.wallet > 0))
            store.orderAnswered()
            store.clearCart()
            onPlaced(order)
        }
    }
}

class AddressVm(app: Application) : BaseVm(app) {
    /** Where the map opens for a new address: the place they chose for shopping when it has the same pincode, otherwise the middle of the pincode. */
    suspend fun near(pincode: String): Pair<Double, Double>? {
        val p = place
        if (p?.lat != null && p.lng != null && (p.pincode == pincode || pincode.length != 6)) return p.lat to p.lng
        val code = if (pincode.length == 6) pincode else p?.pincode ?: return null
        return try { api.checkArea(code).place?.let { it.lat to it.lng } } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
    }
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
    private val trip = Trip(viewModelScope)
    val roads = trip.roads
    /** While someone is on the way and shows where they are. */
    fun keepRoads() {
        val coming = order.state.value.data?.vendorOrders.orEmpty().filter { it.status == "out_for_delivery" && it.rider?.place != null }
        if (coming.isNotEmpty()) trip.keep(coming.map { it.id }, coming.any { s -> roads.value[s.id]?.let { ahead(it.dots, Dot(s.rider!!.place!!.lat, s.rider!!.place!!.lng)).second > OFF_ROAD_METERS } == true }) { api.ways(id) }
    }
    fun setRefundUpi(upi: String) = action { getApplication<Application>().sukoon.account.setRefundUpi(UpiInput(upi)); order.refresh() }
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
    fun requestReturn(part: Int, kind: String, detail: String, items: List<ItemQty>, image: Uri?, onDone: () -> Unit) = action {
        val photo = image?.let { imagePart(getApplication(), it) ?: run { error.value = "That image couldn't be opened. Please choose another."; return@action } }
        order.set(api.requestReturn(id, part.toString().toRequestBody(), kind.toRequestBody(), detail.toRequestBody(), AppJson.encodeToString(items).toRequestBody(), photo))
        onDone()
    }
    fun withdrawReturn(returnId: Int) = action({ order.refresh() }) { order.set(api.withdrawReturn(id, returnId)) }
    fun pay(utr: String, image: Uri?, onDone: () -> Unit) = action {
        val part = image?.let { imagePart(getApplication(), it) ?: run { error.value = "That image couldn't be opened. Please choose another."; return@action } }
        order.set(api.submitPayment(id, utr.toRequestBody(), part))
        onDone()
    }
}

class WalletVm(app: Application) : BaseVm(app) {
    val wallet = Loader(viewModelScope) { app.sukoon.account.wallet() }
}

class ProfileVm(app: Application) : BaseVm(app) {
    private val account = app.sukoon.account
    val user = Loader(viewModelScope) { account.me() }.also { whenLoggedIn { it.refresh() } }
    val config = Loader(viewModelScope) { account.appConfig() }.also { it.refresh() }
    fun save(name: String, onDone: () -> Unit) = action { user.set(account.updateMe(ProfileUpdate(name))); onDone() }
    fun setRefundUpi(upi: String, onDone: () -> Unit) = action { user.set(account.setRefundUpi(UpiInput(upi))); onDone() }
    fun setOffers(on: Boolean) = action { user.set(account.setOffers(OnInput(on))) }
    fun logout() = viewModelScope.launch {
        runCatching { account.logout() }
        getApplication<Application>().sukoon.session.logout()
    }
}
