-- 0025_security_hardening.sql
-- Closes access gaps found in review. Safe to run more than once. Runs as a single transaction:
-- if any statement fails, nothing is changed.
--
-- What this fixes
--   1. Borrowers could read and edit other people's data, because many "Staff manage ..." policies checked
--      only the tenant, not the role.
--   2. Any signed-in user could list and download every document in storage.
--   3. Any signed-in user could unmask any encrypted value (bank account numbers) with reveal_secure_value.
--   4. Any user could make themselves an admin (update_user_role) or change any application's status.
--   5. A borrower could edit the amounts on their own agreement before signing it.
--
-- Staff behaviour is unchanged: "staff" means any user of the tenant whose role is not 'borrower'.

begin;

-- ---------------------------------------------------------------------------------------------
-- 0. Helper: is the caller staff of this tenant (or a super admin)?
-- ---------------------------------------------------------------------------------------------
create or replace function public.is_tenant_staff(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select u.role::text <> 'borrower' and u.tenant_id = p_tenant from public.users u where u.id = auth.uid()),
    false
  ) or public.is_super_admin();
$$;

revoke all on function public.is_tenant_staff(uuid) from public, anon;
grant execute on function public.is_tenant_staff(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 1. Replace the tenant-only "Staff manage ..." policies with real staff-only ones
-- ---------------------------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('employment',          'Staff manage employment'),
      ('credit_history',      'Staff manage credit_history'),
      ('income_expenditure',  'Staff manage income_expenditure'),
      ('assessments',         'Staff manage assessments'),
      ('decisions',           'Staff manage decisions'),
      ('agreement_templates', 'Staff manage agreement_templates'),
      ('loans',               'Staff manage loans'),
      ('schedules',           'Staff manage schedules'),
      ('repayments',          'Staff manage repayments'),
      ('arrears_events',      'Staff manage arrears'),
      ('bureau_lookups',      'Staff manage bureau_lookups'),
      ('consents',            'Staff manage consents'),
      ('agreements',          'Manage agreements')
    ) as t(tbl, old_name)
  loop
    execute format('drop policy if exists %I on public.%I', r.old_name, r.tbl);
    execute format('drop policy if exists %I on public.%I', 'Staff only: manage ' || r.tbl, r.tbl);
    execute format(
      'create policy %I on public.%I for all using (public.is_tenant_staff(tenant_id)) with check (public.is_tenant_staff(tenant_id))',
      'Staff only: manage ' || r.tbl, r.tbl
    );
  end loop;
end $$;

-- Bank details: staff may write, but only approver / finance / admin may read (the "View bank_details" policy).
drop policy if exists "Staff manage bank_details" on public.bank_details;
drop policy if exists "Staff only: insert bank_details" on public.bank_details;
drop policy if exists "Staff only: update bank_details" on public.bank_details;
drop policy if exists "Staff only: delete bank_details" on public.bank_details;
create policy "Staff only: insert bank_details" on public.bank_details
  for insert with check (public.is_tenant_staff(tenant_id));
create policy "Staff only: update bank_details" on public.bank_details
  for update using (public.is_tenant_staff(tenant_id)) with check (public.is_tenant_staff(tenant_id));
create policy "Staff only: delete bank_details" on public.bank_details
  for delete using (public.is_tenant_staff(tenant_id));

-- Documents: only staff change a document's review status.
drop policy if exists "Staff update documents" on public.documents;
drop policy if exists "Staff only: update documents" on public.documents;
create policy "Staff only: update documents" on public.documents
  for update using (public.is_tenant_staff(tenant_id)) with check (public.is_tenant_staff(tenant_id));

-- Applicants: staff create them (borrowers get theirs from the sign-up trigger); a borrower may update only their own.
drop policy if exists "Staff can insert applicants" on public.applicants;
drop policy if exists "Staff can update applicants" on public.applicants;
drop policy if exists "Staff only: insert applicants" on public.applicants;
drop policy if exists "Staff or owner: update applicants" on public.applicants;
create policy "Staff only: insert applicants" on public.applicants
  for insert with check (public.is_tenant_staff(tenant_id));
create policy "Staff or owner: update applicants" on public.applicants
  for update using (public.is_tenant_staff(tenant_id) or id = public.current_applicant_id())
  with check (public.is_tenant_staff(tenant_id) or id = public.current_applicant_id());

-- Borrowers still see the arrears notice on their own loan (this used to work only through the broad policy).
drop policy if exists "View arrears" on public.arrears_events;
create policy "View arrears" on public.arrears_events
  for select using (
    public.is_tenant_staff(tenant_id)
    or loan_id in (
      select l.id from public.loans l
      join public.applications a on a.id = l.application_id
      where a.applicant_id = public.current_applicant_id()
    )
  );

