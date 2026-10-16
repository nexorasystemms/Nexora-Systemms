// Builds the loan emails. Pure functions: no I/O, so they are easy to test.

export interface MailContent {
  subject: string;
  html: string;
  text: string;
}

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const money = (n: number | string) =>
  `N$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Layout {
  subject: string;
  heading: string;
  paragraphs: string[];
  facts?: [string, string][];
  button?: { label: string; url: string };
}

function layout({ subject, heading, paragraphs, facts, button }: Layout): MailContent {
  const factsHtml = facts?.length
    ? `<table style="border-collapse:collapse;margin:16px 0;width:100%">${facts
        .map(
          ([k, v]) =>
            `<tr><td style="padding:6px 12px 6px 0;color:#667085;font-size:13px">${esc(k)}</td><td style="padding:6px 0;font-size:14px;font-weight:600">${esc(v)}</td></tr>`,
        )
        .join("")}</table>`
    : "";
  const buttonHtml = button
    ? `<p style="margin:24px 0"><a href="${esc(button.url)}" style="background:#1a237e;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:14px;display:inline-block">${esc(button.label)}</a></p>`
    : "";
  const html =
    `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;color:#101828">` +
    `<div style="padding:18px 0;border-bottom:3px solid #1a237e;font-size:18px;font-weight:700;color:#1a237e">TMU CashLoan CC</div>` +
    `<h2 style="font-size:20px;margin:22px 0 8px">${esc(heading)}</h2>` +
    paragraphs.map((p) => `<p style="font-size:14px;line-height:1.6;margin:10px 0">${esc(p)}</p>`).join("") +
    factsHtml +
    buttonHtml +
    `<p style="font-size:11px;color:#98a2b3;margin-top:32px;border-top:1px solid #eaecf0;padding-top:12px">TMU CashLoan CC, registered microlender (NAMFISA Reg. 25/11/1138), Independence Avenue, Windhoek, Namibia. Powered by Nexora Systems. This is an automated message.</p>` +
    `</div>`;
  const text = [
    heading,
    "",
    ...paragraphs,
    ...(facts?.length ? ["", ...facts.map(([k, v]) => `${k}: ${v}`)] : []),
    ...(button ? ["", `${button.label}: ${button.url}`] : []),
    "",
    "TMU CashLoan CC, Windhoek, Namibia. This is an automated message.",
  ].join("\n");
  return { subject, html, text };
}

