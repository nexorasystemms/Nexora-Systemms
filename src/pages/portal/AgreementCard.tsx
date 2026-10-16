import { useEffect, useRef, useState } from "react";
import type { ApplicationStatus } from "../../types/database";
import AgreementDocument from "../../components/AgreementDocument";
import SignaturePad, { type SignaturePadHandle } from "../../components/SignaturePad";
import { loadAgreementBundle, signAgreement, type AgreementBundle } from "../../lib/supabase/agreements";
import { openDocument } from "../../lib/supabase/applications";

// The borrower only sees the agreement once staff have sent it.
const SENT_STATUSES: ApplicationStatus[] = [
  "agreement_generated", "agreement_accepted", "disbursed", "performing", "in_arrears", "settled", "handed_over",
];

export default function AgreementCard({ applicationId, status }: { applicationId: string; status: ApplicationStatus }) {
  const padRef = useRef<SignaturePadHandle>(null);
  const [bundle, setBundle] = useState<AgreementBundle | null>(null);
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasInk, setHasInk] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sent = SENT_STATUSES.includes(status);

  async function load() {
    const b = await loadAgreementBundle(applicationId);
    setBundle(b);
    const path = b?.agreement.acceptance_file_path;
    if (path) {
      const url = await openDocument(path);
      setSignatureUrl(url.success ? url.data?.signedUrl ?? null : null);
    } else {
      setSignatureUrl(null);
    }
  }

  useEffect(() => {
    if (!sent) {
      setLoading(false);
      return;
    }
    load().catch(console.error).finally(() => setLoading(false));
  }, [applicationId, sent]);

  if (!sent) {
    return (
      <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm text-center">
        <h3 className="text-base font-bold text-on-surface mb-1">Loan Agreement</h3>
        <p className="text-[12px] text-on-surface-variant">
          {status === "approved" || status === "approved_with_changes"
            ? "Your loan is approved. We are preparing your agreement and will send it here for you to sign."
            : "Your loan agreement will appear here once your application is approved."}
        </p>
      </div>
    );
  }

  if (loading) {
    return <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm text-sm text-on-surface-variant">Loading your agreement…</div>;
  }

  if (!bundle) {
    return (
      <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-sm text-sm text-on-surface-variant">
        We could not load your agreement. Please refresh, or contact us if this continues.
      </div>
    );
  }

  const signed = Boolean(bundle.agreement.acceptance_timestamp);
  const canSign = status === "agreement_generated" && !signed;

  async function handleSign() {
    setError(null);
    if (!agreed) {
      setError("Please confirm that you have read and agree to the agreement.");
      return;
    }
    const blob = await padRef.current?.toBlob();
    if (!blob) {
      setError("Please sign in the box first.");
      return;
    }
    setSaving(true);
    const result = await signAgreement(applicationId, bundle!.agreement.id, blob);
    setSaving(false);
    if (!result.success) {
      setError(result.error || "Could not send your signature. Please try again.");
      return;
    }
    await load();
  }

  return (
    <div className="bg-surface-container-lowest rounded-xl p-4 sm:p-space-lg shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h3 className="text-lg font-bold text-on-surface">Your loan agreement</h3>
        {signed ? (
          <span className="text-[12px] px-3 py-1 rounded-full font-semibold bg-tertiary-fixed/40 text-tertiary-container">Signed</span>
        ) : (
          <span className="text-[12px] px-3 py-1 rounded-full font-semibold bg-secondary-container text-on-secondary-container">Awaiting your signature</span>
        )}
      </div>

      <AgreementDocument bundle={bundle} signatureUrl={signatureUrl} />

      {canSign && (
        <div className="p-4 rounded-xl bg-secondary-container/30 space-y-3">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-on-secondary-container">Sign your agreement</h4>
          <p className="text-[12px] text-on-secondary-container leading-relaxed">
            Read the agreement above, then sign in the box with your finger or mouse. Your signature is sent straight back to TMU CashLoan CC.
          </p>
          {error && <div className="p-2 bg-error-container rounded-lg text-[12px] text-on-error-container">{error}</div>}
          <SignaturePad ref={padRef} onChange={setHasInk} />
          <div className="flex justify-end">
            <button type="button" onClick={() => padRef.current?.clear()} className="text-[12px] font-semibold text-primary hover:underline">
              Clear signature
            </button>
          </div>
          <label className="flex items-start gap-2.5 text-[12px] text-on-surface cursor-pointer">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 accent-primary" />
            <span>I have read this loan agreement, I understand the amounts and repayment dates, and I agree to be bound by it.</span>
          </label>
          <button
            type="button"
            onClick={handleSign}
            disabled={saving || !agreed || !hasInk}
            className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-primary text-on-primary font-semibold text-[13px] disabled:opacity-50 shadow-sm"
          >
            {saving ? "Sending…" : "Sign and send back"}
          </button>
        </div>
      )}

      {signed && status === "agreement_accepted" && (
        <div className="p-3 rounded-xl bg-tertiary-fixed/20 text-[12px] text-tertiary-container">
          Thank you. Your signed agreement has been sent to TMU CashLoan CC. We will send your funds shortly.
        </div>
      )}
    </div>
  );
}
