package com.sukoonmart.core.net

import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.*

interface AccountApi {
    @POST("auth/login") suspend fun login(@Body b: LoginInput): LoginResult
    /** Only for a number that was confirmed before, and only when [AppConfig.smsLogin] is on. */
    @POST("auth/phone/code") suspend fun loginCode(@Body b: PhoneNumber): CodeSent
    @POST("auth/phone") suspend fun loginWithCode(@Body b: PhoneCode): LoginResult
    @POST("auth/signup/code") suspend fun signupCode(@Body b: SignupInput): CodeSent
    @POST("auth/signup") suspend fun signup(@Body b: SignupInput): LoginResult
    @POST("auth/password/code") suspend fun resetCode(@Body b: EmailInput): CodeSent
    @POST("auth/password") suspend fun resetPassword(@Body b: ResetInput): LoginResult
    @POST("auth/logout") suspend fun logout(): Ok
    @GET("me") suspend fun me(): User
    @PATCH("me") suspend fun updateMe(@Body b: ProfileUpdate): User
    @GET("categories") suspend fun categories(): List<Category>
    @POST("me/delete") suspend fun deleteAccount(@Body b: PasswordInput): Ok
    @GET("app/config") suspend fun appConfig(): AppConfig
    @POST("app/crash") suspend fun reportCrash(@Body b: CrashReport): Ok
    @POST("me/phone/code") suspend fun phoneCode(@Body b: PhoneNumber): CodeSent
    @POST("me/phone") suspend fun confirmPhone(@Body b: PhoneCode): User
    @GET("push/config") suspend fun pushConfig(): PushSetup
    @GET("me/notifications") suspend fun notifications(@Query("side") side: String, @Query("page") page: Int): Page<News>
    @GET("me/notifications/unread") suspend fun unread(): Map<String, Int>
    @POST("me/notifications/seen") suspend fun seen(@Body b: SeenInput): Map<String, Int>
    @PUT("me/refund-upi") suspend fun setRefundUpi(@Body b: UpiInput): User
    @PUT("me/offers") suspend fun setOffers(@Body b: OnInput): User
    @GET("me/support") suspend fun support(): Support
    @GET("me/reviews") suspend fun myReviews(): MyReviews
    @GET("me/wallet") suspend fun wallet(): Wallet
    @POST("me/push") suspend fun registerPhone(@Body b: PhoneInput): Ok
}

interface CustomerApi {
    @GET("areas") suspend fun areas(): List<Area>
    @GET("areas/check") suspend fun checkArea(@Query("pincode") pincode: String): AreaCheck
    @GET("home") suspend fun home(@Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): Home
    @GET("products") suspend fun products(
        @Query("pincode") pincode: String, @Query("categoryId") categoryId: Int? = null, @Query("q") q: String? = null, @Query("page") page: Int = 1,
        @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null, @Query("sort") sort: String? = null, @Query("brand") brand: String? = null,
        @Query("minPrice") minPrice: Int? = null, @Query("maxPrice") maxPrice: Int? = null, @Query("minDiscount") minDiscount: Int? = null, @Query("inStock") inStock: Boolean? = null, @Query("vendorId") vendorId: Int? = null,
    ): Page<Product>
    @GET("products/{id}") suspend fun product(@Path("id") id: Int): Product
    @GET("products/{id}/similar") suspend fun similar(@Path("id") id: Int, @Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): List<Product>
    @GET("products/{id}/together") suspend fun together(@Path("id") id: Int, @Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): List<Product>
    @GET("stores/{id}") suspend fun store(@Path("id") id: Int, @Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): StoreInfo
    @GET("products/{id}/reviews") suspend fun reviews(@Path("id") id: Int, @Query("page") page: Int): Page<Review>
    @GET("products/{id}/my-review") suspend fun myReview(@Path("id") id: Int): MyReview
    @PUT("products/{id}/my-review") suspend fun saveReview(@Path("id") id: Int, @Body b: ReviewInput): MyReview

    @GET("wishlist") suspend fun wishlist(@Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): List<Product>
    @GET("me/marks") suspend fun marks(): Marks
    /** [list] is "wishlist" or "stock-alerts". */
    @PUT("{list}/{id}") suspend fun mark(@Path("list") list: String, @Path("id") id: Int): Marks
    @DELETE("{list}/{id}") suspend fun unmark(@Path("list") list: String, @Path("id") id: Int): Marks

