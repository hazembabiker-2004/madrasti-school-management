-- Madrasti · RLS/RBAC P0 negative tests (branch deny, guardians PII,
-- RBAC RPC-only writes, support_access lifecycle).
-- Companion to supabase-50/unified-rls-fragment.sql; run AFTER the
-- fragment (final 070000) on the full chain, same harness as
-- tenant_isolation.sql: impersonates signed-in users, rolls back by
-- raising at the end. Success ends with: TESTS_PASSED <n> (the chain
-- tree called this marker RLS_P0_PASSED; normalized here because this
-- tree's AGENTS.md and SQL gates require one TESTS_PASSED marker and a
-- pinned count for every suite in supabase/tests/).
-- Two-branch scenario: branch A (denied / other) and branch B (own).
do $$
declare
  pa uuid := gen_random_uuid(); ow uuid := gen_random_uuid();
  mb uuid := gen_random_uuid(); oa uuid := gen_random_uuid();
  ta uuid := gen_random_uuid(); tb uuid := gen_random_uuid();
  sup uuid := gen_random_uuid(); pl uuid := gen_random_uuid();
  org uuid; plan_growth uuid; br_a uuid; br_b uuid;
  role_mgr uuid; role_orgadmin uuid; role_plain uuid; role_owner uuid;
  mem_ow uuid; mem_mb uuid; mem_oa uuid; mem_ta uuid; mem_tb uuid;
  per_ta uuid; per_tb uuid;
  dept_a uuid; dept_b uuid; dept_org uuid;
  stu_a uuid; stu_b uuid; g_a uuid; g_b uuid; g_orphan uuid;
  deny_owner uuid; grant1 uuid; grant2 uuid;
  n integer; ok boolean; passed integer := 0; rep jsonb;
