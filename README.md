# Sukoon Mart

A multi-vendor quick-commerce MVP. Your own store is the first seller, other shops can join, and commission is worked out on every order.

| Part | Where | Built with |
|---|---|---|
| Sukoon Mart app (customers and vendors, one login) | `android/customer` | Kotlin, Jetpack Compose |
| Vendor screens, a library inside that app | `android/vendor` | Kotlin, Jetpack Compose |
| Admin app (the web panel in an app) | `android/admin` | Kotlin, WebView |
| Shared Android code (theme, components, API client, login) | `android/core` | Kotlin |
| API + admin panel | `backend` | Node 20, TypeScript, Express, PostgreSQL |

## Run it

### 1. Backend and admin panel

Needs Node 20.12+ and Docker.

```bash
cd backend
npm install
cp .env.example .env      # then set ADMIN_PASSWORD and OWNER_PHONE
npm run db:up             # PostgreSQL in Docker, port 5544
npm run seed:demo         # optional: demo shops, products and areas
npm run dev               # http://localhost:4321/admin/
```

Without `seed:demo` you start clean: `npm run dev` creates the tables, your admin login and your store. `ADMIN_PASSWORD` and `OWNER_PHONE` are only read the first time.

### 2. First-time setup in the admin panel

1. **Settings**: your UPI ID, global commission %, support mobile, and who keeps the cash on COD orders.
2. **Delivery areas**: a pincode, delivery fee, minimum order and delivery time for each area.
3. **Vendors > your store > Edit**: your store address and the areas it delivers to.
4. **Categories**, then add products in the app: choose **Vendor login** and use `OWNER_PHONE`.

### 3. Android apps

Open `android/` in Android Studio, pick `customer` (the main app) or `admin`, and press Run. Or from a terminal:

```bash
cd android
./gradlew :customer:assembleDebug :admin:assembleDebug
# APKs: customer/build/outputs/apk/debug/ and admin/build/outputs/apk/debug/
```

The emulator works as is. For a **real phone**, put both devices on the same Wi-Fi and build with your computer's IP:

```bash
./gradlew :customer:assembleDebug -Psukoon.apiUrl=http://192.168.1.10:4321/
```

`sdk.dir` in `android/local.properties` must point at your Android SDK (Android Studio does this for you).

### Demo logins (after `seed:demo`)

| Who | Login |
|---|---|
| Admin | the username and password in `.env` |
| Your store (Vendor login) | the number in `OWNER_PHONE` |
| Demo vendor (Vendor login) | 9000000002 |
| Customer | any 10-digit mobile; use pincode 110001 to see both shops |

In development the OTP is shown on the login screen, so no SMS is needed.

## How orders and money work

- One checkout is one `order`, split into one `vendor_order` per shop. Each shop accepts, packs and delivers its own part.
- The app sends only product ids and quantities. The server sets prices, checks stock and rejects the order if the total the customer saw is out of date.
- Stock is taken when the order is placed and returned if it is cancelled. Two customers cannot buy the last item.
- **Commission** = shop's item total x rate. The vendor's own rate is used if set, otherwise the global one. The rate is frozen on the order, so later changes never alter past orders. Your store is set to 0%.
- The **delivery fee** belongs to you, is not commissioned, and is shared across the shops in an order by value.
- Money is booked when an order is **delivered**, into two append-only tables: `vendor_ledger` and `platform_ledger`. A refund adds reversing entries; nothing is edited.
- **COD**: by default the shop delivers and keeps the cash, so it owes you commission + delivery fee. If you collect the cash, change it in Settings and you owe the shop its earning. Record payments either way with **Settle**.
- **UPI**: the customer pays your UPI ID, enters the UTR and can add a screenshot. The shop sees the order only after you approve the payment. A UTR cannot be used twice. Unpaid orders are cancelled after 30 minutes (changeable) and the stock is released.
- Cancelling a paid order puts it in **Refunds**. You send the money yourself, then record the reference.

Order states: `awaiting_payment > placed > accepted > packed > out_for_delivery > delivered`, or `cancelled` / `refunded`.

## Project structure

```
backend/
  migrations/          SQL, applied in order at startup
  src/routes/          customer.ts, vendor.ts, admin.ts: validation and HTTP only
  src/services/        orders.ts (orders, stock, commission, ledgers), catalog, products, auth, storage, otpSender
  src/lib/             money and HTTP helpers
  public/admin/        admin panel (plain ES modules, no build step)
  test/                integration tests against a real database
android/
  core/                net/ (API + models), data/ (session, loaders, location), ui/ (theme, components, login)
  customer/            the app: customer side, plus the User/Vendor login choice. Store.kt (cart, location), ViewModels.kt, screens/
  vendor/              vendor side (library): Orders, Products, Earnings, Shop
  admin/               opens the web admin panel full screen
```

All money is stored as whole paise and all rates as basis points (1000 = 10%), so there are no rounding surprises.

Run the backend tests with `npm test` in `backend/`. They create and drop their own `sukoon_test` database.

## Host it free (for testing)

Render runs the server and Neon keeps the database, both on their free plans.

1. [Neon](https://neon.com): create a project in Singapore and copy its **connection string**.
2. [Render](https://dashboard.render.com/blueprints): **New > Blueprint**, choose this repository, and fill in `DATABASE_URL` (from Neon), `ADMIN_PASSWORD`, `OWNER_PHONE` and `TEST_PIN` (6 digits you make up).
3. The admin panel is at `https://<your-service>.onrender.com/admin/`. Build the apps with `-Psukoon.apiUrl=https://<your-service>.onrender.com/`.

There is no SMS yet, so every login uses the `TEST_PIN`. **Anyone who knows it can log in as any number**: share it with testers only. The free server sleeps after 15 quiet minutes and then takes about a minute to wake.

## Before you go live

1. **SMS OTP**: no SMS provider is connected. Add one in `backend/src/services/otpSender.ts` (India needs a DLT-registered template). With `NODE_ENV=production` the server refuses to start until you do.
2. **Hosting**: see "Host it free" below, or run the backend behind HTTPS (`npm run build && npm start`), set `TRUST_PROXY=1` behind nginx, and use a strong `ADMIN_PASSWORD`. Release builds of the apps only talk to `https://`.
3. **Backups** of PostgreSQL (photos are stored in it too).
4. **Play Store**: a signing key, a privacy policy and an account-deletion option, which Google requires and this MVP does not have yet.
5. Replace the demo product pictures (Noto emoji art).

## Where future features plug in

- **Delivery partners**: `vendor_orders.delivery_partner_id` is reserved. Add a partners table, a `/api/v1/partner` router that calls the same `advance()` function, and a new app on `core`.
- **Push notifications**: the apps refresh every 12 to 20 seconds while open. Send FCM messages from `addEvent()` in `orders.ts`.
- **Payment gateway**: do what `reviewPayment()` does from the gateway's webhook.
- **More servers**: move images to S3/R2 in `services/storage.ts` and rate limits to a shared store.
