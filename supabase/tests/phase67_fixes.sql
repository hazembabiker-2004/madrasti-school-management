-- Madrasti · Phase 06/07 vulnerability closure tests (F1-F12).
-- Same contract as tenant_isolation.sql: one block, impersonated users,
-- everything rolled back by raising TESTS_PASSED <n> at the end.
do $$
declare
  admin_id uuid := gen_random_uuid(); ua uuid := gen_random_uuid();
  uc uuid := gen_random_uuid(); us uuid := gen_random_uuid();
  org_a uuid; plan_growth uuid; plan_custom uuid; plan_tiny uuid;
  br1 uuid; br2 uuid; br3 uuid; role_bm uuid; yr uuid; term1 uuid;
  grade1 uuid; sec1 uuid; sec2 uuid; sec_closed uuid; yr_closed uuid;
  st1 uuid; st2 uuid; st3 uuid; g1 uuid; g2 uuid; g_unlinked uuid; g_shared uuid;
  p_shared uuid; p_owner uuid; staff1 uuid; dept2 uuid; enr1 uuid; enr2 uuid;
  scheme_student uuid; scheme_staff uuid; code1 text; role_custom uuid;
  n integer; t text; ok boolean; passed integer := 0;
begin
  insert into public.user_accounts (id, email) values
    (admin_id, 'admin67@test.madrasti'), (ua, 'owner67@test.madrasti'),
    (uc, 'manager67@test.madrasti'), (us, 'suspended67@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (admin_id, 'admin67@test.madrasti', now()), (ua, 'owner67@test.madrasti', now()),
    (uc, 'manager67@test.madrasti', now()), (us, 'suspended67@test.madrasti', now())
  on conflict (id) do update set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  select id into plan_growth from public.subscription_plans where code = 'growth';

  -- ===== F8: a suspended account cannot consume the platform claim
  update public.user_accounts set status = 'suspended' where id = us;
  update public.platform_settings set bootstrap_admin_email = 'suspended67@test.madrasti' where id;
  perform set_config('request.jwt.claims', json_build_object('sub', us, 'email', 'suspended67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.claim_platform_admin(); ok := false;
  exception when others then ok := (sqlerrm = 'ACCOUNT_SUSPENDED'); end;
  if not ok then raise exception 'F8 suspended claim not refused'; end if; passed := passed + 1;
  begin perform public.accept_invitations(); ok := false;
  exception when others then ok := (sqlerrm = 'ACCOUNT_SUSPENDED'); end;
  if not ok then raise exception 'F8 suspended accept_invitations not refused'; end if; passed := passed + 1;
  execute 'reset role';
  select bootstrap_admin_email into t from public.platform_settings where id;
  if t is null then raise exception 'F8 bootstrap allowlist was consumed'; end if; passed := passed + 1;
  update public.platform_settings set bootstrap_admin_email = null where id;
  insert into public.user_roles (user_id, role_id, scope_type)
  values (admin_id, '00000000-0000-4000-a000-000000000001', 'platform');

  -- ===== fixtures
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  -- F10: invalid timezone / country never create a tenant
  begin
    perform public.create_organization('مدرسة', 'X', 'bad-tz-67', 'SD', 'SDG', 'ar', 'Mars/Olympus', 'X', 'x67@test.madrasti', plan_growth, 12);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_TIMEZONE'); end;
  if not ok then raise exception 'F10 invalid timezone accepted'; end if; passed := passed + 1;
  begin
    perform public.create_organization('مدرسة', 'X', 'bad-country-67', 'XX', 'SDG', 'ar', 'Africa/Khartoum', 'X', 'x67@test.madrasti', plan_growth, 12);
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_COUNTRY'); end;
  if not ok then raise exception 'F10 invalid country accepted'; end if; passed := passed + 1;
  org_a := public.create_organization('مدارس الإصلاح', 'Fix Schools', 'fix67', 'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك', 'owner67@test.madrasti', plan_growth, 12);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.accept_invitations();
  insert into public.branches (organization_id, name, code) values (org_a, 'فرع أول', '01') returning id into br1;
  insert into public.branches (organization_id, name, code) values (org_a, 'فرع ثان', '02') returning id into br2;
  insert into public.branches (organization_id, name, code) values (org_a, 'فرع ثالث', '03') returning id into br3;
  select id into role_bm from public.roles where organization_id = org_a and key = 'branch_manager';
  perform public.invite_member(org_a, 'مدير فرع', 'manager67@test.madrasti', role_bm, 'branch', br1);
  insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status, is_current)
  values (org_a, 'العام الحالي', 'Y67', current_date - 30, current_date + 300, 'active', true) returning id into yr;
  insert into public.academic_terms (organization_id, academic_year_id, name, code, starts_on, ends_on, status)
  values (org_a, yr, 'فصل أول', 'T1', current_date - 30, current_date + 120, 'active') returning id into term1;
  insert into public.grade_levels (organization_id, name, code) values (org_a, 'صف أول', 'G1') returning id into grade1;
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
  values (org_a, br1, grade1, yr, 'شعبة أ', 'A', 1) returning id into sec1;
  insert into public.class_sections (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
  values (org_a, br1, grade1, yr, 'شعبة ب', 'B', 40) returning id into sec2;
  st1 := public.create_student(org_a, br1, 'طالب أول', null, null, null, 'NID-67-1', null, null, 'ولي أول', '+249900000001', 'g1@test.madrasti');
  st2 := public.create_student(org_a, br1, 'طالب ثان', null, null, null, 'NID-67-2', null, null, 'ولي ثان', '+249900000002', 'g2@test.madrasti');
  st3 := public.create_student(org_a, br2, 'طالب فرع ثان');
  select g.id into g1 from public.guardians g join public.student_guardians sg on sg.guardian_id = g.id where sg.student_id = st1;
  select g.id into g2 from public.guardians g join public.student_guardians sg on sg.guardian_id = g.id where sg.student_id = st3;
  insert into public.enrollments (organization_id, student_id, academic_year_id, academic_term_id, class_section_id, branch_id, status)
  values (org_a, st1, yr, term1, sec1, br1, 'accepted') returning id into enr1;
  update public.enrollments set status = 'enrolled' where id = enr1;
  insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
  values (org_a, st2, yr, sec2, br1, 'accepted') returning id into enr2;
  update public.enrollments set status = 'enrolled' where id = enr2;
  execute 'reset role';
  -- unlinked + shared guardians (superuser fixtures)
  insert into public.persons (organization_id, full_name) values (org_a, 'ولي غير مرتبط') returning id into p_shared;
  insert into public.guardians (organization_id, person_id, address) values (org_a, p_shared, 'عنوان سري') returning id into g_unlinked;
  insert into public.persons (organization_id, full_name, phone) values (org_a, 'ولي مشترك', '+249900000009') returning id into p_shared;
  insert into public.guardians (organization_id, person_id, address) values (org_a, p_shared, 'عنوان مشترك') returning id into g_shared;
  insert into public.student_guardians (organization_id, student_id, guardian_id, relationship)
  values (org_a, st1, g_shared, 'uncle'), (org_a, st3, g_shared, 'uncle');
  select person_id into p_owner from public.organization_memberships where organization_id = org_a and user_id = ua;
  select id into scheme_student from public.identifier_schemes where organization_id = org_a and entity_type = 'student';
  select id into scheme_staff from public.identifier_schemes where organization_id = org_a and entity_type = 'staff';

  -- ===== F3: transfer into a full section and capacity shrink are refused
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin update public.enrollments set class_section_id = sec1 where id = enr2; ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_FULL'); end;
  if not ok then raise exception 'F3 transfer into full section allowed'; end if; passed := passed + 1;
  begin update public.class_sections set capacity = 1 where id = sec2; ok := true;
  exception when others then ok := false; end;
  -- sec2 has 1 enrolled, capacity 1 is allowed; shrink sec1 (1 enrolled) to... min 1, so use sec2 after adding
  if not ok then raise exception 'F3 capacity equal to enrolled refused'; end if; passed := passed + 1;
  update public.class_sections set capacity = 40 where id = sec2;
  execute 'reset role';
  update public.class_sections set capacity = 2 where id = sec2;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    -- force headcount above a shrink target via a second enrolled student
    update public.class_sections set capacity = 1 where id = sec1;
    ok := true;
  exception when others then ok := false; end;
  if not ok then raise exception 'F3 capacity shrink to headcount refused'; end if; passed := passed + 1;
  execute 'reset role';
  -- direct shrink below headcount (superuser still guarded)
  insert into public.persons (organization_id, full_name) values (org_a, 'طالب إضافي') returning id into p_shared;
  insert into public.students (organization_id, person_id, branch_id, status) values (org_a, p_shared, br1, 'enrolled') returning id into st3;
  insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
  values (org_a, st3, yr, sec2, br1, 'enrolled');
  begin update public.class_sections set capacity = 1 where id = sec2; ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_CAPACITY_BELOW_ENROLLED'); end;
  if not ok then raise exception 'F3 capacity shrink below enrolled allowed'; end if; passed := passed + 1;

  -- ===== F2/F7: branch manager sees/edits only own-branch guardians
  perform set_config('request.jwt.claims', json_build_object('sub', uc, 'email', 'manager67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.accept_invitations();
  select count(*) into n from public.guardians where id = g1;
  if n <> 1 then raise exception 'F2 branch manager cannot see own-branch guardian'; end if; passed := passed + 1;
  select count(*) into n from public.guardians where id in (g2, g_unlinked);
  if n <> 0 then raise exception 'F2 branch manager sees other-branch/unlinked guardian PII'; end if; passed := passed + 1;
  update public.guardians set address = 'مخترق' where id = g2; get diagnostics n = row_count;
  if n <> 0 then raise exception 'F2 branch manager archived/edited other-branch guardian'; end if; passed := passed + 1;
  select count(*) into n from public.student_guardians sg join public.students s on s.id = sg.student_id where s.branch_id = br2;
  if n <> 0 then raise exception 'F2 branch manager reads other-branch guardian links'; end if; passed := passed + 1;
  -- F7: shared guardian person and owner person are not editable from one branch
  select person_id into p_shared from public.guardians where id = g_shared;
  update public.persons set phone = '+249900000000' where id = p_shared; get diagnostics n = row_count;
  if n <> 0 then raise exception 'F7 shared guardian person edited from one branch'; end if; passed := passed + 1;
  update public.persons set full_name = 'مخترق' where id = p_owner; get diagnostics n = row_count;
  if n <> 0 then raise exception 'F7 owner person edited via school path'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== F1: disabling academics closes the school surface; plan without it too
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  update public.organization_features set enabled = false where organization_id = org_a and feature_key = 'academics';
  if public.has_permission(org_a, 'students.view') then raise exception 'F1 students.view survives academics off'; end if; passed := passed + 1;
  select count(*) into n from public.students where organization_id = org_a;
  if n <> 0 then raise exception 'F1 students readable with academics off'; end if; passed := passed + 1;
  if not public.has_permission(org_a, 'organizations.view') then raise exception 'F1 core permission closed with academics'; end if; passed := passed + 1;
  update public.organization_features set enabled = true where organization_id = org_a and feature_key = 'academics';
  if not public.has_permission(org_a, 'students.view') then raise exception 'F1 students.view not restored'; end if; passed := passed + 1;
  execute 'reset role';
  insert into public.subscription_plans (code, name_ar, name_en, features, max_students)
  values ('noacad67', 'بلا أكاديمية', 'No academics', '["core","branches","identity","registration"]'::jsonb, 100)
  returning id into plan_custom;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org_a, plan_custom, 'active', current_date + 365);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if public.has_permission(org_a, 'students.view') then raise exception 'F1 plan without academics still grants students.view'; end if; passed := passed + 1;
  execute 'reset role';
  -- F10: upgrade re-activates entitled modules
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org_a, plan_growth, 'active', current_date + 365);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  if not public.has_permission(org_a, 'students.view') then raise exception 'F10 upgrade did not re-activate academics'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== F5: expired subscription, closed year, archived student, inactive branch
  update public.class_sections set capacity = 40 where id = sec2;
  update public.subscriptions set period_start = current_date - 400, period_end = current_date - 90
   where organization_id = org_a and status = 'active';
  insert into public.persons (organization_id, full_name) values (org_a, 'طالب منتهي') returning id into p_shared;
  insert into public.students (organization_id, person_id, branch_id) values (org_a, p_shared, br1) returning id into st3;
  insert into public.enrollments (organization_id, student_id, academic_year_id, class_section_id, branch_id, status)
  values (org_a, st3, yr, sec2, br1, 'accepted') returning id into enr2;
  begin update public.enrollments set status = 'enrolled' where id = enr2; ok := false;
  exception when others then ok := (sqlerrm = 'SUBSCRIPTION_REQUIRED'); end;
  if not ok then raise exception 'F5 enrollment under expired subscription allowed'; end if; passed := passed + 1;
  update public.subscriptions set period_end = current_date + 365
   where organization_id = org_a and status = 'active';
  insert into public.academic_years (organization_id, name, code, starts_on, ends_on, status)
  values (org_a, 'عام مغلق', 'YC67', current_date - 400, current_date - 40, 'closed') returning id into yr_closed;
  begin
    insert into public.enrollments (organization_id, student_id, academic_year_id, branch_id, status)
    values (org_a, st3, yr_closed, br1, 'applied');
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_CLOSED'); end;
  if not ok then raise exception 'F5 enrollment into closed year allowed'; end if; passed := passed + 1;
  update public.students set status = 'archived' where id = st3;
  begin
    insert into public.enrollments (organization_id, student_id, academic_year_id, branch_id, status)
    values (org_a, st3, yr, br1, 'applied');
    ok := false;
  exception when others then ok := (sqlerrm = 'STUDENT_NOT_ENROLLABLE'); end;
  if not ok then raise exception 'F5 archived student enrolled'; end if; passed := passed + 1;
  update public.students set status = 'applicant' where id = st3;
  update public.branches set status = 'inactive' where id = br3;
  insert into public.persons (organization_id, full_name) values (org_a, 'طالب فرع مغلق') returning id into p_shared;
  insert into public.students (organization_id, person_id, branch_id) values (org_a, p_shared, br3) returning id into st3;
  begin
    insert into public.enrollments (organization_id, student_id, academic_year_id, branch_id, status)
    values (org_a, st3, yr, br3, 'applied');
    ok := false;
  exception when others then ok := (sqlerrm = 'BRANCH_INACTIVE'); end;
  if not ok then raise exception 'F5 enrollment into inactive branch allowed'; end if; passed := passed + 1;

  -- ===== F6: direct updates cannot break cross-table invariants
  begin update public.class_sections set branch_id = br2 where id = sec1; ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_HAS_ENROLLMENTS'); end;
  if not ok then raise exception 'F6 section moved branch with live enrollments'; end if; passed := passed + 1;
  begin update public.students set branch_id = br2 where id = st1; ok := false;
  exception when others then ok := (sqlerrm = 'STUDENT_HAS_ENROLLMENTS'); end;
  if not ok then raise exception 'F6 student moved branch with live enrollment'; end if; passed := passed + 1;
  begin update public.students set status = 'graduated' where id = st2; ok := false;
  exception when others then ok := (sqlerrm = 'STUDENT_STATUS_VIA_ENROLLMENT'); end;
  if not ok then raise exception 'F6 student status flipped directly'; end if; passed := passed + 1;
  insert into public.departments (organization_id, branch_id, name, code) values (org_a, br2, 'قسم ثان', 'D2') returning id into dept2;
  insert into public.persons (organization_id, full_name) values (org_a, 'موظف قسم') returning id into p_shared;
  begin
    insert into public.staff_members (organization_id, person_id, branch_id, department_id)
    values (org_a, p_shared, br1, dept2);
    ok := false;
  exception when others then ok := (sqlerrm = 'STAFF_DEPARTMENT_BRANCH_MISMATCH'); end;
  if not ok then raise exception 'F6 staff in other-branch department'; end if; passed := passed + 1;
  insert into public.staff_members (organization_id, person_id, branch_id, status)
  values (org_a, p_shared, br2, 'archived') returning id into staff1;
  begin update public.class_sections set homeroom_staff_id = staff1 where id = sec1; ok := false;
  exception when others then ok := (sqlerrm in ('STAFF_INACTIVE','HOMEROOM_BRANCH_MISMATCH')); end;
  if not ok then raise exception 'F6 archived/other-branch homeroom accepted'; end if; passed := passed + 1;
  begin
    update public.academic_years set starts_on = current_date + 200 where id = yr;
    execute 'set constraints academic_years_guard_terms immediate';
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_OUTSIDE_YEAR'); end;
  if not ok then raise exception 'F6 year shrink stranding term allowed'; end if; passed := passed + 1;
  execute 'set constraints academic_years_guard_terms deferred';

  -- ===== F4: clearly-custom starter-key role loses widened permissions
  insert into public.roles (organization_id, scope, key, name_ar, name_en)
  values (org_a, 'organization', 'auditor67', 'مدقق', 'Auditor') returning id into role_custom;
  -- simulate the pre-existing custom 'viewer' by renaming the starter, then repairing
  update public.roles set name_ar = 'مطّلع محدود', name_en = 'Limited viewer'
   where organization_id = org_a and key = 'viewer';
  n := public.repair_starter_role_widening();
  if n < 1 then raise exception 'F4 repair removed nothing'; end if; passed := passed + 1;
  select count(*) into n from public.role_permissions rp join public.roles r on r.id = rp.role_id
   where r.organization_id = org_a and r.key = 'viewer' and rp.permission_key = 'students.view';
  if n <> 0 then raise exception 'F4 custom viewer kept students.view'; end if; passed := passed + 1;
  select count(*) into n from public.role_permissions rp join public.roles r on r.id = rp.role_id
   where r.organization_id = org_a and r.key = 'registrar' and rp.permission_key = 'students.view';
  if n <> 1 then raise exception 'F4 starter registrar lost students.view'; end if; passed := passed + 1;

  -- ===== F9: created_by pinned, 16-char code, single atomic redeem
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  insert into public.registration_codes (organization_id, purpose, expires_at, created_by)
  values (org_a, 'enrollment', now() + interval '7 days', uc) returning code into code1;
  if char_length(code1) <> 16 then raise exception 'F9 code length %', char_length(code1); end if; passed := passed + 1;
  execute 'reset role';
  select created_by::text into t from public.registration_codes where organization_id = org_a and code = code1;
  if t <> ua::text then raise exception 'F9 created_by forged'; end if; passed := passed + 1;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select purpose into t from public.redeem_registration_code(org_a, code1);
  if t <> 'enrollment' then raise exception 'F9 redeem failed'; end if; passed := passed + 1;
  begin perform public.redeem_registration_code(org_a, code1); ok := false;
  exception when others then ok := (sqlerrm = 'REGISTRATION_CODE_INVALID'); end;
  if not ok then raise exception 'F9 code redeemed twice'; end if; passed := passed + 1;
  execute 'reset role';

  -- ===== F11: activity is RPC-only and PII values are redacted
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.activity_logs (organization_id, user_id, activity, metadata)
    values (org_a, ua, 'fake.event', '{"note":"x"}'::jsonb);
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'F11 direct activity insert allowed'; end if; passed := passed + 1;
  perform public.log_activity(org_a, 'page.view', '{"note":"call me at +249900000001 or a@b.com","path":"/org"}'::jsonb);
  execute 'reset role';
  select metadata->>'note' into t from public.activity_logs
   where organization_id = org_a and activity = 'page.view' order by created_at desc limit 1;
  if t <> '[redacted]' then raise exception 'F11 PII value not redacted: %', t; end if; passed := passed + 1;

  -- ===== F12: creation input, scheme type, national id, applicant cap
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.create_student(org_a, br1, 'طالب بريد', null, null, null, null, null, null, 'ولي', null, 'not-an-email'); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_CONTACT'); end;
  if not ok then raise exception 'F12 bad guardian email accepted'; end if; passed := passed + 1;
  begin perform public.create_student(org_a, br1, 'طالب قديم', null, null, date '1800-01-01'); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_BIRTH_DATE'); end;
  if not ok then raise exception 'F12 absurd birth date accepted'; end if; passed := passed + 1;
  begin perform public.create_student(org_a, br1, 'طالب مكرر', null, null, null, 'NID-67-1'); ok := false;
  exception when others then ok := (sqlerrm = 'NATIONAL_ID_TAKEN'); end;
  if not ok then raise exception 'F12 duplicate national id accepted'; end if; passed := passed + 1;
  begin perform public.create_student(org_a, br1, 'طالب نظام', null, null, null, null, null, null, null, null, null, 'father', scheme_staff); ok := false;
  exception when others then ok := (sqlerrm = 'SCHEME_TYPE_MISMATCH'); end;
  if not ok then raise exception 'F12 staff scheme issued to student'; end if; passed := passed + 1;
  begin perform public.create_staff_member(org_a, br1, 'موظف مستقبلي', null, 'teacher', null, null, null, null, null, current_date + 365); ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_HIRE_DATE'); end;
  if not ok then raise exception 'F12 future hire date accepted'; end if; passed := passed + 1;
  begin perform public.create_staff_member(org_a, br1, 'موظف قسم', null, 'teacher', dept2); ok := false;
  exception when others then ok := (sqlerrm = 'STAFF_DEPARTMENT_BRANCH_MISMATCH'); end;
  if not ok then raise exception 'F12 staff department branch mismatch accepted'; end if; passed := passed + 1;
  execute 'reset role';
  insert into public.subscription_plans (code, name_ar, name_en, features, max_students)
  values ('tiny67', 'صغيرة', 'Tiny', '["core","branches","identity","registration","academics"]'::jsonb, 1)
  returning id into plan_tiny;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'email', 'admin67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.platform_assign_subscription(org_a, plan_tiny, 'active', current_date + 365);
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'email', 'owner67@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin perform public.create_student(org_a, br1, 'طالب فوق السقف'); ok := false;
  exception when others then ok := (sqlerrm = 'LIMIT_APPLICANTS_REACHED'); end;
  if not ok then raise exception 'F12 applicant cap not enforced'; end if; passed := passed + 1;
  execute 'reset role';

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
