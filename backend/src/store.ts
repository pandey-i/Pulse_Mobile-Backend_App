export interface Caller {
  id: string;
  phone: string;
  balance: number; // integer INR
}

export interface Listener {
  id: string;
  name: string;
}

export interface OtpRecord {
  code: string;
  expiresAtMs: number;
}

export interface TokenRecord {
  callerId: string;
  expiresAtMs: number;
}

export type CallStatus = "ACTIVE" | "ENDED";
export type EndReason = "USER_ENDED" | "INSUFFICIENT_BALANCE" | null;

export interface Call {
  id: string;
  callerId: string;
  listenerId: string;
  listenerName: string;
  status: CallStatus;
  endReason: EndReason;
  startedAtMs: number;
  endedAtMs: number | null;
  billedMinutes: number;
}

export interface Store {
  callersByPhone: Map<string, Caller>;
  callersById: Map<string, Caller>;
  listeners: Map<string, Listener>;
  otps: Map<string, OtpRecord>;
  sessions: Map<string, TokenRecord>; // access token -> callerId + expiry
  refreshTokens: Map<string, TokenRecord>; // refresh token -> callerId + expiry
  processedWebhookIds: Set<string>;
  calls: Map<string, Call>;
}

export const SEEDED_CALLER_PHONE = "+910000000001";
export const SEEDED_LISTENER_ID = "listener_asha";

export function createSeededStore(): Store {
  const caller: Caller = {
    id: "caller_1",
    phone: SEEDED_CALLER_PHONE,
    balance: 0,
  };

  const seededListeners: Listener[] = [
    { id: SEEDED_LISTENER_ID, name: "Asha" },
    { id: "listener_meera", name: "Meera" },
    { id: "listener_rohan", name: "Rohan" },
    { id: "listener_kabir", name: "Kabir" },
    { id: "listener_priya", name: "Priya" },
    { id: "listener_vikram", name: "Vikram" },
  ];

  return {
    callersByPhone: new Map([[caller.phone, caller]]),
    callersById: new Map([[caller.id, caller]]),
    listeners: new Map(seededListeners.map((l) => [l.id, l])),
    otps: new Map(),
    sessions: new Map(),
    refreshTokens: new Map(),
    processedWebhookIds: new Set(),
    calls: new Map(),
  };
}
