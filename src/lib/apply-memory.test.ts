import { describe, it, expect } from "vitest";
import {
  clearDraft, clearRemembered, DRAFT_MAX_AGE_MS, loadDraft, loadRemembered, payDateShortcuts, saveDraft, saveRemembered,
} from "./apply-memory";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    raw: data,
  };
}

describe("draft", () => {
  it("round-trips and never stores the account number", () => {
    const s = fakeStorage();
    saveDraft("u1", { productId: "personal_no_payslip", step: 2, fields: { bankName: "FNB", accountNumber: "62000111222" } }, s, 1000);
    expect(JSON.stringify([...s.raw.values()])).not.toContain("62000111222");
    const draft = loadDraft("u1", s, 2000);
    expect(draft?.fields).toEqual({ bankName: "FNB" });
    expect(draft?.step).toBe(2);
  });

  it("expires after a week and is removed", () => {
    const s = fakeStorage();
    saveDraft("u1", { productId: "p", step: 1, fields: { employerName: "Acme" } }, s, 0);
    expect(loadDraft("u1", s, DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(s.raw.size).toBe(0);
  });

  it("is kept per user and can be cleared", () => {
    const s = fakeStorage();
    saveDraft("u1", { productId: "p", step: 1, fields: { employerName: "Acme" } }, s);
    expect(loadDraft("u2", s)).toBeNull();
    clearDraft("u1", s);
    expect(loadDraft("u1", s)).toBeNull();
  });

  it("survives blocked storage", () => {
    expect(() => saveDraft("u1", { productId: "p", step: 1, fields: {} }, null)).not.toThrow();
    expect(loadDraft("u1", null)).toBeNull();
  });
});

describe("remembered details", () => {
  it("keeps only details that stay true between applications", () => {
    const s = fakeStorage();
    saveRemembered("u1", { employerName: "Acme", bankName: "FNB", amount: 4000, nextPayDate: "2026-11-25", accountNumber: "123" }, s);
    expect(loadRemembered("u1", s)?.fields).toEqual({ employerName: "Acme", bankName: "FNB" });
  });

  it("returns nothing when there is nothing worth remembering", () => {
    const s = fakeStorage();
    saveRemembered("u1", { amount: 4000 }, s);
    expect(loadRemembered("u1", s)).toBeNull();
    saveRemembered("u1", { employerName: "Acme" }, s);
    clearRemembered("u1", s);
    expect(loadRemembered("u1", s)).toBeNull();
  });
});

describe("payDateShortcuts", () => {
  it("offers upcoming dates this month", () => {
    const [d25, end] = payDateShortcuts(new Date(2026, 9, 16));
    expect(d25.value).toBe("2026-10-25");
    expect(end.value).toBe("2026-10-31");
  });

  it("rolls to next month once the date has passed", () => {
    const [d25, end] = payDateShortcuts(new Date(2026, 9, 31));
    expect(d25.value).toBe("2026-11-25");
    expect(end.value).toBe("2026-11-30");
  });
});
