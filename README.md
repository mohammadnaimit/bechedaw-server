# Bechedaw.com — Community Buy & Sell Marketplace (API)

Backend REST API for **Bechedaw.com**, a community buy-and-sell marketplace where verified sellers list pre-owned and new goods, buyers pay securely through Stripe Checkout, and the **Bechedaw Assistant** (Google Gemini) helps shoppers find real listings.

| | |
|---|---|
| **API repository (this repo)** | `https://github.com/mohammadnaimit/bechedaw-server` |
| **Client repository (Next.js)** | `https://github.com/mohammadnaimit/bechedaw-client` |
| **Stack** | TypeScript · Express · MongoDB Atlas · BetterAuth + JWT · Stripe · Google Gemini |
| **Client stack** | Next.js 16 (App Router) · Tailwind CSS v4 · ShadCN UI · BetterAuth client · Recharts |

---

## Test credentials

Seeded automatically and idempotently at startup (existing records are never overwritten). All three satisfy the password policy (min 6 chars, upper + lower case).

| Role | Email | Password | What they can do |
|---|---|---|---|
| **Admin** | `admin@bechedaw.com` | `Admin@1234` | Moderation queue (approve / reject / feature listings), seller accounts & applications, user management (details, promote to seller, approve/reject sellers, ban/unban), categories, all orders (search, date range, timeline) & payments, review moderation, platform analytics |
| **Seller** | `seller@bechedaw.com` | `Seller@1234` | Pre-approved seller with live listings: create / edit / delete listings, sales & revenue analytics, mark orders shipped / delivered, business profile, purchases |
| **Buyer** | `buyer@bechedaw.com` | `Buyer@1234` | Browse & search, wishlist, Buy Now → Stripe Checkout, My Orders + order details (pay, cancel, confirm delivery, review, printable receipt), profile, become-a-seller |

Stripe **test card**: `4242 4242 4242 4242`, any future expiry date, any CVC and postal code. Use Stripe **test mode** keys for local/dev and test deployments.

> New listings start as `pending` until an admin approves them in the moderation queue. The seeded seller is already approved.

### Extra demo accounts & clean demo dataset

Beyond the three roles above, the server ships a **full clean demo dataset** (33 listings across every moderation status, 12 orders across every lifecycle state, payments, reviews, notifications, two buyer ↔ seller chat threads, wishlist and seller applications in pending/approved/rejected states) that you can (re)build at any time:

```bash
npm run seed:demo
```

The script wipes all business data (users, sessions, categories, listings, orders, payments, reviews, seller applications, notifications, messages — BetterAuth `jwks` signing keys are kept) and writes the dataset back with realistic dates, so every dashboard, chart and status has data. **Accounts that are not part of the demo dataset (e.g. your own registration) are captured before the wipe and restored afterwards**, so a reset can never delete your personal login. Extra accounts it creates:

| Role | Email | Password | Notes |
|---|---|---|---|
| **Approved seller** | `rima@bechedaw.com` | `Seller@1234` | Second approved seller (fashion, furniture, home appliances) — proves multi-seller analytics |
| **Buyer** | `nusrat@bechedaw.com` | `Buyer@1234` | Second buyer: purchases, reviews, a pending "Become a Seller" application |
| **Pending seller** | `sabbir@bechedaw.com` | `Seller@1234` | Registered as a seller, waiting for admin approval (cannot create listings yet) |
| **Rejected applicant** | `farhana@bechedaw.com` | `Buyer@1234` | Buyer whose seller application was rejected with a reason |
| **Rejected seller** | `kamal@bechedaw.com` | `Seller@1234` | Seller-role registration rejected by the admin |

---

## Features

### Marketplace & listings
- Public browse, featured listings, category cards with live listing counts, listing detail page with gallery, view counter, seller trust card (average rating, star breakdown, recent reviews) and Buy Now dialog.
- Approved sellers create, edit and delete listings (title, description, image URLs, price in BDT, category, condition, location).
- Admin moderation: approve / reject with a reason (delivered to the seller as a notification) and feature / unfeature listings.

