# Pulse — Paid Audio Call Assessment

Compact full-stack implementation of **Pulse** featuring server-authoritative per-minute billing, mocked media, and a native Android client.

- **Chosen Track:** Android — Kotlin + Jetpack Compose
- **Backend:** Node.js + TypeScript + Express (in-memory store)
- **Optional Features Included:**
  - Refresh tokens with rotation and automatic client `401` retry
  - HMAC-SHA256 signed payment webhooks with `event_id` idempotency
  - Server-side listener search and pagination
  - Scaling note and Android Foreground Service write-up (see `NOTES.md`)

---

# Watch Demo Video

  Video Link: https://drive.google.com/file/d/1swhcstFkTgyFWWsnz6cD-GR7FOn8RFJu/view?usp=sharing

---

## Seeded Test Accounts & Data

| Item | Value |
| :--- | :--- |
| **Caller Phone** | `+910000000001` (`caller_id: "caller_1"`, starting balance: `₹0`) |
| **Seeded Listeners (6)** | `Asha` (`listener_asha`), `Meera`, `Rohan`, `Kabir`, `Priya`, `Vikram` |
| **Billing Rate** | `₹1` per started minute (`0–60s` = `₹1`, `61s` = `₹2`, debited on connect) |
| **Dev Webhook Secret** | `pulse_dev_webhook_secret` (override via `WEBHOOK_SECRET` env var) |

---

## 1. Run the Backend

### Prerequisites
- Node.js v18+

### Start the Server
```bash
cd backend
npm install
npm run dev
```

The backend runs on `http://localhost:3000`.

### Run Automated Tests
```bash
cd backend
npm run typecheck
npm test
```

Vitest executes **6 automated tests** across two suites:
1. **`tests/billing.test.ts` (Required):**
   - Multiple heartbeats within the same minute result in only one `₹1` charge.
   - A call auto-ends when the wallet reaches `₹0` with no extra debit.
   - Double-tapping start-call returns the existing active call without creating duplicates or double-charging.
2. **`tests/optional.test.ts` (Optional):**
   - Expired access tokens return `401`; `POST /auth/refresh` rotates tokens and rejects replayed refresh tokens.
   - `POST /webhooks/payments` validates HMAC-SHA256 signatures and ignores duplicate `event_id` replays.
   - `GET /listeners?q=&page=&limit=` filters and paginates accurately.

---

## 2. Run the Android Client

### Prerequisites
- Android Studio with Android SDK Platform 35 (`compileSdk = 35`, `minSdk = 24`)
- Android Emulator or physical Android device

### Steps
1. Open the `android/` folder in **Android Studio** and allow Gradle to sync.
2. Ensure the backend server is running on port `3000`.
3. Click **Run** (`Shift + F10`) on an **Android Emulator** (`BASE_URL` in `PulseApi.kt` is preconfigured to `http://10.0.2.2:3000/`).
   - **Physical Android device over USB:** Run `adb reverse tcp:3000 tcp:3000` and update `BASE_URL` in `android/app/src/main/java/com/pulse/app/PulseApi.kt` to `http://127.0.0.1:3000/`.

---

## 3. How to Login, Top Up & Place a Call

1. **OTP Login:** On the Login screen, keep `+910000000001` and tap **Send Mock OTP**. The server logs the code to the console and returns it in `dev_otp` (auto-filled for convenience). Tap **Verify & Login**.
2. **Mock Top-Up (In-App):** Tap **+ ₹2** or **+ ₹5** on the Wallet card to credit the wallet via `POST /wallet/topups`.
3. **Signed Payment Webhook (Optional):** Send a `POST /webhooks/payments` request with header `x-pulse-signature` set to the hex HMAC-SHA256 digest of the raw JSON body signed with `pulse_dev_webhook_secret`:
   ```json
   { "event_id": "evt_demo_1", "caller_id": "caller_1", "amount": 5 }
   ```
4. **Search, Paginate & Call:** Use the search bar or **Prev / Next** buttons to browse listeners, then tap **Call** next to **Asha**.
5. **In-Call Billing:** The app sends `POST /calls/:id/heartbeat` every 15 seconds and renders elapsed time, billed minutes, and remaining balance strictly from the server response. Tap **End Call** to hang up manually, or let the balance reach `₹0` to observe server-driven auto-end.

---

## API Reference

| Method & Endpoint | Auth | Description |
| :--- | :--- | :--- |
| `POST /auth/otp/request` | Public | Issues a 6-digit mock OTP (`dev_otp`, 3-min expiry) |
| `POST /auth/otp/verify` | Public | Verifies OTP and returns `token`, `refresh_token`, `expires_in_sec`, and `caller` |
| `POST /auth/refresh` | Public | Rotates `refresh_token` and returns a new access/refresh token pair |
| `GET /wallet` | Bearer | Returns current INR wallet balance and listener list |
| `POST /wallet/topups` | Bearer | Credits wallet by a positive integer INR `amount` |
| `POST /webhooks/payments` | HMAC | Verifies `x-pulse-signature` and credits wallet idempotently by `event_id` |
| `GET /listeners?q=&page=&limit=` | Bearer | Case-insensitive listener search with pagination metadata |
| `POST /calls` | Bearer | Debits minute 1 on connect; returns existing active call on double-tap |
| `POST /calls/:id/heartbeat` | Bearer | Reconciles started minutes; auto-ends at `₹0` with no extra debit |
| `POST /calls/:id/end` | Bearer | Settles and ends an active call |

---

## Project Structure

```text
pulse/
├── backend/
│   ├── src/
│   │   ├── app.ts            # Express routes, auth, webhooks, pagination
│   │   ├── billing.ts        # Server-authoritative billing engine (clock-injectable)
│   │   ├── index.ts          # Server entrypoint
│   │   └── store.ts          # In-memory store and seeded data
│   ├── tests/
│   │   ├── billing.test.ts   # Core billing & double-tap tests
│   │   └── optional.test.ts  # Refresh token, webhook, & pagination tests
│   └── package.json
├── android/                  # Kotlin + Jetpack Compose Android client
├── README.md
└── NOTES.md                  # Design decisions, AI fix log, scaling & Foreground Service notes
```
