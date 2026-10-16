import { createClient } from './client'
import { updateApplicationStatus, type ApiResponse } from './applications'
import { agreementTemplateValues, buildAgreementTerms, renderTemplate, sha256Text } from '../agreements'
import { notifyEvent } from '../nexora'

function supabase() {
  return createClient() as any
}

export interface LenderSignature {
  url: string | null
  signedAt: string
}

export interface AgreementBundle {
  agreement: any
  templateName: string
  text: string
  applicantName: string
  /** The lender's signature, added by staff before the agreement is sent. */
  lenderSignature: LenderSignature | null
}

const LENDER_SIGNATURE_PREFIX = 'lender_signature_'

/** The most recent lender signature stored for this application, if any. */
export async function getLenderSignature(tenantId: string, applicationId: string): Promise<LenderSignature | null> {
  const folder = `${tenantId}/${applicationId}`
  const { data: files } = await supabase().storage.from('documents').list(folder, { search: LENDER_SIGNATURE_PREFIX, limit: 20 })
  const latest = (files ?? [])
    .filter((f: any) => f.name.startsWith(LENDER_SIGNATURE_PREFIX))
    .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))[0]
  if (!latest) return null
  const { data: signed } = await supabase().storage.from('documents').createSignedUrl(`${folder}/${latest.name}`, 3600)
  return { url: signed?.signedUrl ?? null, signedAt: latest.created_at }
}

/** Staff: the lender signs the agreement before it goes to the borrower. */
export async function signAgreementAsLender(applicationId: string, signature: Blob): Promise<ApiResponse> {
  const { data: { user } } = await supabase().auth.getUser()
  if (!user) return { success: false, error: 'Sign in first' }

  const { data: app } = await supabase().from('applications').select('tenant_id, status').eq('id', applicationId).maybeSingle()
  if (!app) return { success: false, error: 'Application not found' }
  if (!['approved', 'approved_with_changes'].includes(app.status)) {
    return { success: false, error: 'The lender can only sign before the agreement is sent.' }
  }
  const { data: agreement } = await supabase().from('agreements').select('id').eq('application_id', applicationId).limit(1).maybeSingle()
  if (!agreement) return { success: false, error: 'Generate the agreement first.' }

  const path = `${app.tenant_id}/${applicationId}/${LENDER_SIGNATURE_PREFIX}${Date.now()}.png`
  const { error } = await supabase().storage.from('documents').upload(path, signature, { contentType: 'image/png', upsert: false })
  if (error) return { success: false, error: error.message }
  return { success: true, message: 'Signed for TMU CashLoan CC.' }
}

/** Everything needed to show an agreement: the row, its template filled in, and the borrower's name. */
export async function loadAgreementBundle(applicationId: string): Promise<AgreementBundle | null> {
  const { data: agreement } = await supabase()
    .from('agreements').select('*').eq('application_id', applicationId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!agreement) return null

  const [{ data: template }, { data: app }] = await Promise.all([
    supabase().from('agreement_templates').select('name, content').eq('id', agreement.template_id).maybeSingle(),
    supabase().from('applications').select('applicant_id').eq('id', applicationId).maybeSingle(),
  ])
  const { data: applicant } = app?.applicant_id
    ? await supabase().from('applicants').select('full_name').eq('id', app.applicant_id).maybeSingle()
    : { data: null }

  const schedule = Array.isArray(agreement.instalment_schedule) ? agreement.instalment_schedule : []
  const applicantName = applicant?.full_name ?? 'Borrower'
  const text = renderTemplate(
    template?.content ?? '',
    agreementTemplateValues({
      applicantName,
      principal: agreement.principal,
      financeCharge: agreement.finance_charge,
      totalRepayable: agreement.total_repayable,
      firstDueDate: schedule[0]?.due_date ?? null,
    }),
  )
  const lenderSignature = await getLenderSignature(agreement.tenant_id, applicationId)
  return { agreement, templateName: template?.name ?? 'Loan Agreement', text, applicantName, lenderSignature }
}

async function latestApprovedDecision(applicationId: string) {
  const { data } = await supabase()
    .from('decisions').select('*').eq('application_id', applicationId)
    .in('outcome', ['approved', 'approved_with_changes'])
    .order('decided_at', { ascending: false }).limit(1).maybeSingle()
  return data
}

