import { env } from "../config/env.js";
import { selectRows, type Caller } from "../integrations/supabase.js";
import { sendMail, type Email } from "./mailer.js";
import * as t from "./templates.js";

export const NOTIFY_EVENTS = ["submitted", "decision", "agreement_sent", "agreement_signed", "funds_sent"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

export class NotifyError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// Who may trigger each event. The browser never chooses a recipient or any wording: both come from the database.
const BORROWER_EVENTS: NotifyEvent[] = ["submitted", "agreement_signed"];

// The application must really be in the matching state, so an event cannot be faked.
const STATUS_FOR_EVENT: Record<NotifyEvent, string[]> = {
  submitted: ["submitted", "under_review", "assessed", "awaiting_documents"],
  decision: ["approved", "approved_with_changes", "declined"],
  agreement_sent: ["agreement_generated"],
  agreement_signed: ["agreement_accepted"],
  funds_sent: ["disbursed", "performing"],
};

// Roles that get the internal alerts.
const STAFF_FOR_EVENT: Partial<Record<NotifyEvent, string[]>> = {
  submitted: ["admin", "officer", "approver"],
  agreement_signed: ["admin", "finance"],
};

// Sent once per application, event and status while the service is running.
const alreadySent = new Set<string>();

const isValidEmail = (v: unknown): v is string => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export interface NotifyResult {
  sent: string[];
  skipped: string[];
}

export async function notifyApplicationEvent(applicationId: string, event: NotifyEvent, caller: Caller): Promise<NotifyResult> {
  const [app] = await selectRows<any>(
    "applications",
    `id=eq.${applicationId}&select=id,tenant_id,applicant_id,reference_number,amount_requested,term_months,status`,
  );
  if (!app) throw new NotifyError("Application not found", 404);

  // Authorisation
  if (BORROWER_EVENTS.includes(event)) {
    if (!caller.isSuperAdmin && caller.applicantId !== app.applicant_id) throw new NotifyError("Not your application", 403);
  } else {
    if (caller.role === "borrower") throw new NotifyError("Staff only", 403);
    if (!caller.isSuperAdmin && caller.tenantId !== app.tenant_id) throw new NotifyError("Not your tenant", 403);
  }
  if (!STATUS_FOR_EVENT[event].includes(app.status)) {
    throw new NotifyError(`The application is "${app.status}", so "${event}" does not apply.`, 409);
  }

  const key = `${applicationId}:${event}:${app.status}`;
  if (alreadySent.has(key)) return { sent: [], skipped: ["Already sent."] };

  const [applicant] = await selectRows<any>("applicants", `id=eq.${app.applicant_id}&select=full_name,email`);
  const [borrowerUser] = await selectRows<any>("users", `applicant_id=eq.${app.applicant_id}&select=email&limit=1`);
  const borrowerEmail = [applicant?.email, borrowerUser?.email].find(isValidEmail);

  const facts: t.MailFacts = {
    reference: app.reference_number,
    name: applicant?.full_name ?? "Borrower",
    amountRequested: Number(app.amount_requested),
    termMonths: Number(app.term_months),
    portalUrl: `${env.appUrl}/tmu-investments/portal`,
    adminUrl: `${env.appUrl}/dashboard/applications/${app.id}`,
  };

  if (event === "decision" || event === "agreement_signed") {
    const [decision] = await selectRows<any>(
      "decisions",
      `application_id=eq.${app.id}&order=decided_at.desc&limit=1&select=outcome,amount_approved,term_approved,notes`,
    );
    if (decision) {
      facts.amountApproved = decision.amount_approved != null ? Number(decision.amount_approved) : null;
      facts.termApproved = decision.term_approved != null ? Number(decision.term_approved) : null;
      facts.decisionNotes = decision.notes ?? null;
    }
  }

  if (event === "funds_sent") {
    const [loan] = await selectRows<any>(
      "loans",
      `application_id=eq.${app.id}&select=id,disbursed_amount,disbursement_method,disbursement_reference`,
    );
    if (loan) {
      facts.amountApproved = Number(loan.disbursed_amount);
      facts.method = loan.disbursement_method;
      facts.paymentReference = loan.disbursement_reference;
      const [first] = await selectRows<any>(
        "schedules",
        `loan_id=eq.${loan.id}&order=instalment_number.asc&limit=1&select=due_date,amount_due`,
      );
      facts.firstDueDate = first?.due_date ?? null;
      facts.instalment = first ? Number(first.amount_due) : null;
    }
  }

  const emails: Email[] = [];
  const skipped: string[] = [];
  const toBorrower = (content: t.MailContent) => {
    if (borrowerEmail) emails.push({ to: borrowerEmail, ...content });
    else skipped.push("The borrower has no valid email address.");
  };

  switch (event) {
    case "submitted":
      toBorrower(t.submittedForBorrower(facts));
      break;
    case "decision":
      toBorrower(app.status === "declined" ? t.declinedForBorrower(facts) : t.approvedForBorrower(facts));
      break;
    case "agreement_sent":
      toBorrower(t.agreementSentForBorrower(facts));
      break;
    case "agreement_signed":
      toBorrower(t.agreementSignedForBorrower(facts));
      break;
    case "funds_sent":
      toBorrower(t.fundsSentForBorrower(facts));
      break;
  }

  const staffRoles = STAFF_FOR_EVENT[event];
  if (staffRoles) {
    const staff = await selectRows<any>(
      "users",
      `tenant_id=eq.${app.tenant_id}&status=eq.active&role=in.(${staffRoles.join(",")})&select=email&limit=25`,
    );
    const content = event === "submitted" ? t.submittedForStaff(facts) : t.agreementSignedForStaff(facts);
    for (const person of staff) if (isValidEmail(person.email)) emails.push({ to: person.email, ...content });
  }

  const sent: string[] = [];
  for (const email of emails) {
    try {
      const result = await sendMail(email);
      if (result.sent) sent.push(email.to);
      else skipped.push(result.reason ?? "Not sent.");
    } catch (error) {
      console.error(`Email to ${email.to} failed:`, error);
      skipped.push(`Could not send to ${email.to}.`);
    }
  }
  // Only remember it once something went out, so a failed attempt can be repeated.
  if (sent.length) alreadySent.add(key);
  return { sent, skipped: [...new Set(skipped)] };
}