-- Audit log: entries must carry the caller's own id (previously anyone could write anything).
drop policy if exists "System can insert audit log" on public.audit_log;
drop policy if exists "Signed-in users add their own audit entries" on public.audit_log;
create policy "Signed-in users add their own audit entries" on public.audit_log
  for insert with check (auth.uid() is not null and actor_id = auth.uid());

-- ---------------------------------------------------------------------------------------------
-- 2. Storage: documents live under <tenant id>/<application id>/...  Limit access to that path.
-- ---------------------------------------------------------------------------------------------
drop policy if exists "Authenticated users can read documents with signed URLs" on storage.objects;
drop policy if exists "Authenticated users can upload documents" on storage.objects;
drop policy if exists "Read own or tenant documents" on storage.objects;
drop policy if exists "Upload own or tenant documents" on storage.objects;

create policy "Read own or tenant documents" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (
      public.is_super_admin()
      or ((storage.foldername(name))[1] = public.current_tenant_id()::text and public.current_user_role() <> 'borrower')
      or (storage.foldername(name))[2] in (
        select id::text from public.applications where applicant_id = public.current_applicant_id()
      )
    )
  );

create policy "Upload own or tenant documents" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (
      public.is_super_admin()
      or ((storage.foldername(name))[1] = public.current_tenant_id()::text and public.current_user_role() <> 'borrower')
      or (storage.foldername(name))[2] in (
        select id::text from public.applications where applicant_id = public.current_applicant_id()
      )
    )
  );