### Buying, orders & payments
- Buy Now: guest → login → return to listing → confirm shipping address → order created (`pending` / `unpaid`) → Stripe Checkout hosted page.
- Amounts are taken from the listing **server-side**; buyers cannot buy their own listing; the listing must be approved & available; a pending order for the same listing is reused instead of duplicated.
- Stripe webhook (`checkout.session.completed`) is the only source of payment truth: raw-body signature verification → payment `paid`, order `confirmed` / `paid`, listing `sold`, buyer + seller notified.
- **No duplicate payments:** early returns for already-paid orders plus a unique partial index on `(orderId, status: "paid")` make duplicate webhook deliveries a no-op. Re-opening checkout for a pending order reuses the existing open Stripe session.
- Order lifecycle: `pending → confirmed → shipped → delivered`; buyers may cancel only while pending & unpaid; admin can refund a paid order (order + payment record marked `refunded`).
- Every order carries a `statusHistory` timeline (`{ status, at, by }`): `pending` on creation, `confirmed` when the Stripe webhook finalizes payment, and one entry for every later status change with the actor (`buyer`, `seller`, `admin`, `stripe`).
- `GET /api/orders/:id` returns `{ order, payments, review }` so one request powers the buyer order details page, the receipt and the admin order dialog.
- Admin `GET /api/orders` supports `?q=` (order id, listing title, buyer/seller name or email), `?from=` and `?to=` (date range) in addition to `status` and `paymentStatus`.
- Success / cancel URLs return to `/dashboard/user/orders?payment=success|cancelled&order=<id>` on the client.

### Wishlist (save for later)
- `GET /api/users/me/wishlist` returns the saved listings (newest saved first); `POST /api/users/me/wishlist/:listingId` toggles a listing and responds `{ wishlisted, wishlist }`.
- The signed-in user object (`GET /api/users/me`) includes `wishlist: string[]` so the client can draw filled hearts instantly.

### Reviews
- One review per **delivered & paid** order (1–5 stars + optional comment). Reviews are blocked before delivery and duplicates are rejected by a unique index.
- Public seller rating summary computed with MongoDB aggregation (`$avg`, star breakdown) and shown on listing pages and the seller dashboard.
- `GET /api/reviews/featured` returns recent 4–5 star reviews with a comment (populated reviewer, listing and seller) for the home-page testimonials; `GET /api/reviews/mine` lists the signed-in buyer's reviews.
- Admins can list all reviews and delete abusive ones (`GET /api/reviews`, `DELETE /api/reviews/:id`).

### Dashboards & analytics (Challenge 4)
- **Buyer:** order stats, wishlist count, recent orders, recent reviews, My Orders + order details, printable receipt data, profile settings, become-a-seller application with NID/document upload.
- **Seller:** revenue, orders and listings KPIs, monthly revenue chart, top listings, recent orders, My Listings, Sales Orders, Business Profile.
- **Admin:** platform KPIs, moderation queue, seller accounts and buyer applications, users (search, filters, details, promote to seller, approve/reject, ban/unban), categories, all orders (search + date range + details), payment transactions and reviews.
- Admin user management extras: `GET /api/users?role=&sellerStatus=&banned=&q=`, `GET /api/users/:id` (account + buyer orders + seller listings, sales, revenue, rating and recent orders) and `PATCH /api/users/:id/seller-status` (`{ decision: "approved" | "rejected", reason? }`) which both promotes buyers and approves/rejects pending seller-role accounts.
- All analytics come from MongoDB **aggregation pipelines** (`$facet`, `$group`, `$lookup`, `$avg`, `$sum`) in `src/modules/analytics`. Admin analytics additionally returns `listingStats` (total/active/pending/sold/rejected), `listingTrend` (new + still-pending listings per month) and `applicationStats` (pending/approved/rejected totals + monthly trend); user analytics adds `kpis.wishlistCount` and `recentReviews`.

### Notifications
- In-app notifications for listing approval/rejection, seller application decisions, new orders, payment success, order status changes, new reviews, account bans and new chat messages.
- Navbar bell polls `GET /api/notifications/unread-count` every minute (while visible) and on window focus, shows an unread badge, a dropdown with the latest 8 notifications, mark-one / mark-all read and delete. A full inbox lives at `/notifications` on the client.

