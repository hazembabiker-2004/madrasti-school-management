-- Madrasti · Team-150 SQL A corrective (20261224110000) isolation suite.
-- Covers BE-G2-01/05/07/09, BE-G3-08/09, V-02/V-06/V-07 and the DB halves of
-- FE-G3-10/FE-G2-02. Same harness as tenant_isolation.sql: impersonates
-- signed-in users, rolls back by raising TESTS_PASSED at the end.
do $$
declare
  pa uuid := gen_random_uuid(); ow uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  org uuid; plan_growth uuid; br_a uuid; br_b uuid;
  role_mgr uuid; mem_mb uuid; per uuid;
  stu_a uuid; stu_b uuid; stu_b2 uuid;
  g_a uuid; g_b uuid; g_orphan uuid; g_arch uuid;
  yr uuid; yr2 uuid; yr_closed uuid; term1 uuid; term2 uuid; term3 uuid;
  sess uuid;
  stage uuid; grade uuid; section uuid; enroll uuid;
  n integer; ok boolean; passed integer := 0; rep jsonb; meta jsonb;
begin
  insert into public.user_accounts (id, email) values
    (pa, 'sqla-platform@test.madrasti'), (ow, 'sqla-owner@test.madrasti'),
    (mb, 'sqla-mgrb@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (pa, 'sqla-platform@test.madrasti', now()),
    (ow, 'sqla-owner@test.madrasti', now()),
    (mb, 'sqla-mgrb@test.madrasti', now())
  on conflict (id) do update set email = excluded.email,
    email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type) values
    (pa, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_growth from public.subscription_plans where code = 'growth';

  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'sqla-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org := public.create_organization('مدرسة SQL A', 'SQL A School', 'sqla-school',
    'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك SQL A', 'sqla-owner@test.madrasti',
    plan_growth, 12);
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'sqla-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.respond_to_invitation((e->>'membership_id')::uuid, true) from jsonb_array_elements(public.list_my_invitations()) e where e->>'state' = 'pending';
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  insert into public.branches (organization_id, name, code)
    values (org, 'فرع أ', 'A1') returning id into br_a;
  insert into public.branches (organization_id, name, code)
    values (org, 'فرع ب', 'B1') returning id into br_b;

  insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org, 'organization', 'sqla_mgr', 'مدير فرع SQL A', 'SQL A branch manager')
    returning id into role_mgr;
  insert into public.role_permissions (role_id, permission_key, organization_id)
  select role_mgr, k, org from unnest(array[
    'students.view','students.manage','attendance.view','attendance.record',
    'academics.view','academics.manage','enrollments.view','enrollments.manage']) k;
  insert into public.persons (organization_id, full_name)
    values (org, 'مدير ب') returning id into per;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per, mb, 'sqla-mgrb@test.madrasti', 'active')
    returning id into mem_mb;
  insert into public.user_roles
    (organization_id, membership_id, role_id, scope_type, branch_id)
    values (org, mem_mb, role_mgr, 'branch', br_b);

  -- students/guardians: A in branch A, B + sibling in branch B,
  -- one unlinked (orphan) guardian and one archived guardian.
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب أ') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, br_a, 'enrolled') returning id into stu_a;
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي أ') returning id into per;
  insert into public.guardians (organization_id, person_id)
    values (org, per) returning id into g_a;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, is_primary)
    values (org, stu_a, g_a, 'father', true);
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب ب') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, br_b, 'enrolled') returning id into stu_b;
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب ب٢') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, br_b, 'applicant') returning id into stu_b2;
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي ب') returning id into per;
  insert into public.guardians (organization_id, person_id)
    values (org, per) returning id into g_b;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, is_primary)
    values (org, stu_b, g_b, 'mother', true);
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي يتيم') returning id into per;
  insert into public.guardians (organization_id, person_id)
    values (org, per) returning id into g_orphan;
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي مؤرشف') returning id into per;
  insert into public.guardians (organization_id, person_id, status)
    values (org, per, 'archived') returning id into g_arch;

  -- academic calendar fixtures
  insert into public.academic_years
    (organization_id, name, code, starts_on, ends_on, status, is_current)
    values (org, 'العام الحالي', 'Y1', current_date - 30, current_date + 300,
            'active', true)
    returning id into yr;
  insert into public.academic_terms
    (organization_id, academic_year_id, name, code, starts_on, ends_on, status, sort_order)
    values (org, yr, 'الفصل الأول', 'T1', current_date - 30, current_date + 60,
            'active', 1)
    returning id into term1;
  insert into public.education_stages (organization_id, name, code)
    values (org, 'الابتدائية', 'PRI') returning id into stage;
  insert into public.grade_levels (organization_id, stage_id, name, code)
    values (org, stage, 'الأول', 'G1') returning id into grade;
  insert into public.class_sections
    (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
    values (org, br_b, grade, yr, 'أ', 'A', 40) returning id into section;

  -- ===== BE-G3-08 term guards (overlap, activation, closed year)
  begin
    insert into public.academic_terms
      (organization_id, academic_year_id, name, code, starts_on, ends_on, status)
      values (org, yr, 'متداخل', 'TX', current_date - 10, current_date + 10, 'planned');
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_OVERLAP'); end;
  if not ok then raise exception 'T4101 overlapping term accepted'; end if; passed := passed + 1;

  insert into public.academic_years
    (organization_id, name, code, starts_on, ends_on, status)
    values (org, 'عام قادم', 'Y2', current_date + 301, current_date + 600, 'planned')
    returning id into yr2;
  insert into public.academic_terms
    (organization_id, academic_year_id, name, code, starts_on, ends_on, status)
    values (org, yr2, 'فصل قادم', 'T2', current_date + 301, current_date + 400, 'planned')
    returning id into term2;
  begin
    update public.academic_terms set status = 'active' where id = term2;
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_INACTIVE'); end;
  if not ok then raise exception 'T4102 term activated inside planned year'; end if; passed := passed + 1;

  insert into public.academic_years
    (organization_id, name, code, starts_on, ends_on, status)
    values (org, 'عام مغلق', 'Y0', current_date - 400, current_date - 40, 'closed')
    returning id into yr_closed;
  begin
    insert into public.academic_terms
      (organization_id, academic_year_id, name, code, starts_on, ends_on, status)
      values (org, yr_closed, 'فصل مخطط', 'TP', current_date - 299,
              current_date - 200, 'planned');
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_CLOSED'); end;
  if not ok then raise exception 'T4103 planned term created in closed year'; end if; passed := passed + 1;
  insert into public.academic_terms
    (organization_id, academic_year_id, name, code, starts_on, ends_on, status)
    values (org, yr_closed, 'فصل تاريخي', 'TH', current_date - 400,
            current_date - 300, 'closed');
  passed := passed + 1; -- T4104 historical closed term still recordable

  -- ===== FE-G3-10 enrolled without a section
  insert into public.enrollments
    (organization_id, student_id, academic_year_id, academic_term_id, branch_id, status)
    values (org, stu_b2, yr, term1, br_b, 'accepted') returning id into enroll;
  begin
    update public.enrollments set status = 'enrolled' where id = enroll;
    ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_REQUIRED'); end;
  if not ok then raise exception 'T4105 accepted -> enrolled without section'; end if; passed := passed + 1;
  begin
    insert into public.enrollments
      (organization_id, student_id, academic_year_id, branch_id, status)
      values (org, stu_b, yr, br_b, 'enrolled');
    ok := false;
  exception when others then ok := (sqlerrm = 'SECTION_REQUIRED'); end;
  if not ok then raise exception 'T4106 direct enrolled insert without section'; end if; passed := passed + 1;
  update public.enrollments
     set status = 'enrolled', class_section_id = section where id = enroll;
  passed := passed + 1; -- T4107 enrolled with a section still works

  -- ===== BE-G2-01 attendance into closed/archived term
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'sqla-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.open_attendance_session(org, section, current_date);
  passed := passed + 1; -- T4108 attendance opens in active term
  execute 'reset role';
  update public.academic_terms set status = 'closed' where id = term1;
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'sqla-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.open_attendance_session(org, section, current_date - 1);
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_CLOSED'); end;
  if not ok then raise exception 'T4109 attendance opened into closed term'; end if; passed := passed + 1;
  execute 'reset role';
  update public.academic_terms set status = 'archived' where id = term1;
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'sqla-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.open_attendance_session(org, section, current_date - 2);
    ok := false;
  exception when others then ok := (sqlerrm = 'TERM_CLOSED'); end;
  if not ok then raise exception 'T4110 attendance opened into archived term'; end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  -- ===== V-07 archived term never shadows the active term; frozen dates
  insert into public.academic_terms
    (organization_id, academic_year_id, name, code, starts_on, ends_on, status, sort_order)
    values (org, yr, 'الفصل البديل', 'T3', current_date - 30, current_date + 60,
            'active', 2)
    returning id into term3;
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'sqla-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  sess := public.open_attendance_session(org, section, current_date - 3);
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into n from public.attendance_sessions
   where id = sess and academic_term_id = term3;
  if n <> 1 then raise exception 'T4151 archived term shadowed the active term'; end if; passed := passed + 1;
  begin
    update public.academic_years set ends_on = ends_on + 1 where id = yr_closed;
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_YEAR_DATES_FROZEN'); end;
  if not ok then raise exception 'T4152 closed year dates rewritten'; end if; passed := passed + 1;
  begin
    update public.academic_terms set ends_on = ends_on + 1 where id = term1;
    ok := false;
  exception when others then ok := (sqlerrm = 'ACADEMIC_TERM_DATES_FROZEN'); end;
  if not ok then raise exception 'T4153 archived term dates rewritten'; end if; passed := passed + 1;

  -- ===== BE-G3-08 transitions + atomic current switch/archive
  begin
    update public.academic_terms set status = 'active' where id = term1;
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ACADEMIC_TERM_TRANSITION'); end;
  if not ok then raise exception 'T4111 archived term revived'; end if; passed := passed + 1;

  update public.academic_years set status = 'active', is_current = true where id = yr2;
  select count(*) into n from public.academic_years
   where organization_id = org and is_current;
  if n <> 1 then raise exception 'T4112 % current years after switch', n; end if; passed := passed + 1;
  select count(*) into n from public.academic_years where id = yr and is_current;
  if n <> 0 then raise exception 'T4113 previous current year not cleared'; end if; passed := passed + 1;

  update public.academic_years set status = 'archived' where id = yr2;
  select count(*) into n from public.academic_years
   where id = yr2 and status = 'archived' and not is_current;
  if n <> 1 then raise exception 'T4114 archiving current year not atomic'; end if; passed := passed + 1;
  begin
    update public.academic_years set status = 'active' where id = yr2;
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ACADEMIC_YEAR_TRANSITION'); end;
  if not ok then raise exception 'T4115 archived year revived'; end if; passed := passed + 1;
  begin
    update public.academic_years set status = 'planned' where id = yr;
    ok := false;
  exception when others then ok := (sqlerrm = 'INVALID_ACADEMIC_YEAR_TRANSITION'); end;
  if not ok then raise exception 'T4116 active year demoted to planned'; end if; passed := passed + 1;
  update public.academic_years set is_current = true where id = yr;
  update public.academic_years set status = 'archived' where id = yr;
  select count(*) into n from public.academic_years
   where id = yr and status = 'archived' and not is_current;
  if n <> 1 then raise exception 'T4117 current year archive left is_current'; end if; passed := passed + 1;

  -- ===== BE-G2-05 guardian link scope/active (branch manager B)
  perform set_config('request.jwt.claims',
    json_build_object('sub', mb, 'email', 'sqla-mgrb@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.student_guardians
      (organization_id, student_id, guardian_id, relationship, can_pickup)
      values (org, stu_b2, g_a, 'father', true);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T4118 branch manager linked cross-branch guardian'; end if; passed := passed + 1;
  begin
    insert into public.student_guardians
      (organization_id, student_id, guardian_id, relationship, can_pickup)
      values (org, stu_b2, g_orphan, 'uncle', true);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T4119 branch manager linked unlinked guardian'; end if; passed := passed + 1;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, can_pickup)
    values (org, stu_b2, g_b, 'mother', true);
  passed := passed + 1; -- T4120 sibling link inside own branch works
  update public.student_guardians set can_pickup = false
   where student_id = stu_b and guardian_id = g_b;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'T4121 own-branch link not updatable'; end if; passed := passed + 1;
  update public.student_guardians set can_pickup = false
   where student_id = stu_a and guardian_id = g_a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'T4122 cross-branch link updated'; end if; passed := passed + 1;
  execute 'reset role';

  -- owner (org-wide): archived guardian still refused, orphan allowed
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'sqla-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.student_guardians
      (organization_id, student_id, guardian_id, relationship, can_pickup)
      values (org, stu_b2, g_arch, 'other', true);
    ok := false;
  exception when others then ok := true; end;
  if not ok then raise exception 'T4123 archived guardian linked by owner'; end if; passed := passed + 1;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, can_pickup)
    values (org, stu_a, g_orphan, 'uncle', false);
  passed := passed + 1; -- T4124 org-wide manager links unlinked guardian
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  -- ===== BE-G2-07/BE-G3-09 plan limits follow period + 30-day grace
  update public.subscriptions
     set status = 'active', period_start = current_date - 400,
         period_end = current_date - 1
   where organization_id = org;
  begin
    insert into public.branches (organization_id, name, code)
      values (org, 'فرع ج', 'C1');
    ok := false;
  exception when others then ok := (sqlerrm = 'SUBSCRIPTION_REQUIRED'); end;
  if not ok then raise exception 'T4125 branch added on expired active subscription'; end if; passed := passed + 1;
  insert into public.persons (organization_id, full_name)
    values (org, 'عضو جديد') returning id into per;
  begin
    insert into public.organization_memberships
      (organization_id, person_id, invite_email, status)
      values (org, per, 'sqla-new@test.madrasti', 'invited');
    ok := false;
  exception when others then ok := (sqlerrm = 'SUBSCRIPTION_REQUIRED'); end;
  if not ok then raise exception 'T4126 member added on expired active subscription'; end if; passed := passed + 1;

  update public.subscriptions
     set status = 'past_due', period_start = current_date - 400,
         period_end = current_date - 30
   where organization_id = org;
  insert into public.branches (organization_id, name, code)
    values (org, 'فرع ج', 'C1');
  passed := passed + 1; -- T4127 past_due day-30 grace still allows branches

  update public.subscriptions set period_start = current_date - 400,
         period_end = current_date - 31
   where organization_id = org;
  begin
    insert into public.branches (organization_id, name, code)
      values (org, 'فرع د', 'D1');
    ok := false;
  exception when others then ok := (sqlerrm = 'SUBSCRIPTION_REQUIRED'); end;
  if not ok then raise exception 'T4128 branch added after grace expired'; end if; passed := passed + 1;

  update public.subscriptions
     set status = 'active', period_start = current_date - 400,
         period_end = current_date
   where organization_id = org;
  insert into public.branches (organization_id, name, code)
    values (org, 'فرع د', 'D1');
  passed := passed + 1; -- T4129 active through period_end day allows branches

  -- ===== FE-G2-02 expiring_subscriptions excludes already-expired
  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'sqla-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  rep := public.platform_dashboard_stats();
  if (rep ->> 'expiring_subscriptions')::integer <> 1 then
    raise exception 'T4130 subscription ending today not counted expiring (%)',
      rep ->> 'expiring_subscriptions';
  end if; passed := passed + 1;
  execute 'reset role';
  update public.subscriptions set period_start = current_date - 400,
         period_end = current_date - 1
   where organization_id = org;
  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'sqla-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  rep := public.platform_dashboard_stats();
  if (rep ->> 'expiring_subscriptions')::integer <> 0 then
    raise exception 'T4131 expired subscription counted as expiring (%)',
      rep ->> 'expiring_subscriptions';
  end if; passed := passed + 1;
  execute 'reset role';
  update public.subscriptions set period_start = current_date - 400,
         period_end = current_date + 31
   where organization_id = org;
  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'sqla-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  rep := public.platform_dashboard_stats();
  if (rep ->> 'expiring_subscriptions')::integer <> 0 then
    raise exception 'T4132 subscription beyond 30 days counted expiring (%)',
      rep ->> 'expiring_subscriptions';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  -- ===== BE-G2-09 sanitize_metadata expanded
  meta := public.sanitize_metadata(jsonb_build_object(
    'api_key', 'x', 'authorization', 'Bearer x', 'cookie', 'x',
    'session_id', 'x', 'address', 'x', 'full_name', 'x', 'dob', '2015-01-01',
    'passport_no', 'x', 'salary', 5000, 'e-mail', 'a@b.c', 'tel', '0912',
    'mobile', '0912', 'whatsapp', '0912', 'الهاتف', '0912',
    'status', 'active'));
  if meta <> '{"status": "active"}'::jsonb then
    raise exception 'T4133 denylisted keys survived: %', meta;
  end if; passed := passed + 1;

  meta := public.sanitize_metadata(jsonb_build_object(
    'note', 'call 0912 345 678 now'));
  if meta ? 'note' then
    raise exception 'T4134 embedded phone survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object(
    'note', '٠٩١٢٣٤٥٦٧٨'));
  if meta ? 'note' then
    raise exception 'T4135 Arabic-Indic phone survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata('{"note": 912345678, "count": 42}'::jsonb);
  if meta <> '{}'::jsonb then
    raise exception 'T4136 numeric phone or unlisted count survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object(
    'note', 'Ahmed Ali Khartoum Sudan'));
  if meta ? 'note' then
    raise exception 'T4137 free-text name/address survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object(
    'note', 'born 2015-05-01'));
  if meta ? 'note' then
    raise exception 'T4138 embedded date of birth survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object(
    'nested', jsonb_build_array(jsonb_build_object('x', 'a@b.com'))));
  if meta ? 'nested' then
    raise exception 'T4139 nested embedded email survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object(
    'name', 'مدارس النيل الأزرق الكبرى', 'period_end', '2027-01-01',
    'code', '2026-2027', 'status', 'active'));
  if meta ->> 'name' <> 'مدارس النيل الأزرق الكبرى'
     or meta ->> 'period_end' <> '2027-01-01'
     or meta ->> 'code' <> '2026-2027' then
    raise exception 'T4140 operational metadata over-redacted: %', meta;
  end if; passed := passed + 1;

  -- ===== V-02 allowlist: the four gate bypasses, split PII, legit shape
  meta := public.sanitize_metadata('{"note":["0912","345678"]}'::jsonb);
  if meta <> '{}'::jsonb then
    raise exception 'T4141 phone split over array items survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata('{"code":"0912345678"}'::jsonb);
  if meta ->> 'code' <> '[redacted]' then
    raise exception 'T4142 phone under exempt code key survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('name_ar', 'Ahmed 0912x345x678'));
  if meta <> '{}'::jsonb then
    raise exception 'T4143 name_ar separator-split phone survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object('الاسم', 'Ahmed Omar'));
  if meta <> '{}'::jsonb then
    raise exception 'T4144 Arabic name key survived the allowlist: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('name', 'Ahmed 0912x345x678'));
  if meta ->> 'name' <> '[redacted]' then
    raise exception 'T4145 entity name separator-split phone survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('name', '0912', 'code', '345678'));
  if meta ->> 'name' <> '[redacted]' or meta ->> 'code' <> '[redacted]' then
    raise exception 'T4146 phone split across keys survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('changed', jsonb_build_array('a0912', 'b345678')));
  if meta ->> 'changed' <> '[redacted]' then
    raise exception 'T4147 phone split over changed items survived: %', meta;
  end if; passed := passed + 1;
  if public.sanitize_metadata('["0912","345678"]'::jsonb) <> '{}'::jsonb
     or public.sanitize_metadata('"0912345678"'::jsonb) <> '{}'::jsonb
     or public.sanitize_metadata('912345678'::jsonb) <> '{}'::jsonb then
    raise exception 'T4148 non-object metadata root survived';
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(jsonb_build_object(
    'changed', jsonb_build_array('status', 'name'),
    'status_from', 'planned', 'name', 'مدرسة النيل', 'code', 'BR01',
    'key', 'owner', 'status', 'active',
    'permission_key', 'students.manage',
    'role_id', '11111111-1111-4111-8111-111111111111',
    'membership_id', '22222222-2222-4222-8222-222222222222',
    'scope_type', 'organization',
    'branch_id', '33333333-3333-4333-8333-333333333333',
    'plan_id', '44444444-4444-4444-8444-444444444444',
    'effect', 'grant', 'period_end', '2027-01-01'));
  if meta -> 'changed' <> '["status", "name"]'::jsonb
     or meta ->> 'status_from' <> 'planned'
     or meta ->> 'name' <> 'مدرسة النيل'
     or meta ->> 'code' <> 'BR01' or meta ->> 'key' <> 'owner'
     or meta ->> 'permission_key' <> 'students.manage'
     or meta ->> 'role_id' <> '11111111-1111-4111-8111-111111111111'
     or meta ->> 'scope_type' <> 'organization'
     or meta ->> 'effect' <> 'grant'
     or meta ->> 'period_end' <> '2027-01-01' then
    raise exception 'T4149 legitimate audit metadata over-redacted: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    '{"status":{"x":"0912"},"code":912345678,"0912345678":"x"}'::jsonb);
  if meta ->> 'status' <> '[redacted]' or meta ->> 'code' <> '[redacted]'
     or meta ? '0912345678' then
    raise exception 'T4150 nested/numeric/key-name PII survived: %', meta;
  end if; passed := passed + 1;

  meta := public.sanitize_metadata(
    jsonb_build_object('name', '0912', 'code', '34567'));
  if meta ->> 'name' <> '[redacted]' or meta ->> 'code' <> '[redacted]' then
    raise exception 'T4154 9-digit subscriber split across keys survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('name', '０９１２３４５６７８'));
  if meta ->> 'name' <> '[redacted]' then
    raise exception 'T4155 fullwidth-digit phone in name survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('name', 'ahmed＠example.com'));
  if meta ->> 'name' <> '[redacted]' then
    raise exception 'T4156 fullwidth-at email in name survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('period_end', '2027-02-31'));
  if meta ->> 'period_end' <> '[redacted]' then
    raise exception 'T4157 impossible period_end date survived: %', meta;
  end if; passed := passed + 1;
  meta := public.sanitize_metadata(
    jsonb_build_object('period_end', '2028-02-29'));
  if meta ->> 'period_end' <> '2028-02-29' then
    raise exception 'T4158 leap-day period_end over-redacted: %', meta;
  end if; passed := passed + 1;

  -- g31-01-a (20261224130000): Thai/Myanmar/mathematical-bold digit
  -- scripts are counted like the original five; a 9-digit phone in
  -- any of them is redacted from "name", a split across keys still
  -- reaches the ceiling through the second translate, and a plain
  -- entity name still passes.
  meta := public.sanitize_metadata(
    jsonb_build_object('name', '๐๙๑๒', 'code', '34567'));
  if public.sanitize_metadata(jsonb_build_object('name', '๐๙๑๒๓๔๕๖๗')) ->> 'name' <> '[redacted]'
     or public.sanitize_metadata(jsonb_build_object('name', '၀၉၁၂၃၄၅၆၇')) ->> 'name' <> '[redacted]'
     or public.sanitize_metadata(jsonb_build_object('name', '𝟎𝟗𝟏𝟐𝟑𝟒𝟓𝟔𝟕')) ->> 'name' <> '[redacted]'
     or meta ->> 'name' <> '[redacted]' or meta ->> 'code' <> '[redacted]'
     or public.sanitize_metadata(
          jsonb_build_object('name', 'مدرسة النيل')) ->> 'name' <> 'مدرسة النيل' then
    raise exception 'T4159 Thai/Myanmar/math-bold phone survived or legit name over-redacted: %', meta;
  end if; passed := passed + 1;

  raise exception 'TESTS_PASSED % (all changes rolled back)', passed;
end $$;
