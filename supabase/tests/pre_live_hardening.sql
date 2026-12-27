-- Madrasti · Pre-live hardening tests (plan feature gate, suspended
-- org/account closure, invitation expiry, storage isolation, and the
-- least-privilege probe matrix).
-- Salvaged from PR #39 (H1-H4, 40 assertions) and adapted to the current
-- 16-migration stack (the 100000 corrective adds no tables): storage object names follow the 043100
-- logo-<digits> pattern, and H5/H6 carry the privilege probes from
-- PR #31 (t19_*) and PR #39 (t20_*) renumbered because tenant_isolation
-- already owns the T19/T20 labels for finance. H5/H6 extend the probe
-- matrix to the phase-11/12 tables the originals predated
-- (finance_number_sequences, notifications, notification_reads; 60
-- public tables in total).
-- Self-contained: seeds its own platform admin, organizations and invitees,
-- impersonates signed-in users like tenant_isolation.sql, then rolls
-- everything back by raising at the end. Success ends with: TESTS_PASSED <n>.
-- Run after the full migration stack against a throwaway database
-- (scripts/ci-db.sh runs every suite in filename order).
-- Assumes the seeded starter/growth plans and feature catalogue; the
-- starter/growth expectations are computed from the live plan rows, and a
-- throwaway custom plan pins the gate semantics deterministically.
do $$
declare
  admin_id uuid := gen_random_uuid(); ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid();
  ue uuid := gen_random_uuid(); us uuid := gen_random_uuid(); uf uuid := gen_random_uuid();
  suffix text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  admin_email text; email_a text; email_b text; email_e text; email_s text; email_f text;
  org_a uuid; org_b uuid; org_c uuid;
  plan_starter uuid; plan_growth uuid; plan_custom uuid;
  person_e uuid; person_s uuid; person_f uuid;
  mem_e uuid; mem_s uuid; mem_f uuid;
  n integer; ok boolean; keys text[]; expected text[]; passed integer := 0;
