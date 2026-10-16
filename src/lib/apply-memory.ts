// Saves what a borrower types on the apply form so they do not have to type it twice:
//  - a draft, so a refresh or a closed tab does not lose a half-finished application;
//  - "remembered details", so the next application starts with employer, income and bank name filled in.
// Everything stays on the borrower's own device. The bank account number and consents are never stored.

export type FieldValue = string | number;
export type ApplyFields = Record<string, FieldValue>;

export interface Draft {
  productId: string;
  step: number;
  fields: ApplyFields;
  savedAt: number;
}

export interface Remembered {
  fields: ApplyFields;
  savedAt: number;
}

export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const REMEMBERED_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

// Details that stay true from one application to the next.
export const REMEMBERED_KEYS = [
  "employerName", "employerAddress", "occupation", "monthlyNetSalary", "employmentStartDate",
  "employerPhone", "employerContact", "employerEmail",
  "grossSalary", "otherIncome", "spouseNet", "totalExpenditure",
  "bankName", "accountName", "bankBranch",
] as const;

// Never written to storage, even in a draft.
const NEVER_STORE = new Set(["accountNumber"]);

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null; // storage blocked (private mode, etc.)
  }
}

const draftKey = (userId: string) => `tmu-apply-draft:${userId}`;
const rememberedKey = (userId: string) => `tmu-apply-details:${userId}`;

function clean(fields: ApplyFields): ApplyFields {
  const out: ApplyFields = {};
  for (const [k, v] of Object.entries(fields)) {
    if (NEVER_STORE.has(k)) continue;
    if ((typeof v === "string" && v !== "") || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
  }
  return out;
}

function read<T extends { savedAt: number }>(store: StorageLike | null, key: string, maxAge: number, now: number): T | null {
  try {
    const raw = store?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    if (typeof parsed?.savedAt !== "number" || now - parsed.savedAt > maxAge) {
      store?.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function write(store: StorageLike | null, key: string, value: unknown) {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: saving is a convenience, never a requirement.
  }
}

export function saveDraft(userId: string, draft: Omit<Draft, "savedAt">, store: StorageLike | null = defaultStorage(), now = Date.now()) {
  write(store, draftKey(userId), { ...draft, fields: clean(draft.fields), savedAt: now });
}

export function loadDraft(userId: string, store: StorageLike | null = defaultStorage(), now = Date.now()): Draft | null {
  const draft = read<Draft>(store, draftKey(userId), DRAFT_MAX_AGE_MS, now);
  return draft?.productId ? draft : null;
}

export function clearDraft(userId: string, store: StorageLike | null = defaultStorage()) {
  try {
    store?.removeItem(draftKey(userId));
  } catch {
    /* ignore */
  }
}

export function saveRemembered(userId: string, fields: ApplyFields, store: StorageLike | null = defaultStorage(), now = Date.now()) {
  const kept: ApplyFields = {};
  const cleaned = clean(fields);
  for (const key of REMEMBERED_KEYS) if (key in cleaned) kept[key] = cleaned[key];
  write(store, rememberedKey(userId), { fields: kept, savedAt: now });
}

export function loadRemembered(userId: string, store: StorageLike | null = defaultStorage(), now = Date.now()): Remembered | null {
  const found = read<Remembered>(store, rememberedKey(userId), REMEMBERED_MAX_AGE_MS, now);
  return found && Object.keys(found.fields ?? {}).length ? found : null;
}

export function clearRemembered(userId: string, store: StorageLike | null = defaultStorage()) {
  try {
    store?.removeItem(rememberedKey(userId));
  } catch {
    /* ignore */
  }
}

// ---- Pay-date shortcuts -----------------------------------------------------------------------

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Common pay days, always in the future: the 25th and month end, this month or the next. */
export function payDateShortcuts(today = new Date()): { label: string; value: string }[] {
  const y = today.getFullYear();
  const m = today.getMonth();
  const startOfToday = new Date(y, m, today.getDate());
  const lastOf = (offset: number) => new Date(y, m + offset + 1, 0);
  const picks: { label: string; date: Date }[] = [
    { label: "25th", date: new Date(y, m, 25) },
    { label: "Month end", date: lastOf(0) },
  ];
  return picks.map(({ label, date }) => {
    // Roll to next month when this month's date has already passed.
    const future =
      date > startOfToday
        ? date
        : label === "25th"
          ? new Date(y, m + 1, 25)
          : lastOf(1);
    return { label: `${label} (${iso(future)})`, value: iso(future) };
  });
}
