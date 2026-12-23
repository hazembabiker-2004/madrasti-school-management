-- Madrasti · Phase 01 database tests.
-- Runs as one block against the real schema and policies, impersonating signed-in users,
-- then rolls everything back by raising at the end. Success ends with: TESTS_PASSED <n>.
do $$
declare
  admin_id uuid := gen_random_uuid(); ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  org_a uuid; org_b uuid; plan_growth uuid; plan_starter uuid;
  br_a1 uuid; br_a2 uuid; br_b1 uuid; role_bm uuid; role_owner_a uuid; role_custom uuid; scheme_a uuid;
  mem_c uuid; n integer; t text; ids text[]; passed integer := 0; ok boolean;
  yr_a uuid; term_a uuid; stage_a uuid; grade_a uuid; section_a uuid; student_a uuid; student_a2 uuid;
  staff_a uuid; enroll_a uuid; enroll_a2 uuid; scheme_staff uuid;
  sess_a uuid; rec_a uuid; ud uuid := gen_random_uuid(); mem_d uuid; role_teacher uuid;
  assess_a uuid; assess_b uuid; subj_a uuid; gscore_a uuid; pct numeric;
  room_a uuid; entry_a uuid; section_b2 uuid;
  fee_a uuid; disc_a uuid; inv_a uuid; inv_b uuid; pay_a uuid; amt numeric;