    @GET("addresses") suspend fun addresses(): List<Address>
    @POST("addresses") suspend fun addAddress(@Body b: AddressInput): Address
    @PUT("addresses/{id}") suspend fun updateAddress(@Path("id") id: Int, @Body b: AddressInput): Address
    @DELETE("addresses/{id}") suspend fun deleteAddress(@Path("id") id: Int): Ok

    @GET("checkout/options") suspend fun checkoutOptions(): CheckoutOptions
    @POST("cart/quote") suspend fun quote(@Body b: QuoteRequest): Quote
    @POST("orders") suspend fun placeOrder(@Body b: PlaceOrder): Order
    @GET("orders") suspend fun orders(@Query("page") page: Int): Page<Order>
    @POST("orders/{id}/invoice") suspend fun bill(@Path("id") id: Int): BillLink
    @GET("orders/{id}") suspend fun order(@Path("id") id: Int): Order
    @POST("orders/{id}/cancel") suspend fun cancelOrder(@Path("id") id: Int, @Body b: ReasonInput): Order
    @GET("orders/{id}/again") suspend fun orderAgain(@Path("id") id: Int, @Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): Again
    @POST("orders/{id}/pay") suspend fun payOnline(@Path("id") id: Int): PayPage
    @POST("orders/{id}/pay/check") suspend fun checkPaid(@Path("id") id: Int): Order
    @Multipart @POST("orders/{id}/problem")
    suspend fun reportProblem(@Path("id") id: Int, @Part("vendorOrderId") part: RequestBody, @Part("kind") kind: RequestBody, @Part("detail") detail: RequestBody, @Part image: MultipartBody.Part?): Order
    @Multipart @POST("orders/{id}/return")
    suspend fun requestReturn(@Path("id") id: Int, @Part("vendorOrderId") part: RequestBody, @Part("kind") kind: RequestBody, @Part("detail") detail: RequestBody, @Part("items") items: RequestBody, @Part image: MultipartBody.Part?): Order
    @POST("orders/{id}/return/{returnId}/withdraw") suspend fun withdrawReturn(@Path("id") id: Int, @Path("returnId") returnId: Int): Order

    @GET("rider") suspend fun rider(): RiderState
    @POST("rider/orders/{id}/failed") suspend fun riderFailed(@Path("id") id: Int, @Body b: FailedInput): Ok
    @Multipart @POST("rider/orders/{id}/start") suspend fun riderStart(@Path("id") id: Int, @Part image: MultipartBody.Part): Ok
    @GET("rider/earnings") suspend fun riderEarnings(@Query("page") page: Int = 1): RiderEarnings
    @GET("orders/{id}/ways") suspend fun ways(@Path("id") id: Int): Ways
    @POST("rider/orders/{id}/way") suspend fun riderWay(@Path("id") id: Int, @Body b: PlaceInput): Ways
    @POST("rider/duty") suspend fun onDuty(@Body b: DutyInput): DutyAnswer
    @DELETE("rider/duty") suspend fun offDuty(): Ok
    @POST("rider/offers/{id}/accept") suspend fun acceptOffer(@Path("id") id: Int): Ok
    @POST("rider/offers/{id}/decline") suspend fun declineOffer(@Path("id") id: Int): Ok
    @POST("rider/orders/{id}/give-back") suspend fun giveBack(@Path("id") id: Int): Ok
    @POST("rider/orders/{id}/arrive") suspend fun riderArrive(@Path("id") id: Int, @Body b: ArriveInput): Ok
    @POST("rider/place") suspend fun ridingAt(@Body b: PlaceInput): PlaceAnswer
    @GET("rider/orders") suspend fun riderOrders(@Query("tab") tab: String, @Query("page") page: Int): Page<RiderOrder>
    @POST("rider/orders/{id}/status") suspend fun riderStatus(@Path("id") id: Int, @Body b: StatusInput): Ok
    @Multipart @POST("orders/{id}/payment")
    suspend fun submitPayment(@Path("id") id: Int, @Part("utr") utr: RequestBody, @Part image: MultipartBody.Part?): Order
}

