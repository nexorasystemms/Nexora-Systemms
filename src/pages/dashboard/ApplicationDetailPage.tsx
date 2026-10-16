import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { createClient } from "../../lib/supabase/client";
import StatusBadge from "../../components/StatusBadge";
import { formatDate, formatNad } from "../../lib/format";
import { openDocument, recordStaffDecision, reviewDocument } from "../../lib/supabase/applications";
import { loanProductLabel } from "../../lib/loan-products";
import { runAssessment } from "../../lib/nexora";
import AgreementAdminSection from "./AgreementAdminSection";
import { DECLINE_REASONS, declineReasonLabel } from "../../lib/decline-reasons";
import { useAuth } from "../../contexts/AuthContext";
import { canDecide, canReviewDocuments } from "../../lib/roles";
import type { StaffRole } from "../../types/database";

const DOC_LABELS: Record<string, string> = {
  id: "National ID / Passport",
  payslip: "Payslip",
  bank_statement: "Bank statement",
  proof_of_address: "Proof of address",
};

export default function ApplicationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = user?.role as StaffRole | undefined;
  const [loading, setLoading] = useState(true);
  const [app, setApp] = useState<any>(null);
  const [applicant, setApplicant] = useState<any>(null);
  const [employment, setEmployment] = useState<any>(null);
  const [documents, setDocuments] = useState<any[]>([]);
  const [decision, setDecision] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [reasonCode, setReasonCode] = useState("affordability_not_met");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [assessment, setAssessment] = useState<any>(null);
  const [assessing, setAssessing] = useState(false);
  const [approveAmount, setApproveAmount] = useState("");
  const [approveTerm, setApproveTerm] = useState("");
  const [approveNotes, setApproveNotes] = useState("");

  async function runNow() {
    if (!id) return;
    setAssessing(true);
    setError(null);
    try {
      await runAssessment(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The assessment could not be run.");
    } finally {
      setAssessing(false);
    }
  }

  async function load() {
    if (!id) return;
    const supabase = createClient();
    const { data: application } = await supabase.from("applications").select("*").eq("id", id).maybeSingle();
    if (!application) {
      navigate("/dashboard");
      return;
    }
    setApp(application);
    const [{ data: applicantData }, { data: employmentData }, { data: docs }, { data: decisions }, { data: assessments, error: assessmentsError }] = await Promise.all([
      supabase.from("applicants").select("*").eq("id", application.applicant_id).maybeSingle(),
      supabase.from("employment").select("*").eq("application_id", id).maybeSingle(),
      supabase.from("documents").select("*").eq("entity_type", "application").eq("entity_id", id).order("created_at", { ascending: false }),
      supabase.from("decisions").select("*").eq("application_id", id).order("decided_at", { ascending: false }).limit(1),
      supabase.from("assessments").select("computed_d, computed_e, computed_s, computed_o, computed_i, computed_dsr, rules_passed, rules_failed, rules_flagged, binding_constraint, created_at").eq("application_id", id).order("created_at", { ascending: false }).limit(1),
    ]);
    if (assessmentsError) {
      console.error("Assessment query failed:", assessmentsError);
      setError(`Could not load the assessment: ${assessmentsError.message}`);
    }
    setAssessment(assessments?.[0] || null);
    setApplicant(applicantData);
    setEmployment(employmentData);
    setDocuments(docs || []);
    setDecision(decisions?.[0] || null);
    setLoading(false);
  }

  useEffect(() => {
    load().catch((err) => {
      console.error(err);
      setLoading(false);
    });
  }, [id]);

  async function viewFile(path: string) {
    const result = await openDocument(path);
    if (result.success && result.data?.signedUrl) {
      window.open(result.data.signedUrl, "_blank", "noopener,noreferrer");
    } else {
      setError(result.error || "Could not open document");
    }
  }

  async function markDoc(documentId: string, status: "reviewed_accepted" | "rejected") {
    const note = status === "rejected" ? window.prompt("Why does this document need replacement?") || "" : "Accepted";
    const result = await reviewDocument(documentId, status, note);
    if (!result.success) setError(result.error || "Could not update document");
    else await load();
  }

  async function approve() {
    if (!id || !app) return;
    if (!assessment) {
      setError("Run the assessment before approving.");
      return;
    }
    if ((assessment.rules_failed ?? []).some((r: any) => r.type === "Regulatory")) {
      setError("A regulatory rule failed. This application cannot be approved.");
      return;
    }
    const amountNum = approveAmount.trim() ? Number(approveAmount) : Number(app.amount_requested);
    const termNum = approveTerm.trim() ? Number(approveTerm) : Number(app.term_months);
    if (!(amountNum > 0) || !(termNum >= 1)) {
      setError("Enter a valid approved amount and term.");
      return;
    }
    const open = (assessment.rules_failed?.length ?? 0) + (assessment.rules_flagged?.length ?? 0);
    if (open > 0 && !window.confirm(`${open} rule(s) are still open (REVIEW). Approve anyway?`)) return;
    const changed = amountNum !== Number(app.amount_requested) || termNum !== Number(app.term_months);
    setSaving(true);
    setError(null);
    const result = await recordStaffDecision({
      applicationId: id,
      outcome: changed ? "approved_with_changes" : "approved",
      reasonCode: changed ? "approved_with_changes" : "approved_meets_policy",
      notes: approveNotes,
      amountApproved: amountNum,
      termApproved: termNum,
    });
    setSaving(false);
    if (!result.success) setError(result.error || "Could not record the approval");
    else await load();
  }

  async function decline() {
    if (!id) return;
    if (!notes.trim()) {
      setError("Add a short explanation the borrower will see.");
      return;
    }
    setSaving(true);
    setError(null);
    const result = await recordStaffDecision({
      applicationId: id,
      outcome: "declined",
      reasonCode,
      notes,
    });
    setSaving(false);
    if (!result.success) setError(result.error || "Could not record the decline");
    else await load();
  }

  if (loading) {
    return <div className="py-16 text-center text-sm text-on-surface-variant">Loading application…</div>;
  }
  if (!app) return null;

  const canReview = role ? canReviewDocuments(role) : false;
  const canRecordDecision = role ? canDecide(role) : false;

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <Link to="/dashboard" className="text-sm text-primary hover:underline">← Applications</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-on-surface font-mono">{app.reference_number}</h1>
            <p className="text-sm text-on-surface-variant">
              {applicant?.full_name ?? "Applicant"} · {loanProductLabel(app.loan_product, app.product_type)} · {formatNad(app.amount_requested)}
            </p>
          </div>
          <StatusBadge status={app.status} />
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-red-50 text-xs text-red-700">{error}</div>}

      {decision?.outcome === "declined" && (
        <div className="p-4 rounded-xl bg-error-container text-on-error-container">
          <div className="font-semibold">Declined</div>
          <p className="text-sm mt-1">{declineReasonLabel(decision.reason_code)}</p>
          {decision.notes && <p className="text-sm mt-1">{decision.notes}</p>}
          <p className="text-[11px] mt-2 opacity-80">Recorded {formatDate(decision.decided_at)}. The borrower sees this same reason.</p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Info label="Term" value={`${app.term_months} month(s)`} />
        <Info label="Next pay date" value={app.next_pay_date ? formatDate(app.next_pay_date) : "—"} />
        <Info label="Employer" value={employment?.employer_name ?? "—"} />
        <Info label="Net salary" value={employment?.monthly_net_salary != null ? formatNad(employment.monthly_net_salary) : "—"} />
      </div>

      <section className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-on-surface">Automated assessment</h2>
            <p className="text-[12px] text-on-surface-variant mt-0.5">
              {assessment ? `Last run ${formatDate(assessment.created_at)}` : "Not assessed yet."}
            </p>
          </div>
          {canReview && (
            <button type="button" disabled={assessing} onClick={runNow} className="px-4 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">
              {assessing ? "Running…" : assessment ? "Re-run assessment" : "Run assessment"}
            </button>
          )}
        </div>

        {assessment && (() => {
          const failed: any[] = assessment.rules_failed ?? [];
          const flagged: any[] = assessment.rules_flagged ?? [];
          const passed: any[] = assessment.rules_passed ?? [];
          const hardBlocked = failed.some((r) => r.type === "Regulatory");
          // Same logic as the engine's determineAssessmentStatus: a regulatory failure is FAIL,
          // any other failure or flag needs a person (REVIEW), otherwise PASS.
          const verdict = hardBlocked
            ? { label: "FAIL", note: "A regulatory rule failed. This application cannot be approved.", tone: "bg-red-100 text-red-800" }
            : failed.length || flagged.length
              ? { label: "REVIEW", note: "No regulatory block, but the items below need an admin's attention before approval.", tone: "bg-amber-100 text-amber-900" }
              : { label: "PASS", note: "Every applicable rule passed. An admin can confirm and proceed.", tone: "bg-green-100 text-green-800" };
          const onlyEvidenceOpen = !hardBlocked && failed.length === 1 && failed[0].id === "R11" && flagged.length === 0;
          // Null means this product collects no income, so the income rules were skipped on purpose.
          const incomeSkipped = assessment.computed_d == null;
          const noIncome = !incomeSkipped && Number(assessment.computed_d) === 0;
          const money = (v: number | null) => (v == null ? "—" : formatNad(v));
          return (
            <div className="mt-4 space-y-4">
              <div className={`p-4 rounded-lg ${verdict.tone}`}>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="text-xs font-semibold uppercase tracking-wide opacity-80">Assessment result</span>
                  <span className="text-2xl font-bold">{verdict.label}</span>
                </div>
                <p className="text-sm mt-1">{verdict.note}</p>
                <p className="text-[12px] mt-1 opacity-80">
                  {failed.length} failed · {flagged.length} flagged · {passed.length} passed
                  {assessment.binding_constraint && ` · Main constraint: ${String(assessment.binding_constraint)}`}
                </p>
                {onlyEvidenceOpen && (
                  <p className="text-[12px] mt-2 font-semibold">
                    Only R11 is open: accept each uploaded document below, then click Re-run assessment. If all documents are accepted, this should become PASS.
                  </p>
                )}
              </div>
              {incomeSkipped && (
                <div className="p-3 rounded-lg bg-surface-container-low text-xs text-on-surface-variant">
                  This loan product does not collect income, so affordability rules (surplus, DSR, income and expenditure checks) were not applied. The result above covers the rules that do apply. Confirm the outcome after reviewing the documents.
                </div>
              )}
              {noIncome && (
                <div className="p-3 rounded-lg bg-amber-50 text-xs text-amber-800">
                  No income was available for this application, so surplus and DSR could not be calculated. Check the borrower's declared income and payslip.
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <Info label="Total income" value={money(assessment.computed_d)} />
                <Info label="Expenditure" value={money(assessment.computed_e)} />
                <Info label="Existing obligations" value={money(assessment.computed_o)} />
                <Info label="Proposed instalment" value={money(assessment.computed_i)} />
                <Info label="Surplus / DSR" value={`${money(assessment.computed_s)} / ${assessment.computed_dsr != null ? `${(Number(assessment.computed_dsr) * 100).toFixed(1)}%` : "—"}`} />
              </div>
              {([["Failed", failed, "text-error"], ["Flagged", flagged, "text-amber-700"], ["Passed", passed, "text-tertiary-container"]] as const).map(([title, rules, tone]) =>
                rules.length > 0 && (
                  <div key={title}>
                    <h3 className={`text-xs font-semibold uppercase tracking-wide mb-1 ${tone}`}>{title} ({rules.length})</h3>
                    <ul className="space-y-1">
                      {rules.map((r: any, i: number) => (
                        <li key={`${r.id}-${i}`} className="text-[12px] text-on-surface">
                          <span className="font-mono font-semibold">{r.id}</span>
                          {r.detail ? ` — ${r.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ),
              )}
            </div>
          );
        })()}
      </section>

      <section className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 p-5">
        <h2 className="text-sm font-semibold text-on-surface mb-3">Uploaded documents</h2>
        {documents.length === 0 ? (
          <p className="text-sm text-on-surface-variant">No documents uploaded yet.</p>
        ) : (
          <div className="space-y-2">
            {documents.map((doc) => (
              <div key={doc.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-surface-container-low">
                <div>
                  <div className="text-sm font-semibold">{DOC_LABELS[doc.doc_type] ?? doc.doc_type}</div>
                  <div className="text-[11px] text-on-surface-variant">
                    {doc.original_filename || doc.file_path} · {formatDate(doc.created_at)} · {doc.status.replaceAll("_", " ")}
                  </div>
                  {doc.review_notes && <div className="text-[12px] mt-1">{doc.review_notes}</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => viewFile(doc.file_path)} className="px-3 py-1.5 rounded bg-primary text-on-primary text-xs font-semibold">
                    View / download
                  </button>
                  {canReview && doc.status === "pending" && (
                    <>
                      <button type="button" onClick={() => markDoc(doc.id, "reviewed_accepted")} className="px-3 py-1.5 rounded border text-xs">Accept</button>
                      <button type="button" onClick={() => markDoc(doc.id, "rejected")} className="px-3 py-1.5 rounded border text-xs text-error">Request replacement</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <AgreementAdminSection app={app} role={role} onChanged={load} />

      {canRecordDecision && !["declined", "approved", "approved_with_changes", "disbursed", "performing", "settled"].includes(app.status) && (
        <>
        <section className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-on-surface">Approve application</h2>
          <p className="text-xs text-on-surface-variant">
            {!assessment
              ? "Run the automated assessment first."
              : (assessment.rules_failed ?? []).some((r: any) => r.type === "Regulatory")
                ? "A regulatory rule failed, so this application cannot be approved."
                : "Leave the fields blank to approve exactly what was requested. Change the amount or term to approve with changes."}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[11px] uppercase tracking-wide text-on-surface-variant">
              Approved amount (requested {formatNad(app.amount_requested)})
              <input type="number" min="0" value={approveAmount} onChange={(e) => setApproveAmount(e.target.value)} placeholder={String(app.amount_requested)} className="mt-1 w-full px-3 py-2 rounded-lg border text-sm normal-case" />
            </label>
            <label className="text-[11px] uppercase tracking-wide text-on-surface-variant">
              Approved term in months (requested {app.term_months})
              <input type="number" min="1" value={approveTerm} onChange={(e) => setApproveTerm(e.target.value)} placeholder={String(app.term_months)} className="mt-1 w-full px-3 py-2 rounded-lg border text-sm normal-case" />
            </label>
          </div>
          <textarea value={approveNotes} onChange={(e) => setApproveNotes(e.target.value)} rows={2} placeholder="Optional note for the record." className="w-full px-3 py-2 rounded-lg border text-sm" />
          <button
            type="button"
            disabled={saving || !assessment || (assessment.rules_failed ?? []).some((r: any) => r.type === "Regulatory")}
            onClick={approve}
            className="px-4 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold disabled:opacity-50"
          >
            {saving ? "Saving…" : "Approve application"}
          </button>
        </section>

        <section className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-on-surface">Record a decline</h2>
          <p className="text-xs text-on-surface-variant">
            The reason and notes below are shown to the borrower. AI assessment remains a separate step.
          </p>
          <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} className="w-full px-3 py-2 rounded-lg border text-sm bg-white">
            {DECLINE_REASONS.map((r) => (
              <option key={r.code} value={r.code}>{r.label}</option>
            ))}
          </select>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={4}
            placeholder="Explain the decision in plain language for the borrower."
            className="w-full px-3 py-2 rounded-lg border text-sm"
          />
          <button type="button" disabled={saving} onClick={decline} className="px-4 py-2 rounded-lg bg-error text-on-error text-sm font-semibold disabled:opacity-50">
            {saving ? "Saving…" : "Decline application"}
          </button>
        </section>
        </>
      )}

      {(decision?.outcome === "approved" || decision?.outcome === "approved_with_changes") && (
        <div className="p-4 rounded-xl bg-green-50 text-green-900">
          <div className="font-semibold">{decision.outcome === "approved" ? "Approved" : "Approved with changes"}</div>
          <p className="text-sm mt-1">
            {decision.amount_approved != null ? `${formatNad(decision.amount_approved)}` : ""}
            {decision.term_approved != null ? ` over ${decision.term_approved} month(s)` : ""}
          </p>
          {decision.notes && <p className="text-sm mt-1">{decision.notes}</p>}
          <p className="text-[11px] mt-2 opacity-80">Recorded {formatDate(decision.decided_at)}.</p>
        </div>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 p-4">
      <div className="text-[11px] uppercase tracking-wide text-on-surface-variant">{label}</div>
      <div className="text-sm font-medium mt-1">{value}</div>
    </div>
  );
}
