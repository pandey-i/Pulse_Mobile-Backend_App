# Design Notes — Pulse

## Key Design Decisions

1. **Debit-on-Connect Billing Model:**
   - `POST /calls` checks `balance >= ₹1`, immediately debits `₹1`, and sets `billedMinutes = 1`.
   - On every ~15s heartbeat (`POST /calls/:id/heartbeat`), the server calculates `elapsedSec` from `startedAtMs` and computes `requiredMinutes = Math.max(1, Math.ceil(elapsedSec / 60))` (so 1–60s = ₹1, 61s = ₹2).
   - Only `deltaMinutes = requiredMinutes - call.billedMinutes` is debited. Multiple heartbeats within the same minute produce `deltaMinutes = 0`, guaranteeing idempotency without client trust.
   - When a new minute starts (`deltaMinutes > 0`) and `balance < deltaMinutes`, the server marks the call `ENDED` (`end_reason: "INSUFFICIENT_BALANCE"`) with no further debit.

2. **Server as Single Source of Truth:**
   - The Android client never computes charges or mutates balance locally. `elapsed_sec`, `billed_minutes`, and `remaining_balance` rendered on `InCallScreen` come exclusively from the server's `CallSnapshot` response.

3. **Double-Tap Safety (Client + Server):**
   - **Client:** `MainViewModel.startCall()` checks and sets `isStartingCall = true` synchronously before launching the network coroutine, immediately disabling the Call button.
   - **Server:** `startCall()` checks for an existing `ACTIVE` call for the caller and returns it rather than opening a second call or double-charging.

4. **Clock-Injectable Billing Engine:**
   - Core billing functions accept a `now: () => number` clock parameter so Vitest tests verify 15s, 61s, and 121s boundaries deterministically in milliseconds.

5. **Optional Features Implemented:**
   - **Refresh Token Rotation:** Access tokens expire after 15 minutes (`POST /auth/refresh` issues a new pair and immediately invalidates the old refresh token to prevent replay). `MainViewModel.withAutoRefresh()` transparently retries any `401` once before falling back to Login.
   - **Signed Payment Webhooks:** `POST /webhooks/payments` captures the exact `rawBody` buffer in Express middleware, validates `x-pulse-signature` using `crypto.timingSafeEqual`, and tracks `event_id` in `processedWebhookIds` so duplicate provider retries never double-credit.
   - **Listener Search & Pagination:** `GET /listeners?q=&page=&limit=` filters and slices the seeded directory server-side, paired with a search input and `Prev`/`Next` controls in Jetpack Compose.

---

## One Thing the AI Got Wrong (Fixed by Hand)

When updating `AndroidManifest.xml` to add `<uses-permission android:name="android.permission.INTERNET" />` and `android:usesCleartextTraffic="true"`, the AI-generated XML accidentally changed `android:dataExtractionRules="@xml/data_extraction_rules"` to `@xml/dataExtractionRules` (camelCase). That broke the Android build with `AAPT: error: resource xml/dataExtractionRules not found`. I inspected the AAPT error against the project's `res/xml/` resources and manually restored `@xml/data_extraction_rules`.

---

## Scaling Note (Moving Beyond Single-Node In-Memory)

The current in-memory `Map` store is intentionally simple for a single-process demo. To scale Pulse to thousands of concurrent calls across multiple backend instances:

1. **Double-Entry Wallet Ledger in Postgres:**
   - Replace the mutable `caller.balance` integer with an append-only `wallet_ledger` table (`id`, `caller_id`, `call_id`, `minute_index`, `delta`, `idempotency_key`, `created_at`) plus a materialized balance column updated inside the same `SERIALIZABLE` or `SELECT ... FOR UPDATE` row-locked transaction.
   - A unique constraint on `(call_id, minute_index)` makes duplicate minute charges impossible even if two heartbeats hit two different app servers simultaneously.
2. **Multi-Instance Active Call State & Watchdog:**
   - Store active call metadata in Postgres/Redis so any stateless API instance behind a load balancer can handle heartbeats.
   - Run a background **stale-call reaper** (e.g., every 15–30s via a Redis sorted set keyed by `last_heartbeat_at`): if a client crashes or loses network for >45s without sending a heartbeat or `/end`, the server auto-ends the call at `last_heartbeat_at` (or up to the last paid minute) so the caller is not billed indefinitely.
3. **Auth & Webhooks at Scale:**
   - Use stateless signed JWTs for short-lived access tokens (zero DB lookup per heartbeat) and store hashed refresh tokens in Postgres/Redis for revocation and rotation detection.
   - Persist webhook `event_id`s in a unique-indexed `payment_events` table and process credits inside a DB transaction; acknowledge `200 OK` quickly and offload notifications/analytics to a queue (SQS/Kafka).
4. **Listener Directory:**
   - Back `GET /listeners` with a Postgres trigram (`pg_trgm`) index or search index (Meilisearch/OpenSearch) and switch from offset pagination (`page`/`limit`) to cursor-based pagination so live availability updates do not cause duplicate or skipped rows.

---

## Android Foreground Service Architecture (Keeping Calls Alive in Background)

In this prototype, the 15-second heartbeat coroutine lives inside `MainViewModel.viewModelScope`. That works while the app is in the foreground, but on real Android devices the OS will throttle network requests or kill the process when the user switches apps or locks the screen. In production, call execution should move into a **Foreground Service**:

1. **Service & Permissions (Android 14+):**
   - Declare `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MICROPHONE` (or `FOREGROUND_SERVICE_PHONE_CALL` when integrated with `TelecomManager`) in `AndroidManifest.xml`, and declare `<service android:name=".CallForegroundService" android:foregroundServiceType="microphone" />`.
   - When `POST /calls` succeeds, start the service via `ContextCompat.startForegroundService()` and immediately call `startForeground(NOTIFICATION_ID, notification)` with an ongoing call notification showing the listener's name, elapsed timer, and an **End Call** pending-intent action.
2. **Ownership of the Heartbeat Loop & State:**
   - Move the 15-second heartbeat coroutine (and real WebRTC audio engine) out of `MainViewModel` into `CallForegroundService` (or a singleton `CallRepository` bound to it), exposing a `StateFlow<CallSnapshot?>`.
   - `MainViewModel` simply observes that `StateFlow`. If the user backgrounds the app and returns 2 minutes later, `InCallScreen` re-attaches seamlessly to the live server-synced state.
3. **Audio Focus, Wake Locks & Telecom Integration:**
   - Acquire `AudioManager` focus (`AUDIOFOCUS_GAIN_TRANSIENT`) and a partial CPU `WakeLock` (or rely on Android's `ConnectionService` / `androidx.core:core-telecom`) so calls survive Doze mode, pause cleanly if a GSM phone call arrives, and route properly to Bluetooth headsets or speakerphone.
4. **Clean Teardown:**
   - When the user taps **End Call** (in-app or from the notification) or the server returns `status == "ENDED"` on a heartbeat, cancel the heartbeat coroutine, release audio focus, call `stopForeground(STOP_FOREGROUND_REMOVE)`, and call `stopSelf()`.
