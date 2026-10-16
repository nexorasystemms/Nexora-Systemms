import { useRef } from "react";
import { tmuAssets, tmuContact } from "../lib/tenants";
import { nad } from "../lib/agreements";
import type { AgreementBundle } from "../lib/supabase/agreements";

/** Copies the page's styles into a new window so the agreement prints the same as it looks. */
function printElement(el: HTMLElement, title: string) {
  const win = window.open("", "_blank", "width=900,height=1000");
  if (!win) return;
  const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
    .map((node) => node.outerHTML)
    .join("\n");
  win.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><base href="${window.location.origin}/">${styles}` +
      `<style>body{background:#fff;margin:0;padding:24px}@media print{body{padding:0}}</style></head><body>${el.outerHTML}</body></html>`,
  );
  win.document.close();
  // Wait for the logo and signature to load before printing.
  win.onload = () => win.print();
}

export default function AgreementDocument({
  bundle,
  signatureUrl,
}: {
  bundle: AgreementBundle;
  signatureUrl?: string | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { agreement, text, applicantName, templateName } = bundle;
  const schedule: { instalment_number: number; due_date: string; amount_due: number }[] = Array.isArray(
    agreement.instalment_schedule,
  )
    ? agreement.instalment_schedule
    : [];
  const signedAt = agreement.acceptance_timestamp ? new Date(agreement.acceptance_timestamp) : null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-end gap-2 mb-2">
        <span className="text-[11px] text-on-surface-variant">In the print window, choose "Save as PDF" to download a copy.</span>
        <button
          type="button"
          onClick={() => ref.current && printElement(ref.current, `Loan agreement ${agreement.reference_number}`)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-primary text-primary text-xs font-semibold hover:bg-primary hover:text-on-primary transition"
        >
          <span className="material-symbols-outlined text-[16px]">print</span>
          Print / Download PDF
        </button>
      </div>

      <div ref={ref} className="bg-white text-slate-900 rounded-xl border border-outline-variant/40 p-6 sm:p-8">
        <div className="flex items-center justify-between gap-4 pb-4 border-b-2 border-slate-900">
          <img src={tmuAssets.logo} alt="TMU CashLoan CC" style={{ height: 56, width: "auto" }} />
          <div className="text-right text-[11px] leading-tight text-slate-600">
            <div className="font-semibold text-slate-900">TMU CashLoan CC</div>
            <div>{tmuContact.address}</div>
            <div>{tmuContact.phone} · {tmuContact.email}</div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold">{templateName}</h2>
          <span className="font-mono text-xs text-slate-600">Ref {agreement.reference_number}</span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 text-center">
          {[
            ["Principal", agreement.principal],
            ["Finance charge", agreement.finance_charge],
            ["Total repayable", agreement.total_repayable],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg bg-slate-100 p-3">
              <div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
              <div className="font-mono font-bold text-sm sm:text-base">{nad(value as number)}</div>
            </div>
          ))}
        </div>

        <div className="mt-5 whitespace-pre-wrap text-[13px] leading-relaxed">{text}</div>

        {schedule.length > 0 && (
          <table className="mt-5 w-full text-[12px] border-collapse">
            <thead>
              <tr className="bg-slate-100 text-left">
                <th className="p-2 font-semibold">Instalment</th>
                <th className="p-2 font-semibold">Due date</th>
                <th className="p-2 font-semibold text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((s) => (
                <tr key={s.instalment_number} className="border-b border-slate-200">
                  <td className="p-2">{s.instalment_number}</td>
                  <td className="p-2">{s.due_date}</td>
                  <td className="p-2 text-right font-mono">{nad(s.amount_due)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-6 text-[12px]">
          <div>
            <div className="h-16 border-b border-slate-400 flex items-end">
              {bundle.lenderSignature?.url ? (
                <img src={bundle.lenderSignature.url} alt="Lender signature" style={{ maxHeight: 60, maxWidth: "100%" }} />
              ) : (
                <span className="pb-1 text-slate-400 italic">Not yet signed</span>
              )}
            </div>
            <div className="mt-1 font-semibold">For the Lender, TMU CashLoan CC</div>
            <div className="text-slate-500">
              {bundle.lenderSignature
                ? `Signed digitally on ${new Date(bundle.lenderSignature.signedAt).toLocaleString()}`
                : "Windhoek, Namibia"}
            </div>
          </div>
          <div>
            <div className="h-16 border-b border-slate-400 flex items-end">
              {signatureUrl ? (
                <img src={signatureUrl} alt={`Signature of ${applicantName}`} style={{ maxHeight: 60, maxWidth: "100%" }} />
              ) : (
                <span className="pb-1 text-slate-400 italic">Not yet signed</span>
              )}
            </div>
            <div className="mt-1 font-semibold">{applicantName}, Borrower</div>
            <div className="text-slate-500">
              {signedAt ? `Signed digitally on ${signedAt.toLocaleString()}` : "Awaiting signature"}
            </div>
          </div>
        </div>

        {agreement.pdf_sha256_hash && (
          <div className="mt-6 pt-3 border-t border-slate-200 font-mono text-[10px] text-slate-400 break-all">
            Document fingerprint (SHA-256): {agreement.pdf_sha256_hash}
          </div>
        )}
      </div>
    </div>
  );
}