/** Admin: build the agreement from the active template and the approved terms. Safe to call twice. */
export async function createAgreement(applicationId: string): Promise<ApiResponse> {
  const { data: { user } } = await supabase().auth.getUser()
  if (!user) return { success: false, error: 'Sign in first' }

  const { data: existing } = await supabase().from('agreements').select('id').eq('application_id', applicationId).limit(1).maybeSingle()
  if (existing) return { success: true, message: 'An agreement already exists for this application.' }

  const { data: app } = await supabase().from('applications').select('*').eq('id', applicationId).maybeSingle()
  if (!app) return { success: false, error: 'Application not found' }
  if (!['approved', 'approved_with_changes'].includes(app.status)) {
    return { success: false, error: 'Approve the application before generating an agreement.' }
  }

  const decision = await latestApprovedDecision(applicationId)
  if (!decision) return { success: false, error: 'No approval decision was found for this application.' }

  const { data: template } = await supabase()
    .from('agreement_templates').select('*').eq('tenant_id', app.tenant_id).eq('status', 'active')
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!template) return { success: false, error: 'No active agreement template. Activate one before generating agreements.' }
  if (!template.attorney_reviewed) {
    return { success: false, error: 'The active agreement template has not been attorney reviewed yet.' }
  }

  const { data: applicant } = await supabase().from('applicants').select('full_name').eq('id', app.applicant_id).maybeSingle()
  const terms = buildAgreementTerms({
    principal: Number(decision.amount_approved ?? app.amount_requested),
    termMonths: Number(decision.term_approved ?? app.term_months),
    firstDueDate: app.next_pay_date,
  })
  const text = renderTemplate(
    template.content,
    agreementTemplateValues({
      applicantName: applicant?.full_name ?? 'Borrower',
      principal: terms.principal,
      financeCharge: terms.financeCharge,
      totalRepayable: terms.totalRepayable,
      firstDueDate: terms.schedule[0]?.due_date ?? null,
    }),
  )

  const { error } = await supabase().from('agreements').insert({
    tenant_id: app.tenant_id,
    application_id: applicationId,
    decision_id: decision.id,
    template_id: template.id,
    reference_number: `AGR-${app.reference_number}`,
    principal: terms.principal,
    finance_charge: terms.financeCharge,
    total_repayable: terms.totalRepayable,
    instalment_schedule: terms.schedule,
    pdf_sha256_hash: await sha256Text(text),
    generated_by: user.id,
  })
  if (error) return { success: false, error: error.message }
  return { success: true, message: 'Agreement generated.' }
}

/** Admin: release the agreement to the borrower. They see it, and can sign it, from this point. */
export async function sendAgreementToBorrower(applicationId: string): Promise<ApiResponse> {
  const { data: { user } } = await supabase().auth.getUser()
  if (!user) return { success: false, error: 'Sign in first' }
  const { data: agreement } = await supabase().from('agreements').select('id, tenant_id').eq('application_id', applicationId).limit(1).maybeSingle()
  if (!agreement) return { success: false, error: 'Generate the agreement first.' }
  if (!(await getLenderSignature(agreement.tenant_id, applicationId))) {
    return { success: false, error: 'Sign the agreement for TMU CashLoan CC before sending it.' }
  }

  const result = await updateApplicationStatus(applicationId, 'agreement_generated', user.id)
  if (!result.success) return { success: false, error: result.message || result.error || 'Could not send the agreement.' }
  void notifyEvent(applicationId, 'agreement_sent')
  return { success: true, message: 'Agreement sent to the borrower.' }
}

/** Borrower: store the drawn signature, mark the agreement accepted and move the application on. */
export async function signAgreement(applicationId: string, agreementId: string, signature: Blob): Promise<ApiResponse> {
  const { data: { user } } = await supabase().auth.getUser()
  if (!user) return { success: false, error: 'Sign in to sign the agreement' }

  const { data: agreement } = await supabase().from('agreements').select('*').eq('id', agreementId).maybeSingle()
  if (!agreement) return { success: false, error: 'Agreement not found' }
  if (agreement.acceptance_timestamp) return { success: false, error: 'This agreement has already been signed.' }

  const path = `${agreement.tenant_id}/${applicationId}/signature_${Date.now()}.png`
  const { error: uploadError } = await supabase().storage
    .from('documents').upload(path, signature, { contentType: 'image/png', upsert: false })
  if (uploadError) return { success: false, error: uploadError.message }

  const { data: updated, error: updateError } = await supabase()
    .from('agreements')
    .update({
      acceptance_method: 'device_signature',
      acceptance_file_path: path,
      acceptance_timestamp: new Date().toISOString(),
      acceptance_document_hash: agreement.pdf_sha256_hash,
    })
    .eq('id', agreementId)
    .select('id')
  if (updateError || !updated?.length) {
    await supabase().storage.from('documents').remove([path])
    return { success: false, error: updateError?.message || 'Could not record the signature.' }
  }

  const result = await updateApplicationStatus(applicationId, 'agreement_accepted', user.id)
  if (!result.success) {
    // Undo, so the borrower can try again instead of being stuck half-signed.
    await supabase().from('agreements').update({
      acceptance_method: null, acceptance_file_path: null, acceptance_timestamp: null, acceptance_document_hash: null,
    }).eq('id', agreementId)
    await supabase().storage.from('documents').remove([path])
    return { success: false, error: result.message || result.error || 'Could not complete signing.' }
  }
  void notifyEvent(applicationId, 'agreement_signed')
  return { success: true, message: 'Agreement signed.' }
}

