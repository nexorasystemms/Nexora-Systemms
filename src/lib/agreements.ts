// Pure helpers for loan agreements: pricing, repayment schedule, template rendering, hashing.
// Pricing mirrors the borrower apply page: terms of 5 months or less pay a flat 30% charge,
// longer terms pay 2x the prime rate (10.75%) pro rata.

const SHORT_TERM_MAX_MONTHS = 5;
const SHORT_TERM_CHARGE_PCT = 0.3;
const PRIME_RATE = 0.1075;
const LONG_TERM_PRIME_MULTIPLIER = 2;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface ScheduleItem {
  instalment_number: number;
  due_date: string; // YYYY-MM-DD
  amount_due: number;
}

export interface AgreementTerms {
  principal: number;
  termMonths: number;
  financeCharge: number;
  totalRepayable: number;
  schedule: ScheduleItem[];
}

function toIsoDate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** Adds whole months in UTC, clamping to the last day of shorter months (31 Jan + 1 month = 28/29 Feb). */
function addMonths(start: Date, months: number): Date {
  const day = start.getUTCDate();
  const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/**
 * Works out the charge, the total and the repayment schedule.
 * firstDueDate is the borrower's first repayment date; without one, the first payment is due a month from today.
 */
export function buildAgreementTerms(input: {
  principal: number;
  termMonths: number;
  firstDueDate?: string | null;
  today?: Date;
}): AgreementTerms {
  const principal = round2(input.principal);
  const termMonths = Math.max(1, Math.round(input.termMonths));

  const financeCharge =
    termMonths <= SHORT_TERM_MAX_MONTHS
      ? round2(principal * SHORT_TERM_CHARGE_PCT)
      : round2(principal * PRIME_RATE * LONG_TERM_PRIME_MULTIPLIER * (termMonths / 12));
  const totalRepayable = round2(principal + financeCharge);

  const today = input.today ?? new Date();
  const parsedFirst = input.firstDueDate ? new Date(`${input.firstDueDate}T00:00:00Z`) : null;
  const first =
    parsedFirst && !Number.isNaN(parsedFirst.getTime())
      ? parsedFirst
      : addMonths(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())), 1);

  const base = round2(totalRepayable / termMonths);
  const schedule: ScheduleItem[] = [];
  let allocated = 0;
  for (let i = 0; i < termMonths; i++) {
    // The last instalment absorbs rounding so the schedule always adds up to the total.
    const amount = i === termMonths - 1 ? round2(totalRepayable - allocated) : base;
    allocated = round2(allocated + amount);
    schedule.push({
      instalment_number: i + 1,
      due_date: toIsoDate(addMonths(first, i)),
      amount_due: amount,
    });
  }

  return { principal, termMonths, financeCharge, totalRepayable, schedule };
}

export const nad = (n: number | string) =>
  `N$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Fills {{placeholders}} in a template. Unknown placeholders are left visible so they get noticed. */
export function renderTemplate(content: string, values: Record<string, string>): string {
  return (
    content
      // The seeded template stores line breaks as a literal backslash-n.
      .replace(/\\n/g, "\n")
      .replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key: string) => (key in values ? values[key] : match))
  );
}

export async function sha256Text(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** What the template placeholders are filled with. next_pay_date is the first repayment date. */
export function agreementTemplateValues(input: {
  applicantName: string;
  principal: number | string;
  financeCharge: number | string;
  totalRepayable: number | string;
  firstDueDate: string | null;
}): Record<string, string> {
  const money = (v: number | string) => Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    applicant_name: input.applicantName,
    principal: money(input.principal),
    finance_charge: money(input.financeCharge),
    total_repayable: money(input.totalRepayable),
    next_pay_date: input.firstDueDate ?? "the agreed date",
  };
}
