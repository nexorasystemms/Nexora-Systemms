import { describe, it, expect } from "vitest";
import * as t from "../src/notifications/templates.js";

const facts: t.MailFacts = {
  reference: "APP-2026-00002",
  name: "Edna Test",
  amountRequested: 5200,
  termMonths: 1,
  portalUrl: "https://app.example/tmu-investments/portal",
  adminUrl: "https://app.example/dashboard/applications/abc",
};

describe("notification templates", () => {
  it("greets the borrower by first name and links to the portal", () => {
    const mail = t.submittedForBorrower(facts);
    expect(mail.subject).toContain("APP-2026-00002");
    expect(mail.html).toContain("Thank you, Edna");
    expect(mail.html).toContain(facts.portalUrl);
    expect(mail.text).toContain("N$5,200.00");
  });

  it("sends staff to the admin page, not the portal", () => {
    const mail = t.submittedForStaff(facts);
    expect(mail.html).toContain(facts.adminUrl);
    expect(mail.html).not.toContain(facts.portalUrl);
  });

  it("states adjusted terms when the approval differs from the request", () => {
    const mail = t.approvedForBorrower({ ...facts, amountApproved: 4000, termApproved: 2 });
    expect(mail.text).toContain("approved with adjusted terms");
    expect(mail.text).toContain("N$4,000.00");
    expect(t.approvedForBorrower(facts).text).not.toContain("adjusted terms");
  });

  it("includes the decline reason when there is one", () => {
    expect(t.declinedForBorrower({ ...facts, decisionNotes: "Income could not be verified." }).text).toContain(
      "Income could not be verified.",
    );
  });

  it("gives the payment reference and first due date when funds are sent", () => {
    const mail = t.fundsSentForBorrower({
      ...facts,
      amountApproved: 5200,
      method: "EFT",
      paymentReference: "FNB-12345",
      firstDueDate: "2026-11-25",
      instalment: 6760,
    });
    expect(mail.text).toContain("FNB-12345");
    expect(mail.text).toContain("2026-11-25");
    expect(mail.text).toContain("N$6,760.00");
  });

  it("escapes anything a user could have typed", () => {
    const mail = t.declinedForBorrower({ ...facts, name: "<b>Eve</b>", decisionNotes: "<script>alert(1)</script>" });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Eve</b>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});
