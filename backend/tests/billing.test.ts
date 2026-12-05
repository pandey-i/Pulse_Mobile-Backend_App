import { describe, expect, it } from "vitest";
import { endCall, processHeartbeat, startCall } from "../src/billing";
import {
  createSeededStore,
  SEEDED_CALLER_PHONE,
  SEEDED_LISTENER_ID,
} from "../src/store";

describe("Pulse billing engine", () => {
  it("charges only once for multiple heartbeats in the same minute", () => {
    const store = createSeededStore();
    const caller = store.callersByPhone.get(SEEDED_CALLER_PHONE)!;
    caller.balance = 5;

    let currentMs = 1_000_000;
    const clock = () => currentMs;

    // t = 0s: connect debits ₹1
    const started = startCall(store, caller.id, SEEDED_LISTENER_ID, clock);
    expect(started.billed_minutes).toBe(1);
    expect(started.remaining_balance).toBe(4);

    // t = 15s: first heartbeat in minute 1 -> still ₹1 total
    currentMs += 15_000;
    const hb1 = processHeartbeat(store, caller.id, started.call_id, clock);
    expect(hb1.status).toBe("ACTIVE");
    expect(hb1.billed_minutes).toBe(1);
    expect(hb1.remaining_balance).toBe(4);

    // t = 30s: second heartbeat in minute 1 -> still ₹1 total
    currentMs += 15_000;
    const hb2 = processHeartbeat(store, caller.id, started.call_id, clock);
    expect(hb2.status).toBe("ACTIVE");
    expect(hb2.billed_minutes).toBe(1);
    expect(hb2.remaining_balance).toBe(4);

    // t = 61s: enters minute 2 -> bills ₹2 total
    currentMs += 31_000;
    const hb3 = processHeartbeat(store, caller.id, started.call_id, clock);
    expect(hb3.status).toBe("ACTIVE");
    expect(hb3.billed_minutes).toBe(2);
    expect(hb3.remaining_balance).toBe(3);

    // t = 75s: second heartbeat in minute 2 -> still ₹2 total
    currentMs += 14_000;
    const hb4 = processHeartbeat(store, caller.id, started.call_id, clock);
    expect(hb4.billed_minutes).toBe(2);
    expect(hb4.remaining_balance).toBe(3);
  });

  it("auto-ends the call at zero balance with no extra debit", () => {
    const store = createSeededStore();
    const caller = store.callersByPhone.get(SEEDED_CALLER_PHONE)!;
    caller.balance = 2;

    let currentMs = 2_000_000;
    const clock = () => currentMs;

    // t = 0s: minute 1 debits ₹1 (balance = ₹1)
    const started = startCall(store, caller.id, SEEDED_LISTENER_ID, clock);
    expect(started.remaining_balance).toBe(1);

    // t = 61s: minute 2 debits ₹1 (balance = ₹0, still ACTIVE for paid minute 2)
    currentMs += 61_000;
    const hbMinute2 = processHeartbeat(store, caller.id, started.call_id, clock);
    expect(hbMinute2.status).toBe("ACTIVE");
    expect(hbMinute2.billed_minutes).toBe(2);
    expect(hbMinute2.remaining_balance).toBe(0);

    // t = 121s: minute 3 starts, balance is ₹0 -> auto-end, NO extra debit
    currentMs += 60_000;
    const hbMinute3 = processHeartbeat(store, caller.id, started.call_id, clock);
    expect(hbMinute3.status).toBe("ENDED");
    expect(hbMinute3.end_reason).toBe("INSUFFICIENT_BALANCE");
    expect(hbMinute3.billed_minutes).toBe(2);
    expect(hbMinute3.remaining_balance).toBe(0);

    // Subsequent heartbeat or end call remains ENDED with balance ₹0
    currentMs += 15_000;
    const afterEnd = endCall(store, caller.id, started.call_id, clock);
    expect(afterEnd.status).toBe("ENDED");
    expect(afterEnd.remaining_balance).toBe(0);
  });

  it("prevents double-tap from creating two active calls or double-charging", () => {
    const store = createSeededStore();
    const caller = store.callersByPhone.get(SEEDED_CALLER_PHONE)!;
    caller.balance = 5;

    const clock = () => 3_000_000;

    const first = startCall(store, caller.id, SEEDED_LISTENER_ID, clock);
    const second = startCall(store, caller.id, SEEDED_LISTENER_ID, clock);

    expect(second.call_id).toBe(first.call_id);
    expect(second.billed_minutes).toBe(1);
    expect(caller.balance).toBe(4);
  });
});