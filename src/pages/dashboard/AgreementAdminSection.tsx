import { useEffect, useRef, useState } from "react";
import { createClient } from "../../lib/supabase/client";
import AgreementDocument from "../../components/AgreementDocument";
import SignaturePad, { type SignaturePadHandle } from "../../components/SignaturePad";
import {
  signAgreementAsLender,
  createAgreement,
  getPayoutDetails,
  loadAgreementBundle,
  sendAgreementToBorrower,
  sendFunds,
  type AgreementBundle,
  type PayoutDetails,
} from "../../lib/supabase/agreements";
import { openDocument } from "../../lib/supabase/applications";
import { canDecide, canDisburse } from "../../lib/roles";
import { formatDate, formatNad } from "../../lib/format";
import type { StaffRole } from "../../types/database";

const AGREEMENT_STAGES = [
  "approved", "approved_with_changes", "agreement_generated", "agreement_accepted",
  "disbursed", "performing", "in_arrears", "settled",
];

export default function AgreementAdminSection({
  app,
  role,
  onChanged,
}: {
  app: any;
  role: StaffRole | null | undefined;
  onChanged: () => Promise<void> | void;
}) {
  const [bundle, setBundle] = useState<AgreementBundle | null>(null);
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [payout, setPayout] = useState<PayoutDetails | null>(null);
  const [loan, setLoan] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showFunds, setShowFunds] = useState(false);
  const [method, setMethod] = useState("EFT");
  const [reference, setReference] = useState("");
  const [roleSwitchReason, setRoleSwitchReason] = useState("");
  const padRef = useRef<SignaturePadHandle>(null);
  const [hasInk, setHasInk] = useState(false);

  const status: string = app.status;

  async function signForLender() {
    const blob = await padRef.current?.toBlob();
    if (!blob) {
      setError("Sign in the box first.");
      return;
    }
    await run(() => signAgreementAsLender(app.id, blob));
  }

  async function load() {
    const b = await loadAgreementBundle(app.id);
    setBundle(b);
    const path = b?.agreement.acceptance_file_path;
    if (path) {
      const url = await openDocument(path);
      setSignatureUrl(url.success ? url.data?.signedUrl ?? null : null);
    } else {
      setSignatureUrl(null);
    }
    if (status === "agreement_accepted") {
      setPayout(await getPayoutDetails(app.id));
    }
    if (["disbursed", "performing", "in_arrears", "settled"].includes(status)) {
      const supabase = createClient() as any;
      const { data } = await supabase.from("loans").select("*").eq("application_id", app.id).maybeSingle();
      setLoan(data);
    }
  }

  useEffect(() => {
    if (!AGREEMENT_STAGES.includes(status)) return;
    load().catch(console.error);
  }, [app.id, status]);

  if (!AGREEMENT_STAGES.includes(status)) return null;

  async function run(action: () => Promise<{ success: boolean; error?: string; message?: string }>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await action();
    setBusy(false);
    if (!result.success) {
      setError(result.error || "Something went wrong.");
      return false;
    }
    setNotice(result.message ?? null);
    await onChanged();
    await load();
    return true;
  }

  async function submitFunds() {
    const ok = await run(() =>
      sendFunds({ applicationId: app.id, method, reference, roleSwitchReason }),
    );
    if (ok) setShowFunds(false);
  }

  const canPrepare = role ? canDecide(role) : false;
  const canPay = role ? canDisburse(role) : false;

  return (
    <section className="bg-surface-container-lowest rounded-xl border border-outline-variant/30 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-on-surface">Loan agreement</h2>
          <p className="text-[12px] text-on-surface-variant mt-0.5">
            {status === "approved" || status === "approved_with_changes"
              ? !bundle ? "Approved. Generate the agreement to continue."
                : !bundle.lenderSignature ? "Generated. Sign it for TMU CashLoan CC, then send it to the borrower."
                : "Signed by the lender. Ready to send to the borrower."
              : status === "agreement_generated" ? "Sent to the borrower. Waiting for their signature."
              : status === "agreement_accepted" ? "Signed by the borrower. Ready to send funds."
              : "Funds have been sent."}
          </p>
        </div>

        {(status === "approved" || status === "approved_with_changes") && canPrepare && (
          <div className="flex gap-2">
            {!bundle && (
              <button type="button" disabled={busy} onClick={() => run(() => createAgreement(app.id))}
                className="px-4 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">
                {busy ? "Generating…" : "Generate agreement"}
              </button>
            )}
            {bundle && (
              <button type="button" disabled={busy || !bundle.lenderSignature} onClick={() => run(() => sendAgreementToBorrower(app.id))}
                title={bundle.lenderSignature ? undefined : "Sign the agreement first"}
                className="px-4 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">
                {busy ? "Sending…" : "Send to borrower"}
              </button>
            )}
          </div>
        )}

        {status === "agreement_accepted" && canPay && !showFunds && (
          <button type="button" onClick={() => setShowFunds(true)}
            className="px-4 py-2 rounded-lg bg-green-700 text-white text-sm font-semibold">
            Send funds
          </button>
        )}
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 text-xs text-red-700">{error}</div>}
      {notice && <div className="p-3 rounded-lg bg-green-50 text-xs text-green-800">{notice}</div>}

      {(status === "approved" || status === "approved_with_changes") && bundle && !bundle.lenderSignature && canPrepare && (
        <div className="p-4 rounded-xl bg-secondary-container/30 space-y-3">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-on-secondary-container">Sign for TMU CashLoan CC</h3>
          <p className="text-[12px] text-on-secondary-container">
            Review the agreement below, then sign in the box as the authorised signatory. You can send it to the borrower once it is signed.
          </p>
          <SignaturePad ref={padRef} onChange={setHasInk} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={() => padRef.current?.clear()} className="text-[12px] font-semibold text-primary hover:underline">
              Clear signature
            </button>
            <button type="button" disabled={busy || !hasInk} onClick={signForLender}
              className="px-4 py-2 rounded-lg bg-primary text-on-primary text-sm font-semibold disabled:opacity-50">
              {busy ? "Signing…" : "Sign agreement"}
            </button>
          </div>
        </div>
      )}

      {showFunds && bundle && (
        <div className="p-4 rounded-xl border border-green-700/40 bg-green-50 space-y-3">
          <h3 className="text-sm font-semibold text-green-900">Send {formatNad(bundle.agreement.principal)} to {bundle.applicantName}</h3>
          {payout ? (
            <div className="text-[12px] text-green-900 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
              <div><span className="opacity-70">Bank:</span> {payout.bankName}</div>
              <div><span className="opacity-70">Account holder:</span> {payout.accountName}</div>
              <div><span className="opacity-70">Branch:</span> {payout.branch ?? "—"}</div>
              <div><span className="opacity-70">Account number:</span> {payout.accountNumber ?? "Not available to your role"}</div>
            </div>
          ) : (
            <p className="text-[12px] text-amber-800">No bank details were found for this application.</p>
          )}
          <p className="text-[12px] text-green-900">
            This records the payout and starts the repayment schedule. Make the bank transfer, then enter the bank's payment reference below.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[11px] uppercase tracking-wide text-green-900">
              Method
              <select value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border text-sm bg-white normal-case">
                <option>EFT</option>
                <option>Cash</option>
                <option>Mobile money</option>
              </select>
            </label>
            <label className="text-[11px] uppercase tracking-wide text-green-900">
              Payment reference
              <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank reference" className="mt-1 w-full px-3 py-2 rounded-lg border text-sm bg-white normal-case" />
            </label>
            <label className="text-[11px] uppercase tracking-wide text-green-900 sm:col-span-2">
              Reason (only if you also approved this loan)
              <input value={roleSwitchReason} onChange={(e) => setRoleSwitchReason(e.target.value)} placeholder="e.g. Single-person operation, no second officer available" className="mt-1 w-full px-3 py-2 rounded-lg border text-sm bg-white normal-case" />
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={busy || !reference.trim()} onClick={submitFunds}
              className="px-4 py-2 rounded-lg bg-green-700 text-white text-sm font-semibold disabled:opacity-50">
              {busy ? "Recording…" : "Confirm funds sent"}
            </button>
            <button type="button" disabled={busy} onClick={() => setShowFunds(false)} className="px-4 py-2 rounded-lg border text-sm">Cancel</button>
          </div>
        </div>
      )}

      {loan && (
        <div className="p-3 rounded-lg bg-green-50 text-green-900 text-sm">
          {formatNad(loan.disbursed_amount)} sent by {loan.disbursement_method} on {formatDate(loan.disbursed_at)}. Reference: <span className="font-mono">{loan.disbursement_reference}</span>
        </div>
      )}

      {bundle && <AgreementDocument bundle={bundle} signatureUrl={signatureUrl} />}
    </section>
  );
}