export interface MailFacts {
  reference: string;
  name: string;
  amountRequested: number;
  termMonths: number;
  portalUrl: string;
  adminUrl: string;
  // decision
  amountApproved?: number | null;
  termApproved?: number | null;
  decisionNotes?: string | null;
  // funds
  method?: string | null;
  paymentReference?: string | null;
  firstDueDate?: string | null;
  instalment?: number | null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

export function submittedForBorrower(f: MailFacts): MailContent {
  return layout({
    subject: `We received your loan application ${f.reference}`,
    heading: `Thank you, ${firstName(f.name)}`,
    paragraphs: [
      "We have received your loan application and our team will review it shortly. You can follow its progress in your portal at any time.",
    ],
    facts: [
      ["Reference", f.reference],
      ["Amount requested", money(f.amountRequested)],
      ["Term", `${f.termMonths} month${f.termMonths === 1 ? "" : "s"}`],
    ],
    button: { label: "View my application", url: f.portalUrl },
  });
}

export function submittedForStaff(f: MailFacts): MailContent {
  return layout({
    subject: `New loan application ${f.reference} from ${f.name}`,
    heading: "New loan application",
    paragraphs: [`${f.name} has submitted an application and it is waiting for review.`],
    facts: [
      ["Reference", f.reference],
      ["Amount requested", money(f.amountRequested)],
      ["Term", `${f.termMonths} month${f.termMonths === 1 ? "" : "s"}`],
    ],
    button: { label: "Open application", url: f.adminUrl },
  });
}

export function approvedForBorrower(f: MailFacts): MailContent {
  const amount = f.amountApproved ?? f.amountRequested;
  const term = f.termApproved ?? f.termMonths;
  const changed = amount !== f.amountRequested || term !== f.termMonths;
  return layout({
    subject: `Your loan ${f.reference} has been approved`,
    heading: `Good news, ${firstName(f.name)}`,
    paragraphs: [
      changed
        ? "Your loan has been approved with adjusted terms, shown below."
        : "Your loan has been approved.",
      "We will send your loan agreement to your portal for signing next. You will get another email when it is ready.",
      ...(f.decisionNotes ? [`Note from our team: ${f.decisionNotes}`] : []),
    ],
    facts: [
      ["Reference", f.reference],
      ["Approved amount", money(amount)],
      ["Term", `${term} month${term === 1 ? "" : "s"}`],
    ],
    button: { label: "Open my portal", url: f.portalUrl },
  });
}

export function declinedForBorrower(f: MailFacts): MailContent {
  return layout({
    subject: `An update on your loan application ${f.reference}`,
    heading: `Hello ${firstName(f.name)}`,
    paragraphs: [
      "Thank you for applying. After review we are unable to approve your application at this time.",
      ...(f.decisionNotes ? [`Reason: ${f.decisionNotes}`] : []),
      "You can see the full details in your portal, and you are welcome to apply again when your circumstances change.",
    ],
    facts: [["Reference", f.reference]],
    button: { label: "Open my portal", url: f.portalUrl },
  });
}

export function agreementSentForBorrower(f: MailFacts): MailContent {
  return layout({
    subject: `Your loan agreement ${f.reference} is ready to sign`,
    heading: "Your agreement is ready",
    paragraphs: [
      `Hello ${firstName(f.name)}, your loan agreement has been prepared and signed by TMU CashLoan CC. Please read it and sign it in your portal. We can send your funds as soon as you have signed.`,
    ],
    facts: [["Reference", f.reference]],
    button: { label: "Read and sign", url: f.portalUrl },
  });
}

export function agreementSignedForBorrower(f: MailFacts): MailContent {
  return layout({
    subject: `We received your signed agreement ${f.reference}`,
    heading: "Thank you for signing",
    paragraphs: [
      `Hello ${firstName(f.name)}, your signed loan agreement has reached us. We will send your funds shortly and email you when that is done. You can print a copy of the agreement from your portal.`,
    ],
    facts: [["Reference", f.reference]],
    button: { label: "Open my portal", url: f.portalUrl },
  });
}

export function agreementSignedForStaff(f: MailFacts): MailContent {
  return layout({
    subject: `Signed agreement: send funds for ${f.reference}`,
    heading: "Agreement signed",
    paragraphs: [`${f.name} has signed the loan agreement. The funds can now be sent.`],
    facts: [
      ["Reference", f.reference],
      ["Amount", money(f.amountApproved ?? f.amountRequested)],
    ],
    button: { label: "Open application", url: f.adminUrl },
  });
}

export function fundsSentForBorrower(f: MailFacts): MailContent {
  return layout({
    subject: `Your funds have been sent (${f.reference})`,
    heading: "Your funds are on the way",
    paragraphs: [
      `Hello ${firstName(f.name)}, we have sent your loan. Please keep an eye on your account, and keep the payment reference below in case you need to ask us about it.`,
      ...(f.firstDueDate ? [`Your first repayment is due on ${f.firstDueDate}. The full schedule is in your portal.`] : []),
    ],
    facts: [
      ["Reference", f.reference],
      ["Amount sent", money(f.amountApproved ?? f.amountRequested)],
      ...(f.method ? ([["Method", f.method]] as [string, string][]) : []),
      ...(f.paymentReference ? ([["Payment reference", f.paymentReference]] as [string, string][]) : []),
      ...(f.instalment ? ([["Instalment", money(f.instalment)]] as [string, string][]) : []),
    ],
    button: { label: "View repayment schedule", url: f.portalUrl },
  });
}