interface VendorApi {
    @GET("vendor/me") suspend fun shop(): ShopResult
    @POST("vendor/register") suspend fun register(@Body b: ShopInput): ShopResult
    @PUT("vendor/me") suspend fun updateShop(@Body b: ShopInput): ShopResult
    @POST("vendor/me/open") suspend fun setOpen(@Body b: OpenInput): ShopResult
    @POST("vendor/me/hours") suspend fun setHours(@Body b: HoursInput): ShopResult
    @POST("vendor/me/distance") suspend fun setDistance(@Body b: DistanceInput): ShopResult
    @POST("vendor/me/range") suspend fun applyRange(@Body b: RangeInput): ShopResult
    @POST("vendor/me/range/{id}/accept") suspend fun acceptRange(@Path("id") id: Int, @Body b: RangeAccept): ShopResult
    @POST("vendor/me/range/{id}/stop") suspend fun stopRange(@Path("id") id: Int): ShopResult
    @GET("vendor/dashboard") suspend fun dashboard(): Dashboard
    @GET("vendor/ledger") suspend fun ledger(@Query("page") page: Int): Page<LedgerEntry>
    @GET("vendor/commission-bills") suspend fun commissionBills(): List<CommissionBill>
    @POST("vendor/commission-bills/{id}/link") suspend fun commissionBill(@Path("id") id: Int): BillLink
    @GET("vendor/products") suspend fun products(): List<VendorProduct>
    @POST("vendor/products") suspend fun addProduct(@Body b: ProductInput): VendorProduct
    @PUT("vendor/products/{id}") suspend fun updateProduct(@Path("id") id: Int, @Body b: ProductInput): VendorProduct
    @POST("vendor/products/{id}/stock") suspend fun changeStock(@Path("id") id: Int, @Body b: StockDelta): VendorProduct
    @DELETE("vendor/products/{id}") suspend fun deleteProduct(@Path("id") id: Int): Ok
    @Multipart @POST("vendor/products/import") suspend fun importProducts(@Query("check") check: Boolean, @Part file: MultipartBody.Part): ImportResult
    @GET("vendor/riders") suspend fun riders(): List<Rider>
    @POST("vendor/riders") suspend fun addRider(@Body b: RiderInput): List<Rider>
    @POST("vendor/riders/{id}/active") suspend fun setRiderActive(@Path("id") id: Int, @Body b: ActiveInput): List<Rider>
    @POST("vendor/riders/{id}/cash") suspend fun takeCash(@Path("id") id: Int, @Body b: CashInput): List<Rider>
    @POST("vendor/riders/{id}/rate") suspend fun setRate(@Path("id") id: Int, @Body b: RateInput): List<Rider>
    @POST("vendor/riders/{id}/pay") suspend fun payRider(@Path("id") id: Int, @Body b: PayInput): List<Rider>
    @POST("vendor/orders/{id}/failed") suspend fun failed(@Path("id") id: Int, @Body b: FailedInput): VendorOrder
    @POST("vendor/orders/{id}/handover") suspend fun handOver(@Path("id") id: Int, @Body b: PickupCode): VendorOrder
    @POST("vendor/orders/{id}/rider") suspend fun assignRider(@Path("id") id: Int, @Body b: AssignInput): VendorOrder
    @POST("vendor/returns/{id}/status") suspend fun returnStatus(@Path("id") id: Int, @Body b: StatusInput): Ok
    @Multipart @POST("vendor/uploads") suspend fun upload(@Part image: MultipartBody.Part): Uploaded
    @GET("vendor/orders") suspend fun orders(@Query("tab") tab: String, @Query("page") page: Int): Page<VendorOrder>
    @POST("vendor/orders/{id}/status") suspend fun setStatus(@Path("id") id: Int, @Body b: StatusInput): VendorOrder
    @POST("vendor/orders/{id}/invoice") suspend fun bill(@Path("id") id: Int): BillLink
    @POST("vendor/orders/{id}/remove-items") suspend fun removeItems(@Path("id") id: Int, @Body b: RemoveInput): VendorOrder
    @POST("vendor/orders/{id}/cancel") suspend fun cancel(@Path("id") id: Int, @Body b: ReasonInput): VendorOrder
}
