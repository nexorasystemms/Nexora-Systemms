import { describe, it, expect } from "vitest";
import { buildAgreementTerms, renderTemplate, agreementTemplateValues } from "./agreements";

describe("buildAgreementTerms", () => {
  it("charges a flat 30% on short terms and pays once on the chosen date", () => {
    const t = buildAgreementTerms({ principal: 5200, termMonths: 1, firstDueDate: "2026-11-25" });
    expect(t.financeCharge).toBe(1560);
    expect(t.totalRepayable).toBe(6760);
    expect(t.schedule).toEqual([{ instalment_number: 1, due_date: "2026-11-25", amount_due: 6760 }]);
  });

  it("uses 2x prime pro rata on longer terms", () => {
    const t = buildAgreementTerms({ principal: 12000, termMonths: 12, firstDueDate: "2026-11-01" });
    expect(t.financeCharge).toBe(2580);
    expect(t.totalRepayable).toBe(14580);
    expect(t.schedule).toHaveLength(12);
  });

  it("makes the schedule add up exactly to the total", () => {
    const t = buildAgreementTerms({ principal: 1000, termMonths: 7, firstDueDate: "2026-11-01" });
    const sum = t.schedule.reduce((s, i) => Math.round((s + i.amount_due) * 100) / 100, 0);
    expect(sum).toBe(t.totalRepayable);
  });

  it("clamps month ends instead of rolling into the next month", () => {
    const t = buildAgreementTerms({ principal: 3000, termMonths: 3, firstDueDate: "2026-01-31" });
    expect(t.schedule.map((i) => i.due_date)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });

  it("falls back to a month from today when there is no first repayment date", () => {
    const t = buildAgreementTerms({ principal: 1000, termMonths: 1, today: new Date("2026-10-16T09:00:00Z") });
    expect(t.schedule[0].due_date).toBe("2026-11-16");
  });
});

describe("renderTemplate", () => {
  it("fills known placeholders and leaves unknown ones visible", () => {
    const text = renderTemplate("Hi {{applicant_name}}, owes N${{principal}} {{mystery}}", {
      applicant_name: "Edna",
      principal: "5,200.00",
    });
    expect(text).toBe("Hi Edna, owes N$5,200.00 {{mystery}}");
  });

  it("turns the seeded template's literal \\n into real line breaks", () => {
    expect(renderTemplate("LINE ONE\\n\\nLINE TWO", {})).toBe("LINE ONE\n\nLINE TWO");
  });

  it("formats agreement values", () => {
    const v = agreementTemplateValues({
      applicantName: "Edna Test",
      principal: 5200,
      financeCharge: 1560,
      totalRepayable: 6760,
      firstDueDate: "2026-11-25",
    });
    expect(v.total_repayable).toBe("6,760.00");
    expect(v.next_pay_date).toBe("2026-11-25");
  });
});