-- ---------------------------------------------------------------------------------------------
-- 3. Unmasking encrypted values: staff who may see bank details only, inside their own tenant.
--    Returns null for anyone else. Every successful unmask is still written to the audit log.
-- ---------------------------------------------------------------------------------------------
create or replace function public.reveal_secure_value(p_token text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret_key text;
  v_record record;
  v_decrypted text;
  v_role text;
  v_tenant uuid;
  v_platform text;
begin
  if p_token is null or trim(p_token) = '' or auth.uid() is null then
    return null;
  end if;

  select role::text, tenant_id, platform_role::text into v_role, v_tenant, v_platform
  from public.users where id = auth.uid();
  if v_role is null then
    return null;
  end if;

  select secret_key into v_secret_key from public.encryption_keys where key_name = 'primary' limit 1;
  select * into v_record from public.secure_tokens where token = p_token;
  if not found then
    return null;
  end if;

  if not (
    v_role = 'super_admin' or v_platform = 'super_admin'
    or (v_role in ('approver', 'finance', 'admin') and v_record.tenant_id = v_tenant)
  ) then
    return null;
  end if;

  v_decrypted := pgp_sym_decrypt(v_record.encrypted_value, v_secret_key);

  insert into public.audit_log (
    tenant_id, actor_type, actor_id, action, entity_type, entity_id, record_hash
  ) values (
    v_record.tenant_id,
    'human',
    auth.uid(),
    'unmask_t3_token',
    'secure_token',
    p_token,
    encode(sha256((coalesce(auth.uid()::text, 'anon') || p_token || now()::text)::bytea), 'hex')
  );

  return v_decrypted;
end;
$$;

revoke all on function public.reveal_secure_value(text) from public, anon;
grant execute on function public.reveal_secure_value(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Application status: staff of the tenant may set any status (the status-transition trigger still applies);
--    a borrower may only submit their own draft application.
-- ---------------------------------------------------------------------------------------------
-- Same signature as the version running in your database (status is plain text, not an enum).
create or replace function public.update_application_status(
  p_application_id uuid,
  p_status text,
  p_updated_by uuid
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_tenant uuid;
  v_platform text;
  v_my_applicant uuid;
  v_app record;
  v_super boolean;
begin
  select role::text, tenant_id, platform_role::text, applicant_id
    into v_role, v_tenant, v_platform, v_my_applicant
  from public.users where id = v_uid;

  if v_uid is null or v_role is null then
    return json_build_object('success', false, 'error', 'Not authorised', 'message', 'Not authorised');
  end if;

  if p_status not in (
    'draft', 'submitted', 'under_review', 'awaiting_documents', 'assessed',
    'approved', 'approved_with_changes', 'declined', 'withdrawn',
    'agreement_generated', 'agreement_accepted', 'disbursed', 'performing',
    'in_arrears', 'settled', 'handed_over'
  ) then
    return json_build_object('success', false, 'error', 'Invalid application status', 'message', 'Invalid application status');
  end if;

  select id, tenant_id, applicant_id, status::text as status into v_app
  from public.applications where id = p_application_id;
  if not found then
    return json_build_object('success', false, 'error', 'Application not found', 'message', 'Application not found');
  end if;

  v_super := (v_role = 'super_admin' or v_platform = 'super_admin');

  if v_role = 'borrower' then
    if v_app.applicant_id is distinct from v_my_applicant then
      return json_build_object('success', false, 'error', 'Not authorised', 'message', 'Not authorised');
    end if;
    if not (v_app.status = p_status or (v_app.status = 'draft' and p_status = 'submitted')) then
      return json_build_object(
        'success', false,
        'error', 'Borrowers can only submit their own draft application.',
        'message', 'Borrowers can only submit their own draft application.'
      );
    end if;
  elsif not v_super and v_app.tenant_id is distinct from v_tenant then
    return json_build_object('success', false, 'error', 'Not authorised', 'message', 'Not authorised');
  end if;

  update public.applications
  set status = p_status, updated_at = now()
  where id = p_application_id;

  return json_build_object('success', true, 'message', 'Application status updated successfully');
exception
  when others then
    return json_build_object(
      'success', false,
      'error', 'Failed to update application status: ' || sqlerrm,
      'message', 'Failed to update application status: ' || sqlerrm
    );
end;
$$;

revoke all on function public.update_application_status(uuid, text, uuid) from public, anon;
grant execute on function public.update_application_status(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Signing: the borrower no longer writes to the agreements table. This function records the signature
--    and moves the application on in one step, and it also records the signer's IP address.
-- ---------------------------------------------------------------------------------------------
create or replace function public.accept_agreement(
  p_application_id uuid,
  p_agreement_id uuid,
  p_signature_path text
) returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_app record;
  v_agreement record;
  v_ip text;
begin
  if v_uid is null then
    return json_build_object('success', false, 'error', 'Sign in to sign the agreement');
  end if;

  select a.id, a.tenant_id, a.status::text as status into v_app
  from public.applications a
  where a.id = p_application_id and a.applicant_id = public.current_applicant_id();
  if not found then
    return json_build_object('success', false, 'error', 'This is not your application');
  end if;
  if v_app.status <> 'agreement_generated' then
    return json_build_object('success', false, 'error', 'This agreement is not waiting for a signature.');
  end if;

  select * into v_agreement from public.agreements
  where id = p_agreement_id and application_id = p_application_id;
  if not found then
    return json_build_object('success', false, 'error', 'Agreement not found');
  end if;
  if v_agreement.acceptance_timestamp is not null then
    return json_build_object('success', false, 'error', 'This agreement has already been signed.');
  end if;

  -- The signature image must be one this application's folder holds.
  if p_signature_path is null
     or p_signature_path not like (v_app.tenant_id::text || '/' || p_application_id::text || '/signature\_%') then
    return json_build_object('success', false, 'error', 'Invalid signature file');
  end if;

  begin
    v_ip := nullif(trim(split_part(
      coalesce((nullif(current_setting('request.headers', true), '')::json) ->> 'x-forwarded-for', ''), ',', 1
    )), '');
  exception when others then
    v_ip := null;
  end;

  update public.agreements
  set acceptance_method = 'device_signature',
      acceptance_file_path = p_signature_path,
      acceptance_ip = v_ip,
      acceptance_timestamp = now(),
      acceptance_document_hash = v_agreement.pdf_sha256_hash
  where id = p_agreement_id;

  update public.applications
  set status = 'agreement_accepted', updated_at = now()
  where id = p_application_id;

  return json_build_object('success', true, 'message', 'Agreement signed.');
exception
  when others then
    -- Any failure above (including a refused status change) undoes the signature as well.
    return json_build_object('success', false, 'error', 'Could not complete signing: ' || sqlerrm);
end;
$$;

revoke all on function public.accept_agreement(uuid, uuid, text) from public, anon;
grant execute on function public.accept_agreement(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 6. Functions that run with elevated rights and have no caller check.
--    The app never calls these from the browser, so remove access to them. Matching by name
--    keeps this working whatever argument lists they were created with. Re-enable one later only
--    together with a role check inside it.
-- ---------------------------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'create_user_account', 'update_user_status', 'update_user_role', 'get_user_by_email',
        'list_users', 'upsert_tenant', 'list_tenants',
        'get_application_details', 'save_employment_info', 'save_bank_details',
        'save_income_expenditure', 'add_credit_history_row', 'remove_credit_history_row'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
  end loop;

  -- Used by signed-in people only: keep for them, remove for visitors who are not signed in.
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'create_applicant_profile', 'create_loan_application', 'record_staff_decision',
        'tokenize_secure_value', 'hash_secure_value', 'next_reference_number'
      )
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end $$;

commit;