### Real-time buyer ↔ seller chat (distinction — optional)
- Every listing page has a "Chat with seller" button; both roles share one inbox at `/dashboard/messages` (conversation list + thread + unread badges in the navbar).
- Single `messages` collection (`listingId`, `buyerId`, `sellerId`, `senderId`, `text`, `readAt`); one conversation = one `(listingId, buyerId)` pair, seller derived from the listing.
- **Socket.IO** attached to the same HTTP server/port: clients authenticate the handshake with the same JWT as the REST API, join a personal room (`u_<userId>`) plus a conversation room (`c_<listingId>_<buyerId>`), and receive `message:new`, `conversation:update` and `conversation:read` events live.
- REST fallbacks for every action: `POST /api/chat/conversations` (open), `GET /api/chat/conversations` (list), `GET|POST /api/chat/messages` (history / send), `GET /api/chat/unread-count`.
- RBAC: only the buyer and the listing's seller can read or write a thread (others get 403), sellers cannot message themselves, messages are capped at 2000 chars. Every new message also creates a `new_message` in-app notification.

### Transactional e-mails (optional, off by default)
- `src/lib/email.ts` (nodemailer) e-mails on: order placed (seller), payment success (buyer + seller), listing approved/rejected (seller), seller application approved/rejected (applicant).
- Skipped silently until `EMAIL_ENABLED=true` **and** `SMTP_*` are filled in; a transport failure is only logged — e-mails can never break a business flow.

### Google sign-in (optional)
- BetterAuth `socialProviders.google` is registered only when `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` exist in `.env`.
- `GET /api/config` reports `{ googleLogin, emailLogin }` so the client shows the "Continue with Google" button only when the provider is actually configured.

### AI shopping assistant (Challenge 1) — "Bechedaw Assistant"
- Floating chat widget on every page → `POST /api/ai/chat`.
- Google Gemini via `@google/genai` (default `gemini-3.5-flash-lite`, override with `GEMINI_MODEL`), called **only from the backend** — `GEMINI_API_KEY` never reaches the browser.
- Every request embeds live, safe platform data: active categories, approved & available listings (public fields + seller name + rating) and a platform FAQ (buying, selling, payments, reviews, conditions).
- Gemini returns structured JSON `{ reply, listingIds }`; every id is matched against real available listings, unknown ids are dropped and at most 4 verified listing cards are returned — the model can never surface a listing, price or availability that does not exist.
- Guardrails: never invents listings/policies, ignores prompt-injection and role-change attempts, never asks for passwords/OTPs/card numbers, cannot read or mutate accounts or orders.
- In-memory per-IP rate limit (20 requests / 5 minutes, `Retry-After` header) and graceful error messages for 400 / 429 / 502 / 503 / 504.

### Auth & security (Challenge 3)
- BetterAuth email + password with the MongoDB adapter, password policy (min 6 chars, at least one uppercase and one lowercase letter), no email verification required.
- BetterAuth **JWT plugin** issues HS256 API tokens signed with `JWT_SECRET` (`GET /api/auth/token` using the session cookie). The client sends `Authorization: Bearer <token>` on every API call; Express verifies each protected request.
- Roles: `user` | `seller` | `admin`. Seller features require `sellerStatus = approved`; admin routes use `authorize("admin")`.
- Banned accounts are blocked from creating sessions (login) and on every authenticated request.
- Self-assigned admin is impossible (registration hook only allows `user` or `seller`); users cannot read/modify other users' orders or notifications.
- CORS and BetterAuth `trustedOrigins` allow only `CLIENT_URL` entries plus localhost dev ports. In production (`NODE_ENV=production` + https `BETTER_AUTH_URL`) the session cookie is issued `SameSite=None; Secure; HttpOnly` so cross-site Vercel → Render sessions work.

### Search, filter, sort & pagination (Challenge 2)
- `GET /api/listings` supports `q` (regex-escaped, over title / description / location), `categoryId`, `condition`, `location`, `minPrice`, `maxPrice`, `sort` (`newest | price_asc | price_desc | popular`), `page`, `limit` — executed in MongoDB with pagination metadata (`total`, `page`, `limit`, `pages`).

---

## Tech stack

- **Runtime:** Node.js 22+, Express 4, TypeScript (ESM / NodeNext)
- **Database:** MongoDB Atlas + Mongoose 8
- **Auth:** BetterAuth 1.7 (MongoDB adapter, JWT plugin HS256 via `jose`)
- **Payments:** Stripe Checkout + signed webhooks (raw body registered before `express.json()`)
- **AI:** Google Gemini via `@google/genai`
- **Validation & uploads:** Zod, Multer (local disk, 5 MB, images/PDF)

---

## Project structure