export interface PayoutDetails {
  bankName: string
  accountName: string
  branch: string | null
  accountNumber: string | null
}

/** Admin: where the money goes. The account number is revealed from its token when permitted. */
export async function getPayoutDetails(applicationId: string): Promise<PayoutDetails | null> {
  const { data: bank } = await supabase().from('bank_details').select('*').eq('application_id', applicationId).maybeSingle()
  if (!bank) return null
  let accountNumber: string | null = null
  try {
    const { data } = await supabase().rpc('reveal_secure_value', { p_token: bank.account_number_token })
    accountNumber = data ? String(data) : null
  } catch {
    accountNumber = null
  }
  return { bankName: bank.bank_name, accountName: bank.account_name, branch: bank.branch ?? null, accountNumber }
}

/**
 * Admin: record that the funds were sent. This does not move money itself; the transfer happens
 * at the bank and the reference is recorded here, together with the repayment schedule.
 */
export async function sendFunds(input: {
  applicationId: string
  method: string
  reference: string
  roleSwitchReason?: string
}): Promise<ApiResponse> {
  const { data: { user } } = await supabase().auth.getUser()
  if (!user) return { success: false, error: 'Sign in first' }
  if (!input.reference.trim()) return { success: false, error: 'Enter the payment reference from the bank.' }

  const { data: app } = await supabase().from('applications').select('*').eq('id', input.applicationId).maybeSingle()
  if (!app) return { success: false, error: 'Application not found' }
  if (app.status !== 'agreement_accepted') {
    return { success: false, error: 'Funds can only be sent after the borrower has signed the agreement.' }
  }

  const { data: agreement } = await supabase().from('agreements').select('*').eq('application_id', input.applicationId).limit(1).maybeSingle()
  if (!agreement?.acceptance_timestamp) return { success: false, error: 'The agreement has not been signed.' }

  // The application is still "agreement_accepted", so a loan row can only be left over from an earlier
  // attempt that stopped before the status changed. Finish that attempt instead of refusing.
  const { data: existingLoan } = await supabase().from('loans').select('id').eq('application_id', input.applicationId).maybeSingle()

  const decision = await latestApprovedDecision(input.applicationId)
  if (!decision) return { success: false, error: 'No approval decision was found.' }

  // The same person may approve and send funds. The loan record notes it for the audit trail.
  const sameUser = decision.decided_by === user.id

  let loanId: string | undefined = existingLoan?.id
  const createdHere = !loanId
  if (!loanId) {
    const { data: loan, error: loanError } = await supabase().from('loans').insert({
      tenant_id: app.tenant_id,
      application_id: input.applicationId,
      agreement_id: agreement.id,
      decided_by: decision.decided_by,
      status: 'disbursed',
      disbursed_amount: agreement.principal,
      disbursement_method: input.method,
      disbursement_reference: input.reference.trim(),
      disbursed_by: user.id,
      role_switch_acknowledged: sameUser,
      role_switch_reason: sameUser ? input.roleSwitchReason?.trim() || null : null,
    }).select('id').single()
    if (loanError || !loan) return { success: false, error: loanError?.message || 'Could not record the loan.' }
    loanId = loan.id as string
  }

  // Undo only what this call created, so a leftover loan from an earlier attempt is never deleted here.
  async function undo() {
    if (!createdHere) return
    await supabase().from('schedules').delete().eq('loan_id', loanId)
    await supabase().from('loans').delete().eq('id', loanId)
  }

  const { count: scheduleCount } = await supabase().from('schedules').select('id', { count: 'exact', head: true }).eq('loan_id', loanId)
  if (!scheduleCount) {
    const schedule: any[] = Array.isArray(agreement.instalment_schedule) ? agreement.instalment_schedule : []
    const { error: scheduleError } = await supabase().from('schedules').insert(
      schedule.map((s) => ({
        tenant_id: app.tenant_id,
        loan_id: loanId,
        instalment_number: s.instalment_number,
        due_date: s.due_date,
        amount_due: s.amount_due,
        status: 'due',
      })),
    )
    if (scheduleError) {
      await undo()
      return { success: false, error: scheduleError.message }
    }
  }

  const result = await updateApplicationStatus(input.applicationId, 'disbursed', user.id)
  if (!result.success) {
    await undo()
    return { success: false, error: result.message || result.error || 'Could not mark the application as disbursed.' }
  }
  void notifyEvent(input.applicationId, 'funds_sent')
  return { success: true, message: 'Funds recorded as sent.' }
}
