-- Madrasti · Phase 01 database tests.
-- Runs as one block against the real schema and policies, impersonating signed-in users,
-- then rolls everything back by raising at the end. Success ends with: TESTS_PASSED <n>.
-- RBAC writes as an impersonated user go through the 070000 RPCs
-- (direct authenticated writes are revoked); direct inserts that remain
-- are superuser fixtures under `reset role`, mirroring rls_p0.sql.
do $$
declare
  admin_id uuid := gen_random_uuid(); ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  org_a uuid; org_b uuid; plan_growth uuid; plan_starter uuid;
  br_a1 uuid; br_a2 uuid; br_b1 uuid; role_bm uuid; role_owner_a uuid; role_custom uuid; scheme_a uuid;
  mem_c uuid; n integer; t text; ids text[]; passed integer := 0; ok boolean;
  yr_a uuid; term_a uuid; stage_a uuid; grade_a uuid; section_a uuid; student_a uuid; student_a2 uuid;
  staff_a uuid; enroll_a uuid; enroll_a2 uuid; scheme_staff uuid;
  sess_a uuid; rec_a uuid; ud uuid := gen_random_uuid(); mem_d uuid; role_teacher uuid;
  org_c uuid; plan_custom uuid; sess_p uuid; section_b uuid;
  assess_a uuid; assess_b uuid; subj_a uuid; gscore_a uuid; pct numeric;
  assess_c uuid; gscore_b uuid; ue uuid := gen_random_uuid(); mem_e uuid; role_viewer uuid; pe_e uuid;
  room_a uuid; entry_a uuid; section_b2 uuid; section_c2 uuid; room_b2 uuid; entry_b2 uuid;
  fee_a uuid; disc_a uuid; inv_a uuid; inv_b uuid; pay_a uuid; amt numeric;
  inv_c uuid; inv_d uuid; pay_b uuid; yr_closed uuid; fee_b2 uuid;
  key_a uuid := gen_random_uuid(); key_b uuid := gen_random_uuid();
  notif_a uuid; rep jsonb;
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
  select count(*) into n from (select public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending') accepted; if n <> 1 then raise exception 'T3b owner A accepted % invitations', n; end if; passed := passed + 1;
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
  perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending';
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
  begin perform public.assign_user_role(org_a, mem_c, role_owner_a, 'organization'); ok := false;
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
  perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending';
  select count(*) into n from public.branches; if n <> 1 then raise exception 'T8 branch manager sees % branches', n; end if; passed := passed + 1;
  update public.branches set address = 'شارع النيل' where id = br_a1; get diagnostics n = row_count;
  if n <> 1 then raise exception 'T8b branch manager cannot edit own branch'; end if; passed := passed + 1;
  update public.branches set address = 'x' where id = br_a2; get diagnostics n = row_count;
  if n <> 0 then raise exception 'T8c branch manager edited another branch'; end if; passed := passed + 1;
  begin insert into public.branches (organization_id, name, code) values (org_a, 'جديد', '03'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T8d branch manager created a branch'; end if; passed := passed + 1;
  begin perform public.assign_user_role(org_a, mem_c, role_owner_a, 'organization'); ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T8e branch manager promoted himself to owner'; end if; passed := passed + 1;
  begin perform public.add_role_permission(role_bm, 'roles.delete'); ok := false; exception when others then ok := true; end;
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
  role_custom := public.create_role(org_a, 'auditor', 'مدقق', 'Auditor');
  perform public.add_role_permission(role_custom, 'audit_logs.view');
  perform public.assign_user_role(org_a, mem_c, role_custom, 'organization');
  begin perform public.add_role_permission(role_owner_a, 'audit_logs.view'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T9 system owner role was edited'; end if; passed := passed + 1;
  begin perform public.add_role_permission(role_custom, 'platform.organizations.manage'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T9b platform permission added to an organization role'; end if; passed := passed + 1;
  begin update public.organizations set status = 'archived' where id = org_a; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T9f an owner can change the organization status directly'; end if; passed := passed + 1;
  begin perform public.update_role(role_owner_a, 'مالك', 'Owner'); ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'T9g a system role can be unlocked'; end if; passed := passed + 1;
  begin update public.subscriptions set max_branches_override = 999 where organization_id = org_a; ok := false; exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T9h an owner can raise their own plan limits'; end if; passed := passed + 1;
  begin perform public.remove_user_role(
    (select id from public.user_roles
      where membership_id = public.current_membership(org_a) and role_id = role_owner_a)); ok := false;
  exception when others then ok := (sqlerrm in ('LAST_OWNER', 'FORBIDDEN')); end;
  if not ok then raise exception 'T9c last owner removed'; end if; passed := passed + 1;
  perform public.set_permission_override(org_a, mem_c, 'branches.view', 'deny');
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
    begin perform public.list_my_invitations(); ok := false;
    exception when others then ok := (sqlerrm = 'EMAIL_NOT_CONFIRMED'); end;
    if not ok then raise exception 'T13b unconfirmed email accepted an invitation'; end if; passed := passed + 1;
    execute 'reset role';
  end;

  -- partial platform grants cannot act alone; subscription caps hold in SQL
  declare up uuid := gen_random_uuid(); us uuid := gen_random_uuid(); r_manage uuid; r_subs uuid;
  begin
    -- Trusted-writer setup (pentest5 platform-admin lifecycle guard:
    -- a client JWT may not mint platform roles; direct setup has no
    -- JWT, exactly like a service-role/SQL-editor insert).
    perform set_config('request.jwt.claims', '{}', true);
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

  -- ===== 14. Phase 06 continued: interface rules enforced in the database
  execute 'reset role';
  update public.organizations set status = 'active' where id = org_a;
  update public.organization_memberships set status = 'active', suspended_at = null where id = mem_c;
  declare
    ud uuid := gen_random_uuid(); uf uuid := gen_random_uuid(); ug uuid := gen_random_uuid();
    mem_a uuid; mem_d uuid; mem_f uuid; mem_g uuid;
    br_a3 uuid; dep_a1 uuid; role_sec uuid; role_aud_br uuid; role_unused uuid;
    code_id uuid; code_text text;
  begin
    insert into public.user_accounts (id, email) values
      (ud, 'manager-d@test.madrasti'), (uf, 'sec-f@test.madrasti'), (ug, 'auditor-g@test.madrasti');
    insert into auth.users (id, email, email_confirmed_at) values
      (ud, 'manager-d@test.madrasti', now()), (uf, 'sec-f@test.madrasti', now()),
      (ug, 'auditor-g@test.madrasti', now())
    on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
    select id into mem_a from public.organization_memberships
     where organization_id = org_a and user_id = ua;

    -- owner A prepares: archived branch, department, scoped actors
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    insert into public.branches (organization_id, name, code) values (org_a, 'فرع مؤرشف', '03') returning id into br_a3;
    update public.branches set status = 'archived' where id = br_a3;
    insert into public.departments (organization_id, branch_id, name, code)
    values (org_a, br_a1, 'قسم التسجيل', 'D1') returning id into dep_a1;
    role_sec := public.create_role(org_a, 'sec_admin', 'مسؤول أمن', 'Security admin');
    perform public.add_role_permission(role_sec, 'permissions.manage');
    perform public.add_role_permission(role_sec, 'users.assign_roles');
    perform public.add_role_permission(role_sec, 'users.view');
    perform public.add_role_permission(role_sec, 'branches.view');
    perform public.add_role_permission(role_sec, 'branches.update');
    perform public.add_role_permission(role_sec, 'departments.view');
    role_aud_br := public.create_role(org_a, 'auditor_branch', 'مدقق فرع', 'Branch auditor');
    perform public.add_role_permission(role_aud_br, 'audit_logs.view');
    perform public.add_role_permission(role_aud_br, 'branches.view');
    mem_d := public.invite_member(org_a, 'مدير الفرع د', 'manager-d@test.madrasti', role_bm, 'branch', br_a2);
    mem_f := public.invite_member(org_a, 'مسؤول الأمن ف', 'sec-f@test.madrasti', null);
    perform public.assign_user_role(org_a, mem_f, role_sec, 'organization');
    mem_g := public.invite_member(org_a, 'مدقق الفرع ج', 'auditor-g@test.madrasti', role_aud_br, 'branch', br_a1);
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'manager-d@test.madrasti')::text, true);
    execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', uf, 'email', 'sec-f@test.madrasti')::text, true);
    execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ug, 'email', 'auditor-g@test.madrasti')::text, true);
    execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';

    -- 14a. archived branch: update-only actor cannot edit or reactivate it
    perform set_config('request.jwt.claims', json_build_object('sub', uf, 'email', 'sec-f@test.madrasti')::text, true);
    execute 'set local role authenticated';
    update public.branches set name = 'عبث' where id = br_a3; get diagnostics n = row_count;
    if n <> 0 then raise exception 'T14a update-only actor edited an archived branch'; end if; passed := passed + 1;
    update public.branches set status = 'active' where id = br_a3; get diagnostics n = row_count;
    if n <> 0 then raise exception 'T14b update-only actor reactivated an archived branch'; end if; passed := passed + 1;
    begin
      update public.branches set status = 'archived' where id = br_a1; ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14c update-only actor archived a live branch'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    update public.branches set name = 'فرع مؤرشف محدّث' where id = br_a3; get diagnostics n = row_count;
    if n <> 1 then raise exception 'T14d archive holder cannot touch an archived branch'; end if; passed := passed + 1;
    execute 'reset role';

    -- 14b. deny override / access grants never target an owner or oneself
    perform set_config('request.jwt.claims', json_build_object('sub', uf, 'email', 'sec-f@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.set_permission_override(org_a, mem_a, 'branches.view', 'deny'); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14e deny override placed on an owner'; end if; passed := passed + 1;
    perform public.set_permission_override(org_a, mem_d, 'branches.view', 'deny');
    perform public.remove_permission_override(
      (select id from public.user_permission_overrides
        where membership_id = mem_d and permission_key = 'branches.view'));
    select count(*) into n from public.user_permission_overrides
     where membership_id = mem_d and permission_key = 'branches.view';
    if n <> 0 then raise exception 'T14f deny override on a non-owner was blocked'; end if; passed := passed + 1;
    begin
      perform public.grant_branch_access(org_a, mem_f, br_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14g self branch-access grant allowed'; end if; passed := passed + 1;
    begin
      perform public.grant_branch_access(org_a, mem_a, br_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14h branch-access grant on an owner allowed'; end if; passed := passed + 1;
    perform public.grant_branch_access(org_a, mem_d, br_a1);
    perform public.revoke_branch_access(org_a, mem_d, br_a1);
    select count(*) into n from public.user_branch_access
     where membership_id = mem_d and branch_id = br_a1;
    if n <> 0 then raise exception 'T14i ordinary branch-access grant was blocked'; end if; passed := passed + 1;
    begin
      perform public.grant_department_access(org_a, mem_f, dep_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14j self department-access grant allowed'; end if; passed := passed + 1;
    begin
      perform public.grant_department_access(org_a, mem_a, dep_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14k department-access grant on an owner allowed'; end if; passed := passed + 1;
    execute 'reset role';

    -- 14c. deleting an assigned role is refused in the database
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.delete_role(role_bm); ok := false;
    exception when others then ok := (sqlerrm = 'ROLE_IN_USE'); end;
    if not ok then raise exception 'T14l assigned role deleted through the API'; end if; passed := passed + 1;
    role_unused := public.create_role(org_a, 'unused_role', 'غير مستخدم', 'Unused');
    perform public.delete_role(role_unused);
    select count(*) into n from public.roles where id = role_unused;
    if n <> 0 then raise exception 'T14m unused role cannot be deleted'; end if; passed := passed + 1;
    execute 'reset role';
    begin delete from public.roles where id = role_bm; ok := false;
    exception when others then ok := (sqlerrm = 'ROLE_IN_USE'); end;
    if not ok then raise exception 'T14n assigned role deleted by a privileged writer'; end if; passed := passed + 1;

    -- 14d. PII scope: branch manager C (branch A1) sees only in-scope people
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from public.persons where organization_id = org_a;
    if n <> 2 then raise exception 'T14o branch manager sees % persons, expected self + branch auditor', n; end if; passed := passed + 1;
    select count(*) into n from public.organization_memberships where organization_id = org_a;
    if n <> 2 then raise exception 'T14p branch manager sees % memberships, expected self + branch auditor', n; end if; passed := passed + 1;
    begin perform email from public.persons; ok := false;
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'T14q persons.email readable through the API'; end if; passed := passed + 1;
    begin perform national_id from public.persons; ok := false;
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'T14r persons.national_id readable through the API'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from public.persons where organization_id = org_a;
    if n < 5 then raise exception 'T14s organization-wide users.view lost person rows (%)', n; end if; passed := passed + 1;
    select count(*) into n from public.organization_memberships where organization_id = org_a;
    if n < 5 then raise exception 'T14t organization-wide users.view lost membership rows (%)', n; end if; passed := passed + 1;
    execute 'reset role';

    -- 14e. features cannot be enabled outside the current plan.
    -- organization_features is RPC-only since the 070000 corrective:
    -- direct writes are revoked, set_organization_feature is the path.
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.set_organization_feature(org_b, 'audit', true); ok := false;
    exception when others then ok := (sqlerrm = 'FEATURE_NOT_IN_PLAN'); end;
    if not ok then raise exception 'T14u starter plan enabled the audit feature'; end if; passed := passed + 1;
    begin
      insert into public.organization_features (organization_id, feature_key, enabled)
      values (org_b, 'audit', true); ok := false;
    exception when insufficient_privilege then ok := true;
          when others then ok := false; end;
    if not ok then raise exception 'T14u2 direct organization_features write not revoked'; end if; passed := passed + 1;
    perform public.set_organization_feature(org_b, 'registration', false);
    perform public.set_organization_feature(org_b, 'registration', true);
    execute 'reset role';
    select count(*) into n from public.organization_features
     where organization_id = org_b and feature_key = 'registration' and enabled;
    if n <> 1 then raise exception 'T14v in-plan feature cannot be re-enabled'; end if; passed := passed + 1;
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.set_organization_feature(org_a, 'hr', true); ok := false;
    exception when others then ok := (sqlerrm in ('FEATURE_UNAVAILABLE', 'FEATURE_NOT_FOUND')); end;
    if not ok then raise exception 'T14w unavailable feature enabled'; end if; passed := passed + 1;
    execute 'reset role';

    -- 14f. registration codes: org-wide permission, expiry window, single use
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      insert into public.registration_codes (organization_id, purpose, expires_at)
      values (org_a, 'enrollment', now() + interval '7 days'); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14x branch-scoped grant created a registration code'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      insert into public.registration_codes (organization_id, purpose, expires_at)
      values (org_a, 'enrollment', now() - interval '1 day'); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14y already-expired registration code created'; end if; passed := passed + 1;
    begin
      insert into public.registration_codes (organization_id, purpose, expires_at)
      values (org_a, 'enrollment', now() + interval '400 days'); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14z registration code beyond the expiry cap created'; end if; passed := passed + 1;
    insert into public.registration_codes (organization_id, purpose, expires_at, created_by)
    values (org_a, 'enrollment', now() + interval '7 days', ua)
    returning id, code into code_id, code_text;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from public.registration_codes where organization_id = org_a;
    if n <> 0 then raise exception 'T14aa branch-scoped viewer read registration codes'; end if; passed := passed + 1;
    execute 'reset role';
    update public.registration_codes set used_at = now() where id = code_id;
    begin
      update public.registration_codes set used_at = now() + interval '1 minute' where id = code_id;
      ok := false;
    exception when others then ok := (sqlerrm = 'REGISTRATION_CODE_USED'); end;
    if not ok then raise exception 'T14ab registration code used twice'; end if; passed := passed + 1;
    begin
      update public.registration_codes set expires_at = now() + interval '30 days' where id = code_id;
      ok := false;
    exception when others then ok := (sqlerrm = 'REGISTRATION_CODE_INVALID'); end;
    if not ok then raise exception 'T14ac registration code expiry rewritten after use'; end if; passed := passed + 1;
    begin
      insert into public.registration_codes (organization_id, purpose, expires_at, used_at)
      values (org_a, 'enrollment', now() + interval '7 days', now()); ok := false;
    exception when others then ok := (sqlerrm = 'REGISTRATION_CODE_INVALID'); end;
    if not ok then raise exception 'T14ad registration code born already used'; end if; passed := passed + 1;

    -- 14g. manual identifiers respect scheme state and branch scope
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    update public.identifier_schemes set is_active = false where id = scheme_a;
    begin perform public.assign_manual_identifier(scheme_a, 'MAN-INACTIVE'); ok := false;
    exception when others then ok := (sqlerrm = 'SCHEME_INACTIVE'); end;
    if not ok then raise exception 'T14ae manual identifier issued for an inactive scheme'; end if; passed := passed + 1;
    update public.identifier_schemes set is_active = true where id = scheme_a;
    begin perform public.assign_manual_identifier(scheme_a, 'MAN-ARCHIVED', br_a3); ok := false;
    exception when others then ok := (sqlerrm = 'BRANCH_NOT_FOUND'); end;
    if not ok then raise exception 'T14af manual identifier issued into an archived branch'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.assign_manual_identifier(scheme_a, 'MAN-OTHER', br_a2); ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T14ag manual identifier issued outside branch scope'; end if; passed := passed + 1;
    perform public.assign_manual_identifier(scheme_a, 'MAN-OWN-BRANCH', br_a1);
    passed := passed + 1;
    execute 'reset role';

    -- 14h. audit/activity scope and metadata hygiene
    perform set_config('request.jwt.claims', json_build_object('sub', ug, 'email', 'auditor-g@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from public.audit_logs where organization_id = org_a;
    if n <> 0 then raise exception 'T14ah branch-scoped auditor read org-wide audit rows'; end if; passed := passed + 1;
    select count(*) into n from public.activity_logs where organization_id = org_a;
    if n <> 0 then raise exception 'T14ai branch-scoped auditor read org-wide activity rows'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from public.audit_logs where organization_id = org_a;
    if n = 0 then raise exception 'T14aj organization-wide auditor lost audit rows'; end if; passed := passed + 1;
    begin perform correlation_id from public.audit_logs; ok := false;
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'T14ak audit correlation_id readable through the API'; end if; passed := passed + 1;
    -- activity_logs is RPC-only since the 070000 corrective (F11);
    -- pentest3 revoked client execute on log_activity entirely (no
    -- client caller), so seed the sanitized row as owner instead.
    execute 'reset role';
    insert into public.activity_logs (organization_id, user_id, activity, metadata)
    values (org_a, ua, 'test.sanitize',
            public.sanitize_metadata(jsonb_build_object(
              'email', 'pii@test.madrasti', 'nested',
              jsonb_build_object('phone', '123', 'keep', 'yes'))));
    execute 'set local role authenticated';
    select count(*) into n from public.activity_logs
     where organization_id = org_a and activity = 'test.sanitize'
       and (metadata ? 'email' or metadata #> '{nested}' ? 'phone');
    if n <> 0 then raise exception 'T14al PII keys survived activity metadata sanitizing'; end if; passed := passed + 1;
    execute 'reset role';

    -- 14i. org-assets path shape and logo_path scope
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo-1.png');
    begin
      insert into storage.objects (bucket_id, name) values ('org-assets', org_b::text || '/logo-1.png');
      ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14am logo uploaded into another organization folder'; end if; passed := passed + 1;
    begin
      insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/sub/logo.png');
      ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14an nested org-assets path allowed'; end if; passed := passed + 1;
    begin
      insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo.svg');
      ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14ao SVG org-assets path allowed'; end if; passed := passed + 1;
    begin
      update public.organizations set logo_path = org_b::text || '/logo-1.png' where id = org_a;
      ok := false;
    exception when check_violation then ok := true; end;
    if not ok then raise exception 'T14ap logo_path pointed into another organization folder'; end if; passed := passed + 1;
    update public.organizations set logo_path = org_a::text || '/logo-1.png' where id = org_a;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'T14aq own-folder logo_path rejected'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      insert into storage.objects (bucket_id, name) values ('org-assets', org_a::text || '/logo-2.png');
      ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14ar member without organizations.update uploaded a logo'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from storage.objects
     where bucket_id = 'org-assets' and name = org_a::text || '/logo-1.png';
    if n <> 0 then raise exception 'T14as another tenant read org-assets objects'; end if; passed := passed + 1;
    execute 'reset role';
  end;
  -- ===== 15. Phase 07 school core (T15)
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_set_organization_status(org_a, 'active');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.set_membership_status(mem_c, 'active');
  if not public.has_permission(org_a, 'students.manage') then raise exception 'T15 owner lacks students.manage'; end if; passed := passed + 1;
  select count(*) into n from public.roles where organization_id = org_a and key in ('academic_admin','teacher');
  if n <> 2 then raise exception 'T15b academic starter roles missing (%)', n; end if; passed := passed + 1;
  select id into scheme_staff from public.identifier_schemes where organization_id = org_a and entity_type = 'staff';
  if scheme_staff is null then raise exception 'T15c staff identifier scheme missing'; end if; passed := passed + 1;

  insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status, is_current)
  values (org_a, 'العام 2026-2027', '2026-2027', '2026-09-01', '2027-06-30', 'active', true) returning id into yr_a;
  -- 110000 (BE-G3-08): making a year current atomically clears the
  -- previous current year instead of failing on the unique index.
  insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status, is_current)
  values (org_a, 'عام آخر', '2027-2028', '2027-09-01', '2028-06-30', 'active', true);
  select count(*) into n from public.academic_years
   where organization_id = org_a and is_current and id = yr_a;
  if n <> 0 then raise exception 'T15d atomic current-year switch left two currents'; end if; passed := passed + 1;
  update public.academic_years set is_current = true where id = yr_a;
  insert into public.academic_terms (organization_id, academic_year_id, name, code, starts_on, ends_on, status, sort_order)
  values (org_a, yr_a, 'الفصل الأول', 'T1', '2026-09-01', '2027-01-15', 'active', 1) returning id into term_a;
  begin
    insert into public.academic_terms (organization_id, academic_year_id, name, code, starts_on, ends_on)
    values (org_a, yr_a, 'خارج العام', 'TX', '2027-07-01', '2027-08-01');
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_OUTSIDE_YEAR'); end;
  if not ok then raise exception 'T15e term outside its year accepted'; end if; passed := passed + 1;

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
  if n <> 1 then raise exception 'T15f primary guardian link missing'; end if; passed := passed + 1;
  select count(*) into n from public.issued_identifiers ii
    join public.students s on s.person_id = ii.person_id
   where s.id = student_a and ii.scheme_id = scheme_a;
  if n <> 1 then raise exception 'T15g student identifier not issued'; end if; passed := passed + 1;
  staff_a := public.create_staff_member(org_a, br_a1, 'معلمة أولى', null, 'teacher', null, null,
                                        null, null, 'female', '2026-08-01', 'بكالوريوس', 'رياضيات', scheme_staff);
  select count(*) into n from public.issued_identifiers ii
    join public.staff_members m on m.person_id = ii.person_id
   where m.id = staff_a and ii.scheme_id = scheme_staff;
  if n <> 1 then raise exception 'T15h staff identifier not issued'; end if; passed := passed + 1;
  update public.class_sections set homeroom_staff_id = staff_a where id = section_a;

  insert into public.enrollments (organization_id, student_id, academic_year_id, academic_term_id, class_section_id, branch_id, status)
  values (org_a, student_a, yr_a, term_a, section_a, br_a1, 'applied') returning id into enroll_a;
  begin update public.enrollments set status = 'enrolled' where id = enroll_a; ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ENROLLMENT_TRANSITION'); end;
  if not ok then raise exception 'T15i applied jumped straight to enrolled'; end if; passed := passed + 1;
  update public.enrollments set status = 'accepted' where id = enroll_a;
  update public.enrollments set status = 'enrolled' where id = enroll_a;
  select count(*) into n from public.students where id = student_a and status = 'enrolled';
  if n <> 1 then raise exception 'T15j student status not synced to enrolled'; end if; passed := passed + 1;

  student_a2 := public.create_student(org_a, br_a1, 'طالب ثان', null, 'female', '2019-07-01');
  insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
  values (org_a, student_a2, yr_a, section_a, br_a1, 'accepted') returning id into enroll_a2;
  begin update public.enrollments set status = 'enrolled' where id = enroll_a2; ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_FULL'); end;
  if not ok then raise exception 'T15k section capacity not enforced'; end if; passed := passed + 1;
  begin
    insert into public.enrollments (organization_id, student_id, academic_year_id, branch_id, status)
    values (org_a, student_a2, yr_a, br_a1, 'applied');
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'T15l second live enrollment allowed'; end if; passed := passed + 1;
  execute 'reset role';

  -- plan student limit: shrink the growth plan to the one enrolled student
  update public.subscription_plans set max_students = 1 where code = 'growth';
  update public.class_sections set capacity = 40 where id = section_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin update public.enrollments set status = 'enrolled' where id = enroll_a2; ok := false;
  exception when others then ok := (sqlerrm = 'LIMIT_STUDENTS_REACHED'); end;
  if not ok then raise exception 'T15m plan student limit not enforced'; end if; passed := passed + 1;
  execute 'reset role';
  update public.subscription_plans set max_students = 2000 where code = 'growth';

  -- cross-tenant: owner B cannot read or write school data of A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.students where organization_id = org_a;
  if n <> 0 then raise exception 'T15n owner B reads students of A'; end if; passed := passed + 1;
  select count(*) into n from public.class_sections where organization_id = org_a;
  if n <> 0 then raise exception 'T15o owner B reads sections of A'; end if; passed := passed + 1;
  select count(*) into n from public.enrollments where organization_id = org_a;
  if n <> 0 then raise exception 'T15p owner B reads enrollments of A'; end if; passed := passed + 1;
  begin perform public.create_student(org_a, br_a1, 'طالب دخيل'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T15q owner B created a student in A'; end if; passed := passed + 1;
  begin
    insert into public.academic_years (organization_id, name, code, starts_on, ends_on)
    values (org_a, 'عام دخيل', 'HACK', '2026-09-01', '2027-06-30');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T15r owner B inserted an academic year into A'; end if; passed := passed + 1;
  execute 'reset role';
  begin
    insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
    values (org_b, br_b1, grade_a, yr_a, 'دخيلة', 'X');
    ok := false;
  exception when foreign_key_violation then ok := true; end;
  if not ok then raise exception 'T15s cross-tenant section links allowed'; end if; passed := passed + 1;

  -- branch scope: manager C (branch A1) manages students there, not in A2
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.create_student(org_a, br_a1, 'طالب فرع المدير');
  begin perform public.create_student(org_a, br_a2, 'طالب فرع آخر'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T15t branch manager created a student in another branch'; end if; passed := passed + 1;
  select count(*) into n from public.students where branch_id = br_a2;
  if n <> 0 then raise exception 'T15u branch manager reads another branch students'; end if; passed := passed + 1;
  execute 'reset role';


  -- PII reconciliation: school staff see their branch's school persons
  -- (name/phone columns only); blocked PII columns stay unreadable and
  -- another branch's student person stays invisible.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.create_student(org_a, br_a2, 'طالب فرع ثان', null, 'male', '2019-03-01', 'NID-A2-1');
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.persons p
    join public.students s on s.person_id = p.id where s.id = student_a;
  if n <> 1 then raise exception 'T15v branch manager cannot see own-branch student person'; end if; passed := passed + 1;
  select count(*) into n from public.persons p
    join public.guardians g on g.person_id = p.id
    join public.student_guardians sg on sg.guardian_id = g.id
   where sg.student_id = student_a and sg.is_primary;
  if n <> 1 then raise exception 'T15w branch manager cannot see guardian person'; end if; passed := passed + 1;
  select count(*) into n from public.persons where full_name = 'طالب فرع ثان';
  if n <> 0 then raise exception 'T15x branch manager sees another branch student person'; end if; passed := passed + 1;
  begin
    select count(*) into n from (select email from public.persons) q;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T15y persons.email readable by school staff'; end if; passed := passed + 1;
  begin
    select count(*) into n from (select national_id, date_of_birth, gender from public.persons) q;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T15z persons PII columns readable by school staff'; end if; passed := passed + 1;
  begin
    update public.persons set national_id = 'HACK' where full_name = 'طالب أول';
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T15aa persons.national_id writable by school staff'; end if; passed := passed + 1;
  update public.persons set phone = '0900000000' where full_name = 'طالب أول';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'T15ab school staff cannot maintain student person phone'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 16. Phase 08 attendance (T16; renumbered from PR #9, whose
  -- labels collided with the phase-07 school-core block above)
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  update public.academic_years set starts_on = current_date - 30, ends_on = current_date + 300 where id = yr_a;
  update public.academic_terms set starts_on = current_date - 30, ends_on = current_date + 120 where id = term_a;
  select id into subj_a from public.subjects where organization_id = org_a and code = 'MATH';
  if not public.has_permission(org_a, 'attendance.approve') then raise exception 'T16 owner lacks attendance.approve'; end if; passed := passed + 1;
  sess_a := public.open_attendance_session(org_a, section_a, current_date, 'daily', null, null, staff_a);
  select count(*) into n from public.attendance_records where session_id = sess_a and status is null;
  if n <> 1 then raise exception 'T16b roster snapshot wrong (%)', n; end if; passed := passed + 1;
  if public.open_attendance_session(org_a, section_a, current_date) <> sess_a then
    raise exception 'T16c reopening same session not idempotent'; end if; passed := passed + 1;
  begin
    perform public.save_attendance(sess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'late')));
    ok := false;
  exception when others then ok := (sqlerrm = 'MINUTES_LATE_REQUIRED'); end;
  if not ok then raise exception 'T16d late without minutes accepted'; end if; passed := passed + 1;
  begin perform public.close_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ATTENDANCE_INCOMPLETE'); end;
  if not ok then raise exception 'T16e incomplete sheet closed'; end if; passed := passed + 1;
  perform public.save_attendance(sess_a, jsonb_build_array(jsonb_build_object(
    'student_id', student_a, 'status', 'present')));
  perform public.close_attendance_session(sess_a);
  begin
    perform public.save_attendance(sess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'absent')));
    ok := false;
  exception when others then ok := (sqlerrm = 'SESSION_NOT_OPEN'); end;
  if not ok then raise exception 'T16f closed session edited directly'; end if; passed := passed + 1;
  select id into rec_a from public.attendance_records where session_id = sess_a and student_id = student_a;
  begin perform public.correct_attendance_record(rec_a, 'absent', ''); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T16g correction without reason accepted'; end if; passed := passed + 1;
  perform public.correct_attendance_record(rec_a, 'excused', 'عذر طبي موثق');
  select count(*) into n from public.attendance_corrections
   where record_id = rec_a and old_status = 'present' and new_status = 'excused';
  if n <> 1 then raise exception 'T16h correction trail missing'; end if; passed := passed + 1;
  -- A5 separation of duties: the closer cannot approve while another
  -- active holder (branch manager uc) exists; uc approves instead.
  begin perform public.approve_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'APPROVER_MUST_DIFFER'); end;
  if not ok then raise exception 'T16x1 closer approved own sheet'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  perform public.approve_attendance_session(sess_a);
  -- A5: the approver cannot correct their own approved sheet either.
  begin perform public.correct_attendance_record(rec_a, 'present', 'تصحيح بعد الاعتماد'); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTOR_MUST_DIFFER'); end;
  if not ok then raise exception 'T16x2 approver corrected own sheet'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  begin perform public.correct_attendance_record(rec_a, 'present', repeat('x', 501)); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T16x3 overlong correction reason accepted'; end if; passed := passed + 1;
  begin perform public.reopen_attendance_session(sess_a, 'سبب إعادة فتح موثق'); ok := false;
  exception when others then ok := (sqlerrm = 'SESSION_APPROVED'); end;
  if not ok then raise exception 'T16i approved session reopened'; end if; passed := passed + 1;
  select excused_count into n from public.attendance_summary(org_a, current_date - 1, current_date + 1)
   where student_id = student_a;
  if n <> 1 then raise exception 'T16j summary excused count wrong (%)', n; end if; passed := passed + 1;
  begin
    insert into public.attendance_sessions
      (organization_id, branch_id, class_section_id, academic_year_id, session_date)
    values (org_a, br_a1, section_a, yr_a, current_date);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T16k direct session insert allowed'; end if; passed := passed + 1;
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
    raise exception 'T16l homeroom link not detected'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_sessions where id = sess_a;
  if n <> 1 then raise exception 'T16m homeroom teacher cannot read own sheet'; end if; passed := passed + 1;
  perform public.open_attendance_session(org_a, section_a, current_date, 'period', 1, subj_a, staff_a);
  begin perform public.approve_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16n homeroom teacher approved own sheet'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and opens nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.attendance_sessions where organization_id = org_a;
  if n <> 0 then raise exception 'T16o owner B reads attendance of A'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_records where organization_id = org_a;
  if n <> 0 then raise exception 'T16p owner B reads attendance records of A'; end if; passed := passed + 1;
  begin perform public.open_attendance_session(org_a, section_a, current_date, 'period', 2); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16q owner B opened attendance in A'; end if; passed := passed + 1;
  execute 'reset role';

  -- A1: seeded plans carry academics+attendance (phase-08 migration), so
  -- create_organization enables both on seeded plans (org_a growth,
  -- org_b starter) instead of colliding with the phase-06 guard.
  select count(*) into n from public.subscription_plans
   where code in ('starter', 'growth', 'enterprise')
     and features ? 'academics' and features ? 'attendance';
  if n <> 3 then raise exception 'T16r seeded plans lack school modules (%)', n; end if; passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id in (org_a, org_b) and feature_key in ('academics', 'attendance') and enabled;
  if n <> 4 then raise exception 'T16r2 school modules not enabled on seeded plans (%)', n; end if; passed := passed + 1;
  -- A custom plan without attendance: creation succeeds, the module stays
  -- off, and a direct enable is still rejected by the guard.
  insert into public.subscription_plans (code, name_ar, name_en, features)
  values ('custom_no_att', 'مخصصة', 'Custom', '["core"]') returning id into plan_custom;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org_c := public.create_organization('مدارس مخصصة', 'Custom Schools', 'test-custom', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك ج', 'owner-c@test.madrasti', plan_custom, 12);
  execute 'reset role';
  select count(*) into n from public.organization_features
   where organization_id = org_c and feature_key = 'attendance' and enabled;
  if n <> 0 then raise exception 'T16r3 attendance enabled outside a custom plan'; end if; passed := passed + 1;
  begin
    insert into public.organization_features (organization_id, feature_key, enabled)
    values (org_c, 'attendance', true)
    on conflict (organization_id, feature_key) do update set enabled = true;
    ok := false;
  exception when others then ok := (sqlerrm = 'FEATURE_NOT_IN_PLAN'); end;
  if not ok then raise exception 'T16r4 guard allowed out-of-plan enable'; end if; passed := passed + 1;

  -- A3: homeroom path respects staff branch, section activity, and a
  -- branch-scoped deny (teacher D's role sits in branch A2; her homeroom
  -- section is in A1).
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.can_attendance(org_a, br_a1, section_a, 'attendance.record') then
    raise exception 'T16t homeroom record path broken'; end if; passed := passed + 1;
  execute 'reset role';
  insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect, branch_id)
  values (org_a, mem_d, 'attendance.record', 'deny', br_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.can_attendance(org_a, br_a1, section_a, 'attendance.record') then
    raise exception 'T16t2 branch deny does not stop homeroom path'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  delete from public.user_permission_overrides where membership_id = mem_d;
  update public.staff_members set branch_id = br_a2 where id = staff_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.is_homeroom_teacher(org_a, section_a) then
    raise exception 'T16t3 other-branch homeroom teacher accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.staff_members set branch_id = br_a1 where id = staff_a;
  update public.class_sections set status = 'inactive' where id = section_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.is_homeroom_teacher(org_a, section_a) then
    raise exception 'T16t4 inactive-section homeroom accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.class_sections set status = 'active' where id = section_a;

  -- A4/A9/A2 on the still-open period-1 sheet: late enrollment joins on
  -- refetch, a withdrawn snapshot student stays markable, malformed or
  -- duplicated marks are INVALID_MARKS, and the sheet then closes.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  sess_p := public.open_attendance_session(org_a, section_a, current_date, 'period', 1, subj_a, staff_a);
  update public.enrollments set status = 'enrolled' where id = enroll_a2;
  if public.open_attendance_session(org_a, section_a, current_date, 'period', 1, subj_a, staff_a) <> sess_p then
    raise exception 'T16u refetch not idempotent'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_records
   where session_id = sess_p and student_id = student_a2;
  if n <> 1 then raise exception 'T16u2 late enrollee missing after refetch'; end if; passed := passed + 1;
  update public.enrollments set status = 'withdrawn' where id = enroll_a;
  begin
    perform public.save_attendance(sess_p, jsonb_build_array(
      jsonb_build_object('student_id', student_a, 'status', 'late', 'minutes_late', 'abc')));
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_MARKS'); end;
  if not ok then raise exception 'T16v malformed minutes_late not INVALID_MARKS'; end if; passed := passed + 1;
  begin
    perform public.save_attendance(sess_p, jsonb_build_array(
      jsonb_build_object('student_id', student_a, 'status', 'present'),
      jsonb_build_object('student_id', student_a, 'status', 'absent')));
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_MARKS'); end;
  if not ok then raise exception 'T16v2 duplicate student in marks accepted'; end if; passed := passed + 1;
  perform public.save_attendance(sess_p, jsonb_build_array(
    jsonb_build_object('student_id', student_a, 'status', 'excused'),
    jsonb_build_object('student_id', student_a2, 'status', 'present')));
  perform public.close_attendance_session(sess_p);
  select count(*) into n from public.attendance_sessions where id = sess_p and status = 'closed';
  if n <> 1 then raise exception 'T16u3 sheet with withdrawn student did not close'; end if; passed := passed + 1;
  begin perform public.approve_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'SESSION_NOT_CLOSED'); end;
  if not ok then raise exception 'T16w re-approving approved session accepted'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 16b. PR #42 remnants A5-A9 (labels T16x*)
  -- A5: reopen needs a stored reason; the sheet then recloses.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.reopen_attendance_session(sess_p, ''); ok := false;
  exception when others then ok := (sqlerrm = 'REOPEN_REASON_REQUIRED'); end;
  if not ok then raise exception 'T16x4 reopen without reason accepted'; end if; passed := passed + 1;
  perform public.reopen_attendance_session(sess_p, 'تصحيح رصد موثق');
  select count(*) into n from public.attendance_sessions
   where id = sess_p and status = 'open' and reopen_reason = 'تصحيح رصد موثق'
     and reopened_by is not null and reopened_at is not null;
  if n <> 1 then raise exception 'T16x5 reopen reason not stored'; end if; passed := passed + 1;
  perform public.save_attendance(sess_p, jsonb_build_array(jsonb_build_object(
    'student_id', student_a2, 'status', 'present', 'note', 'ملاحظة مؤقتة')));
  perform public.close_attendance_session(sess_p);
  -- A7: an open draft session stays out of the summary and report rows.
  perform public.open_attendance_session(org_a, section_a, current_date, 'period', 2, subj_a, staff_a);
  select id into sess_p from public.attendance_sessions
   where organization_id = org_a and class_section_id = section_a
     and session_date = current_date and session_type = 'period' and period_number = 2;
  perform public.save_attendance(sess_p, jsonb_build_array(jsonb_build_object(
    'student_id', student_a2, 'status', 'present')));
  select present_count into n from public.attendance_summary(org_a, current_date - 1, current_date + 1)
   where student_id = student_a2;
  if n <> 1 then raise exception 'T16x6 open draft counted in summary (%)', n; end if; passed := passed + 1;
  execute 'reset role';
  -- A6: disabling the feature stops writes and reads alike.
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  update public.organization_features set enabled = false
   where organization_id = org_a and feature_key = 'attendance';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.open_attendance_session(org_a, section_a, current_date - 2); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16x7 disabled feature still records'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_sessions where organization_id = org_a;
  if n <> 0 then raise exception 'T16x8 disabled feature still readable'; end if; passed := passed + 1;
  begin perform public.attendance_summary(org_a, current_date - 1, current_date + 1); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16x9 disabled feature summary readable'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_corrections where organization_id = org_a;
  if n <> 0 then raise exception 'T16x10 disabled feature corrections readable'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_features set enabled = true
   where organization_id = org_a and feature_key = 'attendance';
  -- A7: corrections are approve/correct-only; the view/record teacher
  -- (ud) reads none, and deep backfill without approve is refused (A8).
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.attendance_corrections where organization_id = org_a;
  if n <> 0 then raise exception 'T16x11 corrections readable by view/record teacher'; end if; passed := passed + 1;
  begin
    perform public.open_attendance_session(org_a, section_a, current_date - 40, 'daily', null, null, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SESSION_DATE'); end;
  if not ok then raise exception 'T16x12 deep backfill without approve accepted'; end if; passed := passed + 1;
  execute 'reset role';
  -- A8: period session without subject/teacher, inactive year, inactive branch.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.open_attendance_session(org_a, section_a, current_date, 'period', 3); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SESSION'); end;
  if not ok then raise exception 'T16x13 period session without subject/teacher accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.academic_years set status = 'closed', is_current = false where id = yr_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.open_attendance_session(org_a, section_a, current_date - 3); ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_INACTIVE'); end;
  if not ok then raise exception 'T16x14 attendance in closed year accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('session_replication_role', 'replica', true);
  update public.academic_years set status = 'active', is_current = true where id = yr_a;
  perform set_config('session_replication_role', 'origin', true);
  -- guard_branch (070000 F6) now refuses deactivating a branch with
  -- enrolled students; disable it here only to simulate the legacy
  -- state and prove the downstream RPC still rejects inactive branches.
  alter table public.branches disable trigger branches_guard_invariants;
  update public.branches set status = 'inactive' where id = br_a1;
  alter table public.branches enable trigger branches_guard_invariants;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.open_attendance_session(org_a, section_a, current_date - 4); ok := false;
  exception when others then ok := (sqlerrm = 'BRANCH_NOT_FOUND'); end;
  if not ok then raise exception 'T16x15 attendance in inactive branch accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.branches set status = 'active' where id = br_a1;
  -- A9: an empty open session can be deleted; a non-empty one cannot.
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
  values (org_a, br_a1, grade_a, yr_a, 'ب', 'B', 40) returning id into section_b;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  sess_p := public.open_attendance_session(org_a, section_b, current_date);
  perform public.delete_attendance_session(sess_p);
  select count(*) into n from public.attendance_sessions where id = sess_p;
  if n <> 0 then raise exception 'T16x16 empty session not deleted'; end if; passed := passed + 1;
  select id into sess_p from public.attendance_sessions
   where organization_id = org_a and class_section_id = section_a
     and session_date = current_date and session_type = 'period' and period_number = 2;
  begin perform public.delete_attendance_session(sess_p); ok := false;
  exception when others then ok := (sqlerrm = 'ATTENDANCE_NOT_EMPTY'); end;
  if not ok then raise exception 'T16x17 non-empty session deleted'; end if; passed := passed + 1;
  execute 'reset role';
  -- A5 sole-manager exception: with the only other approve/correct
  -- holder suspended, the owner may approve and correct their own sheet
  -- (and clearing a correction note persists, A9).
  update public.organization_memberships set status = 'suspended', suspended_at = now() where id = mem_c;
  select id into sess_p from public.attendance_sessions
   where organization_id = org_a and class_section_id = section_a
     and session_date = current_date and session_type = 'period' and period_number = 1;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.approve_attendance_session(sess_p);
  select count(*) into n from public.attendance_sessions where id = sess_p and status = 'approved';
  if n <> 1 then raise exception 'T16x18 sole manager could not approve'; end if; passed := passed + 1;
  select id into rec_a from public.attendance_records
   where session_id = sess_p and student_id = student_a2;
  perform public.correct_attendance_record(rec_a, 'present', 'تصحيح المدير الوحيد', null, '');
  select count(*) into n from public.attendance_records where id = rec_a and note is null;
  if n <> 1 then raise exception 'T16x19 sole-manager correction/note clear failed'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_memberships set status = 'active', suspended_at = null where id = mem_c;

  -- least-privilege grants: anon holds no privilege on attendance tables
  -- and authenticated cannot write them directly.
  if has_table_privilege('anon', 'public.attendance_sessions', 'select')
     or has_table_privilege('anon', 'public.attendance_records', 'select')
     or has_table_privilege('authenticated', 'public.attendance_sessions', 'insert')
     or has_table_privilege('authenticated', 'public.attendance_records', 'update') then
    raise exception 'T16s attendance table grants are not least-privilege';
  end if; passed := passed + 1;

  -- ===== 17. Phase 09 grades (renumbered from T16 on rebase onto phase 08)
  -- Roster student is student_a2: T16u withdrew student_a (a terminal
  -- transition) and enrolled student_a2 for the attendance sheet, so
  -- the grades snapshot below contains exactly student_a2.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select id into subj_a from public.subjects where organization_id = org_a and code = 'MATH';
  if not public.has_permission(org_a, 'grades.publish') then raise exception 'T17 owner lacks grades.publish'; end if; passed := passed + 1;
  assess_a := public.create_grade_assessment(org_a, section_a, subj_a, term_a,
    'اختبار رياضيات', 'test', 20, 40, current_date, staff_a);
  select count(*) into n from public.grade_scores where assessment_id = assess_a and status is null;
  if n <> 1 then raise exception 'T17b roster snapshot wrong (%)', n; end if; passed := passed + 1;
  begin
    perform public.save_grade_scores(assess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a2, 'status', 'scored', 'score', 25)));
    ok := false;
  exception when others then ok := (sqlerrm = 'SCORE_ABOVE_MAX'); end;
  if not ok then raise exception 'T17c score above max accepted'; end if; passed := passed + 1;
  begin perform public.close_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'GRADES_INCOMPLETE'); end;
  if not ok then raise exception 'T17d incomplete assessment closed'; end if; passed := passed + 1;
  perform public.save_grade_scores(assess_a, jsonb_build_array(jsonb_build_object(
    'student_id', student_a2, 'status', 'scored', 'score', 16)));
  perform public.close_grade_assessment(assess_a);
  begin
    perform public.save_grade_scores(assess_a, jsonb_build_array(jsonb_build_object(
      'student_id', student_a2, 'status', 'scored', 'score', 10)));
    ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_OPEN'); end;
  if not ok then raise exception 'T17e closed assessment edited directly'; end if; passed := passed + 1;
  begin perform public.publish_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_APPROVED'); end;
  if not ok then raise exception 'T17f unapproved assessment published'; end if; passed := passed + 1;
  select id into gscore_a from public.grade_scores where assessment_id = assess_a and student_id = student_a2;
  begin perform public.correct_grade_score(gscore_a, 'scored', '', 18); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T17g correction without reason accepted'; end if; passed := passed + 1;
  perform public.correct_grade_score(gscore_a, 'scored', 'إعادة تصحيح موثقة', 18);
  select count(*) into n from public.grade_corrections
   where score_id = gscore_a and old_score = 16 and new_score = 18;
  if n <> 1 then raise exception 'T17h correction trail missing'; end if; passed := passed + 1;
  begin perform public.approve_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'APPROVER_MUST_DIFFER'); end;
  if not ok then raise exception 'T17i0 self-approval accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.approve_grade_assessment(assess_a);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.reopen_grade_assessment(assess_a, 'سبب موثق'); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_APPROVED'); end;
  if not ok then raise exception 'T17i approved assessment reopened'; end if; passed := passed + 1;
  select count(*) into n from public.grade_results(org_a, section_a, term_a);
  if n <> 0 then raise exception 'T17j unpublished results leaked'; end if; passed := passed + 1;
  perform public.publish_grade_assessment(assess_a);
  select percent into pct from public.grade_results(org_a, section_a, term_a)
   where student_id = student_a2 and subject_id = subj_a;
  if pct <> 90 then raise exception 'T17k weighted percent wrong (%)', pct; end if; passed := passed + 1;
  begin
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id, academic_year_id, academic_term_id, title, max_score)
    values (org_a, br_a1, section_a, subj_a, yr_a, term_a, 'دخيل', 10);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T17l direct assessment insert allowed'; end if; passed := passed + 1;
  execute 'reset role';

  -- subject teacher (role scoped to the other branch): own assessment is
  -- reachable for record, approval/publish are not.
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.is_assessment_teacher(org_a, assess_a) then
    raise exception 'T17m subject teacher link not detected'; end if; passed := passed + 1;
  select count(*) into n from public.grade_assessments where id = assess_a;
  if n <> 1 then raise exception 'T17n subject teacher cannot read own assessment'; end if; passed := passed + 1;
  assess_b := public.create_grade_assessment(org_a, section_a, subj_a, term_a,
    'واجب رياضيات', 'assignment', 10, 10, current_date, staff_a);
  begin perform public.approve_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T17o subject teacher approved own assessment'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and creates nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.grade_assessments where organization_id = org_a;
  if n <> 0 then raise exception 'T17p owner B reads assessments of A'; end if; passed := passed + 1;
  select count(*) into n from public.grade_scores where organization_id = org_a;
  if n <> 0 then raise exception 'T17q owner B reads scores of A'; end if; passed := passed + 1;
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a, 'دخيل', 'test', 10, 10, current_date, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T17r owner B created assessment in A'; end if; passed := passed + 1;
  execute 'reset role';



  -- A1 pattern for grades: seeded plans carry the feature, seeded-plan
  -- tenants (org_a growth, org_b starter) have it enabled through
  -- create_organization, and the custom-plan tenant (org_c, created in
  -- T16r3) neither starts with it nor can enable it out of plan.
  select count(*) into n from public.subscription_plans
   where code in ('starter', 'growth', 'enterprise') and features ? 'grades';
  if n <> 3 then raise exception 'T17t seeded plans lack grades (%)', n; end if; passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id in (org_a, org_b) and feature_key = 'grades' and enabled;
  if n <> 2 then raise exception 'T17t2 grades not enabled on seeded plans (%)', n; end if; passed := passed + 1;
  select count(*) into n from public.organization_features
   where organization_id = org_c and feature_key = 'grades' and enabled;
  if n <> 0 then raise exception 'T17t3 grades enabled outside a custom plan'; end if; passed := passed + 1;
  -- Trusted-writer probe of the plan guard (pentest5: the durable
  -- feature guard would otherwise answer FORBIDDEN to the stale
  -- client JWT left by the previous section).
  perform set_config('request.jwt.claims', '{}', true);
  begin
    insert into public.organization_features (organization_id, feature_key, enabled)
    values (org_c, 'grades', true)
    on conflict (organization_id, feature_key) do update set enabled = true;
    ok := false;
  exception when others then ok := (sqlerrm = 'FEATURE_NOT_IN_PLAN'); end;
  if not ok then raise exception 'T17t4 guard allowed out-of-plan grades enable'; end if; passed := passed + 1;

  -- least-privilege grants on the grades tables (phase-08 T16s pattern).
  if has_table_privilege('anon', 'public.grade_assessments', 'select')
     or has_table_privilege('anon', 'public.grade_scores', 'select')
     or has_table_privilege('anon', 'public.grade_corrections', 'select')
     or has_table_privilege('authenticated', 'public.grade_assessments', 'insert')
     or has_table_privilege('authenticated', 'public.grade_scores', 'update')
     or has_table_privilege('authenticated', 'public.grade_corrections', 'delete') then
    raise exception 'T17s grades table grants are not least-privilege';
  end if; passed := passed + 1;

  -- A2 state conditions: a published assessment cannot be re-approved or
  -- re-published (sequential stand-in for the row-lock race).
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.approve_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_CLOSED'); end;
  if not ok then raise exception 'T17u re-approving published assessment accepted'; end if; passed := passed + 1;
  begin perform public.publish_grade_assessment(assess_a); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_APPROVED'); end;
  if not ok then raise exception 'T17u2 re-publishing published assessment accepted'; end if; passed := passed + 1;
  execute 'reset role';


  -- G4/G10: duplicate and over-precise scores are INVALID_SCORES, a
  -- withdrawn snapshot student stays markable, and a late enrollee
  -- refreshed at close blocks it until marked. assess_b is the still
  -- open assignment whose snapshot holds student_a2.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.save_grade_scores(assess_b, jsonb_build_array(
      jsonb_build_object('student_id', student_a2, 'status', 'scored', 'score', 9),
      jsonb_build_object('student_id', student_a2, 'status', 'absent')));
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SCORES'); end;
  if not ok then raise exception 'T17v1 duplicate student in scores accepted'; end if; passed := passed + 1;
  begin
    perform public.save_grade_scores(assess_b, jsonb_build_array(
      jsonb_build_object('student_id', student_a2, 'status', 'scored', 'score', 9.999)));
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SCORES'); end;
  if not ok then raise exception 'T17v2 over-precise score accepted'; end if; passed := passed + 1;
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'بلا نوع', null, 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ASSESSMENT'); end;
  if not ok then raise exception 'T17v3 null kind accepted'; end if; passed := passed + 1;
  begin perform public.correct_grade_score(gscore_a, null, 'سبب موثق', 18); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SCORES'); end;
  if not ok then raise exception 'T17v4 null correction status accepted'; end if; passed := passed + 1;
  update public.enrollments set status = 'withdrawn' where id = enroll_a2;
  perform public.save_grade_scores(assess_b, jsonb_build_array(
    jsonb_build_object('student_id', student_a2, 'status', 'scored', 'score', 9)));
  select count(*) into n from public.grade_scores
   where assessment_id = assess_b and student_id = student_a2 and score = 9
     and enrollment_id = enroll_a2;
  if n <> 1 then raise exception 'T17v5 withdrawn snapshot student not markable'; end if; passed := passed + 1;
  student_a := public.create_student(org_a, br_a1, 'طالب متأخر', null, 'male', '2019-03-01');
  insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
  values (org_a, student_a, yr_a, section_a, br_a1, 'accepted') returning id into enroll_a;
  update public.enrollments set status = 'enrolled' where id = enroll_a;
  begin perform public.close_grade_assessment(assess_b); ok := false;
  exception when others then ok := (sqlerrm = 'GRADES_INCOMPLETE'); end;
  if not ok then raise exception 'T17v6 late enrollee did not block close'; end if; passed := passed + 1;
  perform public.save_grade_scores(assess_b, jsonb_build_array(
    jsonb_build_object('student_id', student_a, 'status', 'scored', 'score', 8)));
  perform public.close_grade_assessment(assess_b);
  select count(*) into n from public.grade_assessments
   where id = assess_b and status = 'closed';
  if n <> 1 then raise exception 'T17v7 refreshed sheet did not close'; end if; passed := passed + 1;
  execute 'reset role';

  -- G5/G8: duplicate sheet rejected; reopen needs a stored reason;
  -- approver/publisher/corrector must differ while another holder
  -- exists (manager C), so the sole-manager path stays documented.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'واجب رياضيات', 'assignment', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_DUPLICATE'); end;
  if not ok then raise exception 'T17w1 duplicate assessment accepted'; end if; passed := passed + 1;
  begin perform public.reopen_grade_assessment(assess_b, ''); ok := false;
  exception when others then ok := (sqlerrm = 'REOPEN_REASON_REQUIRED'); end;
  if not ok then raise exception 'T17w2 reopen without reason accepted'; end if; passed := passed + 1;
  perform public.reopen_grade_assessment(assess_b, 'تصحيح رصد موثق');
  select count(*) into n from public.grade_assessments
   where id = assess_b and status = 'open' and reopen_reason = 'تصحيح رصد موثق';
  if n <> 1 then raise exception 'T17w3 reopen reason not stored'; end if; passed := passed + 1;
  perform public.close_grade_assessment(assess_b);
  begin perform public.approve_grade_assessment(assess_b); ok := false;
  exception when others then ok := (sqlerrm = 'APPROVER_MUST_DIFFER'); end;
  if not ok then raise exception 'T17w4 self-approval accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.approve_grade_assessment(assess_b);
  begin perform public.publish_grade_assessment(assess_b); ok := false;
  exception when others then ok := (sqlerrm = 'PUBLISHER_MUST_DIFFER'); end;
  if not ok then raise exception 'T17w5 self-publishing accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.publish_grade_assessment(assess_b);
  begin
    perform public.save_grade_scores(assess_b, jsonb_build_array(
      jsonb_build_object('student_id', student_a, 'status', 'scored', 'score', 1)));
    ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_NOT_OPEN'); end;
  if not ok then raise exception 'T17w6 published sheet edited directly'; end if; passed := passed + 1;
  select id into gscore_b from public.grade_scores
   where assessment_id = assess_b and student_id = student_a;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.correct_grade_score(gscore_b, 'scored', 'سبب موثق', 7); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTOR_MUST_DIFFER'); end;
  if not ok then raise exception 'T17w7 approver corrected own approval'; end if; passed := passed + 1;
  execute 'reset role';

  -- G7/G8: a viewer reads published sheets only, never unpublished
  -- sheets, their scores, or correction reasons; archiving an open
  -- sheet with a reason is its exit, published sheets cannot archive.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  assess_c := public.create_grade_assessment(org_a, section_a, subj_a, term_a,
    'اختبار قصير', 'quiz', 10, 10, current_date, staff_a);
  execute 'reset role';
  insert into public.user_accounts (id, email) values (ue, 'viewer-e@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at)
  values (ue, 'viewer-e@test.madrasti', now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.persons (organization_id, full_name, email)
  values (org_a, 'مطلع هـ', 'viewer-e@test.madrasti') returning id into pe_e;
  insert into public.organization_memberships (organization_id, person_id, user_id, invite_email, status)
  values (org_a, pe_e, ue, 'viewer-e@test.madrasti', 'active') returning id into mem_e;
  select id into role_viewer from public.roles where organization_id = org_a and key = 'viewer';
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type)
  values (org_a, mem_e, role_viewer, 'organization');
  perform set_config('request.jwt.claims', json_build_object('sub', ue, 'email', 'viewer-e@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.grade_assessments where id = assess_a;
  if n <> 1 then raise exception 'T17x1 viewer cannot read published sheet'; end if; passed := passed + 1;
  select count(*) into n from public.grade_assessments where id = assess_c;
  if n <> 0 then raise exception 'T17x2 viewer reads unpublished sheet'; end if; passed := passed + 1;
  select count(*) into n from public.grade_scores where assessment_id = assess_c;
  if n <> 0 then raise exception 'T17x3 viewer reads unpublished scores'; end if; passed := passed + 1;
  select count(*) into n from public.grade_corrections where organization_id = org_a;
  if n <> 0 then raise exception 'T17x4 viewer reads correction reasons'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.archive_grade_assessment(assess_c, ''); ok := false;
  exception when others then ok := (sqlerrm = 'ARCHIVE_REASON_REQUIRED'); end;
  if not ok then raise exception 'T17x5 archive without reason accepted'; end if; passed := passed + 1;
  perform public.archive_grade_assessment(assess_c, 'أنشئ بالخطأ');
  select count(*) into n from public.grade_assessments
   where id = assess_c and status = 'archived' and archive_reason = 'أنشئ بالخطأ';
  if n <> 1 then raise exception 'T17x6 open sheet not archived'; end if; passed := passed + 1;
  begin perform public.archive_grade_assessment(assess_a, 'سبب موثق'); ok := false;
  exception when others then ok := (sqlerrm = 'ASSESSMENT_APPROVED'); end;
  if not ok then raise exception 'T17x7 published sheet archived'; end if; passed := passed + 1;

  -- G10 lengths/scales are domain errors, never raw constraint errors.
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      repeat('ط', 121), 'test', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ASSESSMENT'); end;
  if not ok then raise exception 'T17y1 over-long title accepted'; end if; passed := passed + 1;
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'قصوى كسرية', 'test', 0.001, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_MAX_SCORE'); end;
  if not ok then raise exception 'T17y2 over-precise max score accepted'; end if; passed := passed + 1;
  begin perform public.correct_grade_score(gscore_a, 'scored', repeat('س', 501), 18); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SCORES'); end;
  if not ok then raise exception 'T17y3 over-long correction reason accepted'; end if; passed := passed + 1;
  execute 'reset role';

  -- G8 lifecycle gates on create: closed term, inactive branch and
  -- non-active year each reject, then state is restored.
  update public.academic_terms set status = 'closed' where id = term_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'فصل مغلق', 'test', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_CLOSED'); end;
  if not ok then raise exception 'T17z1 assessment in closed term accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('session_replication_role', 'replica', true);
  update public.academic_terms set status = 'active' where id = term_a;
  perform set_config('session_replication_role', 'origin', true);
  -- guard_branch (070000 F6) now refuses deactivating a branch with
  -- enrolled students; disable it here only to simulate the legacy
  -- state and prove the downstream RPC still rejects inactive branches.
  alter table public.branches disable trigger branches_guard_invariants;
  update public.branches set status = 'inactive' where id = br_a1;
  alter table public.branches enable trigger branches_guard_invariants;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'فرع معطل', 'test', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'BRANCH_NOT_FOUND'); end;
  if not ok then raise exception 'T17z2 assessment in inactive branch accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.branches set status = 'active' where id = br_a1;
  update public.academic_years set status = 'closed', is_current = false where id = yr_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'سنة مغلقة', 'test', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_INACTIVE'); end;
  if not ok then raise exception 'T17z3 assessment in closed year accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('session_replication_role', 'replica', true);
  update public.academic_years set status = 'active', is_current = true where id = yr_a;
  perform set_config('session_replication_role', 'origin', true);

  -- G3: a branch deny stops teacher self-creation, and moving the
  -- teacher to another branch (or deactivating the section) ends the
  -- subject-teacher path.
  insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect, branch_id)
  values (org_a, mem_d, 'grades.record', 'deny', br_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'ذاتي محظور', 'quiz', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T17z4 branch deny did not stop self-creation'; end if; passed := passed + 1;
  if public.can_grades(org_a, br_a1, assess_a, 'grades.record') then
    raise exception 'T17z5 branch deny did not stop teacher record path'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  delete from public.user_permission_overrides
   where membership_id = mem_d and permission_key = 'grades.record';
  update public.staff_members set branch_id = br_a2 where id = staff_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.is_assessment_teacher(org_a, assess_a) then
    raise exception 'T17z6 transferred teacher kept access'; end if; passed := passed + 1;
  execute 'reset role';
  update public.staff_members set branch_id = br_a1 where id = staff_a;
  update public.class_sections set status = 'inactive' where id = section_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.is_assessment_teacher(org_a, assess_a) then
    raise exception 'T17z7 inactive-section teacher kept access'; end if; passed := passed + 1;
  execute 'reset role';
  update public.class_sections set status = 'active' where id = section_a;

  -- G6: disabling the grades feature stops reads and writes; turning
  -- it back on restores them.
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  update public.organization_features set enabled = false
   where organization_id = org_a and feature_key = 'grades';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.grade_assessments where organization_id = org_a;
  if n <> 0 then raise exception 'T17z8 disabled feature still readable'; end if; passed := passed + 1;
  begin
    perform public.create_grade_assessment(org_a, section_a, subj_a, term_a,
      'ميزة معطلة', 'test', 10, 10, current_date, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T17z9 disabled feature still writable'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_features set enabled = true
   where organization_id = org_a and feature_key = 'grades';


  -- ===== 18. Phase 10 timetable (re-founded on int9)
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'timetable.manage') then raise exception 'T18 owner lacks timetable.manage'; end if; passed := passed + 1;
  if not public.timetable_feature_enabled(org_a) then raise exception 'T18a timetable feature not seeded on'; end if; passed := passed + 1;
  room_a := public.save_timetable_room(org_a, null, br_a1, 'قاعة العلوم', 'LAB-1', 40);
  entry_a := public.save_timetable_entry(org_a, null, section_a, subj_a, staff_a, room_a, term_a, 0, 1);
  begin
    perform public.save_timetable_entry(org_a, null, section_a, subj_a, null, null, term_a, 0, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_SECTION_CONFLICT'); end;
  if not ok then raise exception 'T18b section conflict accepted'; end if; passed := passed + 1;
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
  select org_a, br_a1, grade_level_id, yr_a, 'شعبة ب', 'B2' from public.class_sections where id = section_a
  returning id into section_b2;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, staff_a, null, term_a, 0, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_TEACHER_CONFLICT'); end;
  if not ok then raise exception 'T18c teacher conflict accepted'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, null, room_a, term_a, 0, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_ROOM_CONFLICT'); end;
  if not ok then raise exception 'T18d room conflict accepted'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, null, null, term_a, 7, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SLOT'); end;
  if not ok then raise exception 'T18e invalid day accepted'; end if; passed := passed + 1;
  perform public.move_timetable_entry(entry_a, 1, 2);
  select count(*) into n from public.timetable_entries
   where id = entry_a and day_of_week = 1 and period = 2 and status = 'active';
  if n <> 1 then raise exception 'T18f drag move failed'; end if; passed := passed + 1;
  begin
    insert into public.timetable_entries
      (organization_id, branch_id, class_section_id, subject_id, academic_year_id, academic_term_id, day_of_week, period)
    values (org_a, br_a1, section_a, subj_a, yr_a, term_a, 2, 1);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T18g direct entry insert allowed'; end if; passed := passed + 1;
  -- a room with live lessons cannot be deactivated or moved to another branch
  begin
    perform public.set_timetable_room_status(room_a, 'inactive');
    ok := false;
  exception when others then ok := (sqlerrm = 'ROOM_IN_USE'); end;
  if not ok then raise exception 'T18h room in use deactivated'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_room(org_a, room_a, br_a2, 'قاعة العلوم', 'LAB-1', 40);
    ok := false;
  exception when others then ok := (sqlerrm = 'ROOM_IN_USE'); end;
  if not ok then raise exception 'T18i room in use moved across branches'; end if; passed := passed + 1;
  -- explicit clock-time overlap across periods conflicts for the teacher
  perform public.save_timetable_entry(org_a, entry_a, section_a, subj_a, staff_a, room_a,
    term_a, 1, 2, '08:00'::time, '08:45'::time, null);
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, staff_a, null,
      term_a, 1, 3, '08:30'::time, '09:15'::time, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_TEACHER_CONFLICT'); end;
  if not ok then raise exception 'T18j clock-time teacher overlap accepted'; end if; passed := passed + 1;
  perform public.remove_timetable_entry(entry_a);
  entry_a := public.save_timetable_entry(org_a, null, section_a, subj_a, staff_a, room_a, term_a, 1, 2);
  passed := passed + 1;
  -- second-branch fixtures for hijack checks
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
  select org_a, br_a2, grade_level_id, yr_a, 'شعبة فرع٢', 'C2' from public.class_sections where id = section_a
  returning id into section_c2;
  room_b2 := public.save_timetable_room(org_a, null, br_a2, 'قاعة فرع٢', 'LAB-2', 30);
  entry_b2 := public.save_timetable_entry(org_a, null, section_c2, subj_a, null, room_b2, term_a, 0, 1);
  execute 'reset role';

  -- entry teacher (role scoped to the other branch) reads own lesson, cannot manage
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.is_timetable_teacher(org_a, entry_a) then
    raise exception 'T18k timetable teacher link not detected'; end if; passed := passed + 1;
  select count(*) into n from public.timetable_entries where id = entry_a;
  if n <> 1 then raise exception 'T18l teacher cannot read own lesson'; end if; passed := passed + 1;
  begin perform public.remove_timetable_entry(entry_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18m teacher removed a lesson'; end if; passed := passed + 1;
  execute 'reset role';
  -- an explicit branch deny stops the teacher read path
  insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect, branch_id)
  values (org_a, mem_d, 'timetable.view', 'deny', br_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.can_timetable(org_a, br_a1, entry_a, 'timetable.view') then
    raise exception 'T18n branch deny did not stop teacher timetable path'; end if; passed := passed + 1;
  select count(*) into n from public.timetable_entries where id = entry_a;
  if n <> 0 then raise exception 'T18o denied teacher still reads lesson'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  delete from public.user_permission_overrides
   where membership_id = mem_d and permission_key = 'timetable.view';

  -- branch manager of br_a1 cannot hijack br_a2 entry/room into br_a1
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.save_timetable_entry(org_a, entry_b2, section_a, subj_a, null, null, term_a, 2, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18p branch manager hijacked other-branch entry'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_room(org_a, room_b2, br_a1, 'قاعة فرع٢', 'LAB-2', 30);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18q branch manager hijacked other-branch room'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees and creates nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.timetable_entries where organization_id = org_a;
  if n <> 0 then raise exception 'T18r owner B reads timetable of A'; end if; passed := passed + 1;
  select count(*) into n from public.timetable_rooms where organization_id = org_a;
  if n <> 0 then raise exception 'T18s owner B reads rooms of A'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_a, subj_a, null, null, term_a, 3, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18t owner B created entry in A'; end if; passed := passed + 1;
  execute 'reset role';

  -- lifecycle: a closed term rejects new entries
  update public.academic_terms set status = 'closed' where id = term_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.save_timetable_entry(org_a, null, section_a, subj_a, null, null, term_a, 4, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_CLOSED'); end;
  if not ok then raise exception 'T18u entry in closed term accepted'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('session_replication_role', 'replica', true);
  update public.academic_terms set status = 'active' where id = term_a;
  perform set_config('session_replication_role', 'origin', true);

  -- feature gate: disabling timetable stops reads and writes
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  update public.organization_features set enabled = false
   where organization_id = org_a and feature_key = 'timetable';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.timetable_entries where organization_id = org_a;
  if n <> 0 then raise exception 'T18v disabled feature still readable'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_a, subj_a, null, null, term_a, 4, 1);
    ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T18w disabled feature still writable'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_features set enabled = true
   where organization_id = org_a and feature_key = 'timetable';

  -- QA4/T8-T10 closure: note privacy, oracles, inactive references, invariants
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.save_timetable_entry(org_a, entry_a, section_a, subj_a, staff_a, room_a,
    term_a, 1, 2, '08:00'::time, '08:45'::time, 'ملاحظة خاصة');
  if public.timetable_entry_note(entry_a) <> 'ملاحظة خاصة' then
    raise exception 'T18x manager cannot read own entry note'; end if; passed := passed + 1;
  begin
    perform public.set_timetable_room_status(room_a, null); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_STATUS'); end;
  if not ok then raise exception 'T18x2 null room status not a domain error'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, null, null,
      term_a, 3, 1, '09:00'::time, null, null); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SLOT'); end;
  if not ok then raise exception 'T18x3 unpaired clock time accepted'; end if; passed := passed + 1;
  execute 'reset role';
  if has_column_privilege('authenticated', 'public.timetable_entries', 'note', 'SELECT')
     or has_column_privilege('authenticated', 'public.timetable_entries', 'created_by', 'SELECT')
     or not has_column_privilege('authenticated', 'public.timetable_entries', 'id', 'SELECT') then
    raise exception 'T18x4 note/created_by column grants leak'; end if; passed := passed + 1;
  -- plain viewer: sees the lesson, never its note (column or RPC)
  perform set_config('request.jwt.claims', json_build_object('sub', ue, 'email', 'viewer-e@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.timetable_entries where id = entry_a;
  if n <> 1 then raise exception 'T18y viewer cannot read lesson'; end if; passed := passed + 1;
  begin
    select note into t from public.timetable_entries where id = entry_a; ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T18y2 viewer read note column'; end if; passed := passed + 1;
  begin
    perform public.timetable_entry_note(entry_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18y3 viewer read note via RPC'; end if; passed := passed + 1;
  execute 'reset role';
  -- the entry's teacher may read the note
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.timetable_entry_note(entry_a) <> 'ملاحظة خاصة' then
    raise exception 'T18y4 teacher cannot read own lesson note'; end if; passed := passed + 1;
  execute 'reset role';
  -- oracle: real and invented ids answer identically to a foreign owner
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.timetable_entry_note(entry_a); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z foreign note oracle (real id)'; end if; passed := passed + 1;
  begin perform public.timetable_entry_note(gen_random_uuid()); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z2 foreign note oracle (invented id)'; end if; passed := passed + 1;
  begin perform public.move_timetable_entry(entry_a, 2, 1); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z3 foreign move oracle (real id)'; end if; passed := passed + 1;
  begin perform public.move_timetable_entry(gen_random_uuid(), 2, 1); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z4 foreign move oracle (invented id)'; end if; passed := passed + 1;
  begin perform public.set_timetable_room_status(room_a, 'inactive'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z5 foreign room oracle (real id)'; end if; passed := passed + 1;
  begin perform public.set_timetable_room_status(gen_random_uuid(), 'inactive'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z6 foreign room oracle (invented id)'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, gen_random_uuid(), section_a, subj_a, null, null, term_a, 2, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T18z7 foreign save oracle'; end if; passed := passed + 1;
  execute 'reset role';
  -- inactive references: unchanged stays savable, new assignment fails
  update public.subjects set status = 'inactive' where id = subj_a;
  update public.staff_members set status = 'suspended' where id = staff_a;
  update public.timetable_rooms set status = 'inactive' where id = room_a;
  update public.class_sections set status = 'inactive' where id = section_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.save_timetable_entry(org_a, entry_a, section_a, subj_a, staff_a, room_a,
    term_a, 1, 3, '08:00'::time, '08:45'::time, 'ملاحظة خاصة');
  select count(*) into n from public.timetable_entries where id = entry_a and period = 3;
  if n <> 1 then raise exception 'T18z8 inactive-reference entry not savable'; end if; passed := passed + 1;
  begin
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a, null, null, term_a, 3, 2);
    ok := false;
  exception when others then ok := (sqlerrm = 'SUBJECT_NOT_FOUND'); end;
  if not ok then raise exception 'T18z9 inactive subject newly assigned'; end if; passed := passed + 1;
  execute 'reset role';
  update public.subjects set status = 'active' where id = subj_a;
  update public.staff_members set status = 'active' where id = staff_a;
  update public.timetable_rooms set status = 'active' where id = room_a;
  update public.class_sections set status = 'active' where id = section_a;
  -- invariants bind direct writers too (owner role here)
  begin
    insert into public.timetable_entries
      (organization_id, branch_id, class_section_id, subject_id, academic_year_id, academic_term_id, day_of_week, period)
    values (org_a, br_a2, section_a, subj_a, yr_a, term_a, 4, 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TIMETABLE_INVARIANT'); end;
  if not ok then raise exception 'T18z10 branch invariant bypassed directly'; end if; passed := passed + 1;
  begin
    update public.timetable_rooms set branch_id = br_a2 where id = room_a; ok := false;
  exception when others then ok := (sqlerrm = 'ROOM_IN_USE'); end;
  if not ok then raise exception 'T18z11 used room moved branch directly'; end if; passed := passed + 1;


  -- ===== 19. Phase 11 fees and finance (re-founded on int10)
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'finance.manage') then raise exception 'T19 owner lacks finance.manage'; end if; passed := passed + 1;
  if not public.finance_feature_enabled(org_a) then raise exception 'T19a finance feature not seeded on'; end if; passed := passed + 1;
  fee_a := public.save_fee_item(org_a, null, null, null, yr_a, 'رسوم دراسية', 'TUITION', 'tuition', 1000);
  begin
    perform public.save_fee_item(org_a, null, null, null, yr_a, 'مكرر', 'TUITION', 'tuition', 5);
    ok := false;
  exception when others then ok := (sqlerrm = 'FEE_CODE_TAKEN'); end;
  if not ok then raise exception 'T19b duplicate fee code accepted'; end if; passed := passed + 1;
  disc_a := public.save_student_discount(org_a, null, student_a, yr_a, 'percent', 10, 'منحة تفوق');
  inv_a := public.create_student_invoice(org_a, student_a, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('fee_item_id', fee_a, 'quantity', 1)),
    3, current_date - 40, 1, true, null);
  select total into amt from public.student_invoices where id = inv_a;
  if amt <> 900 then raise exception 'T19c discount total wrong (%)', amt; end if; passed := passed + 1;
  select count(*) into n from public.invoice_installments where invoice_id = inv_a;
  if n <> 3 then raise exception 'T19d installments missing'; end if; passed := passed + 1;
  select (finance_summary(org_a, yr_a) ->> 'overdue_total')::numeric into amt;
  if amt <> 600 then raise exception 'T19e overdue total wrong (%)', amt; end if; passed := passed + 1;
  begin
    perform public.record_student_payment(inv_a, 901, 'cash', null, current_date);
    ok := false;
  exception when others then ok := (sqlerrm = 'PAYMENT_EXCEEDS_BALANCE'); end;
  if not ok then raise exception 'T19f overpayment accepted'; end if; passed := passed + 1;
  pay_a := public.record_student_payment(inv_a, 300, 'cash', null, current_date);
  select balance into amt from public.student_invoices where id = inv_a;
  if amt <> 600 then raise exception 'T19g balance after payment wrong (%)', amt; end if; passed := passed + 1;
  select count(*) into n from public.invoice_installments
   where invoice_id = inv_a and seq = 1 and status = 'paid';
  if n <> 1 then raise exception 'T19h FIFO allocation failed'; end if; passed := passed + 1;
  begin
    perform public.cancel_student_invoice(inv_a, 'خطأ');
    ok := false;
  exception when others then ok := (sqlerrm = 'INVOICE_HAS_PAYMENTS'); end;
  if not ok then raise exception 'T19i cancel with payments accepted'; end if; passed := passed + 1;
  begin perform public.void_student_payment(pay_a, ''); ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTION_REASON_REQUIRED'); end;
  if not ok then raise exception 'T19j void without reason accepted'; end if; passed := passed + 1;
  perform public.void_student_payment(pay_a, 'إيصال مكرر');
  select balance into amt from public.student_invoices where id = inv_a;
  if amt <> 900 then raise exception 'T19k balance after void wrong (%)', amt; end if; passed := passed + 1;
  select count(*) into n from public.finance_corrections
   where entity_id = pay_a and action = 'void';
  if n <> 1 then raise exception 'T19l void audit missing'; end if; passed := passed + 1;
  pay_a := public.record_student_payment(inv_a, 900, 'bank_transfer', 'REF-1', current_date);
  select count(*) into n from public.student_invoices where id = inv_a and status = 'paid' and balance = 0;
  if n <> 1 then raise exception 'T19m full payment did not settle invoice'; end if; passed := passed + 1;
  inv_b := public.create_student_invoice(org_a, student_a, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 50)),
    1, current_date, 1, true, null);
  perform public.cancel_student_invoice(inv_b, 'أُلغي النشاط');
  select count(*) into n from public.student_invoices where id = inv_b and status = 'cancelled';
  if n <> 1 then raise exception 'T19n cancel failed'; end if; passed := passed + 1;
  begin
    insert into public.student_invoices (organization_id, branch_id, student_id, academic_year_id,
      invoice_number, currency_code, subtotal, total, balance)
    values (org_a, br_a1, student_a, yr_a, 'INV-FAKE', 'SDG', 1, 1, 1);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T19o direct invoice insert allowed'; end if; passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.student_invoices where organization_id = org_a;
  if n <> 0 then raise exception 'T19p owner B reads invoices of A'; end if; passed := passed + 1;
  select count(*) into n from public.student_payments where organization_id = org_a;
  if n <> 0 then raise exception 'T19q owner B reads payments of A'; end if; passed := passed + 1;
  begin
    perform public.record_student_payment(inv_a, 1, 'cash', null, current_date);
    ok := false;
  -- F5 (100000): a foreign invoice id answers like an invented one.
  exception when others then ok := (sqlerrm = 'INVOICE_NOT_FOUND'); end;
  if not ok then raise exception 'T19r owner B collected on invoice of A'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 20. Finance integrity (agent-7 slice): installments,
  -- idempotency, rounding, numbering
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv_c := public.create_student_invoice(org_a, student_a2, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'رمزي', 'quantity', 1, 'unit_amount', 0.03)),
    60, current_date, 1, true, null);
  select coalesce(sum(amount), 0) into amt from public.invoice_installments where invoice_id = inv_c;
  if amt <> 0.03 then raise exception 'T20 installments sum % <> total', amt; end if; passed := passed + 1;
  select count(*) into n from public.invoice_installments
   where invoice_id = inv_c and amount < 0;
  if n <> 0 then raise exception 'T20b negative installment created'; end if; passed := passed + 1;
  select count(*) into n from public.invoice_installments
   where invoice_id = inv_c and amount = 0 and status = 'paid';
  if n <> 57 then raise exception 'T20c zero installments not settled (%)', n; end if; passed := passed + 1;
  inv_c := public.create_student_invoice(org_a, student_a2, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 100)),
    1, current_date, 1, true, null, key_a);
  inv_d := public.create_student_invoice(org_a, student_a2, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 100)),
    1, current_date, 1, true, null, key_a);
  if inv_c <> inv_d then raise exception 'T20d retried invoice billed twice'; end if; passed := passed + 1;
  begin
    perform public.create_student_invoice(org_a, student_a2, yr_a, term_a,
      jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 101)),
      1, current_date, 1, true, null, key_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
  if not ok then raise exception 'T20e idempotency key reused with new total'; end if; passed := passed + 1;
  pay_b := public.record_student_payment(inv_c, 40, 'cash', null, current_date, key_b);
  if public.record_student_payment(inv_c, 40, 'cash', null, current_date, key_b) <> pay_b then
    raise exception 'T20f retried payment collected twice';
  end if; passed := passed + 1;
  select balance into amt from public.student_invoices where id = inv_c;
  if amt <> 60 then raise exception 'T20g balance after idempotent payment %', amt; end if; passed := passed + 1;
  begin
    perform public.record_student_payment(inv_c, 41, 'cash', null, current_date, key_b);
    ok := false;
  exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
  if not ok then raise exception 'T20h payment key reused with new amount'; end if; passed := passed + 1;
  begin perform public.record_student_payment(inv_c, 0.001, 'cash', null, current_date); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_PAYMENT'); end;
  if not ok then raise exception 'T20i sub-cent payment accepted'; end if; passed := passed + 1;
  begin perform public.save_fee_item(org_a, null, null, null, yr_a, 'رمزي', 'TINY', 'other', 0.001); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_FEE_ITEM'); end;
  if not ok then raise exception 'T20j sub-cent fee item accepted'; end if; passed := passed + 1;
  begin perform public.save_student_discount(org_a, null, student_a2, yr_a, 'percent', 0.001, 'رمزي'); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_DISCOUNT'); end;
  if not ok then raise exception 'T20k sub-cent discount accepted'; end if; passed := passed + 1;
  begin
    perform public.create_student_invoice(org_a, student_a2, yr_a, term_a,
      jsonb_build_array(jsonb_build_object('description', 'كتب', 'quantity', 3, 'unit_amount', 10.005)),
      1, current_date, 1, true, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_INVOICE_LINE'); end;
  if not ok then raise exception 'T20l sub-cent invoice line rounded silently'; end if; passed := passed + 1;
  disc_a := public.save_student_discount(org_a, null, student_a2, yr_a, 'percent', 100, 'منحة كاملة');
  inv_d := public.create_student_invoice(org_a, student_a2, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'رسوم', 'quantity', 1, 'unit_amount', 50)),
    2, current_date, 1, true, null);
  select count(*) into n from public.student_invoices
   where id = inv_d and status = 'paid' and balance = 0;
  if n <> 1 then raise exception 'T20m fully discounted invoice not settled'; end if; passed := passed + 1;
  perform public.set_discount_status(disc_a, 'inactive');
  select (finance_summary(org_a, yr_a) ->> 'invoiced_total')::numeric into amt;
  inv_d := public.create_student_invoice(org_a, student_a2, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'مسودة', 'quantity', 1, 'unit_amount', 777)),
    1, current_date, 1, false, null);
  if (finance_summary(org_a, yr_a) ->> 'invoiced_total')::numeric <> amt then
    raise exception 'T20n draft invoice inflates invoiced total';
  end if; passed := passed + 1;
  insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status)
  values (org_a, 'عام مغلق', 'CLOSED1', current_date - 400, current_date - 40, 'closed')
  returning id into yr_closed;
  begin
    perform public.create_student_invoice(org_a, student_a2, yr_closed, null,
      jsonb_build_array(jsonb_build_object('description', 'قديم', 'quantity', 1, 'unit_amount', 10)),
      1, current_date, 1, true, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_CLOSED'); end;
  if not ok then raise exception 'T20o invoice issued into a closed year'; end if; passed := passed + 1;
  select count(*) into n from (
    select invoice_number from public.student_invoices where organization_id = org_a
     group by invoice_number having count(*) > 1) dup;
  if n <> 0 then raise exception 'T20p duplicate invoice numbers'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 21. Separation of duties, branch hijack, feature gate
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id)
  values (org_a, mem_c, 'finance.correct', 'grant', br_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv_b := public.create_student_invoice(org_a, student_a2, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'فصل مهام', 'quantity', 1, 'unit_amount', 20)),
    1, current_date, 1, true, null);
  begin
    perform public.cancel_student_invoice(inv_b, 'ذاتي');
    ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTOR_MUST_DIFFER'); end;
  if not ok then raise exception 'T21 creator cancelled own invoice despite another holder'; end if; passed := passed + 1;
  pay_b := public.record_student_payment(inv_b, 20, 'cash', null, current_date);
  begin
    perform public.void_student_payment(pay_b, 'ذاتي');
    ok := false;
  exception when others then ok := (sqlerrm = 'CORRECTOR_MUST_DIFFER'); end;
  if not ok then raise exception 'T21b collector voided own receipt despite another holder'; end if; passed := passed + 1;
  fee_b2 := public.save_fee_item(org_a, null, br_a2, null, yr_a, 'رسوم فرع٢', 'BR2FEE', 'other', 10);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.void_student_payment(pay_b, 'مراجعة مدير الفرع');
  passed := passed + 1;
  begin
    perform public.save_fee_item(org_a, fee_b2, br_a1, null, yr_a, 'رسوم فرع٢', 'BR2FEE', 'other', 10);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T21d branch manager hijacked other-branch fee item'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  delete from public.user_permission_overrides
   where membership_id = mem_c and permission_key = 'finance.correct';

  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  update public.organization_features set enabled = false
   where organization_id = org_a and feature_key = 'finance';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.student_invoices where organization_id = org_a;
  if n <> 0 then raise exception 'T21e disabled feature still readable'; end if; passed := passed + 1;
  begin
    perform public.save_fee_item(org_a, null, null, null, yr_a, 'معطل', 'OFF1', 'other', 10);
    ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T21f disabled feature still writable'; end if; passed := passed + 1;
  begin
    perform public.finance_summary(org_a, yr_a);
    ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T21g disabled feature summary readable'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_features set enabled = true
   where organization_id = org_a and feature_key = 'finance';



  -- ===== 22. Phase 12 notifications, reports and global search
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'notifications.send') then raise exception 'T22 owner lacks notifications.send'; end if; passed := passed + 1;
  -- event notifications from earlier phases reached the owner
  select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
   where kind in ('invoice_issued','grades_published','invitation_accepted');
  if n < 2 then raise exception 'T22b event notifications missing (%)', n; end if; passed := passed + 1;
  notif_a := public.send_notification(org_a, 'organization', null, null, null,
    'إعلان اختبار', 'Test announcement', 'نص الإعلان', 'Announcement body', 'info', '/org');
  select count(*) into n from public.my_notifications(org_a, 'unread', 200, 0) where id = notif_a;
  if n <> 1 then raise exception 'T22c broadcast not unread for sender'; end if; passed := passed + 1;
  perform public.set_notification_state(notif_a, true, null);
  select count(*) into n from public.my_notifications(org_a, 'read', 200, 0) where id = notif_a;
  if n <> 1 then raise exception 'T22d mark read failed'; end if; passed := passed + 1;
  perform public.set_notification_state(notif_a, null, true);
  select count(*) into n from public.my_notifications(org_a, 'archived', 200, 0) where id = notif_a;
  if n <> 1 then raise exception 'T22e archive failed'; end if; passed := passed + 1;
  begin
    insert into public.notifications (organization_id, audience, kind, title_ar, title_en)
    values (org_a, 'organization', 'announcement', 'مزيف', 'Fake');
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T22f direct notification insert allowed'; end if; passed := passed + 1;
  begin
    perform public.send_notification(org_a, 'organization', null, null, null,
      'رابط خارجي', 'External link', null, null, 'info', 'https://evil.example');
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_NOTIFICATION'); end;
  if not ok then raise exception 'T22g external notification link accepted'; end if; passed := passed + 1;
  -- due/overdue generation is deduped
  inv_b := public.create_student_invoice(org_a, student_a, yr_a, term_a,
    jsonb_build_array(jsonb_build_object('description', 'نشاط متأخر', 'quantity', 1, 'unit_amount', 80)),
    1, current_date - 10, 1, true, null);
  n := public.generate_due_invoice_notifications(org_a);
  if n < 1 then raise exception 'T22h overdue notification not generated'; end if; passed := passed + 1;
  n := public.generate_due_invoice_notifications(org_a);
  if n <> 0 then raise exception 'T22i overdue notification duplicated (%)', n; end if; passed := passed + 1;
  -- global search finds own student/section/organization
  select count(*) into n from public.global_search(org_a, 'طالب متأخر', 30)
   where kind = 'student' and id = student_a;
  if n <> 1 then raise exception 'T22j search missed own student'; end if; passed := passed + 1;
  select count(*) into n from public.global_search(org_a, 'مدارس النيل', 30)
   where kind = 'organization' and id = org_a;
  if n <> 1 then raise exception 'T22k search missed own organization'; end if; passed := passed + 1;
  -- advanced reports aggregate in scope
  rep := public.advanced_report(org_a, 'finance', current_date - 365, current_date, null);
  if jsonb_array_length(rep -> 'rows') < 1 then raise exception 'T22l finance report empty'; end if; passed := passed + 1;
  rep := public.advanced_report(org_a, 'attendance', current_date - 365, current_date, br_a1);
  if rep ->> 'kind' <> 'attendance' then raise exception 'T22m attendance report malformed'; end if; passed := passed + 1;
  begin
    perform public.advanced_report(org_a, 'finance', current_date, current_date - 1, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_REPORT_RANGE'); end;
  if not ok then raise exception 'T22n invalid report range accepted'; end if; passed := passed + 1;
  execute 'reset role';

  -- branch manager (branch A1): sees branch finance alert, cannot
  -- broadcast to branch A2 or organization-wide
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
   where kind = 'invoice_issued';
  if n < 1 then raise exception 'T22o branch manager missed branch invoice alert'; end if; passed := passed + 1;
  begin
    perform public.send_notification(org_a, 'branch', br_a2, null, null,
      'إعلان فرع آخر', 'Other branch', null, null, 'info', null);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T22p branch manager broadcast to other branch'; end if; passed := passed + 1;
  begin
    perform public.send_notification(org_a, 'organization', null, null, null,
      'إعلان عام', 'Org wide', null, null, 'info', null);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T22q branch manager broadcast organization-wide'; end if; passed := passed + 1;
  execute 'reset role';

  -- teacher scoped to the other branch: no finance alert, no student hit
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
   where kind in ('invoice_issued','invoice_overdue','invoice_due');
  if n <> 0 then raise exception 'T22r finance alert leaked to teacher'; end if; passed := passed + 1;
  select count(*) into n from public.global_search(org_a, 'طالب أول', 30)
   where kind = 'student';
  if n <> 0 then raise exception 'T22s search leaked student across branch scope'; end if; passed := passed + 1;
  execute 'reset role';

  -- cross-tenant: owner B sees, sends and reports nothing in A
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.notifications where organization_id = org_a;
  if n <> 0 then raise exception 'T22t owner B reads notifications of A'; end if; passed := passed + 1;
  begin perform public.my_notifications(org_a, 'all', 10, 0); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T22u owner B listed notifications of A'; end if; passed := passed + 1;
  begin
    perform public.send_notification(org_a, 'organization', null, null, null,
      'اختراق', 'Intrusion', null, null, 'danger', null);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T22v owner B broadcast into A'; end if; passed := passed + 1;
  select count(*) into n from public.global_search(org_a, 'طالب أول', 30)
   where kind = 'student';
  if n <> 0 then raise exception 'T22w search leaked student across tenants'; end if; passed := passed + 1;
  begin
    perform public.advanced_report(org_a, 'finance', current_date - 30, current_date, null);
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T22x owner B reported on A'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 23. Phase 12 feature gates (int11 pattern)
  perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
  update public.organization_features set enabled = false
   where organization_id = org_a and feature_key in ('notifications','reports');
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.notifications where organization_id = org_a;
  if n <> 0 then raise exception 'T23 disabled notifications still readable'; end if; passed := passed + 1;
  begin perform public.my_notifications(org_a, 'all', 10, 0); ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T23b disabled notifications listed'; end if; passed := passed + 1;
  begin
    perform public.send_notification(org_a, 'organization', null, null, null,
      'معطل', 'Disabled', null, null, 'info', null);
    ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T23c disabled notifications writable'; end if; passed := passed + 1;
  begin
    perform public.advanced_report(org_a, 'finance', current_date - 30, current_date, null);
    ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T23d disabled reports readable'; end if; passed := passed + 1;
  begin perform public.generate_due_invoice_notifications(org_a); ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
  if not ok then raise exception 'T23e disabled notifications generated'; end if; passed := passed + 1;
  begin
    perform public.send_notification(org_a, null, null, null, null,
      'فارغ', 'Null audience', null, null, 'info', null);
    ok := false;
  exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED','FORBIDDEN','INVALID_NOTIFICATION')); end;
  if not ok then raise exception 'T23f null audience accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_features set enabled = true
   where organization_id = org_a and feature_key in ('notifications','reports');

  -- T24: unified-tree closures (guard, plan gate, storage pin).
  -- Default privileges: a brand-new table/sequence/function/type in
  -- public is born with no anon/authenticated/PUBLIC rights, because
  -- the 233659 guard revoked the platform defaults before phase 01.
  execute 'create table public.t24_probe (id integer)';
  execute 'create sequence public.t24_probe_seq';
  execute 'create type public.t24_probe_type as enum (''a'')';
  execute 'create function public.t24_probe_fn() returns integer language sql as $f$ select 1 $f$';
  if has_table_privilege('anon', 'public.t24_probe', 'select')
     or has_table_privilege('authenticated', 'public.t24_probe', 'select')
     or has_table_privilege('public', 'public.t24_probe', 'select') then
    raise exception 'T24 new table born with default grants'; end if; passed := passed + 1;
  if has_sequence_privilege('anon', 'public.t24_probe_seq', 'usage')
     or has_sequence_privilege('authenticated', 'public.t24_probe_seq', 'usage')
     or has_sequence_privilege('public', 'public.t24_probe_seq', 'usage') then
    raise exception 'T24b new sequence born with default grants'; end if; passed := passed + 1;
  if has_function_privilege('public', 'public.t24_probe_fn()', 'execute')
     or has_function_privilege('anon', 'public.t24_probe_fn()', 'execute')
     or has_function_privilege('authenticated', 'public.t24_probe_fn()', 'execute') then
    raise exception 'T24c new function born executable by public/anon/authenticated'; end if; passed := passed + 1;
  if has_type_privilege('anon', 'public.t24_probe_type', 'usage')
     or has_type_privilege('authenticated', 'public.t24_probe_type', 'usage')
     or has_type_privilege('public', 'public.t24_probe_type', 'usage') then
    raise exception 'T24d new type born with default grants'; end if; passed := passed + 1;
  execute 'drop function public.t24_probe_fn()';
  execute 'drop type public.t24_probe_type';
  execute 'drop sequence public.t24_probe_seq';
  execute 'drop table public.t24_probe';
  -- rls_auto_enable (platform function, created by ci_bootstrap with
  -- PUBLIC/anon/authenticated EXECUTE) is revoked by the guard; the
  -- ensure_rls event trigger itself is untouched.
  if to_regprocedure('public.rls_auto_enable()') is not null
     and (has_function_privilege('public', 'public.rls_auto_enable()', 'execute')
       or has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
       or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute')) then
    raise exception 'T24e rls_auto_enable still executable by API roles'; end if; passed := passed + 1;
  -- No public function is executable by PUBLIC or anon, the plan
  -- entitlement helpers are not executable by authenticated either
  -- (TL no-oracle decision: members reach them only through
  -- membership-gated entry points), and every security-definer
  -- function pins search_path = public, pg_temp.
  select count(*) into n
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and (has_function_privilege('public', p.oid, 'execute')
       or has_function_privilege('anon', p.oid, 'execute')
       or (p.proname in ('plan_entitles_feature', 'org_feature_enabled',
                         'feature_in_current_plan')
           and has_function_privilege('authenticated', p.oid, 'execute')));
  if n <> 0 then raise exception 'T24f % public functions executable by public/anon or entitlement helpers by authenticated', n; end if; passed := passed + 1;
  select count(*) into n
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.prosecdef
     -- platform-owned rls_auto_enable pins pg_catalog instead; it is
     -- not an app function and its EXECUTE is revoked (T24e).
     and p.proname <> 'rls_auto_enable'
     and coalesce(p.proconfig, '{}'::text[]) @> array['search_path=public, pg_temp'] is not true;
  if n <> 0 then raise exception 'T24g % definer functions without search_path=public, pg_temp', n; end if; passed := passed + 1;
  -- Plan gate in the permission engine: org_c is on the custom plan
  -- without attendance/grades, so even its owner holds no attendance
  -- permission; seeded-plan org_a keeps it. Unknown keys fail closed.
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'attendance.view') then
    raise exception 'T24h seeded-plan owner lost attendance.view'; end if; passed := passed + 1;
  if public.has_permission(org_a, 'no.such.permission') then
    raise exception 'T24i unknown permission did not fail closed'; end if; passed := passed + 1;
  execute 'reset role';
  -- Storage pin (043100): bucket private with raster limits, logo_path
  -- constraints present, and the object-count helper fails closed for
  -- a caller without organizations.update on that organization.
  select count(*) into n from storage.buckets
   where id = 'org-assets' and not public and file_size_limit = 2097152
     and allowed_mime_types = array['image/png','image/jpeg','image/webp'];
  if n <> 1 then raise exception 'T24j org-assets bucket not pinned private/raster'; end if; passed := passed + 1;
  select count(*) into n from pg_constraint
   where conname in ('organizations_logo_path_own_object', 'platform_settings_logo_path_unset');
  if n <> 2 then raise exception 'T24k logo_path constraints missing (%)', n; end if; passed := passed + 1;
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.org_assets_object_count(org_a) < 10 then
    raise exception 'T24l org_assets_object_count probes another organization'; end if; passed := passed + 1;
  execute 'reset role';
  -- Feature catalogue after 01..12+070000: 13 keys, 12 available,
  -- hr alone unavailable (tl-g1-a corrected count).
  select count(*) into n from public.platform_features;
  if n <> 13 then raise exception 'T24m platform_features count % <> 13', n; end if; passed := passed + 1;
  select count(*) into n from public.platform_features where is_available;
  if n <> 12 then raise exception 'T24n available features % <> 12', n; end if; passed := passed + 1;

  -- ===== 25. Capacity transfer/shrink + global plan sync (#66 section,
  -- renumbered from its T24 so the unified chain keeps its T24 closures;
  -- runs on the 070000 disabled_by_plan sync semantics)
  declare
    sec_full uuid; student_a3 uuid; enroll_a3 uuid; plan_sync uuid;
    student_a4 uuid; enroll_a4 uuid;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
    values (org_a, br_a1, grade_a, yr_a, 'ممتلئة', 'FULL25', 1) returning id into sec_full;
    student_a3 := public.create_student(org_a, br_a1, 'طالب ثالث', null, 'male', '2019-09-01');
    insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
    values (org_a, student_a3, yr_a, sec_full, br_a1, 'accepted') returning id into enroll_a3;
    update public.enrollments set status = 'enrolled' where id = enroll_a3;
    student_a4 := public.create_student(org_a, br_a1, 'طالب رابع', null, 'female', '2019-10-01');
    insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
    values (org_a, student_a4, yr_a, section_a, br_a1, 'accepted') returning id into enroll_a4;
    update public.enrollments set status = 'enrolled' where id = enroll_a4;
    begin update public.enrollments set class_section_id = sec_full where id = enroll_a4; ok := false;
    exception when others then ok := (sqlerrm = 'SECTION_FULL'); end;
    if not ok then raise exception 'T25 transfer into a full section accepted'; end if; passed := passed + 1;
    update public.class_sections set capacity = 5 where id = sec_full;
    update public.enrollments set class_section_id = sec_full where id = enroll_a4;
    begin update public.class_sections set capacity = 1 where id = sec_full; ok := false;
    exception when others then ok := (sqlerrm = 'SECTION_CAPACITY_BELOW_ENROLLED'); end;
    if not ok then raise exception 'T25b capacity shrank below enrolled students'; end if; passed := passed + 1;
    execute 'reset role';

    -- Plan sync: downgrade disables out-of-plan modules, owner-off stays off,
    -- and editing plan features re-syncs subscribers.
    perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
    update public.organization_features set enabled = false
     where organization_id = org_b and feature_key = 'grades';
    insert into public.subscription_plans (code, name_ar, name_en, features)
    values ('sync_test', 'مزامنة', 'Sync', '["academics","attendance","grades","timetable"]')
    returning id into plan_sync;
    update public.subscriptions set status = 'canceled'
     where organization_id = org_b and status in ('trialing','active','past_due');
    insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end)
    values (org_b, plan_sync, 'active', current_date, current_date + 365);
    select count(*) into n from public.organization_features
     where organization_id = org_b and feature_key = 'finance' and not enabled;
    if n <> 1 then raise exception 'T25c downgrade left finance enabled'; end if; passed := passed + 1;
    select count(*) into n from public.organization_features
     where organization_id = org_b and feature_key = 'grades' and not enabled;
    if n <> 1 then raise exception 'T25d sync re-enabled an owner-disabled module'; end if; passed := passed + 1;
    update public.organization_features set enabled = true
     where organization_id = org_b and feature_key = 'grades';
    update public.subscription_plans
       set features = '["academics","attendance","timetable"]'::jsonb
     where id = plan_sync;
    select count(*) into n from public.organization_features
     where organization_id = org_b and feature_key = 'grades' and not enabled;
    if n <> 1 then raise exception 'T25e plan feature edit did not sync subscribers'; end if; passed := passed + 1;
  end;


  -- ===== 26. Server P1 corrective (20261224080000): feature oracle,
  -- arabic-normalized search, append-only corrections, report ids,
  -- validated constraints, bounded notification paging.
  declare
    corr_id uuid; att_corr_id uuid; stu_search uuid;
  begin
    execute 'reset role';
    update public.organization_features set enabled = true
     where organization_id = org_a and feature_key in ('finance', 'reports', 'notifications');
    -- Cross-tenant oracle: owner B learns nothing about org A switches.
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
    execute 'set local role authenticated';
    if public.finance_feature_enabled(org_a) then
      raise exception 'T26 feature oracle leaks finance switch cross-tenant'; end if; passed := passed + 1;
    if public.reports_feature_enabled(org_a) then
      raise exception 'T26b feature oracle leaks reports switch cross-tenant'; end if; passed := passed + 1;
    if public.attendance_feature_enabled(org_a)
       or public.grades_feature_enabled(org_a)
       or public.timetable_feature_enabled(org_a)
       or public.notifications_feature_enabled(org_a) then
      raise exception 'T26o feature oracle leaks a switch cross-tenant'; end if; passed := passed + 1;
    begin perform public.feature_enabled_for_caller(org_a, 'finance'); ok := false;
    exception when others then ok := (sqlstate = '42501'); end;
    if not ok then raise exception 'T26p feature_enabled_for_caller directly callable'; end if; passed := passed + 1;
    begin perform public.advanced_report(org_a, 'admissions', current_date - 30, current_date, br_a1);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T26q branch existence oracle in advanced_report'; end if; passed := passed + 1;
    begin perform public.advanced_report(org_a, 'admissions', current_date - 30, current_date,
      '00000000-0000-4000-8000-0000000000ff'::uuid); ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T26r missing branch distinguishable cross-tenant'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    if not public.finance_feature_enabled(org_a) then
      raise exception 'T26c member lost own feature switch'; end if; passed := passed + 1;
    execute 'reset role';
    if public.normalize_arabic_search('إِبْرَاهِيم') <> 'ابراهيم' then
      raise exception 'T26d arabic normalization hamza/diacritics wrong'; end if; passed := passed + 1;
    if public.normalize_arabic_search('مدرسةٌ') <> 'مدرسه' then
      raise exception 'T26e arabic normalization teh marbuta wrong'; end if; passed := passed + 1;
    if public.normalize_arabic_search('صف ١٢٣ ـ') <> 'صف 123' then
      raise exception 'T26f arabic normalization digits/tatweel wrong'; end if; passed := passed + 1;
    execute 'set local role authenticated';
    stu_search := public.create_student(org_a, br_a1, 'إبراهيم النيل', null, 'male', '2018-04-01');
    select count(*) into n from public.global_search(org_a, 'ابراهيم', 30)
     where kind = 'student' and id = stu_search;
    if n <> 1 then raise exception 'T26g global_search misses hamza variant'; end if; passed := passed + 1;
    select count(*) into n from public.global_search(org_a, 'ابراهــيم', 30)
     where kind = 'student' and id = stu_search;
    if n <> 1 then raise exception 'T26h global_search misses tatweel variant'; end if; passed := passed + 1;
    rep := public.advanced_report(org_a, 'admissions', current_date - 365, current_date + 1);
    if jsonb_array_length(rep -> 'rows') = 0
       or not (rep -> 'rows' -> 0 ? 'branch_id') then
      raise exception 'T26l advanced_report rows lack branch_id'; end if; passed := passed + 1;
    select count(*) into n from public.my_notifications(org_a, 'all', 50, 999999);
    if n <> 0 then raise exception 'T26m notification offset cap broken'; end if; passed := passed + 1;
    execute 'reset role';
    select id into corr_id from public.finance_corrections
     where organization_id = org_a limit 1;
    if corr_id is null then raise exception 'setup: no finance correction fixture'; end if;
    begin update public.finance_corrections set reason = 'عبث' where id = corr_id; ok := false;
    exception when others then ok := (sqlerrm = 'CORRECTIONS_IMMUTABLE'); end;
    if not ok then raise exception 'T26i finance correction updated'; end if; passed := passed + 1;
    begin delete from public.finance_corrections where id = corr_id; ok := false;
    exception when others then ok := (sqlerrm = 'CORRECTIONS_IMMUTABLE'); end;
    if not ok then raise exception 'T26j finance correction deleted'; end if; passed := passed + 1;
    select id into att_corr_id from public.attendance_corrections
     where organization_id = org_a limit 1;
    if att_corr_id is null then raise exception 'setup: no attendance correction fixture'; end if;
    begin update public.attendance_corrections set reason = 'عبث' where id = att_corr_id; ok := false;
    exception when others then ok := (sqlerrm = 'CORRECTIONS_IMMUTABLE'); end;
    if not ok then raise exception 'T26k attendance correction updated'; end if; passed := passed + 1;
    select count(*) into n from pg_constraint
     where conname in ('registration_codes_expiry_window', 'registration_codes_used_window',
                       'registration_codes_purpose_len', 'organizations_logo_path_scope')
       and convalidated;
    if n <> 4 then raise exception 'T26n NOT VALID constraints remain unvalidated'; end if; passed := passed + 1;
    select id into att_corr_id from public.grade_corrections
     where organization_id = org_a limit 1;
    if att_corr_id is null then raise exception 'setup: no grade correction fixture'; end if;
    begin update public.grade_corrections set reason = 'عبث' where id = att_corr_id; ok := false;
    exception when others then ok := (sqlerrm = 'CORRECTIONS_IMMUTABLE'); end;
    if not ok then raise exception 'T26s grade correction updated'; end if; passed := passed + 1;
  end;

  -- ===== 27. P0/P1 corrective (20261224090000): sub-cent rejection,
  -- fee-item catalog identity + grade/discount branch scope, source
  -- feature gates, role audience reach, broadcast rate limit.
  declare
    stu27 uuid; inv27 uuid; fee27 uuid; grade27 uuid; role27 uuid;
    mem_owner uuid; notif27 uuid;
  begin
    execute 'reset role';
    update public.organization_features set enabled = true
     where organization_id = org_a
       and feature_key in ('finance', 'reports', 'notifications', 'academics');
    select id into mem_owner from public.organization_memberships
     where organization_id = org_a and user_id = ua;
    insert into public.grade_levels (organization_id, stage_id, name, code, sort_order)
    values (org_a, stage_a, 'الصف الثاني', 'G2', 2) returning id into grade27;
    insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org_a, 'organization', 'empty_role27', 'دور فارغ', 'Empty role')
    returning id into role27;
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    stu27 := public.create_student(org_a, br_a1, 'طالب سبعة وعشرين', null, 'male', '2018-06-01');
    begin
      perform public.save_fee_item(org_a, null, null, null, yr_a, 'دقيق', 'SUBCENT', 'other', 10.005);
      ok := false;
    exception when others then ok := (sqlerrm = 'INVALID_FEE_ITEM'); end;
    if not ok then raise exception 'T27 sub-cent fee item rounded silently'; end if; passed := passed + 1;
    begin
      perform public.save_student_discount(org_a, null, stu27, yr_a, 'fixed', 10.005, 'خصم دقيق');
      ok := false;
    exception when others then ok := (sqlerrm = 'INVALID_DISCOUNT'); end;
    if not ok then raise exception 'T27b sub-cent discount rounded silently'; end if; passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, stu27, yr_a, term_a,
        jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 10.005)),
        1, current_date, 1, true, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'INVALID_INVOICE_LINE'); end;
    if not ok then raise exception 'T27c sub-cent invoice line rounded silently'; end if; passed := passed + 1;
    -- Catalog identity: client price/description under a fee item are ignored.
    inv27 := public.create_student_invoice(org_a, stu27, yr_a, term_a,
      jsonb_build_array(jsonb_build_object(
        'fee_item_id', fee_a, 'quantity', 1, 'unit_amount', 1, 'description', 'مزيف')),
      1, current_date, 1, true, null);
    select count(*) into n from public.invoice_lines
     where invoice_id = inv27 and unit_amount = 1000 and description = 'رسوم دراسية';
    if n <> 1 then raise exception 'T27d fee item price/description overridden by client'; end if; passed := passed + 1;
    begin
      perform public.record_student_payment(inv27, 10.005, 'cash', null, current_date);
      ok := false;
    exception when others then ok := (sqlerrm = 'INVALID_PAYMENT'); end;
    if not ok then raise exception 'T27e sub-cent payment rounded silently'; end if; passed := passed + 1;
    -- Grade-scoped fee item refused for a student enrolled in another grade.
    fee27 := public.save_fee_item(org_a, null, null, grade27, yr_a, 'رسوم صف ثانٍ', 'G2FEE', 'tuition', 500);
    begin
      perform public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(jsonb_build_object('fee_item_id', fee27, 'quantity', 1)),
        1, current_date, 1, true, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T27f grade-scoped fee item billed to another grade'; end if; passed := passed + 1;
    -- A discount granted in another branch does not follow the student.
    execute 'reset role';
    insert into public.student_discounts
      (organization_id, branch_id, student_id, academic_year_id, kind, value, reason)
    values (org_a, br_a2, stu27, yr_a, 'fixed', 100, 'خصم فرع آخر');
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    inv27 := public.create_student_invoice(org_a, stu27, yr_a, term_a,
      jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 500)),
      1, current_date, 1, true, null);
    select discount_total into amt from public.student_invoices where id = inv27;
    if amt <> 0 then raise exception 'T27g cross-branch discount applied (%)', amt; end if; passed := passed + 1;
    -- Source feature off: finance numbers leave through no report/alert.
    execute 'reset role';
    perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
    update public.organization_features set enabled = false
     where organization_id = org_a and feature_key = 'finance';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.advanced_report(org_a, 'finance', current_date - 30, current_date, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FEATURE_NOT_ENABLED'); end;
    if not ok then raise exception 'T27h finance report bypasses disabled finance'; end if; passed := passed + 1;
    begin
      perform public.generate_due_invoice_notifications(org_a);
      ok := false;
    -- finance.view itself is feature-gated (070000 permission_feature),
    -- so the refusal may surface as FORBIDDEN before the explicit gate.
    exception when others then ok := (sqlerrm in ('FEATURE_NOT_ENABLED', 'FORBIDDEN')); end;
    if not ok then raise exception 'T27i due alerts generated with finance disabled'; end if; passed := passed + 1;
    execute 'reset role';
    update public.organization_features set enabled = true
     where organization_id = org_a and feature_key = 'finance';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.send_notification(org_a, 'role', null, null, role27,
        'إعلان بلا مستقبل', 'No recipients', null, null, 'info', '/org');
      ok := false;
    exception when others then ok := (sqlerrm = 'NOTIFICATION_RECIPIENT_NOT_FOUND'); end;
    if not ok then raise exception 'T27j role announcement with zero recipients sent'; end if; passed := passed + 1;
    -- Branch-scoped role holders receive role announcements.
    notif27 := public.send_notification(org_a, 'role', null, null, role_bm,
      'إعلان مديري الفروع', 'Branch managers', null, null, 'info', '/org');
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where id = notif27;
    if n <> 1 then raise exception 'T27k branch-scoped role holder missed role announcement'; end if; passed := passed + 1;
    -- Broadcast rate limit: 30 announcements/hour per sender.
    execute 'reset role';
    insert into public.notifications
      (organization_id, audience, kind, title_ar, title_en, created_by)
    select org_a, 'organization', 'announcement', 'إعلان مكرر', 'Repeated', mem_owner
      from generate_series(1, 30);
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.send_notification(org_a, 'organization', null, null, null,
        'إعلان زائد', 'One too many', null, null, 'info', '/org');
      ok := false;
    exception when others then ok := (sqlerrm = 'NOTIFICATION_RATE_LIMITED'); end;
    if not ok then raise exception 'T27l announcement rate limit missing'; end if; passed := passed + 1;
    execute 'reset role';
  end;

  -- ===== 28. F3/F4/F5 corrective (20261224100000): grade-scoped fee
  -- needs enrolled proof, finance UUIDs answer identically whether
  -- real-but-inaccessible or invented, broadcast cap is serialized.
  declare
    grade28 uuid; fee28 uuid; fee28g uuid; fee28b uuid; stu28 uuid;
    stu28b uuid; inv28 uuid; inv28b uuid; disc28 uuid; role28 uuid;
  begin
    execute 'reset role';
    update public.organization_features set enabled = true
     where organization_id = org_a
       and feature_key in ('finance', 'notifications', 'academics');
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    insert into public.grade_levels (organization_id, stage_id, name, code, sort_order)
    values (org_a, stage_a, 'الصف الثالث', 'G3', 3) returning id into grade28;
    fee28 := public.save_fee_item(org_a, null, null, grade28, yr_a, 'رسوم صف ثالث', 'G3FEE', 'tuition', 500);
    fee28g := public.save_fee_item(org_a, null, null, grade_a, yr_a, 'رسوم صف أول', 'G1FEE28', 'tuition', 400);
    fee28b := public.save_fee_item(org_a, null, br_a2, null, yr_a, 'رسوم فرع٢٨', 'BR2FEE28', 'other', 10);
    stu28 := public.create_student(org_a, br_a1, 'طالب ثمانية وعشرين', null, 'male', '2018-06-01');
    stu28b := public.create_student(org_a, br_a2, 'طالب فرع آخر', null, 'female', '2018-07-01');
    inv28b := public.create_student_invoice(org_a, stu28b, yr_a, term_a,
      jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 100)),
      1, current_date, 1, true, null);
    role28 := public.create_role(org_a, 'fin28', 'مالية فرع', 'Branch finance');
    perform public.add_role_permission(role28, 'finance.manage');
    perform public.assign_user_role(org_a, mem_c, role28, 'branch', br_a1);
    -- F4: no enrollment at all -> grade-scoped fee refused.
    begin
      perform public.create_student_invoice(org_a, stu28, yr_a, term_a,
        jsonb_build_array(jsonb_build_object('fee_item_id', fee28, 'quantity', 1)),
        1, current_date, 1, true, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T28 grade fee billed to unenrolled student'; end if; passed := passed + 1;
    -- F4: an applied (not enrolled) enrollment is not proof either.
    insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
    values (org_a, stu28, yr_a, section_a, br_a1, 'applied');
    begin
      perform public.create_student_invoice(org_a, stu28, yr_a, term_a,
        jsonb_build_array(jsonb_build_object('fee_item_id', fee28g, 'quantity', 1)),
        1, current_date, 1, true, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T28b grade fee billed on applied enrollment'; end if; passed := passed + 1;
    -- F4 positive: enrolled in the exact grade still bills.
    inv28 := public.create_student_invoice(org_a, student_a, yr_a, term_a,
      jsonb_build_array(jsonb_build_object('fee_item_id', fee28g, 'quantity', 1)),
      1, current_date, 1, true, null);
    select count(*) into n from public.invoice_lines
     where invoice_id = inv28 and fee_item_id = fee28g and unit_amount = 400;
    if n <> 1 then raise exception 'T28c enrolled grade fee not billed'; end if; passed := passed + 1;
    execute 'reset role';
    insert into public.student_discounts
      (organization_id, branch_id, student_id, academic_year_id, kind, value, reason)
    values (org_a, br_a2, stu28, yr_a, 'fixed', 50, 'خصم قبل النقل')
    returning id into disc28;
    -- F5 cross-tenant: real and invented invoice ids answer alike.
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.record_student_payment(inv28b, 10, 'cash', null, current_date); ok := false;
    exception when others then ok := (sqlerrm = 'INVOICE_NOT_FOUND'); end;
    if not ok then raise exception 'T28d foreign invoice oracle (real id)'; end if; passed := passed + 1;
    begin perform public.record_student_payment(gen_random_uuid(), 10, 'cash', null, current_date); ok := false;
    exception when others then ok := (sqlerrm = 'INVOICE_NOT_FOUND'); end;
    if not ok then raise exception 'T28e foreign invoice oracle (invented id)'; end if; passed := passed + 1;
    -- F5 branch scope: branch manager of br_a1 probing br_a2 ids.
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.record_student_payment(inv28b, 10, 'cash', null, current_date); ok := false;
    exception when others then ok := (sqlerrm = 'INVOICE_NOT_FOUND'); end;
    if not ok then raise exception 'T28f other-branch invoice oracle'; end if; passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, stu28b, yr_a, term_a,
        jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 10)),
        1, current_date, 1, true, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'STUDENT_NOT_FOUND'); end;
    if not ok then raise exception 'T28g other-branch student oracle (real id)'; end if; passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, gen_random_uuid(), yr_a, term_a,
        jsonb_build_array(jsonb_build_object('description', 'نشاط', 'quantity', 1, 'unit_amount', 10)),
        1, current_date, 1, true, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'STUDENT_NOT_FOUND'); end;
    if not ok then raise exception 'T28h other-branch student oracle (invented id)'; end if; passed := passed + 1;
    begin
      perform public.save_fee_item(org_a, fee28b, br_a1, null, yr_a, 'اختطاف', 'HIJACK28', 'other', 1);
      ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T28i other-branch fee item oracle (real id)'; end if; passed := passed + 1;
    begin
      perform public.save_fee_item(org_a, gen_random_uuid(), br_a1, null, yr_a, 'وهمي', 'GHOST28', 'other', 1);
      ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T28j other-branch fee item oracle (invented id)'; end if; passed := passed + 1;
    begin
      perform public.save_student_discount(org_a, disc28, stu28, yr_a, 'fixed', 60, 'تعديل');
      ok := false;
    exception when others then ok := (sqlerrm = 'DISCOUNT_NOT_FOUND'); end;
    if not ok then raise exception 'T28k other-branch discount oracle (real id)'; end if; passed := passed + 1;
    begin
      perform public.save_student_discount(org_a, gen_random_uuid(), stu28, yr_a, 'fixed', 60, 'تعديل');
      ok := false;
    exception when others then ok := (sqlerrm = 'DISCOUNT_NOT_FOUND'); end;
    if not ok then raise exception 'T28l other-branch discount oracle (invented id)'; end if; passed := passed + 1;
    execute 'reset role';
    -- F3: the cap count+insert must serialize per (org, sender);
    -- the two-session race itself is proved outside this suite.
    select count(*) into n from pg_proc p
      join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public' and p.proname = 'send_notification'
       and pg_get_functiondef(p.oid) like '%pg_advisory_xact_lock%announcement-rate:%';
    if n <> 1 then raise exception 'T28m broadcast rate limit not serialized'; end if; passed := passed + 1;
  end;


  -- ===== 29. Team-150 BE SQL B corrective (20261224120000):
  -- denied_branch_ids, timetable cross-period overlap, fee-item
  -- oracle, full idempotency fingerprints, notifications.view
  -- server enforcement, snapshot settlement/expiry, org-timezone
  -- unstarved due generation.
  declare
    user29 uuid := gen_random_uuid(); person29 uuid; mem29 uuid;
    notif29 uuid; room29 uuid; entry29 uuid; fee29 uuid;
    inv29 uuid; inv29b uuid; pay29 uuid;
    key29 uuid := gen_random_uuid(); key29b uuid := gen_random_uuid();
    sess29 uuid; rec29 uuid; assess29 uuid; mem29b uuid;
    invitee29 uuid := gen_random_uuid(); mem29c uuid;
    body29 text; exp29 timestamptz; today29 date;
  begin
    execute 'reset role';
    update public.organization_features set enabled = true
     where organization_id = org_a
       and feature_key in ('finance','notifications','attendance',
                           'grades','timetable','academics');
    insert into public.user_accounts (id, email)
    values (user29, 'denied29@test.madrasti');
    insert into auth.users (id, email, email_confirmed_at)
    values (user29, 'denied29@test.madrasti', now())
    on conflict (id) do update set email = excluded.email,
      email_confirmed_at = excluded.email_confirmed_at;
    insert into public.persons (organization_id, full_name, email)
    values (org_a, 'عضو تسعة وعشرين', 'denied29@test.madrasti')
    returning id into person29;
    insert into public.organization_memberships
      (organization_id, person_id, user_id, invite_email, status)
    values (org_a, person29, user29, 'denied29@test.madrasti', 'active')
    returning id into mem29;
    insert into public.user_permission_overrides
      (organization_id, membership_id, permission_key, effect, branch_id)
    values (org_a, mem29, 'branches.view', 'grant', null),
           (org_a, mem29, 'branches.view', 'deny', br_a2),
           (org_a, mem29, 'notifications.view', 'grant', null),
           (org_a, mem29, 'notifications.view', 'deny', br_a1),
           (org_a, mem29, 'finance.view', 'grant', null);
    insert into public.user_branch_access
      (organization_id, membership_id, branch_id)
    values (org_a, mem29, br_a1), (org_a, mem29, br_a2)
    on conflict do nothing;
    insert into public.notifications
      (organization_id, branch_id, audience, kind, title_ar, title_en)
    values (org_a, br_a1, 'branch', 'announcement', 'إعلان فرع٢٩', 'Branch 29')
    returning id into notif29;
    insert into public.notifications
      (organization_id, audience, kind, title_ar, title_en)
    values (org_a, 'organization', 'announcement', 'إعلان عام٢٩', 'Org 29');
    insert into public.notifications
      (organization_id, audience, recipient_membership_id, kind,
       title_ar, title_en)
    values (org_a, 'user', mem29, 'invitation_received', 'دعوة٢٩', 'Invite 29'),
           (org_a, 'user', mem29, 'announcement', 'شخصي٢٩', 'Personal 29');
    insert into public.notifications
      (organization_id, branch_id, audience, required_permission, kind,
       title_ar, title_en, entity_type, entity_id)
    values (org_a, br_a2, 'branch', 'finance.view', 'invoice_issued',
            'فاتورة٢٩', 'Invoice 29', 'student_invoice', gen_random_uuid());

    perform set_config('request.jwt.claims',
      json_build_object('sub', user29, 'email', 'denied29@test.madrasti')::text,
      true);
    execute 'set local role authenticated';
    select count(*) into n from public.my_permissions(org_a)
     where permission_key = 'branches.view' and org_wide
       and br_a1 = any (branch_ids) and not (br_a2 = any (branch_ids))
       and denied_branch_ids = array[br_a2];
    if n <> 1 then raise exception 'T29 denied_branch_ids missing/wrong'; end if;
    passed := passed + 1;
    if not public.has_permission(org_a, 'branches.view', br_a1)
       or public.has_permission(org_a, 'branches.view', br_a2) then
      raise exception 'T29b branch deny not enforced by has_permission';
    end if; passed := passed + 1;
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where title_en = 'Branch 29';
    if n <> 0 then raise exception 'T29c notifications.view branch deny ignored'; end if;
    passed := passed + 1;
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where title_en = 'Org 29';
    if n <> 1 then raise exception 'T29d org announcement hidden despite view elsewhere'; end if;
    passed := passed + 1;
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where title_en = 'Invoice 29';
    if n <> 1 then raise exception 'T29e finance snapshot hidden with finance on'; end if;
    passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest4 guard)
    update public.organization_features set enabled = false
     where organization_id = org_a and feature_key = 'finance';
    perform set_config('request.jwt.claims',
      json_build_object('sub', user29, 'email', 'denied29@test.madrasti')::text,
      true);
    execute 'set local role authenticated';
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where title_en = 'Invoice 29';
    if n <> 0 then raise exception 'T29f source feature off still shows finance snapshot'; end if;
    passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', '{}', true); -- trusted cleanup (pentest5 guard)
    update public.organization_features set enabled = true
     where organization_id = org_a and feature_key = 'finance';
    update public.user_permission_overrides set effect = 'deny'
     where membership_id = mem29 and permission_key = 'notifications.view'
       and branch_id is null;
    perform set_config('request.jwt.claims',
      json_build_object('sub', user29, 'email', 'denied29@test.madrasti')::text,
      true);
    execute 'set local role authenticated';
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where title_en in ('Org 29', 'Personal 29');
    if n <> 0 then raise exception 'T29g notifications.view org deny ignored'; end if;
    passed := passed + 1;
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where title_en = 'Invite 29';
    if n <> 1 then raise exception 'T29h personal invitation exception broken'; end if;
    passed := passed + 1;
    execute 'reset role';
    update public.user_permission_overrides set effect = 'grant'
     where membership_id = mem29 and permission_key = 'notifications.view'
       and branch_id is null;

    -- Timetable cross-period clock overlap (owner).
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    room29 := public.save_timetable_room(org_a, null, br_a1, 'قاعة٢٩', 'LAB-29', 30);
    entry29 := public.save_timetable_entry(org_a, null, section_a, subj_a,
      staff_a, room29, term_a, 3, 1, '08:00'::time, '09:00'::time, null);
    begin
      perform public.save_timetable_entry(org_a, null, section_b2, subj_a,
        staff_a, null, term_a, 3, 2, '08:30'::time, '09:30'::time, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'TIMETABLE_TEACHER_CONFLICT'); end;
    if not ok then raise exception 'T29i cross-period teacher overlap allowed'; end if;
    passed := passed + 1;
    execute 'reset role';
    begin
      insert into public.timetable_entries
        (organization_id, branch_id, class_section_id, subject_id, room_id,
         academic_year_id, academic_term_id, day_of_week, period,
         starts_at, ends_at)
      values (org_a, br_a1, section_b2, subj_a, room29, yr_a, term_a, 3, 2,
              '08:30'::time, '09:30'::time);
      ok := false;
    exception when others then ok := (sqlerrm = 'TIMETABLE_CONFLICT'); end;
    if not ok then raise exception 'T29j direct-write room overlap allowed'; end if;
    passed := passed + 1;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    perform public.save_timetable_entry(org_a, null, section_b2, subj_a,
      staff_a, null, term_a, 3, 2, '09:00'::time, '10:00'::time, null);
    passed := passed + 1;

    -- Fee-item status oracle.
    fee29 := public.save_fee_item(org_a, null, br_a2, null, yr_a,
      'رسوم٢٩', 'FEE29', 'other', 10);
    perform set_config('request.jwt.claims',
      json_build_object('sub', uc, 'email', 'manager-c@test.madrasti')::text, true);
    begin perform public.set_fee_item_status(fee29, 'inactive'); ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T29k set_fee_item_status leaks existence'; end if;
    passed := passed + 1;
    begin perform public.set_fee_item_status(gen_random_uuid(), 'inactive');
      ok := false;
    exception when others then ok := (sqlerrm = 'FEE_ITEM_NOT_FOUND'); end;
    if not ok then raise exception 'T29l invented fee item answers differently'; end if;
    passed := passed + 1;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    perform public.set_fee_item_status(fee29, 'inactive');
    passed := passed + 1;

    -- Invoice idempotency: full canonical payload.
    inv29 := public.create_student_invoice(org_a, student_a, yr_a, term_a,
      jsonb_build_array(
        jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100),
        jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50)),
      2, current_date + 30, 1, true, 'ملاحظة٢٩', key29);
    if public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(
          jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50),
          jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100)),
        2, current_date + 30, 1, true, 'ملاحظة٢٩', key29) <> inv29 then
      raise exception 'T29m identical invoice retry not idempotent';
    end if; passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(jsonb_build_object(
          'description', 'بند ج٢٩', 'quantity', 1, 'unit_amount', 150)),
        2, current_date + 30, 1, true, 'ملاحظة٢٩', key29);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29n same-total different lines silently accepted'; end if;
    passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(
          jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100),
          jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50)),
        3, current_date + 30, 1, true, 'ملاحظة٢٩', key29);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29o different installments silently accepted'; end if;
    passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(
          jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100),
          jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50)),
        2, current_date + 30, 1, false, 'ملاحظة٢٩', key29);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29p different issue flag silently accepted'; end if;
    passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(
          jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100),
          jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50)),
        2, current_date + 30, 1, true, 'ملاحظة أخرى', key29);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29q different notes silently accepted'; end if;
    passed := passed + 1;
    execute 'reset role';
    update public.student_invoices set idempotency_fingerprint = null
     where id = inv29;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    if public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(
          jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100),
          jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50)),
        2, current_date + 30, 1, true, 'ملاحظة٢٩', key29) <> inv29 then
      raise exception 'T29r legacy identical invoice retry not idempotent';
    end if; passed := passed + 1;
    begin
      perform public.create_student_invoice(org_a, student_a, yr_a, term_a,
        jsonb_build_array(
          jsonb_build_object('description', 'بند أ٢٩', 'quantity', 1, 'unit_amount', 100),
          jsonb_build_object('description', 'بند ب٢٩', 'quantity', 1, 'unit_amount', 50)),
        2, current_date + 31, 1, true, 'ملاحظة٢٩', key29);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29s legacy different first_due silently accepted'; end if;
    passed := passed + 1;

    -- Payment idempotency incl. reference + invoice snapshot refresh.
    pay29 := public.record_student_payment(inv29, 50, 'cash', 'REF-29',
      current_date, key29b);
    if public.record_student_payment(inv29, 50, 'cash', 'REF-29',
        current_date, key29b) <> pay29 then
      raise exception 'T29t identical payment retry not idempotent';
    end if; passed := passed + 1;
    begin
      perform public.record_student_payment(inv29, 50, 'cash', 'REF-OTHER',
        current_date, key29b);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29u different payment reference silently accepted'; end if;
    passed := passed + 1;
    execute 'reset role';
    select balance into amt from public.student_invoices where id = inv29;
    select body_ar, expires_at into body29, exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'invoice-issued:' || inv29::text;
    if body29 not like '%' || amt::text || '%'
       or exp29 is null or exp29 <= now() then
      raise exception 'T29v invoice snapshot not refreshed/expiring (%)', body29;
    end if; passed := passed + 1;
    update public.student_payments set idempotency_fingerprint = null
     where id = pay29;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.record_student_payment(inv29, 50, 'cash', 'REF-OTHER',
        current_date, key29b);
      ok := false;
    exception when others then ok := (sqlerrm = 'IDEMPOTENCY_KEY_REUSED'); end;
    if not ok then raise exception 'T29w legacy different reference silently accepted'; end if;
    passed := passed + 1;
    perform public.record_student_payment(inv29, amt, 'cash', null, current_date);
    execute 'reset role';
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'invoice-issued:' || inv29::text;
    if exp29 is null or exp29 > now() then
      raise exception 'T29x paid invoice snapshot not settled';
    end if; passed := passed + 1;

    -- Installment due snapshot: partial refresh, full settlement.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    inv29b := public.create_student_invoice(org_a, student_a, yr_a, term_a,
      jsonb_build_array(jsonb_build_object(
        'description', 'قسط٢٩', 'quantity', 1, 'unit_amount', 80)),
      1, current_date - 1, 1, true, null);
    perform public.generate_due_invoice_notifications(org_a);
    execute 'reset role';
    select balance into amt from public.student_invoices where id = inv29b;
    select body_ar into body29 from public.notifications
     where organization_id = org_a and kind = 'invoice_overdue'
       and entity_id = inv29b;
    if body29 not like '%' || amt::text || '%' then
      raise exception 'T29y overdue snapshot missing (%)', body29;
    end if; passed := passed + 1;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    perform public.record_student_payment(inv29b, 30, 'cash', null, current_date);
    amt := amt - 30;
    execute 'reset role';
    select body_ar into body29 from public.notifications
     where organization_id = org_a and kind = 'invoice_overdue'
       and entity_id = inv29b;
    if body29 not like '%' || amt::text || '%' then
      raise exception 'T29z partial payment snapshot stale (%)', body29;
    end if; passed := passed + 1;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    perform public.record_student_payment(inv29b, amt, 'cash', null, current_date);
    execute 'reset role';
    select max(expires_at) into exp29 from public.notifications
     where organization_id = org_a and entity_id = inv29b
       and kind in ('invoice_issued','invoice_due','invoice_overdue');
    if exp29 is null or exp29 > now() then
      raise exception 'T29aa settled invoice alerts still live';
    end if; passed := passed + 1;

    -- Attendance snapshot: reopen settles, reclose refreshes,
    -- correction to zero settles.
    insert into public.attendance_sessions
      (organization_id, branch_id, class_section_id, academic_year_id,
       academic_term_id, session_date, session_type, status)
    values (org_a, br_a1, section_a, yr_a, term_a, current_date - 7,
            'daily', 'open')
    returning id into sess29;
    insert into public.attendance_records
      (organization_id, session_id, student_id, status)
    values (org_a, sess29, student_a, 'absent')
    returning id into rec29;
    update public.attendance_sessions
       set status = 'closed', closed_at = now() where id = sess29;
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'attendance:' || sess29::text || ':closed';
    if exp29 is null or exp29 <= now() then
      raise exception 'T29ab attendance snapshot missing/not expiring';
    end if; passed := passed + 1;
    update public.attendance_sessions
       set status = 'open', closed_at = null where id = sess29;
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'attendance:' || sess29::text || ':closed';
    if exp29 > now() then
      raise exception 'T29ac reopened attendance snapshot not settled';
    end if; passed := passed + 1;
    update public.attendance_sessions
       set status = 'closed', closed_at = now() where id = sess29;
    update public.attendance_records set status = 'present' where id = rec29;
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'attendance:' || sess29::text || ':closed';
    if exp29 > now() then
      raise exception 'T29ad corrected-to-zero attendance snapshot not settled';
    end if; passed := passed + 1;

    -- Grades unpublish settles; announcement carries a default expiry.
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, section_a, subj_a, yr_a, term_a,
            'تقييم٢٩', 20, 'open')
    returning id into assess29;
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess29;
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'grades-published:' || assess29::text;
    if exp29 is null or exp29 <= now() then
      raise exception 'T29ae grades snapshot missing/not expiring';
    end if; passed := passed + 1;
    update public.grade_assessments set status = 'archived'
     where id = assess29;
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'grades-published:' || assess29::text;
    if exp29 > now() then
      raise exception 'T29af unpublished grades snapshot not settled';
    end if; passed := passed + 1;
    delete from public.notifications
     where organization_id = org_a and title_ar = 'إعلان مكرر';
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    notif29 := public.send_notification(org_a, 'organization', null, null, null,
      'إعلان انتهاء٢٩', 'Expiry 29', null, null, 'info', '/org');
    execute 'reset role';
    select expires_at into exp29 from public.notifications where id = notif29;
    if exp29 is null or exp29 < now() + interval '179 days'
       or exp29 > now() + interval '181 days' then
      raise exception 'T29ag announcement default expiry wrong (%)', exp29;
    end if; passed := passed + 1;

    -- Invitation consumed settles the personal alert.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    mem29b := public.invite_member(org_a, 'مدعو٢٩', 'invite29@test.madrasti',
      role_teacher, 'branch', br_a1);
    execute 'reset role';
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'invitation:' || mem29b::text;
    if exp29 is null or exp29 <= now() then
      raise exception 'T29ah invitation snapshot missing/not expiring';
    end if; passed := passed + 1;
    update public.organization_memberships set status = 'archived'
     where id = mem29b;
    select expires_at into exp29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'invitation:' || mem29b::text;
    if exp29 > now() then
      raise exception 'T29ai consumed invitation snapshot not settled';
    end if; passed := passed + 1;

    -- Org-timezone generation window + no 500 starvation.
    update public.organizations set timezone = 'Pacific/Kiritimati'
     where id = org_a;
    today29 := (now() at time zone 'Pacific/Kiritimati')::date;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    inv29b := public.create_student_invoice(org_a, student_a, yr_a, term_a,
      jsonb_build_array(jsonb_build_object(
        'description', 'منطقة٢٩', 'quantity', 1, 'unit_amount', 10)),
      1, today29 + 3, 1, true, null);
    perform public.generate_due_invoice_notifications(org_a);
    execute 'reset role';
    select count(*) into n from public.notifications
     where organization_id = org_a and entity_id = inv29b
       and kind = 'invoice_due' and expires_at > now();
    if n <> 1 then raise exception 'T29aj org-timezone due window missed'; end if;
    passed := passed + 1;
    update public.organizations set timezone = 'Africa/Khartoum'
     where id = org_a;
    insert into public.student_invoices
      (organization_id, branch_id, student_id, academic_year_id,
       academic_term_id, invoice_number, status, currency_code,
       subtotal, discount_total, total, paid_total, balance,
       issued_on, due_date)
    select org_a, br_a1, student_a, yr_a, term_a,
           'INV29-' || g::text, 'issued', 'SDG',
           10, 0, 10, 0, 10, current_date, current_date - 1
      from generate_series(1, 501) as g;
    insert into public.invoice_installments
      (organization_id, invoice_id, seq, due_date, amount, status)
    select org_a, i.id, 1, current_date - 1, 10, 'pending'
      from public.student_invoices i
     where i.organization_id = org_a and i.invoice_number like 'INV29-%';
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    n := public.generate_due_invoice_notifications(org_a);
    if n < 501 then
      raise exception 'T29ak due generation starved at % (<501)', n;
    end if; passed := passed + 1;
    n := public.generate_due_invoice_notifications(org_a);
    if n <> 0 then
      raise exception 'T29al due generation duplicated on rerun (%)', n;
    end if; passed := passed + 1;
    execute 'reset role';

    -- V-05: the invited recipient (confirmed e-mail, membership still
    -- invited) sees exactly their invitation alert, nothing else.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    mem29c := public.invite_member(org_a, 'مدعو جديد٢٩',
      'invitee29@test.madrasti', role_teacher, 'branch', br_a1);
    execute 'reset role';
    select id into notif29 from public.notifications
     where organization_id = org_a
       and dedupe_key = 'invitation:' || mem29c::text;
    insert into auth.users (id, email, email_confirmed_at)
    values (invitee29, 'invitee29@test.madrasti', now())
    on conflict (id) do update set email = excluded.email,
      email_confirmed_at = excluded.email_confirmed_at;
    perform set_config('request.jwt.claims',
      json_build_object('sub', invitee29,
        'email', 'invitee29@test.madrasti')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where kind = 'invitation_received' and entity_id = mem29c;
    if n <> 1 then raise exception 'T29am invited recipient cannot see invitation'; end if;
    passed := passed + 1;
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where kind <> 'invitation_received';
    if n <> 0 or public.my_unread_notifications(org_a) < 1 then
      raise exception 'T29an invited recipient sees beyond the invitation';
    end if; passed := passed + 1;
    execute 'reset role';
    update auth.users set email_confirmed_at = null where id = invitee29;
    perform set_config('request.jwt.claims',
      json_build_object('sub', invitee29,
        'email', 'invitee29@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform * from public.my_notifications(org_a, 'all', 200, 0);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T29ao unconfirmed invitee read notifications'; end if;
    passed := passed + 1;
    execute 'reset role';
    update auth.users set email_confirmed_at = now() where id = invitee29;
    perform set_config('request.jwt.claims',
      json_build_object('sub', invitee29,
        'email', 'invitee29@test.madrasti')::text, true);
    execute 'set local role authenticated';
    perform public.set_notification_state(notif29, true, false);
    select count(*) into n from public.my_notifications(org_a, 'read', 200, 0)
     where kind = 'invitation_received' and entity_id = mem29c;
    if n <> 1 then raise exception 'T29ap invited mark-read failed'; end if;
    passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims',
      json_build_object('sub', user29, 'email', 'denied29@test.madrasti')::text,
      true);
    execute 'set local role authenticated';
    select count(*) into n from public.my_notifications(org_a, 'all', 200, 0)
     where entity_id = mem29c;
    if n <> 0 then raise exception 'T29aq another member sees the invitation alert'; end if;
    passed := passed + 1;
    execute 'reset role';
  end;

  -- ===== 30. Reports privacy + export corrective (20261224140000,
  -- g31-05): grades average/lowest/highest are null below 5
  -- DISTINCT scored students (Tech Lead decision; A-D1 repeat
  -- coverage T30l/T30m), and reports.export is enforced
  -- server-side by export_advanced_report on the requested
  -- branch (organization-wide with no branch deny when no
  -- branch is named; A-D2 deny coverage T30n..T30p).
  declare
    subj30 uuid; sec30s uuid; sec30l uuid; sec30b uuid;
    sec30r uuid; sec30d uuid;
    assess30 uuid; person30 uuid; stu30 uuid; stu30s uuid[] := '{}';
    viewer30 uuid := gen_random_uuid(); exporter30 uuid := gen_random_uuid();
    mem30v uuid; mem30e uuid; row30 jsonb; i30 integer;
  begin
    execute 'reset role';
    update public.organization_features set enabled = true
     where organization_id = org_a and feature_key in ('reports', 'grades');
    insert into public.subjects
      (organization_id, stage_id, grade_level_id, name, code, weekly_periods)
    values (org_a, stage_a, grade_a, 'مادة التقرير', 'REP30', 2)
    returning id into subj30;
    insert into public.class_sections
      (organization_id, branch_id, grade_level_id, academic_year_id,
       name, code, capacity)
    values (org_a, br_a1, grade_a, yr_a, 'شعبة التقرير الصغيرة', 'R30S', 40)
    returning id into sec30s;
    insert into public.class_sections
      (organization_id, branch_id, grade_level_id, academic_year_id,
       name, code, capacity)
    values (org_a, br_a1, grade_a, yr_a, 'شعبة التقرير الكبيرة', 'R30L', 40)
    returning id into sec30l;
    insert into public.class_sections
      (organization_id, branch_id, grade_level_id, academic_year_id,
       name, code, capacity)
    values (org_a, br_a2, grade_a, yr_a, 'شعبة تقرير الفرع الثاني', 'R30B', 40)
    returning id into sec30b;
    for i30 in 1..5 loop
      insert into public.persons (organization_id, full_name)
      values (org_a, 'طالب تقرير ' ||
              (array['أول', 'ثان', 'ثالث', 'رابع', 'خامس'])[i30])
      returning id into person30;
      insert into public.students (organization_id, person_id, branch_id, status)
      values (org_a, person30, br_a1, 'enrolled')
      returning id into stu30;
      stu30s := stu30s || stu30;
    end loop;
    -- Small cohort: 4 scored in br_a1 (below the threshold).
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, sec30s, subj30, yr_a, term_a,
            'تقييم التقرير الصغير', 100, 'open')
    returning id into assess30;
    for i30 in 1..4 loop
      insert into public.grade_scores
        (organization_id, assessment_id, student_id, status, score)
      values (org_a, assess30, stu30s[i30], 'scored', i30 * 10);
    end loop;
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    -- Threshold cohort: exactly 5 scored in br_a1 (10..50).
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, sec30l, subj30, yr_a, term_a,
            'تقييم التقرير الكبير', 100, 'open')
    returning id into assess30;
    for i30 in 1..5 loop
      insert into public.grade_scores
        (organization_id, assessment_id, student_id, status, score)
      values (org_a, assess30, stu30s[i30], 'scored', i30 * 10);
    end loop;
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    -- Other-branch cohort: 5 scored in br_a2.
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a2, sec30b, subj30, yr_a, term_a,
            'تقييم تقرير الفرع الثاني', 100, 'open')
    returning id into assess30;
    for i30 in 1..5 loop
      insert into public.grade_scores
        (organization_id, assessment_id, student_id, status, score)
      values (org_a, assess30, stu30s[i30], 'scored', i30 * 10);
    end loop;
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    -- Repeat cohort (A-D1): 4 distinct students, one scored again
    -- in a second assessment of the same section x subject, so
    -- scored rows = 5 but distinct scored students = 4.
    insert into public.class_sections
      (organization_id, branch_id, grade_level_id, academic_year_id,
       name, code, capacity)
    values (org_a, br_a1, grade_a, yr_a, 'شعبة التقرير المكررة', 'R30R', 40)
    returning id into sec30r;
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, sec30r, subj30, yr_a, term_a,
            'تقييم التقرير المكرر الأول', 100, 'open')
    returning id into assess30;
    for i30 in 1..4 loop
      insert into public.grade_scores
        (organization_id, assessment_id, student_id, status, score)
      values (org_a, assess30, stu30s[i30], 'scored', i30 * 10);
    end loop;
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, sec30r, subj30, yr_a, term_a,
            'تقييم التقرير المكرر الثاني', 100, 'open')
    returning id into assess30;
    insert into public.grade_scores
      (organization_id, assessment_id, student_id, status, score)
    values (org_a, assess30, stu30s[1], 'scored', 90);
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    -- Distinct-across-assessments cohort (A-D1): 5 distinct
    -- students over two assessments (one repeat), scored rows
    -- = 6, scores 10..60, so average 35 / lowest 10 / highest 60.
    insert into public.class_sections
      (organization_id, branch_id, grade_level_id, academic_year_id,
       name, code, capacity)
    values (org_a, br_a1, grade_a, yr_a, 'شعبة التقرير المميزة', 'R30D', 40)
    returning id into sec30d;
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, sec30d, subj30, yr_a, term_a,
            'تقييم التقرير المميز الأول', 100, 'open')
    returning id into assess30;
    for i30 in 1..3 loop
      insert into public.grade_scores
        (organization_id, assessment_id, student_id, status, score)
      values (org_a, assess30, stu30s[i30], 'scored', i30 * 10);
    end loop;
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    insert into public.grade_assessments
      (organization_id, branch_id, class_section_id, subject_id,
       academic_year_id, academic_term_id, title, max_score, status)
    values (org_a, br_a1, sec30d, subj30, yr_a, term_a,
            'تقييم التقرير المميز الثاني', 100, 'open')
    returning id into assess30;
    insert into public.grade_scores
      (organization_id, assessment_id, student_id, status, score)
    values (org_a, assess30, stu30s[4], 'scored', 40),
           (org_a, assess30, stu30s[5], 'scored', 50),
           (org_a, assess30, stu30s[1], 'scored', 60);
    update public.grade_assessments
       set status = 'published', closed_at = now(), approved_at = now(),
           published_at = now()
     where id = assess30;
    -- Viewer: reports.view + grades.view, no reports.export.
    -- Exporter: the same plus reports.export on br_a1 only.
    insert into public.user_accounts (id, email) values
      (viewer30, 'viewer30@test.madrasti'),
      (exporter30, 'exporter30@test.madrasti');
    insert into auth.users (id, email, email_confirmed_at) values
      (viewer30, 'viewer30@test.madrasti', now()),
      (exporter30, 'exporter30@test.madrasti', now())
    on conflict (id) do update set email = excluded.email,
      email_confirmed_at = excluded.email_confirmed_at;
    insert into public.persons (organization_id, full_name, email)
    values (org_a, 'عارض التقارير', 'viewer30@test.madrasti')
    returning id into person30;
    insert into public.organization_memberships
      (organization_id, person_id, user_id, invite_email, status)
    values (org_a, person30, viewer30, 'viewer30@test.madrasti', 'active')
    returning id into mem30v;
    insert into public.persons (organization_id, full_name, email)
    values (org_a, 'مصدّر التقارير', 'exporter30@test.madrasti')
    returning id into person30;
    insert into public.organization_memberships
      (organization_id, person_id, user_id, invite_email, status)
    values (org_a, person30, exporter30, 'exporter30@test.madrasti', 'active')
    returning id into mem30e;
    insert into public.user_permission_overrides
      (organization_id, membership_id, permission_key, effect, branch_id)
    values (org_a, mem30v, 'reports.view', 'grant', null),
           (org_a, mem30v, 'grades.view', 'grant', null),
           (org_a, mem30e, 'reports.view', 'grant', null),
           (org_a, mem30e, 'grades.view', 'grant', null),
           (org_a, mem30e, 'reports.export', 'grant', br_a1);

    -- Threshold, seen by the owner through the view path.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    rep := public.advanced_report(org_a, 'grades',
      current_date - 30, current_date, br_a1);
    select r into row30 from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30s::text;
    if row30 is null or (row30 ->> 'scored')::integer <> 4
       or row30 -> 'average_pct' <> 'null'::jsonb
       or row30 -> 'lowest_pct' <> 'null'::jsonb
       or row30 -> 'highest_pct' <> 'null'::jsonb then
      raise exception 'T30 small-cohort aggregates leaked (%)', row30;
    end if; passed := passed + 1;
    select r into row30 from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30l::text;
    if row30 is null or (row30 ->> 'scored')::integer <> 5
       or (row30 ->> 'average_pct')::numeric <> 30
       or (row30 ->> 'lowest_pct')::numeric <> 10
       or (row30 ->> 'highest_pct')::numeric <> 50 then
      raise exception 'T30b threshold-cohort aggregates wrong (%)', row30;
    end if; passed := passed + 1;
    execute 'reset role';

    -- View without export: view succeeds, both export shapes refuse.
    perform set_config('request.jwt.claims',
      json_build_object('sub', viewer30,
        'email', 'viewer30@test.madrasti')::text, true);
    execute 'set local role authenticated';
    rep := public.advanced_report(org_a, 'grades',
      current_date - 30, current_date, br_a1);
    select count(*) into n from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30s::text;
    if n <> 1 then raise exception 'T30c viewer cannot view report'; end if;
    passed := passed + 1;
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, br_a1);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T30d view-only holder exported a branch'; end if;
    passed := passed + 1;
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T30e view-only holder exported all branches'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Branch exporter: own branch exports (threshold still applied,
    -- no other-branch rows), other branch and all-branches refuse.
    perform set_config('request.jwt.claims',
      json_build_object('sub', exporter30,
        'email', 'exporter30@test.madrasti')::text, true);
    execute 'set local role authenticated';
    rep := public.export_advanced_report(org_a, 'grades',
      current_date - 30, current_date, br_a1);
    select r into row30 from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30s::text;
    select count(*) into n from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'branch_id' = br_a2::text;
    if row30 is null or row30 -> 'average_pct' <> 'null'::jsonb or n <> 0 then
      raise exception 'T30f branch export wrong scope/threshold (%)', row30;
    end if; passed := passed + 1;
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, br_a2);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T30g branch exporter exported another branch'; end if;
    passed := passed + 1;
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T30h branch exporter exported all branches'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Organization-wide exporter (owner): all-branches export works
    -- and includes the other branch's cohort.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    rep := public.export_advanced_report(org_a, 'grades',
      current_date - 30, current_date, null);
    select count(*) into n from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30b::text;
    if n <> 1 then raise exception 'T30i org-wide export missing branch row'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Cross-tenant: owner B exports nothing from A.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, br_a1);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T30j owner B exported from A'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Execute surface: authenticated only.
    if has_function_privilege('anon',
         'public.export_advanced_report(uuid,text,date,date,uuid)', 'execute')
       or has_function_privilege('service_role',
         'public.export_advanced_report(uuid,text,date,date,uuid)', 'execute')
       or not has_function_privilege('authenticated',
         'public.export_advanced_report(uuid,text,date,date,uuid)', 'execute') then
      raise exception 'T30k export execute grants wrong';
    end if; passed := passed + 1;

    -- A-D1: the threshold counts distinct students, not rows.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    rep := public.advanced_report(org_a, 'grades',
      current_date - 30, current_date, br_a1);
    select r into row30 from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30r::text;
    if row30 is null or (row30 ->> 'scored')::integer <> 5
       or (row30 ->> 'assessments')::integer <> 2
       or row30 -> 'average_pct' <> 'null'::jsonb
       or row30 -> 'lowest_pct' <> 'null'::jsonb
       or row30 -> 'highest_pct' <> 'null'::jsonb then
      raise exception 'T30l repeated student reached distinct threshold (%)', row30;
    end if; passed := passed + 1;
    select r into row30 from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30d::text;
    if row30 is null or (row30 ->> 'scored')::integer <> 6
       or (row30 ->> 'assessments')::integer <> 2
       or (row30 ->> 'average_pct')::numeric <> 35
       or (row30 ->> 'lowest_pct')::numeric <> 10
       or (row30 ->> 'highest_pct')::numeric <> 60 then
      raise exception 'T30m five distinct across assessments wrong (%)', row30;
    end if; passed := passed + 1;
    execute 'reset role';

    -- A-D2: org-wide reports.export grant plus an explicit deny
    -- on br_a2. All-branches export fails closed, naming the
    -- denied branch stays forbidden, and naming an allowed
    -- branch still exports (deny hides only the denied branch).
    insert into public.user_permission_overrides
      (organization_id, membership_id, permission_key, effect, branch_id)
    values (org_a, mem30e, 'reports.export', 'grant', null),
           (org_a, mem30e, 'reports.export', 'deny', br_a2);
    perform set_config('request.jwt.claims',
      json_build_object('sub', exporter30,
        'email', 'exporter30@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, null);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then
      raise exception 'T30n branch deny bypassed by all-branches export';
    end if; passed := passed + 1;
    begin
      perform public.export_advanced_report(org_a, 'grades',
        current_date - 30, current_date, br_a2);
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T30o denied branch exported by name'; end if;
    passed := passed + 1;
    rep := public.export_advanced_report(org_a, 'grades',
      current_date - 30, current_date, br_a1);
    select count(*) into n from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'section_id' = sec30s::text;
    select count(*) into i30 from jsonb_array_elements(rep -> 'rows') r
     where r ->> 'branch_id' = br_a2::text;
    if n <> 1 or i30 <> 0 then
      raise exception 'T30p allowed-branch export broken by other-branch deny';
    end if; passed := passed + 1;
    execute 'reset role';
  end;

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