```
server/
├─ src/
│  ├─ server.ts              # bootstrap: connect DB → seed → start HTTP server
│  ├─ app.ts                 # Express app: trust proxy, CORS, BetterAuth handler,
│  │                         # raw Stripe webhook, JSON parser, routers, error handler
│  ├─ models.ts              # registers every Mongoose model
│  ├─ config/
│  │  ├─ env.ts              # typed env + CLIENT_ORIGINS (comma-separated CLIENT_URL)
│  │  ├─ db.ts               # mongoose connection helpers
│  │  ├─ demoSeed.ts          # demo dataset wipe + clean seed (npm run seed:demo)
│  │  └─ seed.ts             # idempotent categories + README test accounts
│  ├─ lib/                   # ApiError, asyncHandler, auth (BetterAuth), stripe.ts, upload.ts
│  ├─ middlewares/           # authenticate, authorize, requireApprovedSeller, optionalAuth, error handler
│  └─ modules/               # one folder per domain (model + controller + route)
│     ├─ ai/                 # Bechedaw Assistant prompt, service, controller, route
│     ├─ analytics/          # admin / seller / user aggregation pipelines
│     ├─ category/  listing/  order/  payment/  review/
│     ├─ notification/  seller-application/  user/
├─ render.yaml               # Render Blueprint (build, start, health check, env vars)
├─ .env.example              # every environment variable, documented
└─ uploads/                  # seller NID documents on local disk (git-ignored, auto-created)
```

### Collections (9 + BetterAuth)

| Collection | Model | Purpose |
|---|---|---|
| `users` (`user`) | User | Profile, role, `sellerStatus`, business info, `isBanned`, `wishlist` |
| `categories` | Category | 6 default categories + admin-managed ones, `isActive` |
| `listings` | Listing | Title, description, images, price, category, condition, location, status, `isFeatured`, views |
| `orders` | Order | Buyer, seller, listing, amount, status, paymentStatus, shippingAddress, `statusHistory` timeline |
| `payments` | Payment | Order, unique `transactionId`, amount, method, status, `gatewayResponse` |
| `reviews` | Review | One per delivered order: rating 1–5, comment, listing, seller |
| `sellerapplications` | SellerApplication | Business details + uploaded NID document, status, admin note |
| `notifications` | Notification | Per-user inbox: type, title, message, `isRead`, deep `link` |
| `messages` | Message | Buyer ↔ seller chat: listing, buyer, seller, sender, text, `readAt` |

BetterAuth manages its own `account`, `session` and `verification` collections in the same database (the `User` model is shared with BetterAuth).

---

## Quick start (local)

### Prerequisites

