import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createClient } from "../../lib/supabase/client";
import StatusBadge from "../../components/StatusBadge";
import StageTracker from "./StageTracker";
import AgreementCard from "./AgreementCard";
import RepaymentScheduleCard from "./RepaymentScheduleCard";
import { tmuPortal } from "../../lib/tenants";
import { loanProductLabel } from "../../lib/loan-products";
import { formatDate, formatNad } from "../../lib/format";

const AGREEMENT_STATUSES = [
  "approved", "approved_with_changes", "agreement_generated", "agreement_accepted",
  "disbursed", "performing", "in_arrears", "settled",
];

interface Detail {
  schedules: any[];
  repayments: any[];
}

export default function BorrowerHistoryPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [apps, setApps] = useState<any[]>([]);
  const [decisions, setDecisions] = useState<Record<string, any>>({});
  const [loans, setLoans] = useState<Record<string, any>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, Detail>>({});

  useEffect(() => {
    async function load() {
      try {
        const supabase = createClient() as any;
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { navigate(tmuPortal.login); return; }

        const { data: profile } = await supabase.from("users").select("role, applicant_id").eq("id", session.user.id).maybeSingle();
        if (!profile || profile.role !== "borrower") { navigate(tmuPortal.login); return; }
        if (!profile.applicant_id) return;

        const { data: applications } = await supabase
          .from("applications").select("*").eq("applicant_id", profile.applicant_id)
          .order("created_at", { ascending: false });
        const list = applications || [];
        setApps(list);
        if (!list.length) return;

        const ids = list.map((a: any) => a.id);
        const [{ data: decisionRows }, { data: loanRows }] = await Promise.all([
          supabase.from("decisions").select("*").in("application_id", ids).order("decided_at", { ascending: false }),
          supabase.from("loans").select("*").in("application_id", ids),
        ]);
        // Newest decision per application (rows arrive newest first).
        const byApp: Record<string, any> = {};
        for (const d of decisionRows || []) if (!byApp[d.application_id]) byApp[d.application_id] = d;
        setDecisions(byApp);
        setLoans(Object.fromEntries((loanRows || []).map((l: any) => [l.application_id, l])));
      } catch (e) {
        console.error("Loan history load:", e);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [navigate]);

  async function toggle(app: any) {
    const next = openId === app.id ? null : app.id;
    setOpenId(next);
    const loan = loans[app.id];
    if (next && loan && !details[app.id]) {
      const supabase = createClient() as any;
      const [{ data: schedules }, { data: repayments }] = await Promise.all([
        supabase.from("schedules").select("*").eq("loan_id", loan.id).order("instalment_number", { ascending: true }),
        supabase.from("repayments").select("*").eq("loan_id", loan.id).order("paid_date", { ascending: false }),
      ]);
      setDetails((d) => ({ ...d, [app.id]: { schedules: schedules || [], repayments: repayments || [] } }));
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary" />
      </div>
    );
  }

  const funded = apps.filter((a) => loans[a.id]);
  const totalBorrowed = funded.reduce((sum, a) => sum + Number(loans[a.id].disbursed_amount ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-headline text-2xl font-bold text-primary tracking-tight">My loan history</h1>
          <p className="text-[12px] text-on-surface-variant mt-0.5">Every application you have made with TMU CashLoan CC.</p>
        </div>
        <div className="flex gap-2">
          <Link to={tmuPortal.home} className="px-4 py-2 rounded-lg border border-outline-variant text-[13px] font-semibold text-on-surface hover:bg-surface-container">
            Back to dashboard
          </Link>
          <Link to={tmuPortal.apply} className="px-4 py-2 rounded-lg bg-primary text-on-primary text-[13px] font-semibold shadow-sm">
            + New application
          </Link>
        </div>
      </div>

      {apps.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          {[
            ["Applications", String(apps.length)],
            ["Loans paid out", String(funded.length)],
            ["Total borrowed", formatNad(totalBorrowed)],
          ].map(([label, value]) => (
            <div key={label} className="bg-surface-container-lowest rounded-xl p-3 sm:p-4 shadow-sm">
              <div className="text-[10px] sm:text-[11px] uppercase tracking-wide text-on-surface-variant">{label}</div>
              <div className="font-mono font-bold text-base sm:text-xl text-on-surface mt-1">{value}</div>
            </div>
          ))}
        </div>
      )}

      {apps.length === 0 ? (
        <div className="bg-surface-container-lowest rounded-xl p-8 text-center shadow-sm">
          <p className="text-sm text-on-surface-variant">You have not made any applications yet.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {apps.map((app) => {
            const decision = decisions[app.id];
            const loan = loans[app.id];
            const open = openId === app.id;
            const detail = details[app.id];
            return (
              <div key={app.id} className="bg-surface-container-lowest rounded-xl shadow-sm overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggle(app)}
                  className="w-full text-left p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-container-low transition-colors"
                  aria-expanded={open}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[13px] font-bold text-primary">{app.reference_number}</span>
                      <StatusBadge status={app.status} />
                    </div>
                    <div className="text-[12px] text-on-surface-variant mt-1">
                      {loanProductLabel(app.loan_product, app.product_type)} · Applied {formatDate(app.created_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-5 sm:text-right">
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-on-surface-variant">
                        {decision?.amount_approved != null && decision.outcome !== "declined" ? "Approved" : "Requested"}
                      </div>
                      <div className="font-mono font-bold text-sm">
                        {formatNad(decision?.amount_approved != null && decision.outcome !== "declined" ? decision.amount_approved : app.amount_requested)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-on-surface-variant">Term</div>
                      <div className="font-mono font-bold text-sm">{decision?.term_approved ?? app.term_months} mo</div>
                    </div>
                    <span className="material-symbols-outlined text-on-surface-variant">{open ? "expand_less" : "expand_more"}</span>
                  </div>
                </button>

                {open && (
                  <div className="border-t border-outline-variant/30 p-4 sm:p-5 space-y-4 bg-background">
                    <StageTracker
                      status={app.status}
                      nextPayDate={app.next_pay_date}
                      amountRequested={Number(app.amount_requested)}
                      approvedAmount={decision?.amount_approved}
                      declineReasonCode={decision?.reason_code}
                      declineReasonNotes={decision?.notes}
                    />
                    {loan && (
                      <div className="p-3 rounded-lg bg-tertiary-fixed/20 text-[12px] text-tertiary-container">
                        {formatNad(loan.disbursed_amount)} was paid out on {formatDate(loan.disbursed_at)} by {loan.disbursement_method}. Reference: <span className="font-mono">{loan.disbursement_reference}</span>
                      </div>
                    )}
                    {loan && detail && (
                      <RepaymentScheduleCard loan={loan} schedules={detail.schedules} repayments={detail.repayments} />
                    )}
                    {AGREEMENT_STATUSES.includes(app.status) && (
                      <AgreementCard applicationId={app.id} status={app.status} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