begin
  admin_email := 'prelive-admin-' || suffix || '@test.madrasti';
  email_a := 'prelive-owner-a-' || suffix || '@test.madrasti';
  email_b := 'prelive-owner-b-' || suffix || '@test.madrasti';
  email_e := 'prelive-expired-' || suffix || '@test.madrasti';
  email_s := 'prelive-suspended-org-' || suffix || '@test.madrasti';
  email_f := 'prelive-fresh-' || suffix || '@test.madrasti';

  insert into public.user_accounts (id, email) values
    (admin_id, admin_email), (ua, email_a), (ub, email_b);
  insert into auth.users (id, email, email_confirmed_at) values
    (admin_id, admin_email, now()), (ua, email_a, now()), (ub, email_b, now()),
    (ue, email_e, now()), (us, email_s, now()), (uf, email_f, now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type)
  values (admin_id, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_starter from public.subscription_plans where code = 'starter';
  select id into plan_growth from public.subscription_plans where code = 'growth';
  -- Throwaway plan whose only non-core feature is attendance.
  insert into public.subscription_plans (code, name_ar, name_en, features, is_active)
  values ('prelive_att', 'باقة اختبار', 'Pre-live test plan', '["attendance"]'::jsonb, true)
  on conflict (code) do update set features = excluded.features, is_active = true
  returning id into plan_custom;

  -- ===== H1. Plan feature gate at organization creation
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  org_a := public.create_organization('مدرسة ما قبل الإطلاق أ', 'Pre-live A', 'prelive-a-' || suffix,
    'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك أ', email_a, plan_starter, 12);
  org_b := public.create_organization('مدرسة ما قبل الإطلاق ب', 'Pre-live B', 'prelive-b-' || suffix,
    'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك ب', email_b, plan_growth, 12);
  org_c := public.create_organization('مدرسة ما قبل الإطلاق ج', 'Pre-live C', 'prelive-c-' || suffix,
    'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك ج', 'prelive-owner-c-' || suffix || '@test.madrasti', plan_custom, 12);
  execute 'reset role';

  select array_agg(feature_key order by feature_key) into keys
    from public.organization_features where organization_id = org_a and enabled;
  select array_agg(f.key order by f.key) into expected
    from public.platform_features f join public.subscription_plans p on p.id = plan_starter
   where f.is_available and (f.is_core or p.features ? f.key);
  if keys is distinct from expected then
    raise exception 'H1 starter organization features % <> plan gate %', keys, expected;
  end if; passed := passed + 1;
  -- School modules are seeded into every plan by phases 07-11, so starter
  -- includes them; audit stays growth/enterprise-only and must be absent.
  select count(*) into n from public.organization_features
   where organization_id = org_a and enabled
     and feature_key in ('academics', 'attendance', 'grades', 'timetable', 'finance');
  if n <> 5 then raise exception 'H1b starter organization school modules = %', n; end if;
  passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id = org_a and feature_key = 'audit' and enabled;
  if n <> 0 then raise exception 'H1b2 starter organization got audit outside its plan'; end if;
  passed := passed + 1;
  if has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
     or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute') then
    raise exception 'H1b3 rls_auto_enable execute not revoked';
  end if; passed := passed + 1;

  select array_agg(feature_key order by feature_key) into keys
    from public.organization_features where organization_id = org_b and enabled;
  select array_agg(f.key order by f.key) into expected
    from public.platform_features f join public.subscription_plans p on p.id = plan_growth
   where f.is_available and (f.is_core or p.features ? f.key);
  if keys is distinct from expected then
    raise exception 'H1c growth organization features % <> plan gate %', keys, expected;
  end if; passed := passed + 1;

  -- Custom plan: core features always on, attendance on via the plan,
  -- registration/audit/academics/grades/timetable off (absent, not enabled).
  select array_agg(feature_key order by feature_key) into keys
    from public.organization_features where organization_id = org_c and enabled;
  if keys is distinct from array['attendance', 'branches', 'core', 'identity']::text[] then
    raise exception 'H1d custom-plan organization features are %', keys;
  end if; passed := passed + 1;

  -- Owners accept their fresh invitations into active organizations.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from (select public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending') accepted;
  if n <> 1 then raise exception 'H1e owner A accepted % invitations', n; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', email_b)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from (select public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending') accepted;
  if n <> 1 then raise exception 'H1f owner B accepted % invitations', n; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== H2. my_org_ids(): active organization and active account required
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.my_org_ids() where my_org_ids = org_a;
  if n <> 1 then raise exception 'H2 owner A does not see own active organization'; end if;
  passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'suspended');
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.my_org_ids();
  if n <> 0 then raise exception 'H2b suspended organization still in my_org_ids (%)', n; end if;
  passed := passed + 1;
  select count(*) into n from public.organizations where id = org_a;
  if n <> 0 then raise exception 'H2c suspended organization row still readable'; end if;
  passed := passed + 1;
  select count(*) into n from public.organization_settings where organization_id = org_a;
  if n <> 0 then raise exception 'H2d suspended organization settings still readable'; end if;
  passed := passed + 1;
  select count(*) into n from public.organization_features where organization_id = org_a;
  if n <> 0 then raise exception 'H2e suspended organization features still readable'; end if;
  passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'active');
  execute 'reset role';

  -- Suspended account: same closure even though the organization is active.
  update public.user_accounts set status = 'suspended' where id = ua;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.my_org_ids();
  if n <> 0 then raise exception 'H2f suspended account still has my_org_ids (%)', n; end if;
  passed := passed + 1;
  select count(*) into n from public.organizations where id = org_a;
  if n <> 0 then raise exception 'H2g suspended account still reads its organization'; end if;
  passed := passed + 1;
  execute 'reset role';
  update public.user_accounts set status = 'active' where id = ua;

  -- ===== H3. Invitations: 30-day expiry and active-organization condition
  insert into public.persons (organization_id, full_name, email)
  values (org_b, 'مدعو منتهي الدعوة', email_e) returning id into person_e;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_at)
  values (org_b, person_e, email_e, 'invited', now() - interval '31 days') returning id into mem_e;
  insert into public.persons (organization_id, full_name, email)
  values (org_b, 'مدعو حديث', email_f) returning id into person_f;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_at)
  values (org_b, person_f, email_f, 'invited', now() - interval '29 days') returning id into mem_f;
  insert into public.persons (organization_id, full_name, email)
  values (org_a, 'مدعو مؤسسة موقوفة', email_s) returning id into person_s;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_at)
  values (org_a, person_s, email_s, 'invited', now()) returning id into mem_s;

  perform set_config('request.jwt.claims', json_build_object('sub', ue, 'email', email_e)::text, true);
  execute 'set local role authenticated';
  begin perform public.respond_to_invitation(mem_e, true); ok := false;
  exception when others then ok := (sqlerrm = 'INVITATION_EXPIRED'); end;
  if not ok then raise exception 'H3 expired invitation (31 days) not refused explicitly'; end if;
  passed := passed + 1;
  execute 'reset role';
  select count(*) into n from public.organization_memberships
   where id = mem_e and status = 'invited' and user_id is null;
  if n <> 1 then raise exception 'H3b expired invitation was mutated instead of refused'; end if;
  passed := passed + 1;
  -- Control: the same invitation inside the window succeeds, proving the
  -- refusal above was the expiry and not the invitee or the organization.
  update public.organization_memberships set invited_at = now() where id = mem_e;
  perform set_config('request.jwt.claims', json_build_object('sub', ue, 'email', email_e)::text, true);
  execute 'set local role authenticated';
  if public.respond_to_invitation(mem_e, true) <> 'active' then
    raise exception 'H3c refreshed invitation not accepted'; end if;
  passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', uf, 'email', email_f)::text, true);
  execute 'set local role authenticated';
  if public.respond_to_invitation(mem_f, true) <> 'active' then
    raise exception 'H3d 29-day invitation not accepted'; end if;
  passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'suspended');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', us, 'email', email_s)::text, true);
  execute 'set local role authenticated';
  begin perform public.respond_to_invitation(mem_s, true); ok := false;
  exception when others then ok := (sqlerrm = 'INVITATION_ORG_INACTIVE'); end;
  if not ok then raise exception 'H3e invitation into suspended organization not refused explicitly'; end if;
  passed := passed + 1;
  execute 'reset role';
  select count(*) into n from public.organization_memberships
   where id = mem_s and status = 'invited' and user_id is null;
  if n <> 1 then raise exception 'H3f suspended-organization invitation was mutated instead of refused'; end if;
  passed := passed + 1;
  -- Reactivation inside the window lets the preserved invitation succeed.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'active');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', us, 'email', email_s)::text, true);
  execute 'set local role authenticated';
  if public.respond_to_invitation(mem_s, true) <> 'active' then
    raise exception 'H3g invitation after reactivation not accepted'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- ===== H4. Storage: private bucket, four policies, two organizations, anon
  select count(*) into n from storage.buckets
   where id = 'org-assets' and public = false and file_size_limit = 2097152
     and allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];
  if n <> 1 then raise exception 'H4 org-assets bucket is missing, public, or has wrong limits'; end if;
  passed := passed + 1;
  select count(*) into n from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('org_assets_read', 'org_assets_insert', 'org_assets_update', 'org_assets_delete');
  if n <> 4 then raise exception 'H4b expected 4 org_assets policies, found %', n; end if;
  passed := passed + 1;
  select count(*) into n from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname like 'org\_assets\_%' and 'anon' = any (roles);
  if n <> 0 then raise exception 'H4c an org_assets policy is open to anon'; end if;
  passed := passed + 1;

  -- Owner A writes and reads inside organization A's folder.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo-1.png');
  passed := passed + 1;
  select count(*) into n from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
  if n <> 1 then raise exception 'H4d owner A cannot read own logo object'; end if;
  passed := passed + 1;
  begin
    insert into storage.objects (bucket_id, name) values ('org-assets', org_b::text || '/logo-1.png');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H4e owner A wrote into organization B folder'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- Owner B: cannot read, update, delete or move organization A's object,
  -- but can write inside organization B's own folder.
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', email_b)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
  if n <> 0 then raise exception 'H4f owner B reads organization A logo object'; end if;
  passed := passed + 1;
  update storage.objects set name = org_b::text || '/logo-9.png'
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'H4g owner B moved organization A logo object'; end if;
  passed := passed + 1;
  delete from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'H4h owner B deleted organization A logo object'; end if;
  passed := passed + 1;
  insert into storage.objects (bucket_id, name) values ('org-assets', org_b::text || '/logo-1.png');
  passed := passed + 1;
  execute 'reset role';

  -- Platform viewer reads any organization's logo but cannot write one.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
  if n <> 1 then raise exception 'H4i platform viewer cannot read organization A logo object'; end if;
  passed := passed + 1;
  begin
    insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo-3.png');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H4j platform viewer wrote into organization A folder'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- Owner A renames inside own folder, cannot move into B, then deletes.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  update storage.objects set name = org_a::text || '/logo-2.png'
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'H4k owner A cannot rename own logo object'; end if;
  passed := passed + 1;
  begin
    update storage.objects set name = org_b::text || '/logo-2.png'
     where bucket_id = 'org-assets' and name = org_a::text || '/logo-2.png';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H4l owner A moved own logo object into organization B folder'; end if;
  passed := passed + 1;
  delete from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-2.png';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'H4m owner A cannot delete own logo object'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- anon: no read (empty or permission denied), no write, no my_org_ids.
  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role anon';
  begin
    select count(*) into n from storage.objects where bucket_id = 'org-assets';
    ok := (n = 0);
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'H4n anon reads org-assets objects'; end if;
  passed := passed + 1;
  begin
    insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo-4.png');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H4o anon wrote into organization A folder'; end if;
  passed := passed + 1;
  begin
    select count(*) into n from public.my_org_ids();
    ok := (n = 0);
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'H4p anon resolves organization ids'; end if;
  passed := passed + 1;
  execute 'reset role';


  -- ===== H5. Least-privilege probe matrix (PR #31 t19, adapted)
  -- Runs as table owner (reset role above). has_*_privilege sees PUBLIC
  -- grants; information_schema grant views are filtered by the caller and
  -- blind to PUBLIC, so they are not used for the anon/PUBLIC checks.
  execute 'reset role';
  -- H5a: anon (and therefore PUBLIC) holds no privilege on the 30
  -- phase 07-12 tables, and no PUBLIC ACL entry exists on them.
  select count(*) into n
    from (values ('academic_years'),('academic_terms'),('education_stages'),('grade_levels'),
      ('subjects'),('guardians'),('students'),('student_guardians'),('staff_members'),
      ('class_sections'),('enrollments'),('attendance_sessions'),('attendance_records'),
      ('attendance_corrections'),('grade_assessments'),('grade_scores'),('grade_corrections'),
      ('timetable_rooms'),('timetable_entries'),('fee_items'),('student_discounts'),
      ('student_invoices'),('invoice_lines'),('invoice_installments'),('student_payments'),
      ('payment_allocations'),('finance_corrections'),('finance_number_sequences'),
      ('notifications'),('notification_reads')) v(t)
    cross join (values ('select'),('insert'),('update'),('delete'),('truncate'),
      ('references'),('trigger')) p(priv)
   where has_table_privilege('anon', 'public.' || v.t, p.priv);
  if n <> 0 then raise exception 'H5a anon/public holds % privileges on phase07-12 tables', n; end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
    cross join lateral aclexplode(coalesce(c.relacl, '{}'::aclitem[])) a
   where c.relname in ('academic_years','academic_terms','education_stages','grade_levels',
      'subjects','guardians','students','student_guardians','staff_members','class_sections',
      'enrollments','attendance_sessions','attendance_records','attendance_corrections',
      'grade_assessments','grade_scores','grade_corrections','timetable_rooms','timetable_entries',
      'fee_items','student_discounts','student_invoices','invoice_lines','invoice_installments',
      'student_payments','payment_allocations','finance_corrections','finance_number_sequences',
      'notifications','notification_reads')
     and a.grantee = 0;
  if n <> 0 then raise exception 'H5a2 PUBLIC ACL entries on phase07-12 tables: %', n; end if; passed := passed + 1;
  -- H5b: authenticated has no table-level write on the 30 tables (writes
  -- are column grants in phase 07 or RPC-only in 08-12; sole exception is
  -- the intended DELETE on student_guardians), no direct write columns on
  -- RPC-only tables, no insert into RPC-created people, and protected
  -- identity/audit columns are never directly updatable.
  select count(*) into n
    from (values ('academic_years'),('academic_terms'),('education_stages'),('grade_levels'),
      ('subjects'),('guardians'),('students'),('student_guardians'),('staff_members'),
      ('class_sections'),('enrollments'),('attendance_sessions'),('attendance_records'),
      ('attendance_corrections'),('grade_assessments'),('grade_scores'),('grade_corrections'),
      ('timetable_rooms'),('timetable_entries'),('fee_items'),('student_discounts'),
      ('student_invoices'),('invoice_lines'),('invoice_installments'),('student_payments'),
      ('payment_allocations'),('finance_corrections'),('finance_number_sequences'),
      ('notifications'),('notification_reads')) v(t)
    cross join (values ('insert'),('update'),('delete'),('truncate'),
      ('references'),('trigger')) p(priv)
   where has_table_privilege('authenticated', 'public.' || v.t, p.priv)
     and not (v.t = 'student_guardians' and p.priv = 'delete');
  if n <> 0 then raise exception 'H5b authenticated holds % excess table privileges on phase07-12 tables', n; end if;
  select count(*) into n from pg_attribute at
    join pg_class c on c.oid = at.attrelid
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where at.attnum > 0 and not at.attisdropped
     and ((c.relname in ('attendance_sessions','attendance_records','attendance_corrections',
            'grade_assessments','grade_scores','grade_corrections','timetable_rooms',
            'timetable_entries','fee_items','student_discounts','student_invoices',
            'invoice_lines','invoice_installments','student_payments','payment_allocations',
            'finance_corrections','finance_number_sequences','notifications','notification_reads')
           and (has_column_privilege('authenticated', c.oid, at.attname, 'insert')
             or has_column_privilege('authenticated', c.oid, at.attname, 'update')))
       or (c.relname in ('guardians','students','staff_members')
           and has_column_privilege('authenticated', c.oid, at.attname, 'insert'))
       or (c.relname in ('academic_years','academic_terms','education_stages','grade_levels',
            'subjects','guardians','students','student_guardians','staff_members','class_sections',
            'enrollments','attendance_sessions','attendance_records','attendance_corrections',
            'grade_assessments','grade_scores','grade_corrections','timetable_rooms',
            'timetable_entries','fee_items','student_discounts','student_invoices',
            'invoice_lines','invoice_installments','student_payments','payment_allocations',
            'finance_corrections','finance_number_sequences','notifications','notification_reads')
           and at.attname in ('id','organization_id','person_id','created_at','updated_at','created_by')
           and has_column_privilege('authenticated', c.oid, at.attname, 'update')));
  if n <> 0 then raise exception 'H5b2 authenticated holds % excess column privileges on phase07-12 tables', n; end if; passed := passed + 1;
  -- H5c: service_role keeps explicit access on all 30 tables (it no longer
  -- inherits it once default privileges are revoked). finance_number_sequences
  -- is deliberately select/insert/update only, without delete.
  select count(*) into n
    from (values ('academic_years'),('academic_terms'),('education_stages'),('grade_levels'),
      ('subjects'),('guardians'),('students'),('student_guardians'),('staff_members'),
      ('class_sections'),('enrollments'),('attendance_sessions'),('attendance_records'),
      ('attendance_corrections'),('grade_assessments'),('grade_scores'),('grade_corrections'),
      ('timetable_rooms'),('timetable_entries'),('fee_items'),('student_discounts'),
      ('student_invoices'),('invoice_lines'),('invoice_installments'),('student_payments'),
      ('payment_allocations'),('finance_corrections'),('finance_number_sequences'),
      ('notifications'),('notification_reads')) v(t)
    cross join (values ('select'),('insert'),('update'),('delete')) p(priv)
   where not has_table_privilege('service_role', 'public.' || v.t, p.priv)
     and not (v.t = 'finance_number_sequences' and p.priv = 'delete');
  if n <> 0 then raise exception 'H5c service_role missing % privileges on phase07-12 tables', n; end if; passed := passed + 1;
  -- H5d: default privileges for the migration role grant nothing to
  -- public/anon/authenticated on future tables/sequences/functions/types.
  -- (Objects created by another role, e.g. supabase_admin via Dashboard,
  -- keep that role's defaults; per-object revokes + H5a-c are the guard.)
  select count(*) into n from pg_default_acl d
   where d.defaclrole = (select oid from pg_roles where rolname = current_user)
     and (d.defaclacl::text like '%anon=%' or d.defaclacl::text like '%authenticated=%'
       or d.defaclacl::text like '{=%' or d.defaclacl::text like '%,=%');
  if n <> 0 then raise exception 'H5d % default-privilege entries still grant public/anon/authenticated', n; end if; passed := passed + 1;
  -- H5e: probe objects created now inherit nothing for anon/authenticated
  -- (table, sequence, function, type), while service_role keeps its
  -- explicit-by-default access. Dropped in H5f.
  execute 'create table public.t19_probe (id integer)';
  execute 'create sequence public.t19_probe_seq';
  execute 'create function public.t19_probe_fn() returns integer language sql security definer set search_path = public, pg_temp as $f$ select 1 $f$';
  execute 'create type public.t19_probe_type as enum (''a'')';
  if has_table_privilege('anon', 'public.t19_probe', 'select')
     or has_table_privilege('authenticated', 'public.t19_probe', 'select')
     or has_sequence_privilege('anon', 'public.t19_probe_seq', 'usage')
     or has_sequence_privilege('authenticated', 'public.t19_probe_seq', 'usage')
     or has_function_privilege('anon', 'public.t19_probe_fn()', 'execute')
     or has_function_privilege('authenticated', 'public.t19_probe_fn()', 'execute')
     or has_type_privilege('anon', 'public.t19_probe_type', 'usage')
     or has_type_privilege('authenticated', 'public.t19_probe_type', 'usage')
     or not has_table_privilege('service_role', 'public.t19_probe', 'select')
     or not has_sequence_privilege('service_role', 'public.t19_probe_seq', 'usage')
     or not has_function_privilege('service_role', 'public.t19_probe_fn()', 'execute') then
    raise exception 'H5e probe objects inherit wrong default privileges';
  end if; passed := passed + 1;
  -- H5f: rls_auto_enable EXECUTE is revoked from public/anon/authenticated
  -- (live advisor WARNs) and, where the ensure_rls event trigger exists
  -- (live Supabase and the ci_bootstrap stand-in), it still auto-enabled
  -- RLS on the probe table created in H5e.
  if to_regprocedure('public.rls_auto_enable()') is not null
     and (has_function_privilege('public', 'public.rls_auto_enable()', 'execute')
       or has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
       or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute')) then
    raise exception 'H5f rls_auto_enable execute not revoked';
  end if;
  if exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then
    select count(*) into n from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
     where c.relname = 't19_probe' and c.relrowsecurity;
    if n <> 1 then raise exception 'H5f2 ensure_rls did not enable RLS on probe table'; end if;
  end if;
  execute 'drop table public.t19_probe';
  execute 'drop sequence public.t19_probe_seq';
  execute 'drop function public.t19_probe_fn()';
  execute 'drop type public.t19_probe_type';
  passed := passed + 1;
  -- H5g: no public function is EXECUTE-able by anon; internal trigger/helper
  -- functions are not EXECUTE-able by authenticated either; every
  -- SECURITY DEFINER function pins search_path with pg_temp last (or
  -- pg_catalog only, the platform helper) so temp tables cannot shadow.
  select count(*) into n from pg_proc pr
    join pg_namespace ns on ns.oid = pr.pronamespace and ns.nspname = 'public'
   where has_function_privilege('anon', pr.oid, 'execute');
  if n <> 0 then raise exception 'H5g anon can execute % public functions', n; end if;
  select count(*) into n from pg_proc pr
    join pg_namespace ns on ns.oid = pr.pronamespace and ns.nspname = 'public'
   where pr.proname in ('set_updated_at','handle_new_user','audit_row_change',
      'role_permissions_guard','user_roles_guard','protect_last_owner','enforce_plan_limits',
      'stamp_branch_archive','caller_email_confirmed','guard_term_dates','guard_enrollment',
      'sync_student_status','guard_grade_score','next_finance_number','refresh_invoice_payments',
      'rls_auto_enable')
     and has_function_privilege('authenticated', pr.oid, 'execute');
  if n <> 0 then raise exception 'H5g2 authenticated can execute % internal functions', n; end if;
  select count(*) into n from pg_proc pr
    join pg_namespace ns on ns.oid = pr.pronamespace and ns.nspname = 'public'
   where pr.prosecdef
     and not exists (select 1 from unnest(coalesce(pr.proconfig, '{}')) cfg
                      where cfg in ('search_path=public, pg_temp', 'search_path=pg_catalog'));
  if n <> 0 then raise exception 'H5g3 % security-definer functions lack pg_temp-last search_path', n; end if; passed := passed + 1;
  -- H5h: RLS is enabled on every public table (60 after phase 12), every
  -- table has at least one policy, and no policy is granted to
  -- anon/public except the deliberate deny-all counter policy that
  -- 20261224150000 added on finance_number_sequences (for all to
  -- anon, authenticated using/with check false, so the Advisor
  -- missing-policy warning closes without opening any row; grants stay
  -- revoked and only definer functions touch the counter).
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind in ('r','p') and not c.relrowsecurity;
  if n <> 0 then raise exception 'H5h % public tables without RLS', n; end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind in ('r','p')
     and c.relname <> 'finance_number_sequences'
     and not exists (select 1 from pg_policies pp
                      where pp.schemaname = 'public' and pp.tablename = c.relname);
  if n <> 0 then raise exception 'H5h2 % public tables without any policy', n; end if;
  select count(*) into n from pg_policies pp
   where pp.schemaname = 'public' and pp.tablename = 'finance_number_sequences'
     and pp.policyname = 'finance_number_sequences_deny_all'
     and pp.cmd = 'ALL'
     and pp.roles = array['anon','authenticated']::name[]
     and pp.qual = 'false' and pp.with_check = 'false';
  if n <> 1
     or (select count(*) from pg_policies pp
          where pp.schemaname = 'public'
            and pp.tablename = 'finance_number_sequences') <> 1 then
    raise exception 'H5h5 deny-all counter must carry exactly the one deny-all policy';
  end if;
  select count(*) into n from pg_policies pp
   where pp.schemaname in ('public','storage')
     and pp.roles && array['anon','public']::name[]
     and not (pp.schemaname = 'public'
              and pp.tablename = 'finance_number_sequences'
              and pp.policyname = 'finance_number_sequences_deny_all');
  if n <> 0 then raise exception 'H5h3 % policies granted to anon/public', n; end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind in ('r','p');
  if n <> 62 then raise exception 'H5h4 expected 62 public tables after family portal, found %', n; end if; passed := passed + 1;
  -- H5i: no sequence in public is usable by anon/authenticated.
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind = 'S'
     and (has_sequence_privilege('anon', c.oid, 'usage,select,update')
       or has_sequence_privilege('authenticated', c.oid, 'usage,select,update'));
  if n <> 0 then raise exception 'H5i % public sequences usable by anon/authenticated', n; end if; passed := passed + 1;

  -- ===== H6. Default-privilege probe, ACL form (PR #39 t20, adapted)
  -- H6a: a brand-new public table/function inherits no explicit
  -- anon/authenticated ACL entries. (New functions still get built-in
  -- PUBLIC execute from PostgreSQL itself unless the guard revoked the
  -- default; H5e proves the effective privilege, this proves the ACL.)
  execute 'create table public.t20_default_privilege_probe (id integer)';
  execute 'create function public.t20_default_privilege_probe_fn() returns integer language sql as $f$ select 1 $f$';
  select count(*) into n from pg_proc pr
    cross join lateral aclexplode(coalesce(pr.proacl, '{}'::aclitem[])) a
   where pr.proname = 't20_default_privilege_probe_fn'
     and a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated'));
  if has_table_privilege('anon', 'public.t20_default_privilege_probe', 'select')
     or has_table_privilege('authenticated', 'public.t20_default_privilege_probe', 'insert')
     or n <> 0 then
    raise exception 'H6a default privileges still auto-grant new public objects';
  end if; passed := passed + 1;
  execute 'drop function public.t20_default_privilege_probe_fn()';
  execute 'drop table public.t20_default_privilege_probe';
  -- H6b: internal/platform helpers named by PR #39 stay revoked from
  -- anon/authenticated (guard trigger, plan sync, rls_auto_enable).
  if has_function_privilege('anon', 'public.guard_grade_score()', 'execute')
     or has_function_privilege('authenticated', 'public.guard_grade_score()', 'execute')
     or has_function_privilege('authenticated', 'public.sync_organization_features(uuid,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.sync_organization_features(uuid)', 'execute')
     or (to_regprocedure('public.rls_auto_enable()') is not null
         and (has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
           or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute'))) then
    raise exception 'H6b internal/platform function execute not revoked';
  end if; passed := passed + 1;

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