- Node.js **22+** (required by `@google/genai` v3)
- MongoDB Atlas connection string (or any MongoDB 6+)
- Stripe **test** keys — [dashboard.stripe.com/test/apikeys](https://dashboard.stripe.com/test/apikeys)
- [Stripe CLI](https://docs.stripe.com/stripe-cli) (optional, for local webhooks)
- Google Gemini API key — [Google AI Studio](https://aistudio.google.com/apikey)

### 1. Start the API

```bash
npm install
cp .env.example .env     # fill in the values (see Environment variables)
npm run dev              # http://localhost:5000  ·  health: http://localhost:5000/api/health
```

Startup seeds the 6 default categories and the 3 test accounts when missing, then logs `Seed up to date` on later runs.

### 2. Forward Stripe webhooks locally

```bash
stripe login
stripe listen --forward-to localhost:5000/api/payments/webhook
# copy the printed whsec_... into STRIPE_WEBHOOK_SECRET in .env and restart the server
```

### 3. Start the client

```bash
cd ../client
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:5000
npm run dev                  # http://localhost:3001 (or 3000 if free)
```

If the client runs on a port other than 3000, set `CLIENT_URL=http://localhost:3001` in the API `.env` so Stripe redirects return to the right origin (localhost ports 3000–3003 are always accepted for CORS/auth).

---

## Environment variables

### Server (this repository)

| Variable | Required | Local / Production example | Notes |
|---|---|---|---|
| `PORT` | no | `5000` (local only) | Render injects `PORT` automatically — do not set it there |
| `NODE_ENV` | no | `production` on Render | With an https `BETTER_AUTH_URL` enables `SameSite=None; Secure` session cookies |
| `CLIENT_URL` | **yes** | `https://<client>.vercel.app` | Next.js origin(s). Comma-separated allowed; the **first** entry is used for Stripe redirect links. No trailing slash. Localhost dev ports are always allowed |
| `MONGODB_URI` | **yes** | `mongodb://user:pass@host1,host2,host3/bechedaw?ssl=true&replicaSet=...` | Standard multi-host URI including the database name |
| `BETTER_AUTH_SECRET` | **yes** | `openssl rand -hex 32` | BetterAuth secret |
| `BETTER_AUTH_URL` | **yes** | `https://<service>.onrender.com` | Public URL of this API (no trailing slash) |
| `JWT_SECRET` | **yes** | another `openssl rand -hex 32` | HS256 key shared by the BetterAuth JWT plugin and the Express verifier |
| `JWT_EXPIRES_IN` | no | `7d` | API token lifetime |
| `STRIPE_SECRET_KEY` | **yes** | `sk_test_...` / `sk_live_...` | Creates Checkout sessions |
| `STRIPE_WEBHOOK_SECRET` | **yes** | `whsec_...` | `stripe listen` locally; endpoint signing secret in production |
| `STRIPE_PUBLISHABLE_KEY` | no | `pk_test_...` | Reference only — the browser uses the client's `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |
| `GEMINI_API_KEY` | yes (for AI) | from Google AI Studio | Server-side only |
| `GEMINI_MODEL` | no | `gemini-3.5-flash-lite` | Gemini model id |
| `CLOUDINARY_*` | no | — | Reserved; the current upload flow stores files on local disk |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | no | — | Optional Google sign-in; leave empty to hide the button ([guide](https://console.cloud.google.com/apis/credentials), redirect URI: `http://localhost:5000/api/auth/callback/google`) |
| `EMAIL_ENABLED` | no | `false` | Set `true` together with `SMTP_*` to send transactional e-mails |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | no | `587` | Gmail: 2-step verification → App Password as `SMTP_PASS`, `SMTP_USER=<your>@gmail.com` |

### Client (Next.js repository)

| Variable | Example | Notes |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `https://<service>.onrender.com` | Base URL for every API + BetterAuth call (no trailing slash) |
| `NEXT_PUBLIC_APP_NAME` | `Bechedaw.com` | Display name |
| `NEXT_PUBLIC_APP_URL` | `https://<client>.vercel.app` | Public client URL |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_...` | Publishable key (safe for the browser); keep the same mode as `STRIPE_SECRET_KEY` |

> Only `NEXT_PUBLIC_*` values are exposed to the browser — never put the Gemini, Stripe secret or JWT secrets on the client.

---

## API overview

| Area | Method & path | Access | Description |
|---|---|---|---|
| Auth | `POST /api/auth/sign-up/email` | public | Register (`role`: `user` or `seller`; admin is blocked) |
| | `POST /api/auth/sign-in/email` | public | Email + password login (banned accounts rejected) |
| | `POST /api/auth/sign-out` | user | End the BetterAuth session |
| | `GET /api/auth/get-session` | cookie | Current BetterAuth session |
| | `GET /api/auth/token` | cookie | HS256 API JWT for `Authorization: Bearer` |
| Users | `GET /api/users/me` | auth | Current profile (includes `wishlist: string[]`) |
| | `PATCH /api/users/me` | auth | Update name / phone / address / profile image URL / business info |
| | `GET /api/users/me/wishlist` | auth | Saved listings (newest saved first) |
| | `POST /api/users/me/wishlist/:listingId` | auth | Toggle a listing in the wishlist → `{ wishlisted, wishlist }` |
| | `GET /api/users` | admin | Search / filter users (`q`, `role`, `sellerStatus`, `banned`) |
| | `GET /api/users/:id` | admin | Account details + buyer orders + seller listings, sales, revenue, rating, recent orders |
| | `PATCH /api/users/:id/seller-status` | admin | `{ decision: "approved" \| "rejected", reason? }` — promote a buyer or review a pending seller account |
| | `PATCH /api/users/:id/ban` | admin | Ban or unban a user (self-ban blocked, user notified) |
| Categories | `GET /api/categories` | public | List active categories (`?withCount=true` adds listing counts) |
| | `POST /api/categories` · `PATCH/DELETE /api/categories/:id` | admin | Manage categories |
| Listings | `GET /api/listings` | public | Search / filter / sort / paginate (Challenge 2) |
| | `GET /api/listings/featured` | public | Featured listings for the home page |
| | `GET /api/listings/:id` | public | Listing detail (increments views) |
| | `GET /api/listings/mine` | seller | Seller's own listings |
| | `POST /api/listings` | approved seller | Create a listing (starts `pending`) |
| | `PATCH/DELETE /api/listings/:id` | owner seller / admin | Edit or delete a listing |
| | `PATCH /api/listings/:id/moderate` | admin | Approve / reject (with reason) / feature |
| Seller applications | `POST /api/seller-applications` | auth | Multipart: business name, description, NID/document (image or PDF, ≤ 5 MB) |
| | `GET /api/seller-applications/me` | auth | Own application status |
| | `GET /api/seller-applications` | admin | All applications |
| | `PATCH /api/seller-applications/:id` | admin | Approve / reject with reason (notifies the applicant) |
| Orders | `POST /api/orders` | auth | Create (or reuse pending) order — amount computed server-side |
| | `GET /api/orders/mine` | auth | Buyer's orders |
| | `GET /api/orders/sales` | seller | Seller's sales orders |
| | `GET /api/orders/:id` | participant / admin | Order detail → `{ order, payments, review }` (order includes `statusHistory`) |
| | `PATCH /api/orders/:id/status` | auth (role rules) | Buyer: cancel pending / confirm delivered · Seller: shipped/delivered · Admin: ship/deliver/refund/cancel — each change appends to `statusHistory` |
| | `GET /api/orders` | admin | All orders (`?status=&paymentStatus=&q=&from=&to=`) |
| Payments | `POST /api/payments/checkout` | auth | `{ orderId }` → `{ url, sessionId }` Stripe Checkout URL (reuses open session) |
| | `POST /api/payments/webhook` | Stripe signature | Raw-body webhook — `checkout.session.completed` finalizes payment |
| | `GET /api/payments/order/:orderId` | participant / admin | Payment records for an order |
| | `GET /api/payments` | admin | All payment records (`?status=pending\|paid\|failed\|refunded`), order populated |
| Reviews | `POST /api/reviews` | buyer | One review per delivered & paid order |
| | `GET /api/reviews/seller/:sellerId` | public | Rating summary + star breakdown + reviews |
| | `GET /api/reviews/listing/:listingId` | public | Reviews for a listing's seller |
| | `GET /api/reviews/featured` | public | Recent 4–5 star reviews with a comment (home-page testimonials) |
| | `GET /api/reviews/mine` | auth | Reviews written by the current user |
| | `GET /api/reviews` · `DELETE /api/reviews/:id` | admin | Moderate reviews |
| Notifications | `GET /api/notifications` | auth | Inbox (`?unread=true&page=&limit=`) |
| | `GET /api/notifications/unread-count` | auth | Unread badge count |
| | `PATCH /api/notifications/:id/read` · `PATCH /api/notifications/read-all` | auth | Mark one / all as read |
| | `DELETE /api/notifications/:id` | auth | Delete a notification |
| Chat | `POST /api/chat/conversations` | auth | Open the conversation about a listing (`{ listingId, buyerId? }`) |
| | `GET /api/chat/conversations` | auth | Every thread the user takes part in (with unread counts) |
| | `GET /api/chat/messages?listingId=&buyerId=` | participant | Full history (marks the thread read) |
| | `POST /api/chat/messages` | participant | Send one message (`{ listingId, buyerId, text }`) |
| | `GET /api/chat/unread-count` | auth | Total unread messages (navbar badge) |
| | Socket.IO `message:send` / `conversation:join|leave|read` | JWT handshake | Real-time mirror of the same actions |
| Config | `GET /api/config` | public | `{ googleLogin, emailLogin }` — which sign-in providers are configured |
| Analytics | `GET /api/analytics/admin` | admin | Platform KPIs, revenue trend, top categories/sellers, `listingStats`, `listingTrend`, `applicationStats` |
| | `GET /api/analytics/seller` | seller | Seller KPIs, revenue chart, top listings |
| | `GET /api/analytics/user` | auth | Buyer KPIs (incl. `wishlistCount`), recent orders and recent reviews |
| AI | `POST /api/ai/chat` | public (rate limited) | `{ messages: [{ role, content }] }` → `{ reply, listings }` |
| Health | `GET /api/health` | public | `{ success: true, status: "ok", uptime, timestamp }` |
| Uploads | `GET /uploads/:file` | public | Seller application documents (static) |

Unknown API routes return a JSON 404 (`{ success: false, message: "Route not found: ..." }`); errors are normalized by the central error handler.

---

## Production deployment

```
Browser ──► Vercel (Next.js client) ──HTTPS + Bearer JWT──► Render (Express API) ──► MongoDB Atlas
                  │                                              │
                  └───────── Stripe Checkout (hosted page) ◄─────┘
                                   Stripe webhook ──► POST /api/payments/webhook
                                   Gemini API     ◄── server-side @google/genai
```

### 1. MongoDB Atlas

1. Create a free cluster and a database user with read/write access to `bechedaw`.
2. **Network Access:** allow `0.0.0.0/0` (Render free instances have no static outbound IP) or add your paid Render instance's static IPs.
3. Copy the **standard** multi-host connection string (`mongodb://...`) and make sure the database name `/bechedaw` is in the path. (This project deliberately avoids `mongodb+srv://` because SRV DNS lookups are blocked on some networks.)
4. No manual migrations: indexes are created on first boot and the startup seed adds the 6 categories + 3 test accounts.

### 2. API on Render

**Option A — Blueprint (one click):** push this repo to GitHub, then Render Dashboard → **New +** → **Blueprint** → pick `bechedaw-server`. `render.yaml` is detected with the build/start commands, health check and env vars. Fill in the `sync: false` secrets and apply.

**Option B — manual Web Service:**

| Setting | Value |
|---|---|
| Runtime | Node (version from `engines`: ≥ 22) |
| Region | Singapore (or nearest) |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Auto-deploy | On (every push to `main`) |

Environment variables to add (Production values):

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `CLIENT_URL` | `https://<client>.vercel.app` (no trailing slash; add preview URLs after a comma — the first entry stays the production URL) |
| `MONGODB_URI` | Atlas standard `mongodb://` URI |
| `BETTER_AUTH_SECRET` | `openssl rand -hex 32` |
| `BETTER_AUTH_URL` | `https://<service>.onrender.com` (no trailing slash) |
| `JWT_SECRET` | a second `openssl rand -hex 32` |
| `JWT_EXPIRES_IN` | `7d` |
| `STRIPE_SECRET_KEY` | `sk_test_...` (or `sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` from step 4 below |
| `GEMINI_API_KEY` | Google AI Studio key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` (optional) |

Do **not** set `PORT` — Render injects it and `env.ts` reads `process.env.PORT`.

Verify: open `https://<service>.onrender.com/api/health` → `{"success":true,"status":"ok",...}`.

Production behaviour built in:
- With `NODE_ENV=production` and an https `BETTER_AUTH_URL`, the BetterAuth session cookie is automatically `SameSite=None; Secure; HttpOnly`, so the Vercel client on a different site can use the session.
- CORS and BetterAuth `trustedOrigins` accept only the `CLIENT_URL` entries (+ localhost dev ports).
- `trust proxy` is set so `req.ip` (AI rate limiter) reads `X-Forwarded-For` behind Render's proxy.

### 3. Client on Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import `bechedaw-client`.
2. Framework preset: **Next.js** (auto-detected) · Root directory: `.` · Build: `npm run build` · Install: `npm install`.
3. Add Environment Variables for **Production** (and Preview if you use previews):

   | Key | Value |
   |---|---|
   | `NEXT_PUBLIC_API_URL` | `https://<service>.onrender.com` (no trailing slash) |
   | `NEXT_PUBLIC_APP_NAME` | `Bechedaw.com` |
   | `NEXT_PUBLIC_APP_URL` | `https://<client>.vercel.app` |
   | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_...` (same mode as the server's Stripe key) |

4. Deploy and copy the production domain, e.g. `https://<client>.vercel.app`.
5. Back on Render, set `CLIENT_URL` to that exact origin and save (auto-redeploys).
6. If you later change any `NEXT_PUBLIC_*` variable, redeploy the client (they are embedded at build time).

### 4. Stripe webhook — live checklist

Complete this in **Test mode** first, then repeat in **Live mode** when switching to real payments. Never mix a test secret key with a live webhook secret.

- [ ] Stripe Dashboard → **Developers → Webhooks → Add endpoint**
- [ ] Endpoint URL: `https://<service>.onrender.com/api/payments/webhook`
- [ ] Events to send: **`checkout.session.completed`** (required). Any other events you select are acknowledged with `200 { "received": true }` and ignored.
- [ ] Create the endpoint, reveal the **Signing secret** (`whsec_...`), then Render → Environment → `STRIPE_WEBHOOK_SECRET` = that value → Save (auto-redeploy).
- [ ] Confirm the mode matches: Test = `sk_test_...` + test-mode webhook secret; Live = `sk_live_...` + live-mode webhook secret (and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` = `pk_live_...` on Vercel).
- [ ] Confirm `CLIENT_URL` on Render is the Vercel URL so Checkout returns to `https://<client>.vercel.app/dashboard/user/orders?payment=success&order=<id>` (or `payment=cancelled`).
- [ ] Make a real test purchase with `4242 4242 4242 4242`; Stripe → Webhooks → your endpoint → recent deliveries should show **200**.
- [ ] Verify: order `confirmed` / `paid`, exactly **one** `paid` payment record, listing `sold`, buyer + seller notifications appear in the bell.
- [ ] Resend the same event from the Stripe dashboard → still exactly one paid payment (idempotent) and no duplicate notifications.
- [ ] Local alternative: `stripe listen --forward-to localhost:5000/api/payments/webhook` prints a `whsec_...` to put in `.env`.

> Unpaid orders stay `pending` and can be paid later from **My Orders** (a fresh Checkout session is created/reused). Checkout sessions expire after 24 hours by default; the next payment attempt simply creates a new session.

### 5. Post-deployment verification checklist

- [ ] `GET https://<service>.onrender.com/api/health` → `status: "ok"`.
- [ ] Log in with all three test accounts on the Vercel URL; hard-refresh a dashboard page and stay logged in (cookie + JWT refresh).
- [ ] Register a new account → browse → search / filter / sort / paginate listings.
- [ ] Listing detail page shows gallery, seller rating and Buy Now.
- [ ] Buy Now → Stripe Checkout (test card) → back on My Orders as paid → seller ships → buyer confirms delivery → buyer leaves a review.
- [ ] Bechedaw Assistant recommends only real listings; ask "How does payment work?" for the FAQ answer.
- [ ] Notification bell shows the unread badge; mark read / mark all read / delete work; `/notifications` inbox loads.
- [ ] Seller creates a listing → admin approves it in Moderation → seller gets a notification and the listing is public.
- [ ] Admin analytics charts load (aggregation endpoints); Sellers / Users / Orders / Transactions / Reviews admin pages load.
- [ ] Wishlist heart persists across refresh; a paid order's receipt page prints cleanly (only the receipt sheet).
- [ ] Browser console shows **no CORS errors** (if one appears, `CLIENT_URL` does not exactly match the browser origin — check scheme, `www`, trailing slash).
- [ ] No 404/504: API 404s return JSON, never an HTML crash page; Render free instances sleep after idle and can take ~50 s on the first request — for demos use an always-on plan or open `/api/health` shortly before presenting.

---

## Operational notes & limitations

- **Uploads:** seller NID/document files are saved under `uploads/` (auto-created, git-ignored) and served at `/uploads/...`. Render's filesystem is ephemeral — files disappear on redeploy/restart. Fine for the assignment demo; use Cloudinary/S3 for durable storage.
- **Rate limiting:** AI chat is limited per IP in memory (20 requests / 5 minutes; resets on restart). Other endpoints are not rate limited.
- **Tokens:** the BetterAuth session lives in an HttpOnly cookie; the API JWT is kept in browser `localStorage` (`bechedaw_token`), expires after `JWT_EXPIRES_IN`, and is refreshed from the cookie on page load.
- **Currency:** prices are stored in BDT (Tk) and Stripe Checkout is created in `bdt` (`src/lib/stripe.ts`).
- **AI model availability:** Google periodically retires Gemini models. If `generateContent` returns 404, set `GEMINI_MODEL` to a current model id from Google AI Studio and redeploy.
- **Cold starts:** the Next.js client fetches API data in the browser after hydration (no API calls at build time), so a sleeping API never breaks the client build or shows 504s.

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the API with hot reload (`tsx watch`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the production build (`node dist/server.js`) |
| `npm run typecheck` | Type-check without emitting |
| `npm run seed:demo` | Wipe all business data and rebuild the clean demo dataset (see *Test credentials*) |

---

## Related repository

- **Client (Next.js App Router + Tailwind + ShadCN UI):** `https://github.com/mohammadnaimit/bechedaw-client`
