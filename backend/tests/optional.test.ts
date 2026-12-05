import http from "http";
import { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, signWebhookPayload } from "../src/app";
import { createSeededStore, SEEDED_CALLER_PHONE } from "../src/store";

let server: http.Server | null = null;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
});

async function startTestServer(
  now: () => number,
  options?: { accessTokenTtlMs?: number; webhookSecret?: string }
) {
  const store = createSeededStore();
  const app = createApp(store, now, options);
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, store };
}

async function login(baseUrl: string) {
  const otpRes = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: SEEDED_CALLER_PHONE }),
  });
  const { dev_otp } = (await otpRes.json()) as { dev_otp: string };

  const verifyRes = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: SEEDED_CALLER_PHONE, code: dev_otp }),
  });
  return (await verifyRes.json()) as {
    token: string;
    refresh_token: string;
    caller: { id: string; balance: number };
  };
}

describe("Optional features: refresh tokens, signed webhooks, listener search", () => {
  it("rotates refresh tokens and rejects expired access tokens", async () => {
    let currentMs = 1_000_000;
    const { baseUrl } = await startTestServer(() => currentMs, {
      accessTokenTtlMs: 60_000,
    });

    const auth = await login(baseUrl);

    currentMs += 65_000;
    const expiredRes = await fetch(`${baseUrl}/wallet`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    expect(expiredRes.status).toBe(401);

    const refreshRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: auth.refresh_token }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as {
      token: string;
      refresh_token: string;
    };

    const walletRes = await fetch(`${baseUrl}/wallet`, {
      headers: { Authorization: `Bearer ${refreshed.token}` },
    });
    expect(walletRes.status).toBe(200);

    const replayRes = await fetch(`${baseUrl}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: auth.refresh_token }),
    });
    expect(replayRes.status).toBe(401);
  });

  it("verifies HMAC signatures on payment webhooks and prevents duplicate credits", async () => {
    const secret = "test_secret_123";
    const { baseUrl } = await startTestServer(() => 2_000_000, {
      webhookSecret: secret,
    });

    const payload = JSON.stringify({
      event_id: "evt_pay_001",
      caller_id: "caller_1",
      amount: 10,
    });

    const badRes = await fetch(`${baseUrl}/webhooks/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-pulse-signature": "bad_sig",
      },
      body: payload,
    });
    expect(badRes.status).toBe(401);

    const sig = signWebhookPayload(payload, secret);
    const okRes = await fetch(`${baseUrl}/webhooks/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-pulse-signature": sig,
      },
      body: payload,
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({ status: "credited", balance: 10 });

    const dupRes = await fetch(`${baseUrl}/webhooks/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-pulse-signature": sig,
      },
      body: payload,
    });
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toMatchObject({ status: "duplicate", balance: 10 });
  });

  it("supports listener search and pagination", async () => {
    const { baseUrl } = await startTestServer(() => 3_000_000);
    const auth = await login(baseUrl);

    const page1Res = await fetch(`${baseUrl}/listeners?page=1&limit=2`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    const page1 = (await page1Res.json()) as {
      items: { name: string }[];
      total: number;
      total_pages: number;
    };
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBe(6);
    expect(page1.total_pages).toBe(3);

    const searchRes = await fetch(`${baseUrl}/listeners?q=asha`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    const search = (await searchRes.json()) as { items: { name: string }[] };
    expect(search.items).toHaveLength(1);
    expect(search.items[0].name).toBe("Asha");
  });
});
