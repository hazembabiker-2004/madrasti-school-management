-- Madrasti · Pre-live hardening tests (plan feature gate H1/H5, F2, F4,
-- F3 storage, F5 rls_auto_enable, plan seeds and sync on plan change).
-- Self-contained: seeds its own platform admin, organizations and invitees,
-- impersonates signed-in users like tenant_isolation.sql, then rolls
-- everything back by raising at the end. Success ends with: TESTS_PASSED <n>.
-- Run after the full migration stack (phase 01 core + grants, then
-- supabase/migrations/*.sql in name order, including
-- 20261224043000_pre_live_hardening.sql) against a throwaway database.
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
  -- Seeded starter includes the school basics (academics, attendance)
  -- and excludes the growth modules (grades, timetable, finance, audit).
  select count(*) into n from public.organization_features
   where organization_id = org_a and enabled
     and feature_key in ('academics', 'attendance');
  if n <> 2 then raise exception 'H1b starter organization missing school basics (%)', n; end if;
  select count(*) into n from public.organization_features
   where organization_id = org_a and enabled
     and feature_key in ('grades', 'timetable', 'finance', 'audit');
  if n <> 0 then raise exception 'H1b starter organization got % out-of-plan module features', n; end if;
  passed := passed + 1;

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
  n := public.accept_invitations();
  if n <> 1 then raise exception 'H1e owner A accepted % invitations', n; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', email_b)::text, true);
  execute 'set local role authenticated';
  n := public.accept_invitations();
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
  n := public.accept_invitations();
  if n <> 0 then raise exception 'H3 expired invitation (31 days) accepted % memberships', n; end if;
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
  n := public.accept_invitations();
  if n <> 1 then raise exception 'H3c refreshed invitation accepted % memberships', n; end if;
  passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', uf, 'email', email_f)::text, true);
  execute 'set local role authenticated';
  n := public.accept_invitations();
  if n <> 1 then raise exception 'H3d 29-day invitation accepted % memberships', n; end if;
  passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'suspended');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', us, 'email', email_s)::text, true);
  execute 'set local role authenticated';
  n := public.accept_invitations();
  if n <> 0 then raise exception 'H3e invitation into suspended organization accepted % memberships', n; end if;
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
  n := public.accept_invitations();
  if n <> 1 then raise exception 'H3g invitation after reactivation accepted % memberships', n; end if;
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
  insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo.png');
  passed := passed + 1;
  select count(*) into n from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo.png';
  if n <> 1 then raise exception 'H4d owner A cannot read own logo object'; end if;
  passed := passed + 1;
  begin
    insert into storage.objects (bucket_id, name) values ('org-assets', org_b::text || '/logo.png');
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
   where bucket_id = 'org-assets' and name = org_a::text || '/logo.png';
  if n <> 0 then raise exception 'H4f owner B reads organization A logo object'; end if;
  passed := passed + 1;
  update storage.objects set name = org_b::text || '/stolen.png'
   where bucket_id = 'org-assets' and name = org_a::text || '/logo.png';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'H4g owner B moved organization A logo object'; end if;
  passed := passed + 1;
  delete from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo.png';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'H4h owner B deleted organization A logo object'; end if;
  passed := passed + 1;
  insert into storage.objects (bucket_id, name) values ('org-assets', org_b::text || '/logo.png');
  passed := passed + 1;
  execute 'reset role';

  -- Platform viewer reads any organization's logo but cannot write one.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  select count(*) into n from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo.png';
  if n <> 1 then raise exception 'H4i platform viewer cannot read organization A logo object'; end if;
  passed := passed + 1;
  begin
    insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/platform.png');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H4j platform viewer wrote into organization A folder'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- Owner A renames inside own folder, cannot move into B, then deletes.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  update storage.objects set name = org_a::text || '/logo-v2.png'
   where bucket_id = 'org-assets' and name = org_a::text || '/logo.png';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'H4k owner A cannot rename own logo object'; end if;
  passed := passed + 1;
  begin
    update storage.objects set name = org_b::text || '/logo-v2.png'
     where bucket_id = 'org-assets' and name = org_a::text || '/logo-v2.png';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H4l owner A moved own logo object into organization B folder'; end if;
  passed := passed + 1;
  delete from storage.objects
   where bucket_id = 'org-assets' and name = org_a::text || '/logo-v2.png';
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
    insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/anon.png');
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


  -- ===== H5. Plan gate: self-bypass, sync on plan change, seeds, advisors
  -- Seeded plan contents (phase-06 decision, union-merged in hardening).
  select count(*) into n from public.subscription_plans
   where code = 'starter' and features ? 'academics' and features ? 'attendance'
     and not (features ? 'grades') and not (features ? 'timetable')
     and not (features ? 'finance') and not (features ? 'audit');
  if n <> 1 then raise exception 'H5 starter plan seed is wrong'; end if;
  passed := passed + 1;
  select count(*) into n from public.subscription_plans
   where code in ('growth', 'enterprise')
     and features ? 'academics' and features ? 'attendance' and features ? 'grades'
     and features ? 'timetable' and features ? 'finance' and features ? 'audit';
  if n <> 2 then raise exception 'H5b growth/enterprise plan seeds are wrong (%)', n; end if;
  passed := passed + 1;

  -- rls_auto_enable (stubbed in ci_bootstrap as on a fresh live project)
  -- is no longer executable by public/anon/authenticated.
  if has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
     or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute')
     or has_function_privilege('public', 'public.rls_auto_enable()', 'execute') then
    raise exception 'H5c rls_auto_enable still executable by anon/authenticated/public';
  end if;
  passed := passed + 1;

  -- Owner A (starter, organizations.manage) cannot switch on grades.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.organization_features (organization_id, feature_key, enabled, updated_by)
    values (org_a, 'grades', true, ua);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5d owner enabled out-of-plan grades by insert'; end if;
  passed := passed + 1;
  -- A disabled row may be created, but flipping it on is refused.
  insert into public.organization_features (organization_id, feature_key, enabled, updated_by)
  values (org_a, 'grades', false, ua);
  passed := passed + 1;
  begin
    update public.organization_features set enabled = true, updated_by = ua
     where organization_id = org_a and feature_key = 'grades';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5e owner enabled out-of-plan grades by update'; end if;
  passed := passed + 1;
  -- updated_by cannot be forged.
  begin
    insert into public.organization_features (organization_id, feature_key, enabled, updated_by)
    values (org_a, 'timetable', false, ub);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5f owner forged updated_by'; end if;
  passed := passed + 1;
  -- Core features cannot be switched off.
  begin
    update public.organization_features set enabled = false, updated_by = ua
     where organization_id = org_a and feature_key = 'core';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5g owner disabled a core feature'; end if;
  passed := passed + 1;
  -- Unavailable modules cannot be switched on either.
  begin
    insert into public.organization_features (organization_id, feature_key, enabled, updated_by)
    values (org_a, 'hr', true, ua);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5h owner enabled unavailable hr'; end if;
  passed := passed + 1;
  -- In-plan toggling still works both ways.
  update public.organization_features set enabled = false, updated_by = ua
   where organization_id = org_a and feature_key = 'attendance';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'H5i owner cannot disable in-plan attendance'; end if;
  passed := passed + 1;
  update public.organization_features set enabled = true, updated_by = ua
   where organization_id = org_a and feature_key = 'attendance';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'H5j owner cannot re-enable in-plan attendance'; end if;
  passed := passed + 1;
  -- Owner choice to leave attendance off must survive the upgrade below.
  update public.organization_features set enabled = false, updated_by = ua
   where organization_id = org_a and feature_key = 'attendance';
  passed := passed + 1;
  execute 'reset role';

  -- Upgrade starter -> growth: missing in-plan modules switch on;
  -- pre-existing disabled rows (grades, attendance) stay off.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org_a, plan_growth, 'active', current_date + 365);
  execute 'reset role';
  select count(*) into n from public.organization_features
   where organization_id = org_a and enabled
     and feature_key in ('timetable', 'finance', 'audit');
  if n <> 3 then raise exception 'H5k upgrade did not enable growth modules (%)', n; end if;
  passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id = org_a and not enabled
     and feature_key in ('grades', 'attendance');
  if n <> 2 then raise exception 'H5l upgrade overrode owner-disabled rows (%)', n; end if;
  passed := passed + 1;
  -- Now in plan, the owner can switch both on.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  update public.organization_features set enabled = true, updated_by = ua
   where organization_id = org_a and feature_key in ('grades', 'attendance');
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'H5m owner cannot enable newly in-plan modules (%)', n; end if;
  passed := passed + 1;
  execute 'reset role';

  -- Downgrade growth -> starter: out-of-plan modules switch off,
  -- starter modules stay on.
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org_a, plan_starter, 'active', current_date + 365);
  execute 'reset role';
  select count(*) into n from public.organization_features
   where organization_id = org_a and enabled
     and feature_key in ('grades', 'timetable', 'finance', 'audit');
  if n <> 0 then raise exception 'H5n downgrade left % out-of-plan modules on', n; end if;
  passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id = org_a and enabled
     and feature_key in ('academics', 'attendance', 'registration');
  if n <> 3 then raise exception 'H5o downgrade switched off starter modules (%)', n; end if;
  passed := passed + 1;
  -- Neither the owner nor platform staff can bypass after downgrade.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', email_a)::text, true);
  execute 'set local role authenticated';
  begin
    update public.organization_features set enabled = true, updated_by = ua
     where organization_id = org_a and feature_key = 'finance';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5p owner re-enabled finance after downgrade'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', admin_email)::text, true);
  execute 'set local role authenticated';
  begin
    update public.organization_features set enabled = true, updated_by = admin_id
     where organization_id = org_a and feature_key = 'finance';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5q platform staff bypassed the plan gate'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- Editing a plan's feature list syncs organizations on that plan:
  -- custom plan attendance -> grades switches org C accordingly.
  update public.subscription_plans set features = '["grades"]'::jsonb where id = plan_custom;
  select count(*) into n from public.organization_features
   where organization_id = org_c and enabled and feature_key = 'grades';
  if n <> 1 then raise exception 'H5r plan edit did not enable grades for org C'; end if;
  select count(*) into n from public.organization_features
   where organization_id = org_c and enabled and feature_key = 'attendance';
  if n <> 0 then raise exception 'H5r plan edit left attendance on for org C'; end if;
  passed := passed + 1;
  update public.subscription_plans set features = '["attendance"]'::jsonb where id = plan_custom;
  select count(*) into n from public.organization_features
   where organization_id = org_c and enabled and feature_key = 'grades';
  if n <> 0 then raise exception 'H5s plan edit restore left grades on for org C'; end if;
  passed := passed + 1;

  -- No current subscription, no non-core entitlement: cancel org B,
  -- owner B can switch audit off but not back on.
  update public.subscriptions set status = 'canceled'
   where organization_id = org_b and status in ('trialing', 'active', 'past_due');
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', email_b)::text, true);
  execute 'set local role authenticated';
  update public.organization_features set enabled = false, updated_by = ub
   where organization_id = org_b and feature_key = 'audit';
  begin
    update public.organization_features set enabled = true, updated_by = ub
     where organization_id = org_b and feature_key = 'audit';
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'H5t owner enabled audit with no current subscription'; end if;
  passed := passed + 1;
  execute 'reset role';

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