begin
  -- ---------------------------------------------------------- fixtures
  insert into public.user_accounts (id, email) values
    (pa, 'p0-platform@test.madrasti'), (ow, 'p0-owner@test.madrasti'),
    (mb, 'p0-mgrb@test.madrasti'), (oa, 'p0-orgadmin@test.madrasti'),
    (ta, 'p0-targeta@test.madrasti'), (tb, 'p0-targetb@test.madrasti'),
    (sup, 'p0-support@test.madrasti'), (pl, 'p0-plain@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (pa, 'p0-platform@test.madrasti', now()), (ow, 'p0-owner@test.madrasti', now()),
    (mb, 'p0-mgrb@test.madrasti', now()), (oa, 'p0-orgadmin@test.madrasti', now()),
    (ta, 'p0-targeta@test.madrasti', now()), (tb, 'p0-targetb@test.madrasti', now()),
    (sup, 'p0-support@test.madrasti', now()), (pl, 'p0-plain@test.madrasti', now())
  on conflict (id) do update set email = excluded.email,
    email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type) values
    (pa, '00000000-0000-4000-a000-000000000001', 'platform'),
    (sup, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_growth from public.subscription_plans where code = 'growth';

  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'p0-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org := public.create_organization('مدرسة P0', 'P0 School', 'p0-school',
    'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك P0', 'p0-owner@test.madrasti',
    plan_growth, 12);
  execute 'reset role';

  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'p0-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending';
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  insert into public.branches (organization_id, name, code)
    values (org, 'فرع أ', 'A1') returning id into br_a;
  insert into public.branches (organization_id, name, code)
    values (org, 'فرع ب', 'B1') returning id into br_b;
  insert into public.departments (organization_id, branch_id, name, code)
    values (org, br_a, 'قسم أ', 'DA') returning id into dept_a;
  insert into public.departments (organization_id, branch_id, name, code)
    values (org, br_b, 'قسم ب', 'DB') returning id into dept_b;
  insert into public.departments (organization_id, branch_id, name, code)
    values (org, null, 'قسم مؤسسة', 'DO') returning id into dept_org;
  insert into public.organization_features (organization_id, feature_key, enabled)
    values (org, 'reports', true)
  on conflict (organization_id, feature_key) do update set enabled = true;

  select id into role_owner from public.roles
   where organization_id = org and key = 'owner';
  select id into mem_ow from public.organization_memberships
   where organization_id = org and user_id = ow;

  insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org, 'organization', 'p0_mgr', 'مدير فرع P0', 'P0 branch manager')
    returning id into role_mgr;
  insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org, 'organization', 'p0_orgadmin', 'مدير مؤسسة P0', 'P0 org admin')
    returning id into role_orgadmin;
  insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org, 'organization', 'p0_plain', 'عضو P0', 'P0 plain')
    returning id into role_plain;
  insert into public.role_permissions (role_id, permission_key, organization_id)
  select role_mgr, k, org from unnest(array[
    'students.view','students.manage','branches.view','users.view',
    'departments.view','subscriptions.view','users.assign_roles',
    'permissions.manage']) k;
  insert into public.role_permissions (role_id, permission_key, organization_id)
  select role_orgadmin, k, org from unnest(array[
    'users.view','users.update','students.view','students.manage',
    'permissions.manage','users.assign_roles','organizations.manage',
    'branches.view','reports.view','attendance.view']) k;
  insert into public.role_permissions (role_id, permission_key, organization_id)
  select role_plain, k, org from unnest(array[
    'branches.view','students.view']) k;

  -- active memberships (fixture path, as table owner)
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'مدير ب', '0900000001') returning id into per_tb;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per_tb, mb, 'p0-mgrb@test.madrasti', 'active')
    returning id into mem_mb;
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'مدير مؤسسة', '0900000002') returning id into per_tb;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per_tb, oa, 'p0-orgadmin@test.madrasti', 'active')
    returning id into mem_oa;
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'هدف أ', '0900000003') returning id into per_ta;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per_ta, ta, 'p0-targeta@test.madrasti', 'active')
    returning id into mem_ta;
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'هدف ب', '0900000004') returning id into per_tb;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per_tb, tb, 'p0-targetb@test.madrasti', 'active')
    returning id into mem_tb;

  insert into public.user_roles
    (organization_id, membership_id, role_id, scope_type, branch_id)
    values (org, mem_mb, role_mgr, 'branch', br_b),
           (org, mem_oa, role_orgadmin, 'organization', null),
           (org, mem_ta, role_plain, 'branch', br_a),
           (org, mem_tb, role_plain, 'branch', br_b);
  -- mgr B also holds org-wide assign_roles (grant override) and a
  -- branch-access row into A, but an explicit branches.view deny @A.
  insert into public.user_branch_access (organization_id, membership_id, branch_id)
    values (org, mem_mb, br_a);
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id, created_by)
    values (org, mem_mb, 'users.assign_roles', 'grant', null, ow),
           (org, mem_mb, 'branches.view', 'deny', br_a, ow),
           (org, mem_oa, 'users.view', 'deny', br_a, ow),
           (org, mem_oa, 'permissions.manage', 'deny', br_a, ow),
           (org, mem_oa, 'reports.view', 'deny', br_a, ow);
  -- a deny owned by the owner, on target B
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id, created_by)
    values (org, mem_tb, 'students.view', 'deny', br_b, ow)
    returning id into deny_owner;

  -- students + guardians in both branches, plus an orphan guardian
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب أ') returning id into per_ta;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per_ta, br_a, 'enrolled') returning id into stu_a;
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'ولي أ', '0911111111') returning id into per_ta;
  insert into public.guardians (organization_id, person_id, address, occupation)
    values (org, per_ta, 'عنوان أ السري', 'مهنة أ') returning id into g_a;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, is_primary, can_pickup)
    values (org, stu_a, g_a, 'father', true, true);
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب ب') returning id into per_tb;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per_tb, br_b, 'enrolled') returning id into stu_b;
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'ولي ب', '0922222222') returning id into per_tb;
  insert into public.guardians (organization_id, person_id, address, occupation)
    values (org, per_tb, 'عنوان ب', 'مهنة ب') returning id into g_b;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, is_primary, can_pickup)
    values (org, stu_b, g_b, 'mother', true, true);
  insert into public.persons (organization_id, full_name, phone)
    values (org, 'ولي يتيم', '0933333333') returning id into per_tb;
  insert into public.guardians (organization_id, person_id, address)
    values (org, per_tb, 'عنوان يتيم') returning id into g_orphan;

  -- ===== mgr B: branch scope + deny (g2-04 F1/F2/F3, g2-08 F1)
  perform set_config('request.jwt.claims',
    json_build_object('sub', mb, 'email', 'p0-mgrb@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.branches where id = br_a;
  if n <> 0 then raise exception 'P1 denied branch A visible via access row'; end if; passed := passed + 1;
  select count(*) into n from public.branches where id = br_b;
  if n <> 1 then raise exception 'P1b own branch B not visible'; end if; passed := passed + 1;
  begin perform public.grant_branch_access(org, mem_tb, br_a); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P2 denied member granted access into denied branch'; end if; passed := passed + 1;
  select count(*) into n from public.guardians where id = g_a;
  if n <> 0 then raise exception 'P3 cross-branch guardian readable'; end if; passed := passed + 1;
  select count(*) into n from public.guardians where id = g_b;
  if n <> 1 then raise exception 'P3b own-branch guardian not readable'; end if; passed := passed + 1;
  select count(*) into n from public.guardians where id = g_orphan;
  if n <> 0 then raise exception 'P3c orphan guardian readable at branch scope'; end if; passed := passed + 1;
  update public.guardians set address = 'مخترق' where id = g_a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'P4 cross-branch guardian updated'; end if; passed := passed + 1;
  update public.guardians set occupation = 'مهنة محدثة' where id = g_b;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'P4b own-branch guardian not updatable'; end if; passed := passed + 1;
  select count(*) into n from public.student_guardians where guardian_id = g_a;
  if n <> 0 then raise exception 'P5 cross-branch student_guardians readable'; end if; passed := passed + 1;
  select count(*) into n from public.departments where id in (dept_a, dept_org);
  if n <> 0 then raise exception 'P6 other/org departments readable at branch scope'; end if; passed := passed + 1;
  select count(*) into n from public.departments where id = dept_b;
  if n <> 1 then raise exception 'P6b own department not readable'; end if; passed := passed + 1;
  select count(*) into n from public.subscriptions where organization_id = org;
  if n <> 0 then raise exception 'P7 branch subscriptions.view opened billing'; end if; passed := passed + 1;
  if not public.has_permission_any(org, 'students.view') then
    raise exception 'P8 effective-any false while held in branch B'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id, created_by)
    values (org, mem_mb, 'students.view', 'deny', br_b, ow);
  perform set_config('request.jwt.claims',
    json_build_object('sub', mb, 'email', 'p0-mgrb@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_permission_any(org, 'students.view') then
    raise exception 'P8b deny in only scope still counts as any'; end if; passed := passed + 1;
  select count(*) into n from public.guardians where id = g_b;
  if n <> 0 then raise exception 'P8c guardian readable despite sole-scope deny'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  delete from public.user_permission_overrides
   where membership_id = mem_mb and permission_key = 'students.view'
     and effect = 'deny' and branch_id = br_b;

  -- ===== org admin with branch denies (g2-04 F4/F5, g2-06 F3/F4/F6)
  perform set_config('request.jwt.claims',
    json_build_object('sub', oa, 'email', 'p0-orgadmin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.organization_memberships where id = mem_ta;
  if n <> 0 then raise exception 'P9 denied-branch-only membership visible org-wide'; end if; passed := passed + 1;
  select count(*) into n from public.organization_memberships where id = mem_tb;
  if n <> 1 then raise exception 'P9b non-denied membership hidden'; end if; passed := passed + 1;
  begin perform public.remove_permission_override(deny_owner); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10 deleted another admin''s deny'; end if; passed := passed + 1;
  begin perform public.set_permission_override(
      org, mem_tb, 'users.view', 'deny', br_a); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10b managed overrides in denied branch'; end if; passed := passed + 1;
  begin perform public.set_permission_override(
      org, mem_tb, 'permissions.manage', 'deny', null); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10c non-owner org-wide sensitive deny'; end if; passed := passed + 1;
  begin perform public.set_permission_override(
      org, mem_ow, 'students.view', 'grant', null); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10d grant on owner accepted'; end if; passed := passed + 1;
  begin perform public.set_permission_override(
      org, mem_tb, 'platform.organizations.view', 'deny', null); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10e platform override accepted'; end if; passed := passed + 1;
  begin perform public.set_permission_override(
      org, mem_tb, 'students.view', 'grant', br_b, null, now() - interval '1 day');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10f already-expired override accepted'; end if; passed := passed + 1;
  begin perform public.set_permission_override(
      org, mem_tb, 'students.view', 'grant', br_b); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P10g flipped another admin''s deny'; end if; passed := passed + 1;

  -- ===== direct RBAC/support writes are revoked (RPC-only)
  begin insert into public.user_roles
      (organization_id, membership_id, role_id, scope_type)
      values (org, mem_tb, role_plain, 'organization'); ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'P11 direct user_roles insert allowed'; end if; passed := passed + 1;
  begin insert into public.user_permission_overrides
      (organization_id, membership_id, permission_key, effect)
      values (org, mem_tb, 'students.view', 'grant'); ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'P11b direct override insert allowed'; end if; passed := passed + 1;
  begin delete from public.roles where id = role_plain; ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'P11c direct role delete allowed'; end if; passed := passed + 1;
  begin insert into public.support_access_grants
      (organization_id, grantee_user_id, reason, granted_by, expires_at)
      values (org, sup, 'direct write attempt', oa, now() + interval '1 day');
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'P11d direct support grant insert allowed'; end if; passed := passed + 1;
  begin perform public.assign_user_role(
      org, mem_oa, role_plain, 'organization'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P12 self role assignment allowed'; end if; passed := passed + 1;
  begin perform public.assign_user_role(
      org, mem_tb, role_owner, 'organization'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P12b non-owner assigned owner role'; end if; passed := passed + 1;

  -- ===== support_access lifecycle (g2-10 B/C/D)
  begin perform public.grant_support_access(
      org, oa, 'self grant attempt', now() + interval '1 day'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P13 support self-grant allowed'; end if; passed := passed + 1;
  begin perform public.grant_support_access(
      org, pl, 'non platform grantee', now() + interval '1 day'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P13b support grant to non-platform user'; end if; passed := passed + 1;
  grant1 := public.grant_support_access(
    org, sup, 'diagnose tenant issue', now() + interval '1 day');
  grant2 := public.grant_support_access(
    org, sup, 'diagnose tenant issue again', now() + interval '2 days');
  if grant1 = grant2 then raise exception 'P13c re-grant reused row'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into n from public.support_access_grants
   where organization_id = org and grantee_user_id = sup and revoked_at is null;
  if n <> 1 then raise exception 'P13d % active support grants for pair', n; end if; passed := passed + 1;
  begin insert into public.support_access_grants
      (organization_id, grantee_user_id, reason, granted_by, expires_at)
      values (org, sup, 'duplicate active grant', ow, now() + interval '1 day');
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'P13e duplicate active support grant allowed'; end if; passed := passed + 1;

  perform set_config('request.jwt.claims',
    json_build_object('sub', sup, 'email', 'p0-support@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_support_access(org) then
    raise exception 'P14 active support grant not effective'; end if; passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims',
    json_build_object('sub', oa, 'email', 'p0-orgadmin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  n := public.revoke_support_access(org, sup);
  if n <> 1 then raise exception 'P14b revoke cancelled % grants', n; end if; passed := passed + 1;
  begin update public.support_access_grants set revoked_at = null
     where id = grant2; ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'P14c direct reactivation allowed'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  begin update public.support_access_grants set revoked_at = null
     where id = grant2; ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'P14d trigger allowed reactivation'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims',
    json_build_object('sub', sup, 'email', 'p0-support@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_support_access(org) then
    raise exception 'P14e support access survived revoke'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== PII column + reports branch deny
  if has_column_privilege('authenticated', 'public.devices', 'push_token', 'select') then
    raise exception 'P15 devices.push_token readable by authenticated'; end if; passed := passed + 1;
  if has_column_privilege('authenticated', 'public.persons', 'national_id', 'select') then
    raise exception 'P15b persons.national_id readable by authenticated'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims',
    json_build_object('sub', oa, 'email', 'p0-orgadmin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin rep := public.advanced_report(
      org, 'attendance', current_date - 30, current_date, br_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'P16 report for reports.view-denied branch allowed'; end if; passed := passed + 1;
  rep := public.advanced_report(
    org, 'attendance', current_date - 30, current_date, br_b);
  if rep is null then raise exception 'P16b report for allowed branch failed'; end if; passed := passed + 1;
  execute 'reset role';

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