begin
  insert into public.user_accounts (id, email) values
    (admin_id, 'admin@test.madrasti'), (ua, 'owner-a@test.madrasti'), (ub, 'owner-b@test.madrasti'), (uc, 'manager-c@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (admin_id, 'admin@test.madrasti', now()), (ua, 'owner-a@test.madrasti', now()),
    (ub, 'owner-b@test.madrasti', now()), (uc, 'manager-c@test.madrasti', now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type) values (admin_id, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_growth from public.subscription_plans where code = 'growth';
  select id into plan_starter from public.subscription_plans where code = 'starter';

  -- helper pattern: impersonate a signed-in user
  -- ===== 1. Authentication: an anonymous caller has no rights
  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role authenticated';
  begin perform public.accept_invitations(); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T1 unauthenticated accept_invitations must fail'; end if; passed := passed + 1;
  select count(*) into n from public.organizations; if n <> 0 then raise exception 'T1b anonymous sees organizations'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 2. Organization creation is platform-only
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_organization('مدرسة اختبار', 'X', 'x-test-org', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'X', 'x@test.madrasti', plan_growth, 12);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T2 non-platform user created an organization'; end if; passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org_a := public.create_organization('مدارس النيل', 'Nile Schools', 'test-nile', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك أ', 'owner-a@test.madrasti', plan_growth, 12);
  org_b := public.create_organization('مدارس الخرطوم', 'Khartoum Schools', 'test-khartoum', 'SD', 'USD', 'ar', 'Africa/Khartoum', 'مالك ب', 'owner-b@test.madrasti', plan_starter, 12);
  select count(*) into n from public.organizations where id in (org_a, org_b); if n <> 2 then raise exception 'T2b platform admin cannot see organizations'; end if; passed := passed + 1;
  -- platform staff cannot read people or memberships inside a tenant
  select count(*) into n from public.persons where organization_id = org_a; if n <> 0 then raise exception 'T2c platform admin reads tenant persons'; end if; passed := passed + 1;
  select count(*) into n from public.organization_memberships where organization_id = org_a; if n <> 0 then raise exception 'T2d platform admin reads tenant memberships'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 3. Membership validation: invitations are accepted by verified email only
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_permission(org_a, 'branches.create') then raise exception 'T3 invited-but-not-accepted member has permissions'; end if; passed := passed + 1;
  n := public.accept_invitations(); if n <> 1 then raise exception 'T3b owner A accepted % invitations', n; end if; passed := passed + 1;
  if not public.has_permission(org_a, 'branches.create') then raise exception 'T3c owner A lacks branches.create'; end if; passed := passed + 1;
  if public.has_permission(org_b, 'branches.view') then raise exception 'T3d owner A has permission in org B'; end if; passed := passed + 1;

  -- ===== 4. Branches inside own organization
  insert into public.branches (organization_id, name, code) values (org_a, 'فرع أم درمان', '01') returning id into br_a1;
  insert into public.branches (organization_id, name, code) values (org_a, 'فرع بحري', '02') returning id into br_a2;
  begin insert into public.branches (organization_id, name, code) values (org_a, 'مكرر', '01'); ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'T4 duplicate branch code allowed'; end if; passed := passed + 1;
  select id into role_bm from public.roles where organization_id = org_a and key = 'branch_manager';
  select id into role_owner_a from public.roles where organization_id = org_a and key = 'owner';
  select id into scheme_a from public.identifier_schemes where organization_id = org_a and entity_type = 'student';
  mem_c := public.invite_member(org_a, 'مدير الفرع ج', 'manager-c@test.madrasti', role_bm, 'branch', br_a1);
  execute 'reset role';

  -- ===== 5. Organization isolation: owner B attacks organization A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.accept_invitations();
  select count(*) into n from public.organizations; if n <> 1 then raise exception 'T5 owner B sees % organizations', n; end if; passed := passed + 1;
  select count(*) into n from public.branches where organization_id = org_a; if n <> 0 then raise exception 'T5b owner B reads branches of A'; end if; passed := passed + 1;
  select count(*) into n from public.persons where organization_id = org_a; if n <> 0 then raise exception 'T5c owner B reads persons of A'; end if; passed := passed + 1;
  select count(*) into n from public.organization_memberships where organization_id = org_a; if n <> 0 then raise exception 'T5d owner B reads memberships of A'; end if; passed := passed + 1;
  select count(*) into n from public.roles where organization_id = org_a; if n <> 0 then raise exception 'T5e owner B reads roles of A'; end if; passed := passed + 1;
  select count(*) into n from public.audit_logs where organization_id = org_a; if n <> 0 then raise exception 'T5f owner B reads audit of A'; end if; passed := passed + 1;
  select count(*) into n from public.identifier_schemes where organization_id = org_a; if n <> 0 then raise exception 'T5g owner B reads schemes of A'; end if; passed := passed + 1;
  begin insert into public.branches (organization_id, name, code) values (org_a, 'اختراق', '99'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T5h owner B inserted a branch into A'; end if; passed := passed + 1;
  update public.branches set name = 'مخترق' where id = br_a1; get diagnostics n = row_count;
  if n <> 0 then raise exception 'T5i owner B updated a branch of A'; end if; passed := passed + 1;
  update public.organizations set name = 'مخترق' where id = org_a; get diagnostics n = row_count;
  if n <> 0 then raise exception 'T5j owner B updated organization A'; end if; passed := passed + 1;
  begin perform public.generate_identifier(scheme_a); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T5k owner B issued an identifier in A'; end if; passed := passed + 1;
  begin perform public.invite_member(org_a, 'دخيل', 'intruder@test.madrasti', null); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T5l owner B invited a member into A'; end if; passed := passed + 1;
  begin insert into public.user_roles (organization_id, membership_id, role_id, scope_type) values (org_a, mem_c, role_owner_a, 'organization'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T5m owner B assigned a role in A'; end if; passed := passed + 1;
  select count(*) into n from public.my_permissions(org_a); if n <> 0 then raise exception 'T5n owner B has effective permissions in A'; end if; passed := passed + 1;

  -- ===== 6. Subscription limits (starter plan: one branch)
  insert into public.branches (organization_id, name, code) values (org_b, 'الفرع الرئيسي', '01') returning id into br_b1;
  begin insert into public.branches (organization_id, name, code) values (org_b, 'فرع ثان', '02'); ok := false;
  exception when others then ok := (sqlerrm = 'LIMIT_BRANCHES_REACHED'); end;
  if not ok then raise exception 'T6 branch limit not enforced'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 7. Cross-tenant relationships are rejected by the database itself
  begin insert into public.departments (organization_id, branch_id, name, code) values (org_b, br_a1, 'قسم', 'D1'); ok := false;
  exception when foreign_key_violation then ok := true; end;
  if not ok then raise exception 'T7 cross-tenant department->branch allowed'; end if; passed := passed + 1;
  begin insert into public.user_roles (organization_id, membership_id, role_id, scope_type)
        select org_b, m.id, role_owner_a, 'organization' from public.organization_memberships m where m.organization_id = org_b limit 1; ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T7b cross-tenant role assignment allowed'; end if; passed := passed + 1;

  -- ===== 8. Branch scope and privilege escalation: branch manager C (branch A1 only)
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.accept_invitations();
  select count(*) into n from public.branches; if n <> 1 then raise exception 'T8 branch manager sees % branches', n; end if; passed := passed + 1;
  update public.branches set address = 'شارع النيل' where id = br_a1; get diagnostics n = row_count;
  if n <> 1 then raise exception 'T8b branch manager cannot edit own branch'; end if; passed := passed + 1;
  update public.branches set address = 'x' where id = br_a2; get diagnostics n = row_count;
  if n <> 0 then raise exception 'T8c branch manager edited another branch'; end if; passed := passed + 1;
  begin insert into public.branches (organization_id, name, code) values (org_a, 'جديد', '03'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T8d branch manager created a branch'; end if; passed := passed + 1;
  begin insert into public.user_roles (organization_id, membership_id, role_id, scope_type) values (org_a, mem_c, role_owner_a, 'organization'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T8e branch manager promoted himself to owner'; end if; passed := passed + 1;
  begin insert into public.role_permissions (role_id, permission_key) values (role_bm, 'roles.delete'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T8f branch manager widened his own role'; end if; passed := passed + 1;
  begin update public.audit_logs set action = 'x'; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T8g audit log is editable'; end if; passed := passed + 1;
  begin delete from public.audit_logs; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T8h audit log is deletable'; end if; passed := passed + 1;
  begin update public.user_accounts set status = 'active' where id = uc; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T8j a user can change their own account status'; end if; passed := passed + 1;
  begin update public.branches set organization_id = org_b where id = br_a1; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T8k a branch can be moved to another organization'; end if; passed := passed + 1;
  t := public.generate_identifier(scheme_a, br_a1);
  begin perform public.generate_identifier(scheme_a, br_a2); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T8i branch manager issued an identifier for another branch'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 9. Custom roles, permission evaluation, overrides (owner A)
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  insert into public.roles (organization_id, scope, key, name_ar, name_en) values (org_a, 'organization', 'auditor', 'مدقق', 'Auditor') returning id into role_custom;
  insert into public.role_permissions (role_id, permission_key) values (role_custom, 'audit_logs.view');
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type) values (org_a, mem_c, role_custom, 'organization');
  begin insert into public.role_permissions (role_id, permission_key) values (role_owner_a, 'audit_logs.view'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T9 system owner role was edited'; end if; passed := passed + 1;
  begin insert into public.role_permissions (role_id, permission_key) values (role_custom, 'platform.organizations.manage'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T9b platform permission added to an organization role'; end if; passed := passed + 1;
  begin update public.organizations set status = 'archived' where id = org_a; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T9f an owner can change the organization status directly'; end if; passed := passed + 1;
  begin update public.roles set is_system = false where id = role_owner_a; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T9g a system role can be unlocked'; end if; passed := passed + 1;
  begin update public.subscriptions set max_branches_override = 999 where organization_id = org_a; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T9h an owner can raise their own plan limits'; end if; passed := passed + 1;
  begin delete from public.user_roles where membership_id = public.current_membership(org_a) and role_id = role_owner_a; ok := false;
  exception when others then ok := (sqlerrm = 'LAST_OWNER'); end;
  if not ok then raise exception 'T9c last owner removed'; end if; passed := passed + 1;
  insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect) values (org_a, mem_c, 'branches.view', 'deny');
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'audit_logs.view') then raise exception 'T9d custom role permission not effective'; end if; passed := passed + 1;
  select count(*) into n from public.branches; if n <> 0 then raise exception 'T9e deny override ignored (% branches visible)', n; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 10. Identifier sequence: unique, ordered, formatted
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select array_agg(public.generate_identifier(scheme_a)) into ids from generate_series(1, 25);
  select count(distinct x) into n from unnest(ids) x; if n <> 25 then raise exception 'T10 duplicate identifiers issued'; end if; passed := passed + 1;
  if ids[25] !~ '^STD-[0-9]{4}-00026$' then raise exception 'T10b unexpected identifier format %', ids[25]; end if; passed := passed + 1;
  begin perform public.assign_manual_identifier(scheme_a, ids[1]); ok := false; exception when others then ok := (sqlerrm = 'IDENTIFIER_TAKEN'); end;
  if not ok then raise exception 'T10c duplicate manual identifier accepted'; end if; passed := passed + 1;

  -- ===== 11. Audit logging
  select count(*) into n from public.audit_logs where organization_id = org_a and action = 'branches.insert' and actor_user_id = ua;
  if n <> 2 then raise exception 'T11 expected 2 branch audit events, got %', n; end if; passed := passed + 1;
  select count(*) into n from public.audit_logs where organization_id = org_a and action in ('roles.insert', 'role_permissions.insert', 'user_roles.insert', 'user_permission_overrides.insert', 'organization_memberships.insert');
  if n < 5 then raise exception 'T11b role/permission/membership events missing (%)', n; end if; passed := passed + 1;
  select count(*) into n from public.audit_logs where metadata::text ~* 'password|token|secret';
  if n <> 0 then raise exception 'T11c secrets found in audit metadata'; end if; passed := passed + 1;

  -- ===== 12. Suspension: membership and organization
  perform public.set_membership_status(mem_c, 'suspended');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_permission_any(org_a, 'audit_logs.view') then raise exception 'T12 suspended member keeps access'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'suspended');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.branches; if n <> 0 then raise exception 'T12b suspended organization still readable'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 13. Phase 06 security closure
  execute 'reset role';
  -- bootstrap cannot be replayed once a platform admin exists
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.claim_platform_admin(); ok := false;
  exception when others then ok := (sqlerrm = 'ALREADY_CLAIMED'); end;
  if not ok then raise exception 'T13 platform admin claim replayed'; end if; passed := passed + 1;
  execute 'reset role';

  -- unconfirmed email cannot accept an invitation
  declare ue uuid := gen_random_uuid(); pe uuid;
  begin
    insert into auth.users (id, email, email_confirmed_at) values (ue, 'unconfirmed@test.madrasti', null)
    on conflict (id) do update set email_confirmed_at = null;
    insert into public.persons (organization_id, full_name, email) values (org_a, 'غير مؤكد', 'unconfirmed@test.madrasti') returning id into pe;
    insert into public.organization_memberships (organization_id, person_id, invite_email, status)
    values (org_a, pe, 'unconfirmed@test.madrasti', 'invited');
    perform set_config('request.jwt.claims', json_build_object('sub', ue, 'email', 'unconfirmed@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.accept_invitations(); ok := false;
    exception when others then ok := (sqlerrm = 'EMAIL_NOT_CONFIRMED'); end;
    if not ok then raise exception 'T13b unconfirmed email accepted an invitation'; end if; passed := passed + 1;
    execute 'reset role';
  end;

  -- partial platform grants cannot act alone; subscription caps hold in SQL
  declare up uuid := gen_random_uuid(); us uuid := gen_random_uuid(); r_manage uuid; r_subs uuid;
  begin
    insert into public.user_accounts (id, email) values (up, 'partial@test.madrasti'), (us, 'subs@test.madrasti');
    insert into auth.users (id, email, email_confirmed_at) values
      (up, 'partial@test.madrasti', now()), (us, 'subs@test.madrasti', now())
    on conflict (id) do update set email_confirmed_at = excluded.email_confirmed_at;
    insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (null, 'platform', 'test_manage_only', 'اختبار', 'Test manage only') returning id into r_manage;
    insert into public.role_permissions (role_id, permission_key) values (r_manage, 'platform.organizations.manage');
    insert into public.user_roles (user_id, role_id, scope_type) values (up, r_manage, 'platform');
    insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (null, 'platform', 'test_subs_only', 'اختبار', 'Test subs only') returning id into r_subs;
    insert into public.role_permissions (role_id, permission_key) values (r_subs, 'platform.subscriptions.manage');
    insert into public.user_roles (user_id, role_id, scope_type) values (us, r_subs, 'platform');

    perform set_config('request.jwt.claims', json_build_object('sub', up, 'email', 'partial@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.create_organization('جزئي', 'Partial', 'partial-org', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'جزئي', 'partial-owner@test.madrasti', plan_growth, 12);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T13c manage-only grant created a tenant with subscription and owner'; end if; passed := passed + 1;
    begin perform public.platform_set_organization_status(org_b, 'suspended'); ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T13d manage-only grant changed organization status'; end if; passed := passed + 1;
    execute 'reset role';

    perform set_config('request.jwt.claims', json_build_object('sub', us, 'email', 'subs@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.platform_assign_subscription(org_b, plan_growth, 'active', current_date + 365); ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T13e subscriptions-only grant assigned blindly'; end if; passed := passed + 1;
    execute 'reset role';
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.platform_assign_subscription(org_b, plan_growth, 'active', (current_date + interval '6 years')::date); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_PERIOD'); end;
  if not ok then raise exception 'T13f subscription period beyond five years accepted'; end if; passed := passed + 1;
  begin perform public.platform_assign_subscription(org_b, plan_growth, 'active', current_date + 365, 100001, null); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_LIMIT'); end;
  if not ok then raise exception 'T13g subscription override beyond cap accepted'; end if; passed := passed + 1;
  begin
    perform public.create_organization('محجوز', 'Reserved', 'admin', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'محجوز', 'reserved@test.madrasti', plan_growth, 12);
    ok := false;
  exception when others then ok := (sqlerrm = 'RESERVED_SLUG'); end;
  if not ok then raise exception 'T13h reserved slug accepted'; end if; passed := passed + 1;
  execute 'reset role';

  -- inactive plans and the bootstrap allowlist stay hidden; bucket is private
  insert into public.subscription_plans (code, name_ar, name_en, is_active) values ('hidden_test', 'مخفية', 'Hidden', false);
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.subscription_plans where code = 'hidden_test';
  if n <> 0 then raise exception 'T13i inactive plan visible to tenants'; end if; passed := passed + 1;
  begin perform bootstrap_admin_email from public.platform_settings; ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T13j bootstrap allowlist readable through the API'; end if; passed := passed + 1;
  execute 'reset role';
  select count(*) into n from storage.buckets
   where id = 'org-assets' and not public and file_size_limit = 2097152
     and allowed_mime_types = array['image/png','image/jpeg','image/webp'];
  if n <> 1 then raise exception 'T13k org-assets bucket missing, public, or unlimited'; end if; passed := passed + 1;

  -- ===== 14. Phase 07 school core
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'active');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.set_membership_status(mem_c, 'active');
  if not public.has_permission(org_a, 'students.manage') then raise exception 'T14 owner lacks students.manage'; end if; passed := passed + 1;
  select count(*) into n from public.roles where organization_id = org_a and key in ('academic_admin','teacher');
  if n <> 2 then raise exception 'T14b academic starter roles missing (%)', n; end if; passed := passed + 1;
  select id into scheme_staff from public.identifier_schemes where organization_id = org_a and entity_type = 'staff';
  if scheme_staff is null then raise exception 'T14c staff identifier scheme missing'; end if; passed := passed + 1;

  insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status, is_current)
  values (org_a, 'العام 2026-2027', '2026-2027', '2026-09-01', '2027-06-30', 'active', true) returning id into yr_a;
  begin
    insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status, is_current)
    values (org_a, 'عام آخر', '2027-2028', '2027-09-01', '2028-06-30', 'active', true);
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'T14d two current academic years allowed'; end if; passed := passed + 1;
  insert into public.academic_terms (organization_id, academic_year_id, name, code, starts_on, ends_on, status, sort_order)
  values (org_a, yr_a, 'الفصل الأول', 'T1', '2026-09-01', '2027-01-15', 'active', 1) returning id into term_a;
  begin
    insert into public.academic_terms (organization_id, academic_year_id, name, code, starts_on, ends_on)
    values (org_a, yr_a, 'خارج العام', 'TX', '2027-07-01', '2027-08-01');
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_OUTSIDE_YEAR'); end;
  if not ok then raise exception 'T14e term outside its year accepted'; end if; passed := passed + 1;

  insert into public.education_stages (organization_id, name, code, sort_order)
  values (org_a, 'الابتدائية', 'PRIMARY', 1) returning id into stage_a;
  insert into public.grade_levels (organization_id, stage_id, name, code, sort_order)
  values (org_a, stage_a, 'الصف الأول', 'G1', 1) returning id into grade_a;
  insert into public.subjects (organization_id, stage_id, grade_level_id, name, code, weekly_periods)
  values (org_a, stage_a, grade_a, 'الرياضيات', 'MATH', 5);
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
  values (org_a, br_a1, grade_a, yr_a, 'أ', 'A', 1) returning id into section_a;

  student_a := public.create_student(org_a, br_a1, 'طالب أول', null, 'male', '2019-05-01', null, null, null,
                                     'ولي أمر أول', '0912345678', null, 'father', scheme_a);
  select count(*) into n from public.student_guardians sg
    join public.guardians g on g.id = sg.guardian_id
   where sg.student_id = student_a and sg.is_primary;
  if n <> 1 then raise exception 'T14f primary guardian link missing'; end if; passed := passed + 1;
  select count(*) into n from public.issued_identifiers ii
    join public.students s on s.person_id = ii.person_id
   where s.id = student_a and ii.scheme_id = scheme_a;
  if n <> 1 then raise exception 'T14g student identifier not issued'; end if; passed := passed + 1;
  staff_a := public.create_staff_member(org_a, br_a1, 'معلمة أولى', null, 'teacher', null, null,
                                        null, null, 'female', '2026-08-01', 'بكالوريوس', 'رياضيات', scheme_staff);
  select count(*) into n from public.issued_identifiers ii
    join public.staff_members m on m.person_id = ii.person_id
   where m.id = staff_a and ii.scheme_id = scheme_staff;
  if n <> 1 then raise exception 'T14h staff identifier not issued'; end if; passed := passed + 1;
  update public.class_sections set homeroom_staff_id = staff_a where id = section_a;

  insert into public.enrollments (organization_id, student_id, academic_year_id, academic_term_id, class_section_id, branch_id, status)
  values (org_a, student_a, yr_a, term_a, section_a, br_a1, 'applied') returning id into enroll_a;
  begin update public.enrollments set status = 'enrolled' where id = enroll_a; ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ENROLLMENT_TRANSITION'); end;
  if not ok then raise exception 'T14i applied jumped straight to enrolled'; end if; passed := passed + 1;
  update public.enrollments set status = 'accepted' where id = enroll_a;
  update public.enrollments set status = 'enrolled' where id = enroll_a;
  select count(*) into n from public.students where id = student_a and status = 'enrolled';
  if n <> 1 then raise exception 'T14j student status not synced to enrolled'; end if; passed := passed + 1;

  student_a2 := public.create_student(org_a, br_a1, 'طالب ثان', null, 'female', '2019-07-01');
  insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
  values (org_a, student_a2, yr_a, section_a, br_a1, 'accepted') returning id into enroll_a2;
  begin update public.enrollments set status = 'enrolled' where id = enroll_a2; ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_FULL'); end;
  if not ok then raise exception 'T14k section capacity not enforced'; end if; passed := passed + 1;
  begin
    insert into public.enrollments (organization_id, student_id, academic_year_id, branch_id, status)
    values (org_a, student_a2, yr_a, br_a1, 'applied');
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'T14l second live enrollment allowed'; end if; passed := passed + 1;
  execute 'reset role';

  -- plan student limit: shrink the growth plan to the one enrolled student
  update public.subscription_plans set max_students = 1 where code = 'growth';
  update public.class_sections set capacity = 40 where id = section_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin update public.enrollments set status = 'enrolled' where id = enroll_a2; ok := false;
  exception when others then ok := (sqlerrm = 'LIMIT_STUDENTS_REACHED'); end;
  if not ok then raise exception 'T14m plan student limit not enforced'; end if; passed := passed + 1;
  execute 'reset role';
  update public.subscription_plans set max_students = 2000 where code = 'growth';

  -- cross-tenant: owner B cannot read or write school data of A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.students where organization_id = org_a;
  if n <> 0 then raise exception 'T14n owner B reads students of A'; end if; passed := passed + 1;
  select count(*) into n from public.class_sections where organization_id = org_a;
  if n <> 0 then raise exception 'T14o owner B reads sections of A'; end if; passed := passed + 1;
  select count(*) into n from public.enrollments where organization_id = org_a;
  if n <> 0 then raise exception 'T14p owner B reads enrollments of A'; end if; passed := passed + 1;
  begin perform public.create_student(org_a, br_a1, 'طالب دخيل'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T14q owner B created a student in A'; end if; passed := passed + 1;
  begin
    insert into public.academic_years (organization_id, name, code, starts_on, ends_on)
    values (org_a, 'عام دخيل', 'HACK', '2026-09-01', '2027-06-30');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T14r owner B inserted an academic year into A'; end if; passed := passed + 1;
  execute 'reset role';
  begin
    insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
    values (org_b, br_b1, grade_a, yr_a, 'دخيلة', 'X');
    ok := false;
  exception when foreign_key_violation then ok := true; end;
  if not ok then raise exception 'T14s cross-tenant section links allowed'; end if; passed := passed + 1;

  -- branch scope: manager C (branch A1) manages students there, not in A2
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.create_student(org_a, br_a1, 'طالب فرع المدير');
  begin perform public.create_student(org_a, br_a2, 'طالب فرع آخر'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T14t branch manager created a student in another branch'; end if; passed := passed + 1;
  select count(*) into n from public.students where branch_id = br_a2;
  if n <> 0 then raise exception 'T14u branch manager reads another branch students'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 15. Phase 08 attendance
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  update public.academic_years set starts_on = current_date - 30, ends_on = current_date + 300 where id = yr_a;
  update public.academic_terms set starts_on = current_date - 30, ends_on = current_date + 120 where id = term_a;
  if not public.has_permission(org_a, 'attendance.approve') then raise exception 'T15 owner lacks attendance.approve'; end if; passed := passed + 1;
  sess_a := public.open_attendance_session(org_a, section_a, current_date, 'daily', null, null, staff_a);
  select count(*) into n from public.attendance_records where session_id = sess_a and status is null;
  if n <> 1 then raise exception 'T15b roster snapshot wrong (%)', n; end if; passed := passed + 1;
  if public.open_attendance_session(org_a, section_a, current_date) <> sess_a then
    raise exception 'T15c reopening same session not idempotent'; end if; passed := passed + 1;
  begin
    perform public.save_attendance(sess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'late')));
    ok := false;
  exception when others then ok := (sqlerrm = 'MINUTES_LATE_REQUIRED'); end;
  if not ok then raise exception 'T15d late without minutes accepted'; end if; passed := passed + 1;
  begin perform public.close_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ATTENDANCE_INCOMPLETE'); end;
  if not ok then raise exception 'T15e incomplete sheet closed'; end if; passed := passed + 1;
  perform public.save_attendance(sess_a, jsonb_build_array(jsonb_build_object(
    'student_id', student_a, 'status', 'present')));
  perform public.close_attendance_session(sess_a);
  begin
    perform public.save_attendance(sess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'absent')));
    ok := false;
  exception when others then ok := (sqlerrm = 'SESSION_NOT_OPEN'); end;
  if not ok then raise exception 'T15f closed session edited directly'; end if; passed := passed + 1;
  select id into rec_a from public.attendance_records where session_id = sess_a and student_id = student_a;
  begin perform public.correct_attendance_record(rec_a, 'absent', ''); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T15g correction without reason accepted'; end if; passed := passed + 1;
  perform public.correct_attendance_record(rec_a, 'excused', 'عذر طبي موثق');
  select count(*) into n from public.attendance_corrections
   where record_id = rec_a and old_status = 'present' and new_status = 'excused';
  if n <> 1 then raise exception 'T15h correction trail missing'; end if; passed := passed + 1;
  perform public.approve_attendance_session(sess_a);
  begin perform public.reopen_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'SESSION_APPROVED'); end;
  if not ok then raise exception 'T15i approved session reopened'; end if; passed := passed + 1;
  select excused_count into n from public.attendance_summary(org_a, current_date - 1, current_date + 1)
   where student_id = student_a;
  if n <> 1 then raise exception 'T15j summary excused count wrong (%)', n; end if; passed := passed + 1;
  begin
    insert into public.attendance_sessions
      (organization_id, branch_id, class_section_id, academic_year_id, session_date)
    values (org_a, br_a1, section_a, yr_a, current_date);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T15k direct session insert allowed'; end if; passed := passed + 1;
  execute 'reset role';

  -- homeroom teacher: teacher role scoped to the other branch, yet her own
  -- section sheet is reachable; approval is not.
  insert into public.user_accounts (id, email) values (ud, 'teacher-d@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at)
  values (ud, 'teacher-d@test.madrasti', now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.organization_memberships (organization_id, person_id, user_id, invite_email, status)
  select org_a, sm.person_id, ud, 'teacher-d@test.madrasti', 'active'
    from public.staff_members sm where sm.id = staff_a
  returning id into mem_d;
  select id into role_teacher from public.roles where organization_id = org_a and key = 'teacher';
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type, branch_id)
  values (org_a, mem_d, role_teacher, 'branch', br_a2);
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.is_homeroom_teacher(org_a, section_a) then
    raise exception 'T15l homeroom link not detected'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_sessions where id = sess_a;
  if n <> 1 then raise exception 'T15m homeroom teacher cannot read own sheet'; end if; passed := passed + 1;
  perform public.open_attendance_session(org_a, section_a, current_date, 'period', 1);
  begin perform public.approve_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T15n homeroom teacher approved own sheet'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and opens nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.attendance_sessions where organization_id = org_a;
  if n <> 0 then raise exception 'T15o owner B reads attendance of A'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_records where organization_id = org_a;
  if n <> 0 then raise exception 'T15p owner B reads attendance records of A'; end if; passed := passed + 1;
  begin perform public.open_attendance_session(org_a, section_a, current_date, 'period', 2); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T15q owner B opened attendance in A'; end if; passed := passed + 1;
  execute 'reset role';


  -- ===== 16. Phase 09 grades
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select id into subj_a from public.subjects where organization_id = org_a and code = 'MATH';
  if not public.has_permission(org_a, 'grades.publish') then raise exception 'T16 owner lacks grades.publish'; end if; passed := passed + 1;
  assess_a := public.create_grade_assessment(org_a, section_a, subj_a, term_a,
    'اختبار رياضيات', 'test', 20, 40, current_date, staff_a);
  select count(*) into n from public.grade_scores where assessment_id = assess_a and status is null;
  if n <> 1 then raise exception 'T16b roster snapshot wrong (%)', n; end if; passed := passed + 1;
  begin
    perform public.save_grade_scores(assess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'scored', 'score', 25)));
    ok := false;
  exception when others then ok := (sqlerrm = 'SCORE_ABOVE_MAX'); end;
  if not ok then raise exception 'T16c score above max accepted'; end if; passed := passed + 1;
  begin perform public.close_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'GRADES_INCOMPLETE'); end;
  if not ok then raise exception 'T16d incomplete assessment closed'; end if; passed := passed + 1;
  perform public.save_grade_scores(assess_a, jsonb_build_array(jsonb_build_object(
    'student_id', student_a, 'status', 'scored', 'score', 16)));
  perform public.close_grade_assessment(assess_a);
  begin
    perform public.save_grade_scores(assess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'scored', 'score', 10)));
    ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_OPEN'); end;
  if not ok then raise exception 'T16e closed assessment edited directly'; end if; passed := passed + 1;
  begin perform public.publish_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_APPROVED'); end;
  if not ok then raise exception 'T16f unapproved assessment published'; end if; passed := passed + 1;
  select id into gscore_a from public.grade_scores where assessment_id = assess_a and student_id = student_a;
  begin perform public.correct_grade_score(gscore_a, 'scored', '', 18); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T16g correction without reason accepted'; end if; passed := passed + 1;
  perform public.correct_grade_score(gscore_a, 'scored', 'إعادة تصحيح موثقة', 18);
  select count(*) into n from public.grade_corrections
   where score_id = gscore_a and old_score = 16 and new_score = 18;
  if n <> 1 then raise exception 'T16h correction trail missing'; end if; passed := passed + 1;
  perform public.approve_grade_assessment(assess_a);
  begin perform public.reopen_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_APPROVED'); end;
  if not ok then raise exception 'T16i approved assessment reopened'; end if; passed := passed + 1;
  select count(*) into n from public.grade_results(org_a, section_a, term_a);
  if n <> 0 then raise exception 'T16j unpublished results leaked'; end if; passed := passed + 1;
  perform public.publish_grade_assessment(assess_a);
  select percent into pct from public.grade_results(org_a, section_a, term_a)
   where student_id = student_a and subject_id = subj_a;
  if pct <> 90 then raise exception 'T16k weighted percent wrong (%)', pct; end if; passed := passed + 1;
  begin
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id, academic_year_id, academic_term_id, title, max_score)
    values (org_a, br_a1, section_a, subj_a, yr_a, term_a, 'دخيل', 10);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T16l direct assessment insert allowed'; end if; passed := passed + 1;
  execute 'reset role';

  -- subject teacher (role scoped to the other branch): own assessment is
  -- reachable for record, approval/publish are not.
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.is_assessment_teacher(org_a, assess_a) then
    raise exception 'T16m subject teacher link not detected'; end if; passed := passed + 1;
  select count(*) into n from public.grade_assessments where id = assess_a;
  if n <> 1 then raise exception 'T16n subject teacher cannot read own assessment'; end if; passed := passed + 1;
  assess_b := public.create_grade_assessment(org_a, section_a, subj_a, term_a,
    'واجب رياضيات', 'assignment', 10, 10, current_date, staff_a);
  begin perform public.approve_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16o subject teacher approved own assessment'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and creates nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.grade_assessments where organization_id = org_a;
  if n <> 0 then raise exception 'T16p owner B reads assessments of A'; end if; passed := passed + 1;
  select count(*) into n from public.grade_scores where organization_id = org_a;
  if n <> 0 then raise exception 'T16q owner B reads scores of A'; end if; passed := passed + 1;
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a, 'دخيل', 'test', 10, 10, current_date, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16r owner B created assessment in A'; end if; passed := passed + 1;
  execute 'reset role';


  -- ===== 17. Phase 10 timetable
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'timetable.manage') then raise exception 'T17 owner lacks timetable.manage'; end if; passed := passed + 1;
  room_a := public.save_timetable_room(org_a, null, br_a1, 'قاعة العلوم', 'LAB-1', 40);
  entry_a := public.save_timetable_entry(org_a, null, section_a, subj_a, staff_a, room_a, term_a, 0, 1);
  begin
    perform public.save_timetable_entry(org_a, null, section_a, subj_a, null, null, term_a, 0, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_SECTION_CONFLICT'); end;
  if not ok then raise exception 'T17b section conflict accepted'; end if; passed := passed + 1;
  -- a second section in the same branch for teacher/room conflicts
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
  select org_a, br_a1, grade_level_id, yr_a, 'شعبة ب', 'B2' from public.class_sections where id = section_a
  returning id into section_b2;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, staff_a, null, term_a, 0, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_TEACHER_CONFLICT'); end;
  if not ok then raise exception 'T17c teacher conflict accepted'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, null, room_a, term_a, 0, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_ROOM_CONFLICT'); end;
  if not ok then raise exception 'T17d room conflict accepted'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, null, null, term_a, 7, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SLOT'); end;
  if not ok then raise exception 'T17e invalid day accepted'; end if; passed := passed + 1;
  perform public.move_timetable_entry(entry_a, 1, 2);
  select count(*) into n from public.timetable_entries
   where id = entry_a and day_of_week = 1 and period = 2 and status = 'active';
  if n <> 1 then raise exception 'T17f drag move failed'; end if; passed := passed + 1;
  begin
    insert into public.timetable_entries
      (organization_id, branch_id, class_section_id, subject_id, academic_year_id, academic_term_id, day_of_week, period)
    values (org_a, br_a1, section_a, subj_a, yr_a, term_a, 2, 1);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T17g direct entry insert allowed'; end if; passed := passed + 1;
  perform public.remove_timetable_entry(entry_a);
  -- the freed slot can be assigned again
  entry_a := public.save_timetable_entry(org_a, null, section_a, subj_a, staff_a, room_a, term_a, 1, 2);
  passed := passed + 1;
  execute 'reset role';

  -- entry teacher (role scoped to the other branch) reads own lesson, cannot manage
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.is_timetable_teacher(org_a, entry_a) then
    raise exception 'T17i timetable teacher link not detected'; end if; passed := passed + 1;
  select count(*) into n from public.timetable_entries where id = entry_a;
  if n <> 1 then raise exception 'T17j teacher cannot read own lesson'; end if; passed := passed + 1;
  begin perform public.remove_timetable_entry(entry_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T17k teacher removed a lesson'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and creates nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.timetable_entries where organization_id = org_a;
  if n <> 0 then raise exception 'T17l owner B reads timetable of A'; end if; passed := passed + 1;
  select count(*) into n from public.timetable_rooms where organization_id = org_a;
  if n <> 0 then raise exception 'T17m owner B reads rooms of A'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_a, subj_a, null, null, term_a, 3, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T17n owner B created entry in A'; end if; passed := passed + 1;
  execute 'reset role';


  -- ===== 18. Phase 11 fees and finance
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'finance.manage') then raise exception 'T18 owner lacks finance.manage'; end if; passed := passed + 1;
  fee_a := public.save_fee_item(org_a, null, null, null, yr_a, 'رسوم دراسية', 'TUITION', 'tuition', 1000);
  begin
    perform public.save_fee_item(org_a, null, null, null, yr_a, 'مكرر', 'TUITION', 'tuition', 5);
    ok := false;
  exception when others then ok := (sqlerrm = 'FEE_CODE_TAKEN'); end;
  if not ok then raise exception 'T18b duplicate fee code accepted'; end if; passed := passed + 1;
  disc_a := public.save_student_discount(org_a, null, student_a, yr_a, 'percent', 10, 'منحة تفوق');
  inv_a := public.create_student_invoice(org_a, student_a, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('fee_item_id', fee_a, 'quantity', 1)),
    3, current_date - 40, 1, true, null);
  select total into amt from public.student_invoices where id = inv_a;
  if amt <> 900 then raise exception 'T18c discount total wrong (%)', amt; end if; passed := passed + 1;
  select count(*) into n from public.invoice_installments where invoice_id = inv_a;
  if n <> 3 then raise exception 'T18d installments missing'; end if; passed := passed + 1;
  select (finance_summary(org_a, yr_a) ->> 'overdue_total')::numeric into amt;
  if amt <> 600 then raise exception 'T18e overdue total wrong (%)', amt; end if; passed := passed + 1;
  begin
    perform public.record_student_payment(inv_a, 901, 'cash', null, current_date);
    ok := false;
  exception when others then ok := (sqlerrm = 'PAYMENT_EXCEEDS_BALANCE'); end;
  if not ok then raise exception 'T18f overpayment accepted'; end if; passed := passed + 1;
  pay_a := public.record_student_payment(inv_a, 300, 'cash', null, current_date);
  select balance into amt from public.student_invoices where id = inv_a;
  if amt <> 600 then raise exception 'T18g balance after payment wrong (%)', amt; end if; passed := passed + 1;
  select count(*) into n from public.invoice_installments
   where invoice_id = inv_a and seq = 1 and status = 'paid';
  if n <> 1 then raise exception 'T18h FIFO allocation failed'; end if; passed := passed + 1;
  begin
    perform public.cancel_student_invoice(inv_a, 'خطأ');
    ok := false;
  exception when others then ok := (sqlerrm = 'INVOICE_HAS_PAYMENTS'); end;
  if not ok then raise exception 'T18i cancel with payments accepted'; end if; passed := passed + 1;
  begin perform public.void_student_payment(pay_a, ''); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T18j void without reason accepted'; end if; passed := passed + 1;
  perform public.void_student_payment(pay_a, 'إيصال مكرر');
  select balance into amt from public.student_invoices where id = inv_a;
  if amt <> 900 then raise exception 'T18k balance after void wrong (%)', amt; end if; passed := passed + 1;
  select count(*) into n from public.finance_corrections
   where entity_id = pay_a and action = 'void';
  if n <> 1 then raise exception 'T18l void audit missing'; end if; passed := passed + 1;
  pay_a := public.record_student_payment(inv_a, 900, 'bank_transfer', 'REF-1', current_date);
  select count(*) into n from public.student_invoices where id = inv_a and status = 'paid' and balance = 0;
  if n <> 1 then raise exception 'T18m full payment did not settle invoice'; end if; passed := passed + 1;
  inv_b := public.create_student_invoice(org_a, student_a, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 50)),
    1, current_date, 1, true, null);
  perform public.cancel_student_invoice(inv_b, 'أُلغي النشاط');
  select count(*) into n from public.student_invoices where id = inv_b and status = 'cancelled';
  if n <> 1 then raise exception 'T18n cancel failed'; end if; passed := passed + 1;
  begin
    insert into public.student_invoices (organization_id, branch_id, student_id, academic_year_id,
      invoice_number, currency_code, subtotal, total, balance)
    values (org_a, br_a1, student_a, yr_a, 'INV-FAKE', 'SDG', 1, 1, 1);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T18o direct invoice insert allowed'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and creates nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.student_invoices where organization_id = org_a;
  if n <> 0 then raise exception 'T18p owner B reads invoices of A'; end if; passed := passed + 1;
  select count(*) into n from public.student_payments where organization_id = org_a;
  if n <> 0 then raise exception 'T18q owner B reads payments of A'; end if; passed := passed + 1;
  begin
    perform public.record_student_payment(inv_a, 1, 'cash', null, current_date);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18r owner B collected on invoice of A'; end if; passed := passed + 1;
  execute 'reset role';


  -- ===== 19. Least-privilege grants + default privileges (RLS/grants closure)
  -- Renumbered from the grants T18 in PR #28: phase 11 already owns T18
  -- (finance). ci_bootstrap mirrors live Supabase default privileges
  -- (tables/sequences/functions/types in full to anon/authenticated/
  -- service_role, plus PUBLIC EXECUTE on functions), so these assertions
  -- fail if the baseline/any phase forgets its default-privilege revoke or
  -- its per-object revoke. Checks use has_*_privilege (which sees PUBLIC
  -- grants) and pg_default_acl directly -- information_schema grant views
  -- are filtered by the caller and blind to PUBLIC, so they are not used.
  -- Runs as table owner (reset role above). 9 assertions: 154 + 9 = 163.
  -- T19a: anon (and therefore PUBLIC) holds no privilege on the 27
  -- phase 07-11 tables, and no PUBLIC ACL entry exists on them.
  select count(*) into n
    from (values ('academic_years'),('academic_terms'),('education_stages'),('grade_levels'),
      ('subjects'),('guardians'),('students'),('student_guardians'),('staff_members'),
      ('class_sections'),('enrollments'),('attendance_sessions'),('attendance_records'),
      ('attendance_corrections'),('grade_assessments'),('grade_scores'),('grade_corrections'),
      ('timetable_rooms'),('timetable_entries'),('fee_items'),('student_discounts'),
      ('student_invoices'),('invoice_lines'),('invoice_installments'),('student_payments'),
      ('payment_allocations'),('finance_corrections')) v(t)
    cross join (values ('select'),('insert'),('update'),('delete'),('truncate'),
      ('references'),('trigger')) p(priv)
   where has_table_privilege('anon', 'public.' || v.t, p.priv);
  if n <> 0 then raise exception 'T19a anon/public holds % privileges on phase07-11 tables', n; end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
    cross join lateral aclexplode(c.relacl) a
   where c.relname in ('academic_years','academic_terms','education_stages','grade_levels',
      'subjects','guardians','students','student_guardians','staff_members','class_sections',
      'enrollments','attendance_sessions','attendance_records','attendance_corrections',
      'grade_assessments','grade_scores','grade_corrections','timetable_rooms','timetable_entries',
      'fee_items','student_discounts','student_invoices','invoice_lines','invoice_installments',
      'student_payments','payment_allocations','finance_corrections')
     and a.grantee = 0;
  if n <> 0 then raise exception 'T19a PUBLIC ACL entries on phase07-11 tables: %', n; end if; passed := passed + 1;
  -- T19b: authenticated has no table-level write on the 27 tables (writes are
  -- column grants in phase 07 or RPC-only in 08-11; sole exception is the
  -- intended DELETE on student_guardians), no direct write columns on
  -- RPC-only tables, no insert into RPC-created people, and protected
  -- identity/audit columns are never directly updatable.
  select count(*) into n
    from (values ('academic_years'),('academic_terms'),('education_stages'),('grade_levels'),
      ('subjects'),('guardians'),('students'),('student_guardians'),('staff_members'),
      ('class_sections'),('enrollments'),('attendance_sessions'),('attendance_records'),
      ('attendance_corrections'),('grade_assessments'),('grade_scores'),('grade_corrections'),
      ('timetable_rooms'),('timetable_entries'),('fee_items'),('student_discounts'),
      ('student_invoices'),('invoice_lines'),('invoice_installments'),('student_payments'),
      ('payment_allocations'),('finance_corrections')) v(t)
    cross join (values ('insert'),('update'),('delete'),('truncate'),
      ('references'),('trigger')) p(priv)
   where has_table_privilege('authenticated', 'public.' || v.t, p.priv)
     and not (v.t = 'student_guardians' and p.priv = 'delete');
  if n <> 0 then raise exception 'T19b authenticated holds % excess table privileges on phase07-11 tables', n; end if;
  select count(*) into n from pg_attribute at
    join pg_class c on c.oid = at.attrelid
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where at.attnum > 0 and not at.attisdropped
     and ((c.relname in ('attendance_sessions','attendance_records','attendance_corrections',
            'grade_assessments','grade_scores','grade_corrections','timetable_rooms',
            'timetable_entries','fee_items','student_discounts','student_invoices',
            'invoice_lines','invoice_installments','student_payments','payment_allocations',
            'finance_corrections')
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
            'finance_corrections')
           and at.attname in ('id','organization_id','person_id','created_at','updated_at','created_by')
           and has_column_privilege('authenticated', c.oid, at.attname, 'update')));
  if n <> 0 then raise exception 'T19b authenticated holds % excess column privileges on phase07-11 tables', n; end if; passed := passed + 1;
  -- T19c: service_role keeps explicit full access on all 27 tables (it no
  -- longer inherits it once default privileges are revoked -- phase 11 in
  -- particular must grant it explicitly).
  select count(*) into n
    from (values ('academic_years'),('academic_terms'),('education_stages'),('grade_levels'),
      ('subjects'),('guardians'),('students'),('student_guardians'),('staff_members'),
      ('class_sections'),('enrollments'),('attendance_sessions'),('attendance_records'),
      ('attendance_corrections'),('grade_assessments'),('grade_scores'),('grade_corrections'),
      ('timetable_rooms'),('timetable_entries'),('fee_items'),('student_discounts'),
      ('student_invoices'),('invoice_lines'),('invoice_installments'),('student_payments'),
      ('payment_allocations'),('finance_corrections')) v(t)
    cross join (values ('select'),('insert'),('update'),('delete')) p(priv)
   where not has_table_privilege('service_role', 'public.' || v.t, p.priv);
  if n <> 0 then raise exception 'T19c service_role missing % privileges on phase07-11 tables', n; end if; passed := passed + 1;
  -- T19d: default privileges for the migration role grant nothing to
  -- public/anon/authenticated on future tables/sequences/functions/types.
  -- (Objects created by another role, e.g. supabase_admin via Dashboard,
  -- keep that role's defaults; per-object revokes + T19a-c are the guard.)
  select count(*) into n from pg_default_acl d
   where d.defaclrole = (select oid from pg_roles where rolname = current_user)
     and (d.defaclacl::text like '%anon=%' or d.defaclacl::text like '%authenticated=%'
       or d.defaclacl::text like '{=%' or d.defaclacl::text like '%,=%');
  if n <> 0 then raise exception 'T19d % default-privilege entries still grant public/anon/authenticated', n; end if; passed := passed + 1;
  -- T19e: probe objects created now inherit nothing for anon/authenticated
  -- (table, sequence, function, type), while service_role keeps its
  -- explicit-by-default access. Dropped in T19f.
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
    raise exception 'T19e probe objects inherit wrong default privileges';
  end if; passed := passed + 1;
  -- T19f: rls_auto_enable EXECUTE is revoked from public/anon/authenticated
  -- (live advisor WARNs) and ensure_rls still auto-enabled RLS on the probe
  -- table created in T19e.
  if has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
     or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute') then
    raise exception 'T19f rls_auto_enable execute not revoked';
  end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relname = 't19_probe' and c.relrowsecurity;
  if n <> 1 then raise exception 'T19f ensure_rls did not enable RLS on probe table'; end if;
  execute 'drop table public.t19_probe';
  execute 'drop sequence public.t19_probe_seq';
  execute 'drop function public.t19_probe_fn()';
  execute 'drop type public.t19_probe_type';
  passed := passed + 1;
  -- T19g: no public function is EXECUTE-able by anon; internal trigger/helper
  -- functions are not EXECUTE-able by authenticated either; every
  -- SECURITY DEFINER function pins search_path with pg_temp last (or
  -- pg_catalog only, the platform helper) so temp tables cannot shadow.
  select count(*) into n from pg_proc pr
    join pg_namespace ns on ns.oid = pr.pronamespace and ns.nspname = 'public'
   where has_function_privilege('anon', pr.oid, 'execute');
  if n <> 0 then raise exception 'T19g anon can execute % public functions', n; end if;
  select count(*) into n from pg_proc pr
    join pg_namespace ns on ns.oid = pr.pronamespace and ns.nspname = 'public'
   where pr.proname in ('set_updated_at','handle_new_user','audit_row_change',
      'role_permissions_guard','user_roles_guard','protect_last_owner','enforce_plan_limits',
      'stamp_branch_archive','caller_email_confirmed','guard_term_dates','guard_enrollment',
      'sync_student_status','guard_grade_score','next_finance_number','refresh_invoice_payments',
      'rls_auto_enable')
     and has_function_privilege('authenticated', pr.oid, 'execute');
  if n <> 0 then raise exception 'T19g authenticated can execute % internal functions', n; end if;
  select count(*) into n from pg_proc pr
    join pg_namespace ns on ns.oid = pr.pronamespace and ns.nspname = 'public'
   where pr.prosecdef
     and not exists (select 1 from unnest(coalesce(pr.proconfig, '{}')) cfg
                      where cfg in ('search_path=public, pg_temp', 'search_path=pg_catalog'));
  if n <> 0 then raise exception 'T19g % security-definer functions lack pg_temp-last search_path', n; end if; passed := passed + 1;
  -- T19h: RLS is enabled on every public table (57 after phase 11), every
  -- table has at least one policy, and no policy is granted to anon/public.
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind in ('r','p') and not c.relrowsecurity;
  if n <> 0 then raise exception 'T19h % public tables without RLS', n; end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind in ('r','p')
     and not exists (select 1 from pg_policies pp
                      where pp.schemaname = 'public' and pp.tablename = c.relname);
  if n <> 0 then raise exception 'T19h % public tables without any policy', n; end if;
  select count(*) into n from pg_policies pp
   where pp.schemaname in ('public','storage')
     and pp.roles && array['anon','public']::name[];
  if n <> 0 then raise exception 'T19h % policies granted to anon/public', n; end if;
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind in ('r','p');
  if n <> 57 then raise exception 'T19h expected 57 public tables after phase11, found %', n; end if; passed := passed + 1;
  -- T19i: no sequence in public is usable by anon/authenticated.
  select count(*) into n from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
   where c.relkind = 'S'
     and (has_sequence_privilege('anon', c.oid, 'usage,select,update')
       or has_sequence_privilege('authenticated', c.oid, 'usage,select,update'));
  if n <> 0 then raise exception 'T19i % public sequences usable by anon/authenticated', n; end if; passed := passed + 1;

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
