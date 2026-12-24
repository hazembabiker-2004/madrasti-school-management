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
  ue uuid := gen_random_uuid(); mem_e uuid; subj_a uuid; sess2 uuid; section_b uuid; person_e uuid;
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
    insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org_a, 'organization', 'sec_admin', 'مسؤول أمن', 'Security admin') returning id into role_sec;
    insert into public.role_permissions (role_id, permission_key) values
      (role_sec, 'permissions.manage'), (role_sec, 'users.assign_roles'), (role_sec, 'users.view'),
      (role_sec, 'branches.view'), (role_sec, 'branches.update'), (role_sec, 'departments.view');
    insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org_a, 'organization', 'auditor_branch', 'مدقق فرع', 'Branch auditor') returning id into role_aud_br;
    insert into public.role_permissions (role_id, permission_key) values
      (role_aud_br, 'audit_logs.view'), (role_aud_br, 'branches.view');
    mem_d := public.invite_member(org_a, 'مدير الفرع د', 'manager-d@test.madrasti', role_bm, 'branch', br_a2);
    mem_f := public.invite_member(org_a, 'مسؤول الأمن ف', 'sec-f@test.madrasti', null);
    insert into public.user_roles (organization_id, membership_id, role_id, scope_type)
    values (org_a, mem_f, role_sec, 'organization');
    mem_g := public.invite_member(org_a, 'مدقق الفرع ج', 'auditor-g@test.madrasti', role_aud_br, 'branch', br_a1);
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'manager-d@test.madrasti')::text, true);
    execute 'set local role authenticated'; perform public.accept_invitations(); execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', uf, 'email', 'sec-f@test.madrasti')::text, true);
    execute 'set local role authenticated'; perform public.accept_invitations(); execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ug, 'email', 'auditor-g@test.madrasti')::text, true);
    execute 'set local role authenticated'; perform public.accept_invitations(); execute 'reset role';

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
      insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect)
      values (org_a, mem_a, 'branches.view', 'deny'); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14e deny override placed on an owner'; end if; passed := passed + 1;
    insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect)
    values (org_a, mem_d, 'branches.view', 'deny');
    delete from public.user_permission_overrides where membership_id = mem_d and permission_key = 'branches.view';
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'T14f deny override on a non-owner was blocked'; end if; passed := passed + 1;
    begin
      insert into public.user_branch_access (organization_id, membership_id, branch_id)
      values (org_a, mem_f, br_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14g self branch-access grant allowed'; end if; passed := passed + 1;
    begin
      insert into public.user_branch_access (organization_id, membership_id, branch_id)
      values (org_a, mem_a, br_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14h branch-access grant on an owner allowed'; end if; passed := passed + 1;
    insert into public.user_branch_access (organization_id, membership_id, branch_id)
    values (org_a, mem_d, br_a1);
    delete from public.user_branch_access where membership_id = mem_d and branch_id = br_a1;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'T14i ordinary branch-access grant was blocked'; end if; passed := passed + 1;
    begin
      insert into public.user_department_access (organization_id, membership_id, department_id)
      values (org_a, mem_f, dep_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14j self department-access grant allowed'; end if; passed := passed + 1;
    begin
      insert into public.user_department_access (organization_id, membership_id, department_id)
      values (org_a, mem_a, dep_a1); ok := false;
    exception when others then ok := true; end;
    if not ok then raise exception 'T14k department-access grant on an owner allowed'; end if; passed := passed + 1;
    execute 'reset role';

    -- 14c. deleting an assigned role is refused in the database
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    delete from public.roles where id = role_bm; get diagnostics n = row_count;
    if n <> 0 then raise exception 'T14l assigned role deleted through the API'; end if; passed := passed + 1;
    insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org_a, 'organization', 'unused_role', 'غير مستخدم', 'Unused') returning id into role_unused;
    delete from public.roles where id = role_unused; get diagnostics n = row_count;
    if n <> 1 then raise exception 'T14m unused role cannot be deleted'; end if; passed := passed + 1;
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

    -- 14e. features cannot be enabled outside the current plan
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'email', 'owner-b@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      insert into public.organization_features (organization_id, feature_key, enabled)
      values (org_b, 'audit', true); ok := false;
    exception when others then ok := (sqlerrm = 'FEATURE_NOT_IN_PLAN'); end;
    if not ok then raise exception 'T14u starter plan enabled the audit feature'; end if; passed := passed + 1;
    update public.organization_features set enabled = false
     where organization_id = org_b and feature_key = 'registration';
    update public.organization_features set enabled = true
     where organization_id = org_b and feature_key = 'registration';
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'T14v in-plan feature cannot be re-enabled'; end if; passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      insert into public.organization_features (organization_id, feature_key, enabled)
      values (org_a, 'finance', true); ok := false;
    exception when others then ok := (sqlerrm = 'FEATURE_UNAVAILABLE'); end;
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
    insert into public.activity_logs (organization_id, user_id, activity, metadata)
    values (org_a, ua, 'test.sanitize',
            jsonb_build_object('email', 'pii@test.madrasti', 'nested',
                               jsonb_build_object('phone', '123', 'keep', 'yes')));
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
  begin
    insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status, is_current)
    values (org_a, 'عام آخر', '2027-2028', '2027-09-01', '2028-06-30', 'active', true);
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'T15d two current academic years allowed'; end if; passed := passed + 1;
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
  -- Plan filter (A1): growth does not carry 'attendance', so neither the
  -- migration seed nor create_organization enabled it. Then model a plan
  -- that carries it (as PR #39 seeds) so the feature gate (A6) passes.
  select count(*) into n from public.organization_features
   where organization_id = org_a and feature_key = 'attendance' and enabled;
  if n <> 0 then raise exception 'T16r attendance enabled outside the plan'; end if; passed := passed + 1;
  update public.subscription_plans
     set features = features || '["attendance"]'::jsonb where code = 'growth';
  insert into public.organization_features (organization_id, feature_key, enabled)
  values (org_a, 'attendance', true)
  on conflict (organization_id, feature_key) do update set enabled = true;
  select id into subj_a from public.subjects where organization_id = org_a and code = 'MATH';
  -- A second approver for separation-of-duties checks (A5).
  insert into public.user_accounts (id, email) values (ue, 'approver-e@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at)
  values (ue, 'approver-e@test.madrasti', now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.persons (organization_id, full_name, email)
  values (org_a, 'معتمِد ثان', 'approver-e@test.madrasti') returning id into person_e;
  insert into public.organization_memberships (organization_id, person_id, user_id, invite_email, status)
  values (org_a, person_e, ue, 'approver-e@test.madrasti', 'active') returning id into mem_e;
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type)
  select org_a, mem_e, id, 'organization' from public.roles
   where organization_id = org_a and key = 'academic_admin';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  update public.academic_years set starts_on = current_date - 30, ends_on = current_date + 300 where id = yr_a;
  update public.academic_terms set starts_on = current_date - 30, ends_on = current_date + 120 where id = term_a;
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
  begin perform public.approve_attendance_session(sess_a); ok := false;
  exception when others then ok := (sqlerrm = 'APPROVER_MUST_DIFFER'); end;
  if not ok then raise exception 'T16t closer approved own sheet'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims', json_build_object('sub', ue, 'email', 'approver-e@test.madrasti')::text, true);
  perform public.approve_attendance_session(sess_a);
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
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

  -- least-privilege grants: anon holds no privilege on attendance tables
  -- and authenticated cannot write them directly.
  if has_table_privilege('anon', 'public.attendance_sessions', 'select')
     or has_table_privilege('anon', 'public.attendance_records', 'select')
     or has_table_privilege('authenticated', 'public.attendance_sessions', 'insert')
     or has_table_privilege('authenticated', 'public.attendance_records', 'update') then
    raise exception 'T16s attendance table grants are not least-privilege';
  end if; passed := passed + 1;


  -- ===== 16b. Phase-08 gate fixes (QA blockers + A2-A9)
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  sess2 := public.open_attendance_session(org_a, section_a, current_date - 1, 'daily', null, null, staff_a);
  begin
    perform public.save_attendance(sess2, jsonb_build_array(
      jsonb_build_object('student_id', student_a, 'status', 'present'),
      jsonb_build_object('student_id', student_a, 'status', 'absent')));
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_MARKS'); end;
  if not ok then raise exception 'T16u duplicate mark accepted'; end if; passed := passed + 1;
  begin
    perform public.save_attendance(sess2, jsonb_build_array(jsonb_build_object(
      'student_id', student_a, 'status', 'late', 'minutes_late', 15.5)));
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_MARKS'); end;
  if not ok then raise exception 'T16v fractional minutes not INVALID_MARKS'; end if; passed := passed + 1;
  execute 'reset role';
  -- Withdrawn after opening: snapshot student stays markable, sheet closes.
  update public.enrollments set status = 'withdrawn' where id = enroll_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.save_attendance(sess2, jsonb_build_array(jsonb_build_object(
    'student_id', student_a, 'status', 'present')));
  perform public.close_attendance_session(sess2);
  passed := passed + 1; -- T16w withdrawn snapshot saved and closed
  begin perform public.reopen_attendance_session(sess2, ''); ok := false;
  exception when others then ok := (sqlerrm = 'REOPEN_REASON_REQUIRED'); end;
  if not ok then raise exception 'T16x reopen without reason accepted'; end if; passed := passed + 1;
  perform public.reopen_attendance_session(sess2, 'تصحيح رصد موثق');
  select count(*) into n from public.attendance_sessions
   where id = sess2 and status = 'open' and reopen_reason = 'تصحيح رصد موثق';
  if n <> 1 then raise exception 'T16y reopen reason not stored'; end if; passed := passed + 1;
  execute 'reset role';
  -- Late enrollee joins the open sheet on refresh (A4).
  update public.enrollments set status = 'enrolled' where id = enroll_a2;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.open_attendance_session(org_a, section_a, current_date - 1, 'daily', null, null, staff_a);
  select count(*) into n from public.attendance_records where session_id = sess2;
  if n <> 2 then raise exception 'T16z late enrollee missing from roster (%)', n; end if; passed := passed + 1;
  perform public.save_attendance(sess2, jsonb_build_array(
    jsonb_build_object('student_id', student_a, 'status', 'present'),
    jsonb_build_object('student_id', student_a2, 'status', 'absent')));
  perform public.close_attendance_session(sess2);
  -- Draft (open) sessions stay out of the summary (A7).
  sess2 := public.open_attendance_session(org_a, section_a, current_date, 'period', 1, subj_a, staff_a);
  perform public.save_attendance(sess2, jsonb_build_array(
    jsonb_build_object('student_id', student_a2, 'status', 'present')));
  select present_count into n from public.attendance_summary(org_a, current_date - 1, current_date + 1)
   where student_id = student_a2;
  if n <> 0 then raise exception 'T16aa open draft counted in summary (%)', n; end if; passed := passed + 1;
  execute 'reset role';
  -- Feature disabled blocks recording (A6).
  update public.organization_features set enabled = false
   where organization_id = org_a and feature_key = 'attendance';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.open_attendance_session(org_a, section_a, current_date - 2); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T16ab disabled feature still records'; end if; passed := passed + 1;
  execute 'reset role';
  update public.organization_features set enabled = true
   where organization_id = org_a and feature_key = 'attendance';
  -- Branch deny stops the homeroom path; other-branch homeroom is denied (A3).
  insert into public.user_permission_overrides (organization_id, membership_id, permission_key, effect, branch_id)
  values (org_a, mem_d, 'attendance.record', 'deny', br_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.can_attendance(org_a, br_a1, section_a, 'attendance.record') then
    raise exception 'T16ac branch deny did not stop homeroom path'; end if; passed := passed + 1;
  select count(*) into n from public.attendance_corrections where organization_id = org_a;
  if n <> 0 then raise exception 'T16ad corrections readable by view-only teacher'; end if; passed := passed + 1;
  execute 'reset role';
  delete from public.user_permission_overrides where membership_id = mem_d;
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.open_attendance_session(org_a, section_a, current_date - 40, 'daily', null, null, staff_a);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_SESSION_DATE'); end;
  if not ok then raise exception 'T16ae deep backfill without approve accepted'; end if; passed := passed + 1;
    execute 'reset role';
  update public.staff_members set branch_id = br_a2 where id = staff_a;
  perform set_config('request.jwt.claims', json_build_object('sub', ud, 'email', 'teacher-d@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.is_homeroom_teacher(org_a, section_a) then
    raise exception 'T16af other-branch homeroom accepted'; end if; passed := passed + 1;
  execute 'reset role';
  update public.staff_members set branch_id = br_a1 where id = staff_a;
  -- Empty open session can be deleted, freeing the slot (A9).
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
  values (org_a, br_a1, grade_a, yr_a, 'ب', 'B', 40) returning id into section_b;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner-a@test.madrasti')::text, true);
  execute 'set local role authenticated';
  sess2 := public.open_attendance_session(org_a, section_b, current_date);
  perform public.delete_attendance_session(sess2);
  select count(*) into n from public.attendance_sessions where id = sess2;
  if n <> 0 then raise exception 'T16ag empty session not deleted'; end if; passed := passed + 1;
  execute 'reset role';

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
