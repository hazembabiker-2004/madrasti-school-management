-- Madrasti · wave324 SQL/RBAC corrective tests (20261225160000).
-- Same harness as tenant_isolation.sql: impersonates signed-in users,
-- rolls everything back by raising at the end. The admin fixture is
-- deliberately granted organizations.manage + subscriptions.manage so
-- role_within_authority(owner) passes for them — that is exactly the
-- pre-fix path that let a non-owner mint/suspend an owner.
do $$
declare
  pa uuid := gen_random_uuid(); ow uuid := gen_random_uuid();
  ow2 uuid := gen_random_uuid(); ad uuid := gen_random_uuid();
  ad2 uuid := gen_random_uuid(); vi uuid := gen_random_uuid();
  te uuid := gen_random_uuid(); sec uuid := gen_random_uuid();
  out_u uuid := gen_random_uuid();
  org uuid; org2 uuid; plan_growth uuid; plan_starter uuid;
  br1 uuid; br_move uuid;
  role_owner uuid; role_admin uuid; role_viewer uuid; role_teacher uuid;
  role_accountant uuid; role_sec uuid; role_powerful uuid; role_empty uuid;
  mem_ow uuid; mem_ow2 uuid; mem_ad uuid; mem_ad2 uuid; mem_vi uuid;
  mem_te uuid; mem_sec uuid;
  assign_accountant uuid; assign_teacher uuid; assign_ow2 uuid;
  code_id uuid; code_text text;
  yr uuid; stu uuid; inv uuid; pay uuid; pay2 uuid;
  key_pay uuid := gen_random_uuid();
  n integer; ok boolean; passed integer := 0;
