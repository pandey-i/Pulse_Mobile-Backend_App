import crypto from "crypto";
import { Call, Caller, Store } from "./store";

export type Clock = () => number;

export const RATE_PER_MINUTE = 1; // ₹1 per started minute

export interface CallSnapshot {
  call_id: string;
  listener_id: string;
  listener_name: string;
  status: Call["status"];
  end_reason: Call["endReason"];
  elapsed_sec: number;
  billed_minutes: number;
  remaining_balance: number;
}

export class BillingError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
  }
}

function getElapsedSeconds(call: Call, nowMs: number): number {
  const endMs = call.endedAtMs ?? nowMs;
  return Math.max(0, Math.floor((endMs - call.startedAtMs) / 1000));
}

function toSnapshot(call: Call, caller: Caller, nowMs: number): CallSnapshot {
  return {
    call_id: call.id,
    listener_id: call.listenerId,
    listener_name: call.listenerName,
    status: call.status,
    end_reason: call.endReason,
    elapsed_sec: getElapsedSeconds(call, nowMs),
    billed_minutes: call.billedMinutes,
    remaining_balance: caller.balance,
  };
}

/**
 * Reconciles started minutes against already-billed minutes.
 * - 0..60s => 1 started minute (₹1)
 * - 61..120s => 2 started minutes (₹2)
 * Two heartbeats in the same minute produce delta = 0 (no extra debit).
 * If a new minute starts and balance is insufficient, auto-ends with no extra debit.
 */
function settleCall(call: Call, caller: Caller, nowMs: number): void {
  if (call.status === "ENDED") return;

  const elapsedSec = getElapsedSeconds(call, nowMs);
  const requiredMinutes = Math.max(1, Math.ceil(elapsedSec / 60));
  const deltaMinutes = requiredMinutes - call.billedMinutes;

  if (deltaMinutes <= 0) {
    return;
  }

  const maxAffordableMinutes = Math.floor(caller.balance / RATE_PER_MINUTE);
  const minutesToCharge = Math.min(deltaMinutes, maxAffordableMinutes);

  if (minutesToCharge > 0) {
    caller.balance -= minutesToCharge * RATE_PER_MINUTE;
    call.billedMinutes += minutesToCharge;
  }

  // Caller could not cover the newly started minute -> auto-end immediately
  if (minutesToCharge < deltaMinutes) {
    call.status = "ENDED";
    call.endReason = "INSUFFICIENT_BALANCE";
    call.endedAtMs = nowMs;
  }
}

export function startCall(
  store: Store,
  callerId: string,
  listenerId: string,
  now: Clock = Date.now
): CallSnapshot {
  const caller = store.callersById.get(callerId);
  if (!caller) throw new BillingError(404, "Caller not found");

  const listener = store.listeners.get(listenerId);
  if (!listener) throw new BillingError(404, "Listener not found");

  const nowMs = now();

  // Double-tap / duplicate-request guard: return existing active call if one exists
  for (const existing of store.calls.values()) {
    if (existing.callerId === callerId && existing.status === "ACTIVE") {
      settleCall(existing, caller, nowMs);
      if (existing.status === "ACTIVE") {
        return toSnapshot(existing, caller, nowMs);
      }
    }
  }

  // Debit first minute on connect
  if (caller.balance < RATE_PER_MINUTE) {
    throw new BillingError(402, "Insufficient balance to start call");
  }

  caller.balance -= RATE_PER_MINUTE;

  const call: Call = {
    id: `call_${crypto.randomUUID()}`,
    callerId: caller.id,
    listenerId: listener.id,
    listenerName: listener.name,
    status: "ACTIVE",
    endReason: null,
    startedAtMs: nowMs,
    endedAtMs: null,
    billedMinutes: 1,
  };

  store.calls.set(call.id, call);
  return toSnapshot(call, caller, nowMs);
}

export function processHeartbeat(
  store: Store,
  callerId: string,
  callId: string,
  now: Clock = Date.now
): CallSnapshot {
  const caller = store.callersById.get(callerId);
  const call = store.calls.get(callId);

  if (!caller || !call || call.callerId !== callerId) {
    throw new BillingError(404, "Call not found");
  }

  const nowMs = now();
  settleCall(call, caller, nowMs);
  return toSnapshot(call, caller, nowMs);
}

export function endCall(
  store: Store,
  callerId: string,
  callId: string,
  now: Clock = Date.now
): CallSnapshot {
  const caller = store.callersById.get(callerId);
  const call = store.calls.get(callId);

  if (!caller || !call || call.callerId !== callerId) {
    throw new BillingError(404, "Call not found");
  }

  const nowMs = now();
  settleCall(call, caller, nowMs);

  if (call.status === "ACTIVE") {
    call.status = "ENDED";
    call.endReason = "USER_ENDED";
    call.endedAtMs = nowMs;
  }

  return toSnapshot(call, caller, nowMs);
}