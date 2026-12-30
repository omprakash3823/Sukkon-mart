package com.sukoonmart.core.net

import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.*

interface AccountApi {
    @POST("auth/login") suspend fun login(@Body b: LoginInput): LoginResult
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
    @POST("me/push") suspend fun registerPhone(@Body b: PhoneInput): Ok
}

interface CustomerApi {
    @GET("areas") suspend fun areas(): List<Area>
    @GET("areas/check") suspend fun checkArea(@Query("pincode") pincode: String): AreaCheck
    @GET("home") suspend fun home(@Query("pincode") pincode: String, @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null): Home
    @GET("products") suspend fun products(
        @Query("pincode") pincode: String, @Query("categoryId") categoryId: Int? = null, @Query("q") q: String? = null, @Query("page") page: Int = 1,
        @Query("lat") lat: Double? = null, @Query("lng") lng: Double? = null,
    ): Page<Product>
    @GET("products/{id}") suspend fun product(@Path("id") id: Int): Product

    @GET("addresses") suspend fun addresses(): List<Address>
    @POST("addresses") suspend fun addAddress(@Body b: AddressInput): Address
    @PUT("addresses/{id}") suspend fun updateAddress(@Path("id") id: Int, @Body b: AddressInput): Address
    @DELETE("addresses/{id}") suspend fun deleteAddress(@Path("id") id: Int): Ok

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
    @Multipart @POST("vendor/uploads") suspend fun upload(@Part image: MultipartBody.Part): Uploaded
    @GET("vendor/orders") suspend fun orders(@Query("tab") tab: String, @Query("page") page: Int): Page<VendorOrder>
    @POST("vendor/orders/{id}/status") suspend fun setStatus(@Path("id") id: Int, @Body b: StatusInput): VendorOrder
    @POST("vendor/orders/{id}/invoice") suspend fun bill(@Path("id") id: Int): BillLink
    @POST("vendor/orders/{id}/remove-items") suspend fun removeItems(@Path("id") id: Int, @Body b: RemoveInput): VendorOrder
    @POST("vendor/orders/{id}/cancel") suspend fun cancel(@Path("id") id: Int, @Body b: ReasonInput): VendorOrder
}
