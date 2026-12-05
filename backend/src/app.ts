import crypto from "crypto";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import {
  BillingError,
  Clock,
  endCall,
  processHeartbeat,
  startCall,
} from "./billing";
import { createSeededStore, Store } from "./store";

const OTP_TTL_MS = 3 * 60 * 1000; // 3 minutes
const DEFAULT_ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DEFAULT_WEBHOOK_SECRET =
  process.env.WEBHOOK_SECRET ?? "pulse_dev_webhook_secret";

export interface AppOptions {
  accessTokenTtlMs?: number;
  refreshTokenTtlMs?: number;
  webhookSecret?: string;
}

interface AuthedRequest extends Request {
  callerId?: string;
  rawBody?: string;
}

export function signWebhookPayload(rawPayload: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(rawPayload)
    .digest("hex");
}

function verifySignature(
  rawPayload: string,
  providedHex: string,
  secret: string
): boolean {
  const expectedHex = signWebhookPayload(rawPayload, secret);
  const a = Buffer.from(providedHex, "utf8");
  const b = Buffer.from(expectedHex, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createApp(
  store: Store = createSeededStore(),
  now: Clock = Date.now,
  options: AppOptions = {}
) {
  const accessTokenTtlMs =
    options.accessTokenTtlMs ?? DEFAULT_ACCESS_TOKEN_TTL_MS;
  const refreshTokenTtlMs =
    options.refreshTokenTtlMs ?? DEFAULT_REFRESH_TOKEN_TTL_MS;
  const webhookSecret = options.webhookSecret ?? DEFAULT_WEBHOOK_SECRET;

  const app = express();
  app.use(cors());
  // Capture rawBody so webhook HMAC verification checks exact bytes received
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as AuthedRequest).rawBody = buf.toString("utf8");
      },
    })
  );

  function issueTokenPair(callerId: string) {
    const token = crypto.randomUUID();
    const refreshToken = `rt_${crypto.randomUUID()}`;
    const currentMs = now();

    store.sessions.set(token, {
      callerId,
      expiresAtMs: currentMs + accessTokenTtlMs,
    });
    store.refreshTokens.set(refreshToken, {
      callerId,
      expiresAtMs: currentMs + refreshTokenTtlMs,
    });

    return {
      token,
      refresh_token: refreshToken,
      expires_in_sec: Math.floor(accessTokenTtlMs / 1000),
    };
  }

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const header = req.header("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const session = token ? store.sessions.get(token) : undefined;

    if (!session) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    if (now() > session.expiresAtMs) {
      store.sessions.delete(token);
      res.status(401).json({ error: "Access token expired" });
      return;
    }

    req.callerId = session.callerId;
    next();
  }

  // 1. Request OTP (mock SMS)
  app.post("/auth/otp/request", (req, res) => {
    const phone =
      typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
    if (!phone) {
      res.status(400).json({ error: "phone is required" });
      return;
    }

    const caller = store.callersByPhone.get(phone);
    if (!caller) {
      res
        .status(404)
        .json({ error: "Caller not found. Use seeded phone +910000000001" });
      return;
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    store.otps.set(phone, { code, expiresAtMs: now() + OTP_TTL_MS });

    console.log(`[MOCK SMS] OTP for ${phone}: ${code} (expires in 180s)`);

    res.json({
      message: "OTP sent (mock)",
      dev_otp: code,
      expires_in_sec: OTP_TTL_MS / 1000,
    });
  });

  // 2. Verify OTP -> issues access + refresh tokens
  app.post("/auth/otp/verify", (req, res) => {
    const phone =
      typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
    const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";

    const record = store.otps.get(phone);
    if (!record || record.code !== code) {
      res.status(401).json({ error: "Invalid OTP" });
      return;
    }

    if (now() > record.expiresAtMs) {
      store.otps.delete(phone);
      res.status(401).json({ error: "OTP expired" });
      return;
    }

    const caller = store.callersByPhone.get(phone);
    if (!caller) {
      res.status(404).json({ error: "Caller not found" });
      return;
    }

    store.otps.delete(phone);
    const tokens = issueTokenPair(caller.id);

    res.json({
      ...tokens,
      caller: {
        id: caller.id,
        phone: caller.phone,
        balance: caller.balance,
      },
    });
  });

  // 2b. Refresh Access Token (with refresh token rotation)
  app.post("/auth/refresh", (req, res) => {
    const refreshToken =
      typeof req.body?.refresh_token === "string"
        ? req.body.refresh_token.trim()
        : "";
    const record = refreshToken
      ? store.refreshTokens.get(refreshToken)
      : undefined;

    if (!record) {
      res.status(401).json({ error: "Invalid refresh token" });
      return;
    }

    // Rotate: invalidate used refresh token immediately
    store.refreshTokens.delete(refreshToken);

    if (now() > record.expiresAtMs) {
      res.status(401).json({ error: "Refresh token expired" });
      return;
    }

    const tokens = issueTokenPair(record.callerId);
    res.json(tokens);
  });

  // 3. Get Wallet
  app.get("/wallet", requireAuth, (req: AuthedRequest, res) => {
    const caller = store.callersById.get(req.callerId!)!;
    res.json({
      balance: caller.balance,
      currency: "INR",
      listeners: Array.from(store.listeners.values()),
    });
  });

  // 3b. Search & Paginate Listeners
  app.get("/listeners", requireAuth, (req: AuthedRequest, res) => {
    const q =
      typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(
      20,
      Math.max(1, Number.parseInt(String(req.query.limit ?? "3"), 10) || 3)
    );

    const all = Array.from(store.listeners.values());
    const filtered = q
      ? all.filter((l) => l.name.toLowerCase().includes(q))
      : all;

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = filtered.slice(start, start + limit);

    res.json({
      items,
      page: safePage,
      limit,
      total,
      total_pages: totalPages,
    });
  });

  // 4. Mock Top-up
  app.post("/wallet/topups", requireAuth, (req: AuthedRequest, res) => {
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) {
      res.status(400).json({ error: "amount must be a positive integer" });
      return;
    }

    const caller = store.callersById.get(req.callerId!)!;
    caller.balance += amount;

    res.json({
      balance: caller.balance,
      currency: "INR",
    });
  });

  // 4b. Signed Payment Webhook (HMAC-SHA256 + idempotent event_id)
  app.post("/webhooks/payments", (req: AuthedRequest, res) => {
    const signature = req.header("x-pulse-signature") ?? "";
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});

    if (!signature || !verifySignature(rawBody, signature, webhookSecret)) {
      res.status(401).json({ error: "Invalid webhook signature" });
      return;
    }

    const eventId =
      typeof req.body?.event_id === "string" ? req.body.event_id.trim() : "";
    const callerId =
      typeof req.body?.caller_id === "string" ? req.body.caller_id.trim() : "";
    const amount = Number(req.body?.amount);

    if (!eventId || !callerId || !Number.isInteger(amount) || amount <= 0) {
      res
        .status(400)
        .json({ error: "event_id, caller_id, and positive integer amount are required" });
      return;
    }

    const caller = store.callersById.get(callerId);
    if (!caller) {
      res.status(404).json({ error: "Caller not found" });
      return;
    }

    if (store.processedWebhookIds.has(eventId)) {
      res.json({
        status: "duplicate",
        event_id: eventId,
        balance: caller.balance,
      });
      return;
    }

    store.processedWebhookIds.add(eventId);
    caller.balance += amount;

    res.json({
      status: "credited",
      event_id: eventId,
      balance: caller.balance,
    });
  });

  // 5. Start Call
  app.post("/calls", requireAuth, (req: AuthedRequest, res) => {
    try {
      const listenerId =
        typeof req.body?.listener_id === "string" ? req.body.listener_id : "";
      const snapshot = startCall(store, req.callerId!, listenerId, now);
      res.json(snapshot);
    } catch (err) {
      handleError(err, res);
    }
  });

  // 6. Heartbeat
  app.post("/calls/:id/heartbeat", requireAuth, (req: AuthedRequest, res) => {
    try {
      const snapshot = processHeartbeat(store, req.callerId!, req.params.id, now);
      res.json(snapshot);
    } catch (err) {
      handleError(err, res);
    }
  });

  // 7. End Call
  app.post("/calls/:id/end", requireAuth, (req: AuthedRequest, res) => {
    try {
      const snapshot = endCall(store, req.callerId!, req.params.id, now);
      res.json(snapshot);
    } catch (err) {
      handleError(err, res);
    }
  });

  return app;
}

function handleError(err: unknown, res: Response) {
  if (err instanceof BillingError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
}
