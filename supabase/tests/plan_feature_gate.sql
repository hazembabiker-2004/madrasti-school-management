-- Madrasti · Plan feature gate + branch-scope isolation tests.
-- Same contract as tenant_isolation.sql: one block, impersonates users,
-- rolls back by raising TESTS_PASSED <n> at the end.
do $$
declare
  admin_id uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid();
  mgr_id uuid := gen_random_uuid(); other_id uuid := gen_random_uuid();
  plan_basic uuid; plan_growth uuid; org uuid; br1 uuid; br2 uuid;
  role_bm uuid; role_owner uuid; student1 uuid; student2 uuid;
  n integer; passed integer := 0; ok boolean; t text;
begin
  insert into public.user_accounts (id, email) values
    (admin_id, 'gate-admin@test.madrasti'), (owner_id, 'gate-owner@test.madrasti'),
    (mgr_id, 'gate-mgr@test.madrasti'), (other_id, 'gate-other@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (admin_id, 'gate-admin@test.madrasti', now()), (owner_id, 'gate-owner@test.madrasti', now()),
    (mgr_id, 'gate-mgr@test.madrasti', now()), (other_id, 'gate-other@test.madrasti', now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type)
  values (admin_id, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_growth from public.subscription_plans where code = 'growth';
  insert into public.subscription_plans (code, name_ar, name_en, features, max_branches, max_users)
  values ('gate_basic', 'أساسية للاختبار', 'Gate basic', '["registration"]', 5, 50)
  returning id into plan_basic;

  -- ===== seeded plans carry the school modules; audit stays paid
  select count(*) into n from public.subscription_plans
   where code in ('starter', 'growth', 'enterprise')
     and features @> '["academics","attendance","grades","timetable","finance"]'::jsonb;
  if n <> 3 then raise exception 'G1 seeded plans missing school modules (%)', n; end if; passed := passed + 1;
  select count(*) into n from public.subscription_plans where code = 'starter' and features ? 'audit';
  if n <> 0 then raise exception 'G1b starter unexpectedly includes audit'; end if; passed := passed + 1;

  -- ===== organization on a plan without school modules
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org := public.create_organization('مدرسة البوابة', 'Gate School', 'gate-school', 'SD', 'SDG', 'ar',
    'Africa/Khartoum', 'مالك البوابة', 'gate-owner@test.madrasti', plan_basic, 12);
  execute 'reset role';
  select count(*) into n from public.organization_features
   where organization_id = org and feature_key in ('academics', 'attendance', 'grades', 'timetable', 'finance', 'audit');
  if n <> 0 then raise exception 'G2 create_organization enabled features outside the plan (%)', n; end if; passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id = org and feature_key in ('core', 'branches', 'identity', 'registration') and enabled;
  if n <> 4 then raise exception 'G2b entitled features not synced (%)', n; end if; passed := passed + 1;

  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.accept_invitations();
  if public.has_permission(org, 'finance.view') then raise exception 'G3 finance.view outside plan'; end if; passed := passed + 1;
  if public.has_permission(org, 'students.view') then raise exception 'G3b students.view outside plan'; end if; passed := passed + 1;
  if public.has_permission_any(org, 'grades.view') then raise exception 'G3c grades.view outside plan'; end if; passed := passed + 1;
  if not public.has_permission(org, 'registration.view') then raise exception 'G3d registration.view missing'; end if; passed := passed + 1;
  if not public.has_permission(org, 'organizations.view') then raise exception 'G3e core permission missing'; end if; passed := passed + 1;
  select count(*) into n from public.my_permissions(org) where permission_key like 'finance.%';
  if n <> 0 then raise exception 'G3f my_permissions leaks finance'; end if; passed := passed + 1;

  -- ===== the owner cannot bypass the plan, directly or via RPC
  begin
    insert into public.organization_features (organization_id, feature_key, enabled) values (org, 'finance', true);
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'G4 owner inserted organization_features directly'; end if; passed := passed + 1;
  begin
    update public.organization_features set enabled = true where organization_id = org and feature_key = 'registration';
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'G4b owner updated organization_features directly'; end if; passed := passed + 1;
  begin perform public.set_organization_feature(org, 'finance', true); ok := false;
  exception when others then ok := (sqlerrm = 'FEATURE_NOT_IN_PLAN'); end;
  if not ok then raise exception 'G4c owner enabled a feature outside the plan'; end if; passed := passed + 1;
  begin perform public.set_organization_feature(org, 'core', false); ok := false;
  exception when others then ok := (sqlerrm = 'FEATURE_CORE'); end;
  if not ok then raise exception 'G4d owner disabled a core feature'; end if; passed := passed + 1;
  begin perform public.set_organization_feature(org, 'nope', true); ok := false;
  exception when others then ok := (sqlerrm = 'FEATURE_NOT_FOUND'); end;
  if not ok then raise exception 'G4e unknown feature accepted'; end if; passed := passed + 1;

  -- owner toggle inside the plan works and gates permissions immediately
  perform public.set_organization_feature(org, 'registration', false);
  if public.has_permission(org, 'registration.view') then raise exception 'G5 toggle off ignored'; end if; passed := passed + 1;
  perform public.set_organization_feature(org, 'registration', true);
  if not public.has_permission(org, 'registration.view') then raise exception 'G5b toggle on ignored'; end if; passed := passed + 1;

  -- assigning the owner role is not blocked by modules outside the plan
  select id into role_owner from public.roles where organization_id = org and key = 'owner';
  perform public.invite_member(org, 'مالك ثان', 'gate-other@test.madrasti', role_owner, 'organization', null);
  passed := passed + 1;
  execute 'reset role';

  -- a non-member cannot toggle features
  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'email', 'gate-mgr@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.set_organization_feature(org, 'registration', false); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'G6 non-member toggled a feature'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== plan change re-syncs; downgrade disables, upgrade restores preference
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org, plan_growth, 'active', current_date + 365);
  execute 'reset role';
  select count(*) into n from public.organization_features
   where organization_id = org and feature_key = 'finance' and enabled;
  if n <> 1 then raise exception 'G7 upgrade did not sync finance row'; end if; passed := passed + 1;

  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org, 'finance.view') then raise exception 'G7b finance missing after upgrade'; end if; passed := passed + 1;
  perform public.set_organization_feature(org, 'finance', false);
  if public.has_permission(org, 'finance.view') then raise exception 'G7c owner toggle off ignored after upgrade'; end if; passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org, plan_basic, 'active', current_date + 365);
  perform public.platform_assign_subscription(org, plan_growth, 'active', current_date + 365);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_permission(org, 'finance.view') then raise exception 'G7d owner preference lost across plan changes'; end if; passed := passed + 1;
  perform public.set_organization_feature(org, 'finance', true);
  if not public.has_permission(org, 'finance.view') then raise exception 'G7e re-enable after upgrade failed'; end if; passed := passed + 1;
  execute 'reset role';

  -- downgrade alone (preference still on) disables the module
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org, plan_basic, 'active', current_date + 365);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_permission(org, 'finance.view') then raise exception 'G8 downgrade did not disable finance'; end if; passed := passed + 1;
  if not public.has_permission(org, 'organizations.view') then raise exception 'G8b core lost on downgrade'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== editing the plan itself re-syncs its organizations
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  update public.subscription_plans set features = '["registration","finance"]' where id = plan_basic;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org, 'finance.view') then raise exception 'G9 plan edit did not sync finance'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  update public.subscription_plans set features = '["registration"]' where id = plan_basic;
  perform public.platform_assign_subscription(org, plan_growth, 'active', current_date + 365);
  execute 'reset role';

  -- ===== branch scope: manager of branch 1 sees nothing of branch 2
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  insert into public.branches (organization_id, name, code) values (org, 'فرع أول', '01') returning id into br1;
  insert into public.branches (organization_id, name, code) values (org, 'فرع ثان', '02') returning id into br2;
  insert into public.departments (organization_id, branch_id, name, code) values (org, br1, 'قسم أول', 'D1');
  insert into public.departments (organization_id, branch_id, name, code) values (org, br2, 'قسم ثان', 'D2');
  insert into public.departments (organization_id, branch_id, name, code) values (org, null, 'قسم عام', 'D0');
  student1 := public.create_student(org, br1, 'طالب أول', null, 'male', '2019-01-01', null, null, null,
                                    'ولي أول', '0911111111', null, 'father', null);
  student2 := public.create_student(org, br2, 'طالب ثان', null, 'female', '2019-02-01', null, null, null,
                                    'ولي ثان', '0922222222', null, 'mother', null);
  select id into role_bm from public.roles where organization_id = org and key = 'branch_manager';
  perform public.invite_member(org, 'مدير فرع', 'gate-mgr@test.madrasti', role_bm, 'branch', br1);
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', mgr_id, 'email', 'gate-mgr@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.accept_invitations();
  select count(*) into n from public.guardians where organization_id = org;
  if n <> 1 then raise exception 'G10 branch manager sees % guardians', n; end if; passed := passed + 1;
  select count(*) into n from public.student_guardians where organization_id = org;
  if n <> 1 then raise exception 'G10b branch manager sees % guardian links', n; end if; passed := passed + 1;
  update public.guardians set occupation = 'x' where organization_id = org;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'G10c branch manager updated % guardians', n; end if; passed := passed + 1;
  select count(*) into n from public.departments where organization_id = org;
  if n <> 2 then raise exception 'G10d branch manager sees % departments', n; end if; passed := passed + 1;
  select count(*) into n from public.organization_memberships where organization_id = org;
  if n <> 1 then raise exception 'G10e branch manager sees % memberships', n; end if; passed := passed + 1;
  select count(*) into n from public.persons p
   where p.organization_id = org
     and p.id in (select s.person_id from public.students s where s.id = student2);
  if n <> 0 then raise exception 'G10f branch manager reads other-branch student person'; end if; passed := passed + 1;
  select count(*) into n from public.subscriptions where organization_id = org;
  if n <> 0 then raise exception 'G10g branch manager reads subscription'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== suspended organization: direct reads close for the owner too
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org, 'suspended');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', owner_id, 'email', 'gate-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.organizations where id = org;
  if n <> 0 then raise exception 'G11 suspended organization still readable'; end if; passed := passed + 1;
  select count(*) into n from public.my_org_ids() where my_org_ids = org;
  if n <> 0 then raise exception 'G11b my_org_ids leaks suspended organization'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'gate-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org, 'active');
  execute 'reset role';

  -- ===== advisor helper is not API-callable when present (live Supabase)
  select count(*) into n
  from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname = 'rls_auto_enable'
    and (has_function_privilege('anon', p.oid, 'execute')
         or has_function_privilege('authenticated', p.oid, 'execute'));
  if n <> 0 then raise exception 'G12 rls_auto_enable still executable by API roles'; end if; passed := passed + 1;

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