begin
  insert into public.user_accounts (id, email) values
    (pa, 'w324-platform@test.madrasti'), (ow, 'w324-owner@test.madrasti'),
    (ow2, 'w324-owner2@test.madrasti'), (ad, 'w324-admin@test.madrasti'),
    (ad2, 'w324-admin2@test.madrasti'), (vi, 'w324-viewer@test.madrasti'),
    (te, 'w324-teacher@test.madrasti'), (sec, 'w324-sec@test.madrasti'),
    (out_u, 'w324-outsider@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (pa, 'w324-platform@test.madrasti', now()),
    (ow, 'w324-owner@test.madrasti', now()),
    (ow2, 'w324-owner2@test.madrasti', now()),
    (ad, 'w324-admin@test.madrasti', now()),
    (ad2, 'w324-admin2@test.madrasti', now()),
    (vi, 'w324-viewer@test.madrasti', now()),
    (te, 'w324-teacher@test.madrasti', now()),
    (sec, 'w324-sec@test.madrasti', now()),
    (out_u, 'w324-outsider@test.madrasti', now())
  on conflict (id) do update set email = excluded.email,
    email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type)
  values (pa, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_growth from public.subscription_plans where code = 'growth';
  select id into plan_starter from public.subscription_plans where code = 'starter';

  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'w324-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org := public.create_organization('مدرسة موجة 324', 'Wave324 School',
    'w324-school', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك 324',
    'w324-owner@test.madrasti', plan_growth, 12);
  org2 := public.create_organization('مدرسة موجة 324 ب', 'Wave324 School B',
    'w324-school-b', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك ب',
    'w324-outsider@test.madrasti', plan_starter, 12);
  execute 'reset role';

  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending';
  insert into public.branches (organization_id, name, code)
  values (org, 'الفرع الرئيسي', '01') returning id into br1;
  select id into role_owner from public.roles
   where organization_id = org and key = 'owner';
  select id into role_admin from public.roles
   where organization_id = org and key = 'admin';
  select id into role_viewer from public.roles
   where organization_id = org and key = 'viewer';
  select id into role_teacher from public.roles
   where organization_id = org and key = 'teacher';
  select id into role_accountant from public.roles
   where organization_id = org and key = 'accountant';
  mem_ad := public.invite_member(org, 'مدير أ', 'w324-admin@test.madrasti', role_admin);
  mem_ad2 := public.invite_member(org, 'مدير ب', 'w324-admin2@test.madrasti', role_admin);
  mem_vi := public.invite_member(org, 'مطلع', 'w324-viewer@test.madrasti', role_viewer);
  mem_te := public.invite_member(org, 'معلم', 'w324-teacher@test.madrasti', role_teacher);
  mem_sec := public.invite_member(org, 'مسؤول أمن', 'w324-sec@test.madrasti', null);
  role_sec := public.create_role(org, 'w324_sec', 'أمن 324', 'Wave324 security');
  perform public.add_role_permission(role_sec, 'users.view');
  perform public.add_role_permission(role_sec, 'users.assign_roles');
  perform public.add_role_permission(role_sec, 'roles.view');
  perform public.add_role_permission(role_sec, 'roles.delete');
  perform public.add_role_permission(role_sec, 'branches.view');
  perform public.assign_user_role(org, mem_sec, role_sec, 'organization');
  role_powerful := public.create_role(org, 'w324_powerful', 'قوي 324', 'Wave324 powerful');
  perform public.add_role_permission(role_powerful, 'finance.correct');
  role_empty := public.create_role(org, 'w324_empty', 'فارغ 324', 'Wave324 empty');
  assign_accountant := public.assign_user_role(org, mem_te, role_accountant, 'organization');
  -- The exploit precondition: admin now holds every owner permission.
  perform public.set_permission_override(org, mem_ad, 'organizations.manage', 'grant');
  perform public.set_permission_override(org, mem_ad, 'subscriptions.manage', 'grant');
  execute 'reset role';
  select id into mem_ow from public.organization_memberships
   where organization_id = org and user_id = ow;
  select id into assign_teacher from public.user_roles
   where membership_id = mem_te and role_id = role_teacher;

  -- accept invitations for admin/admin2/viewer/teacher/sec
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad2, 'email', 'w324-admin2@test.madrasti')::text, true);
  execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', vi, 'email', 'w324-viewer@test.madrasti')::text, true);
  execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', te, 'email', 'w324-teacher@test.madrasti')::text, true);
  execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', sec, 'email', 'w324-sec@test.madrasti')::text, true);
  execute 'set local role authenticated'; perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending'; execute 'reset role';

  -- ===== 1) Non-owner cannot mint an owner, any path
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.invite_member(org, 'مالك مزيف', 'w324-fake@test.madrasti', role_owner);
    ok := false;
  exception when others then ok := (sqlerrm = 'ROLE_EXCEEDS_AUTHORITY'); end;
  if not ok then raise exception 'T31a non-owner invited an owner'; end if; passed := passed + 1;
  begin
    perform public.invite_member(org, 'مالك فرع', 'w324-fake2@test.madrasti',
      role_owner, 'branch', br1);
    ok := false;
  exception when others then ok := (sqlerrm = 'ROLE_EXCEEDS_AUTHORITY'); end;
  if not ok then raise exception 'T31b non-owner invited a branch owner'; end if; passed := passed + 1;
  begin
    perform public.assign_user_role(org, mem_te, role_owner, 'organization');
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31c non-owner assigned the owner role'; end if; passed := passed + 1;
  execute 'reset role';
  -- Central trigger: even a privileged writer carrying the admin JWT
  -- cannot insert or update an owner assignment into existence.
  begin
    insert into public.user_roles (organization_id, membership_id, role_id, scope_type)
    values (org, mem_te, role_owner, 'organization');
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31d trigger allowed owner insert by non-owner'; end if; passed := passed + 1;
  begin
    update public.user_roles set role_id = role_owner where id = assign_teacher;
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31e trigger allowed owner update by non-owner'; end if; passed := passed + 1;

  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  mem_ow2 := public.invite_member(org, 'مالك ثان', 'w324-owner2@test.madrasti', role_owner);
  if mem_ow2 is null then raise exception 'T31f owner cannot invite a second owner'; end if; passed := passed + 1;
  begin
    perform public.invite_member(org, 'مالك فرع', 'w324-fake3@test.madrasti',
      role_owner, 'branch', br1);
    ok := false;
  exception when others then ok := (sqlerrm = 'ROLE_EXCEEDS_AUTHORITY'); end;
  if not ok then raise exception 'T31g owner invited a branch-scoped owner'; end if; passed := passed + 1;
  execute 'reset role';
  select id into assign_ow2 from public.user_roles
   where membership_id = mem_ow2 and role_id = role_owner;

  -- ===== 2) Owner membership status is owner-only, no oracle
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.set_membership_status(mem_ow, 'suspended'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31h admin suspended the owner'; end if; passed := passed + 1;
  begin perform public.set_membership_status(mem_ow2, 'archived'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31i admin archived an invited owner'; end if; passed := passed + 1;
  begin perform public.set_membership_status(gen_random_uuid(), 'suspended'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31k missing membership leaked via error code'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.set_membership_status(mem_ad, 'suspended');
  perform public.set_membership_status(mem_ad, 'active');
  select count(*) into n from public.organization_memberships
   where id = mem_ad and status = 'active';
  if n <> 1 then raise exception 'T31j owner cannot suspend/reactivate an admin'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 5) Authority ceiling on removal and deletion
  perform set_config('request.jwt.claims',
    json_build_object('sub', sec, 'email', 'w324-sec@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.remove_user_role(assign_accountant); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31l role stripped above remover authority'; end if; passed := passed + 1;
  begin perform public.delete_role(role_powerful); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31n role deleted above deleter authority'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.remove_user_role(assign_accountant);
  select count(*) into n from public.user_roles where id = assign_accountant;
  if n <> 0 then raise exception 'T31m owner cannot remove a role assignment'; end if; passed := passed + 1;
  perform public.delete_role(role_powerful);
  select count(*) into n from public.roles where id = role_powerful;
  if n <> 0 then raise exception 'T31o owner cannot delete an unused role'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 6) Sensitive denies and denies against admins
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.set_permission_override(org, mem_te, 'roles.delete', 'deny'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31p non-owner denied roles.delete org-wide'; end if; passed := passed + 1;
  begin perform public.set_permission_override(org, mem_te, 'users.create', 'deny'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31q non-owner denied users.create org-wide'; end if; passed := passed + 1;
  begin perform public.set_permission_override(org, mem_te, 'users.suspend', 'deny'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31r non-owner denied users.suspend org-wide'; end if; passed := passed + 1;
  begin perform public.set_permission_override(org, mem_ad2, 'branches.view', 'deny'); ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31s admin denied another admin'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.set_permission_override(org, mem_ad2, 'branches.view', 'deny');
  perform public.remove_permission_override(
    (select id from public.user_permission_overrides
      where membership_id = mem_ad2 and permission_key = 'branches.view'
        and effect = 'deny'));
  select count(*) into n from public.user_permission_overrides
   where membership_id = mem_ad2 and permission_key = 'branches.view';
  if n <> 0 then raise exception 'T31t owner deny against admin blocked'; end if; passed := passed + 1;

  -- ===== 9) Registration codes: issuer-only reads
  insert into public.registration_codes (organization_id, purpose, expires_at, created_by)
  values (org, 'enrollment', now() + interval '7 days', ow)
  returning id, code into code_id, code_text;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', vi, 'email', 'w324-viewer@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.registration_codes where organization_id = org;
  if n <> 0 then raise exception 'T31u viewer read registration codes (%)', n; end if; passed := passed + 1;
  begin
    insert into public.registration_codes (organization_id, purpose, expires_at, created_by)
    values (org, 'enrollment', now() + interval '7 days', vi);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T31w viewer created a registration code'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.registration_codes
   where id = code_id and code = code_text;
  if n <> 1 then raise exception 'T31v issuer cannot read the code they distribute'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== 10) Voided idempotency replay + payment before invoice
  insert into public.academic_years
    (organization_id, name, code, starts_on, ends_on, status, is_current)
  values (org, 'عام 324', 'Y324', current_date - 30, current_date + 300,
          'active', true)
  returning id into yr;
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  stu := public.create_student(org, br1, 'طالب 324');
  inv := public.create_student_invoice(org, stu, yr, null,
    jsonb_build_array(jsonb_build_object(
      'description', 'نشاط', 'quantity', 1, 'unit_amount', 100)),
    1, current_date, 1, true, null);
  begin
    perform public.record_student_payment(inv, 10, 'cash', null, current_date - 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_PAYMENT'); end;
  if not ok then raise exception 'T31x payment received before invoice issue'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  pay := public.record_student_payment(inv, 40, 'cash', null, current_date, key_pay);
  pay2 := public.record_student_payment(inv, 40, 'cash', null, current_date, key_pay);
  if pay is null or pay2 is distinct from pay then
    raise exception 'T31y idempotent replay did not return the first payment';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.void_student_payment(pay, 'إيصال مكرر');
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.record_student_payment(inv, 40, 'cash', null, current_date, key_pay);
    ok := false;
  exception when others then ok := (sqlerrm = 'PAYMENT_VOIDED'); end;
  if not ok then raise exception 'T31z voided payment replay reported success'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== Low: log_activity namespaces, flood cap, devices, oracles
  perform set_config('request.jwt.claims',
    json_build_object('sub', vi, 'email', 'w324-viewer@test.madrasti')::text, true);
  execute 'set local role authenticated';
  -- pentest3 revoked client execute entirely; either the reserved-name
  -- guard or the grant denial proves impersonation is impossible.
  begin perform public.log_activity(org, 'payment.voided'); ok := false;
  exception when others then
    ok := (sqlerrm = 'INVALID_ACTIVITY' or sqlerrm like 'permission denied%'); end;
  if not ok then raise exception 'T31aa client impersonated a system activity'; end if; passed := passed + 1;
  -- pentest3-10: no client caller exists, so even a benign activity
  -- name is refused at the grant (42501), closing the flood surface.
  begin perform public.log_activity(org, 'client.page_view'); ok := false;
  exception when others then ok := (sqlstate = '42501'); end;
  if not ok then raise exception 'T31ab client log_activity not grant-denied'; end if;
  passed := passed + 1;
  execute 'reset role';
  insert into public.activity_logs (organization_id, user_id, activity)
  select org, vi, 'client.flood' from generate_series(1, 120);
  perform set_config('request.jwt.claims',
    json_build_object('sub', vi, 'email', 'w324-viewer@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.log_activity(org, 'client.page_view'); ok := false;
  exception when others then ok := (sqlstate = '42501'); end;
  if not ok then raise exception 'T31ac activity flood surface not closed'; end if;
  passed := passed + 1;
  insert into public.devices (user_id, platform)
  select vi, 'web' from generate_series(1, 10);
  begin
    insert into public.devices (user_id, platform) values (vi, 'web');
    ok := false;
  exception when others then ok := (sqlerrm = 'DEVICE_LIMIT_REACHED'); end;
  if not ok then raise exception 'T31ad eleventh device accepted'; end if; passed := passed + 1;
  begin
    update public.devices set push_token = repeat('x', 4097)
     where id = (select id from public.devices where user_id = vi limit 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_DEVICE'); end;
  if not ok then raise exception 'T31ae oversized push token accepted'; end if; passed := passed + 1;
  execute 'reset role';

  perform set_config('request.jwt.claims',
    json_build_object('sub', out_u, 'email', 'w324-outsider@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.membership_is_owner(org, mem_ow) then
    raise exception 'T31af outsider probed owner membership';
  end if; passed := passed + 1;
  if public.role_within_authority(org, role_empty) then
    raise exception 'T31ag outsider probed an empty role';
  end if; passed := passed + 1;
  if public.role_is_editable(role_sec) then
    raise exception 'T31ah outsider probed role editability';
  end if; passed := passed + 1;
  execute 'reset role';

  -- ===== Low: subscription limits
  update public.subscriptions
     set status = 'active', period_start = current_date - 400,
         period_end = current_date - 1
   where organization_id = org;
  -- Direct insert as a privileged writer: the RPC path already answers
  -- FORBIDDEN once the subscription lapses, so this proves the guard
  -- trigger itself refuses the applicant row.
  insert into public.persons (organization_id, full_name)
  values (org, 'طالب منتهي') returning id into stu;
  begin
    insert into public.students (organization_id, person_id, branch_id)
    values (org, stu, br1);
    ok := false;
  exception when others then ok := (sqlerrm = 'SUBSCRIPTION_REQUIRED'); end;
  if not ok then raise exception 'T31ai applicant added without a live subscription'; end if; passed := passed + 1;
  update public.subscriptions
     set period_start = current_date, period_end = current_date + 365
   where organization_id = org;
  -- org2 is starter (one branch): fill it, then try to move an active
  -- branch from org into it as a privileged writer.
  insert into public.branches (organization_id, name, code)
  values (org2, 'فرع وحيد', '01');
  insert into public.branches (organization_id, name, code)
  values (org, 'فرع متنقل', 'MV') returning id into br_move;
  begin
    update public.branches set organization_id = org2 where id = br_move;
    ok := false;
  exception when others then ok := (sqlerrm = 'LIMIT_BRANCHES_REACHED'); end;
  if not ok then raise exception 'T31aj branch moved past the target plan limit'; end if; passed := passed + 1;

  -- ===== 1) Owner assignment deletion/update guards
  perform set_config('request.jwt.claims',
    json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
  begin
    delete from public.user_roles where id = assign_ow2;
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31ak trigger allowed owner delete by non-owner'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
  begin
    update public.user_roles
       set scope_type = 'branch', branch_id = br1
     where id = assign_ow2;
    ok := false;
  exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
  if not ok then raise exception 'T31am owner assignment rescoped to a branch'; end if; passed := passed + 1;
  execute 'set local role authenticated';
  perform public.remove_user_role(assign_ow2);
  select count(*) into n from public.user_roles where id = assign_ow2;
  if n <> 0 then raise exception 'T31al owner cannot remove a second owner'; end if; passed := passed + 1;
  execute 'reset role';


  -- ===== 7/8) Explicit invitation consent + governance-grant removal
  declare
    inv1 uuid := gen_random_uuid(); inv2 uuid := gen_random_uuid();
    inv3 uuid := gen_random_uuid(); inv4 uuid := gen_random_uuid();
    blk uuid := gen_random_uuid(); unc uuid := gen_random_uuid();
    mem_inv1 uuid; mem_inv2 uuid; mem_inv3 uuid; mem_inv4 uuid;
    mem_blk uuid; mem_blk2 uuid; mem_again uuid; person_x uuid;
    gov_org uuid; gov_branch uuid; plain_grant uuid;
    listed jsonb;
  begin
    insert into public.user_accounts (id, email) values
      (inv1, 'w324-stale@test.madrasti'),
      (inv2, 'w324-inv2@test.madrasti'),
      (inv3, 'w324-inv3@test.madrasti'),
      (inv4, 'w324-inv4@test.madrasti'),
      (blk, 'w324-blk@test.madrasti'),
      (unc, 'w324-unc@test.madrasti');
    insert into auth.users (id, email, email_confirmed_at) values
      (inv1, 'w324-inv1@test.madrasti', now()),
      (inv2, 'w324-inv2@test.madrasti', now()),
      (inv3, 'w324-inv3@test.madrasti', now()),
      (inv4, 'w324-inv4@test.madrasti', now()),
      (blk, 'w324-blk@test.madrasti', now()),
      (unc, 'w324-unc@test.madrasti', null);

    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    mem_inv1 := public.invite_member(org, 'مدعو أول', 'w324-inv1@test.madrasti', role_teacher);
    mem_inv2 := public.invite_member(org, 'مدعو ثان', 'w324-inv2@test.madrasti', role_viewer);
    mem_inv3 := public.invite_member(org, 'مدعو ثالث', 'w324-inv3@test.madrasti', role_teacher);
    mem_blk := public.invite_member(org, 'عضو محجوب', 'w324-blk@test.madrasti', role_teacher);
    perform public.invite_member(org, 'غير مؤكد', 'w324-unc@test.madrasti', role_viewer);
    execute 'reset role';

    -- Pending invitation is listed explicitly, with its expiry.
    perform set_config('request.jwt.claims',
      json_build_object('sub', inv1, 'email', 'w324-inv1@test.madrasti')::text, true);
    execute 'set local role authenticated';
    listed := public.list_my_invitations();
    if jsonb_array_length(listed) <> 1
       or listed->0->>'membership_id' <> mem_inv1::text
       or listed->0->>'organization_id' <> org::text
       or listed->0->>'state' <> 'pending'
       or (listed->0->>'expires_at')::timestamptz
            <= (listed->0->>'invited_at')::timestamptz then
      raise exception 'T32a pending invitation not listed explicitly (%)', listed;
    end if; passed := passed + 1;
    -- The old bulk auto-accept joins nothing any more.
    begin perform public.accept_invitations(); ok := false;
    exception when others then
      ok := (sqlerrm = 'INVITATION_CONSENT_REQUIRED'); end;
    if not ok then raise exception 'T32b bulk accept not revoked'; end if;
    passed := passed + 1;
    if public.respond_to_invitation(mem_inv1, true) <> 'active' then
      raise exception 'T32c explicit accept did not activate'; end if;
    passed := passed + 1;
    execute 'reset role';
    select count(*) into n from public.organization_memberships
     where id = mem_inv1 and status = 'active' and user_id = inv1;
    if n <> 1 then raise exception 'T32c2 accepted membership not linked'; end if;
    -- Responding synced the stale account mirror to the confirmed
    -- Auth e-mail.
    select count(*) into n from public.user_accounts
     where id = inv1 and email = 'w324-inv1@test.madrasti';
    if n <> 1 then raise exception 'T32d respond did not sync user_accounts.email'; end if;
    passed := passed + 1;

    -- Decline archives account-less; re-inviting revives the same row.
    perform set_config('request.jwt.claims',
      json_build_object('sub', inv2, 'email', 'w324-inv2@test.madrasti')::text, true);
    execute 'set local role authenticated';
    if public.respond_to_invitation(mem_inv2, false) <> 'archived' then
      raise exception 'T32e explicit decline did not archive'; end if;
    passed := passed + 1;
    execute 'reset role';
    select count(*) into n from public.organization_memberships
     where id = mem_inv2 and status = 'archived' and user_id is null;
    if n <> 1 then raise exception 'T32e2 declined membership not account-less'; end if;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    mem_again := public.invite_member(org, 'مدعو ثان مجدداً',
      'w324-inv2@test.madrasti', role_teacher);
    execute 'reset role';
    if mem_again <> mem_inv2 then
      raise exception 'T32f declined invitation not revived in place'; end if;
    passed := passed + 1;

    -- Expired: listed as expired, response refused explicitly, then
    -- invite_member renews the same row with the new role.
    update public.organization_memberships
       set invited_at = now() - interval '31 days' where id = mem_inv3;
    perform set_config('request.jwt.claims',
      json_build_object('sub', inv3, 'email', 'w324-inv3@test.madrasti')::text, true);
    execute 'set local role authenticated';
    listed := public.list_my_invitations();
    if jsonb_array_length(listed) <> 1
       or listed->0->>'state' <> 'expired' then
      raise exception 'T32g expired invitation not listed as expired (%)', listed;
    end if; passed := passed + 1;
    begin perform public.respond_to_invitation(mem_inv3, true); ok := false;
    exception when others then ok := (sqlerrm = 'INVITATION_EXPIRED'); end;
    if not ok then raise exception 'T32h expired invitation accepted'; end if;
    passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    mem_again := public.invite_member(org, 'مدعو ثالث مجدداً',
      'w324-inv3@test.madrasti', role_viewer);
    execute 'reset role';
    select count(*) into n from public.organization_memberships m
     where m.id = mem_inv3 and m.status = 'invited'
       and m.invited_at > now() - interval '1 minute'
       and exists (select 1 from public.user_roles ur
                    where ur.membership_id = m.id and ur.role_id = role_viewer)
       and not exists (select 1 from public.user_roles ur
                        where ur.membership_id = m.id
                          and ur.role_id = role_teacher);
    if mem_again <> mem_inv3 or n <> 1 then
      raise exception 'T32i expired invitation not renewed atomically in place';
    end if; passed := passed + 1;
    perform set_config('request.jwt.claims',
      json_build_object('sub', inv3, 'email', 'w324-inv3@test.madrasti')::text, true);
    execute 'set local role authenticated';
    listed := public.list_my_invitations();
    if listed->0->>'state' <> 'pending' then
      raise exception 'T32j renewed invitation not pending (%)', listed;
    end if; passed := passed + 1;
    execute 'reset role';

    -- Blocked: the account already holds a membership in the
    -- organization (joined under an older e-mail), so a fresh
    -- invitation to its current e-mail lists as blocked and accept
    -- fails explicitly instead of being skipped silently.
    perform set_config('request.jwt.claims',
      json_build_object('sub', blk, 'email', 'w324-blk@test.madrasti')::text, true);
    execute 'set local role authenticated';
    perform public.respond_to_invitation(mem_blk, true);
    execute 'reset role';
    update public.organization_memberships
       set invite_email = 'w324-blk-old@test.madrasti' where id = mem_blk;
    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    mem_blk2 := public.invite_member(org, 'عضو محجوب مجدداً',
      'w324-blk@test.madrasti', role_viewer);
    execute 'reset role';
    perform set_config('request.jwt.claims',
      json_build_object('sub', blk, 'email', 'w324-blk@test.madrasti')::text, true);
    execute 'set local role authenticated';
    listed := public.list_my_invitations();
    if jsonb_array_length(listed) <> 1
       or listed->0->>'state' <> 'blocked' then
      raise exception 'T32k blocked invitation not listed as blocked (%)', listed;
    end if; passed := passed + 1;
    begin perform public.respond_to_invitation(mem_blk2, true); ok := false;
    exception when others then
      ok := (sqlerrm = 'INVITATION_MEMBERSHIP_EXISTS'); end;
    if not ok then raise exception 'T32l blocked invitation accepted silently'; end if;
    passed := passed + 1;
    if public.respond_to_invitation(mem_blk2, false) <> 'archived' then
      raise exception 'T32m blocked invitation cannot be declined'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Inactive organization: listed and refused explicitly.
    insert into public.persons (organization_id, full_name, email)
    values (org2, 'مدعو مؤسسة موقوفة', 'w324-inv4@test.madrasti')
    returning id into person_x;
    insert into public.organization_memberships
      (organization_id, person_id, invite_email, status)
    values (org2, person_x, 'w324-inv4@test.madrasti', 'invited')
    returning id into mem_inv4;
    update public.organizations set status = 'suspended' where id = org2;
    perform set_config('request.jwt.claims',
      json_build_object('sub', inv4, 'email', 'w324-inv4@test.madrasti')::text, true);
    execute 'set local role authenticated';
    listed := public.list_my_invitations();
    if jsonb_array_length(listed) <> 1
       or listed->0->>'state' <> 'org_inactive' then
      raise exception 'T32n inactive-org invitation not listed (%)', listed;
    end if; passed := passed + 1;
    begin perform public.respond_to_invitation(mem_inv4, true); ok := false;
    exception when others then
      ok := (sqlerrm = 'INVITATION_ORG_INACTIVE'); end;
    if not ok then raise exception 'T32o inactive-org invitation accepted'; end if;
    passed := passed + 1;
    execute 'reset role';
    update public.organizations set status = 'active' where id = org2;

    -- No oracle: a foreign invitation and an invented id answer the
    -- same INVITATION_NOT_FOUND.
    perform set_config('request.jwt.claims',
      json_build_object('sub', vi, 'email', 'w324-viewer@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.respond_to_invitation(mem_inv2, true); ok := false;
    exception when others then ok := (sqlerrm = 'INVITATION_NOT_FOUND'); end;
    if ok then
      begin perform public.respond_to_invitation(gen_random_uuid(), true);
        ok := false;
      exception when others then ok := (sqlerrm = 'INVITATION_NOT_FOUND'); end;
    end if;
    if not ok then raise exception 'T32p foreign invitation leaked via error'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Unconfirmed e-mail and suspended account fail closed.
    perform set_config('request.jwt.claims',
      json_build_object('sub', unc, 'email', 'w324-unc@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.list_my_invitations(); ok := false;
    exception when others then ok := (sqlerrm = 'EMAIL_NOT_CONFIRMED'); end;
    if not ok then raise exception 'T32q unconfirmed e-mail listed invitations'; end if;
    passed := passed + 1;
    execute 'reset role';
    update public.user_accounts set status = 'suspended' where id = inv1;
    perform set_config('request.jwt.claims',
      json_build_object('sub', inv1, 'email', 'w324-inv1@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.list_my_invitations(); ok := false;
    exception when others then ok := (sqlerrm = 'ACCOUNT_SUSPENDED'); end;
    if not ok then raise exception 'T32r suspended account listed invitations'; end if;
    passed := passed + 1;
    execute 'reset role';
    update public.user_accounts set status = 'active' where id = inv1;

    -- Archived-with-account stays MEMBER_EXISTS (reactivation path),
    -- and a still-valid invitation is never duplicated.
    insert into public.persons (organization_id, full_name, email)
    values (org, 'عضو سابق', 'w324-former@test.madrasti')
    returning id into person_x;
    insert into public.organization_memberships
      (organization_id, person_id, user_id, invite_email, status)
    values (org, person_x, out_u, 'w324-former@test.madrasti', 'archived');
    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.invite_member(org, 'عضو سابق',
        'w324-former@test.madrasti', role_viewer);
      ok := false;
    exception when others then ok := (sqlerrm = 'MEMBER_EXISTS'); end;
    if not ok then raise exception 'T32s archived-with-account re-invited'; end if;
    passed := passed + 1;
    begin
      perform public.invite_member(org, 'مدعو ثان',
        'w324-inv2@test.madrasti', role_viewer);
      ok := false;
    exception when others then ok := (sqlerrm = 'MEMBER_EXISTS'); end;
    if not ok then raise exception 'T32t valid invitation duplicated'; end if;
    passed := passed + 1;
    execute 'reset role';

    -- Auth e-mail change syncs the mirror in the same transaction.
    update auth.users set email = 'w324-inv1-new@test.madrasti'
     where id = inv1;
    select count(*) into n from public.user_accounts
     where id = inv1 and email = 'w324-inv1-new@test.madrasti';
    if n <> 1 then raise exception 'T32u Auth e-mail change not synced'; end if;
    passed := passed + 1;

    -- Governance grants: a non-owner admin can neither remove nor
    -- replace them, organization- or branch-scoped; the owner can,
    -- and ordinary grants stay removable by the admin.
    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    gov_org := public.set_permission_override(org, mem_ad2, 'roles.delete', 'grant');
    gov_branch := public.set_permission_override(org, mem_te, 'users.create', 'grant', br1);
    plain_grant := public.set_permission_override(org, mem_te, 'branches.view', 'grant');
    execute 'reset role';
    perform set_config('request.jwt.claims',
      json_build_object('sub', ad, 'email', 'w324-admin@test.madrasti')::text, true);
    execute 'set local role authenticated';
    begin perform public.remove_permission_override(gov_org); ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T32v non-owner removed org governance grant'; end if;
    passed := passed + 1;
    begin perform public.remove_permission_override(gov_branch); ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T32w non-owner removed branch governance grant'; end if;
    passed := passed + 1;
    begin
      perform public.set_permission_override(org, mem_ad2, 'roles.delete',
        'grant', null, null, now() + interval '1 day');
      ok := false;
    exception when others then ok := (sqlerrm = 'FORBIDDEN'); end;
    if not ok then raise exception 'T32x non-owner replaced governance grant'; end if;
    passed := passed + 1;
    perform public.remove_permission_override(plain_grant);
    select count(*) into n from public.user_permission_overrides
     where id = plain_grant;
    if n <> 0 then raise exception 'T32z admin cannot remove ordinary grant'; end if;
    passed := passed + 1;
    execute 'reset role';
    perform set_config('request.jwt.claims',
      json_build_object('sub', ow, 'email', 'w324-owner@test.madrasti')::text, true);
    execute 'set local role authenticated';
    perform public.remove_permission_override(gov_org);
    perform public.remove_permission_override(gov_branch);
    select count(*) into n from public.user_permission_overrides
     where id in (gov_org, gov_branch);
    if n <> 0 then raise exception 'T32y owner cannot remove governance grants'; end if;
    passed := passed + 1;
    execute 'reset role';
  end;

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
