-- Madrasti · family portal links (20261226200000) isolation suite.
-- One-time hashed invitations, durable school authority, self/child
-- scope for attendance/results/timetable/fees/notifications, RLS and
-- audit. Same harness as pentest5_sql.sql: impersonates signed-in
-- users, rolls back by raising TESTS_PASSED. Labels T4160+.
do $$
declare
  pa uuid := gen_random_uuid(); ow uuid := gen_random_uuid();
  bm uuid := gen_random_uuid(); tmp uuid := gen_random_uuid();
  gacc uuid := gen_random_uuid(); g2acc uuid := gen_random_uuid();
  sacc uuid := gen_random_uuid(); xacc uuid := gen_random_uuid();
  racc uuid := gen_random_uuid(); susp uuid := gen_random_uuid();
  unc uuid := gen_random_uuid(); fresh uuid := gen_random_uuid();
  reg uuid := gen_random_uuid();
  org uuid; org2 uuid; plan_ent uuid; bra uuid; brb uuid;
  per uuid; mem_bm uuid; mem_tmp uuid; role_bm uuid;
  year_id uuid; term_id uuid; grade_id uuid; sec_a uuid; sec_b uuid;
  subject_id uuid; today date;
  child1 uuid; child2 uuid; other_stu uuid; b_stu uuid; c_stu uuid;
  d_stu uuid; arch_stu uuid; org2_stu uuid;
  guard1 uuid; guard2 uuid; guard3 uuid;
  inv jsonb; inv2 jsonb; res jsonb; page jsonb; lst jsonb;
  code1 text; code2 text; glink uuid; n integer; ok boolean;
  passed integer := 0; i integer; txt text;
begin
  insert into public.user_accounts (id, email, status) values
    (pa, 'fp-platform@test.madrasti', 'active'),
    (ow, 'fp-owner@test.madrasti', 'active'),
    (bm, 'fp-branch@test.madrasti', 'active'),
    (tmp, 'fp-temp@test.madrasti', 'active'),
    (gacc, 'fp-guardian@test.madrasti', 'active'),
    (g2acc, 'fp-guardian2@test.madrasti', 'active'),
    (sacc, 'fp-student@test.madrasti', 'active'),
    (xacc, 'fp-stranger@test.madrasti', 'active'),
    (racc, 'fp-rate@test.madrasti', 'active'),
    (susp, 'fp-suspended@test.madrasti', 'suspended'),
    (unc, 'fp-unconfirmed@test.madrasti', 'active'),
    (fresh, 'fp-fresh@test.madrasti', 'active'),
    (reg, 'fp-registrar@test.madrasti', 'active');
  insert into auth.users (id, email, email_confirmed_at) values
    (pa, 'fp-platform@test.madrasti', now()),
    (ow, 'fp-owner@test.madrasti', now()),
    (bm, 'fp-branch@test.madrasti', now()),
    (tmp, 'fp-temp@test.madrasti', now()),
    (gacc, 'fp-guardian@test.madrasti', now()),
    (g2acc, 'fp-guardian2@test.madrasti', now()),
    (sacc, 'fp-student@test.madrasti', now()),
    (xacc, 'fp-stranger@test.madrasti', now()),
    (racc, 'fp-rate@test.madrasti', now()),
    (susp, 'fp-suspended@test.madrasti', now()),
    (unc, 'fp-unconfirmed@test.madrasti', null),
    (fresh, 'fp-fresh@test.madrasti', now()),
    (reg, 'fp-registrar@test.madrasti', now())
  on conflict (id) do update set email = excluded.email,
    email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type) values
    (pa, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_ent from public.subscription_plans where code = 'enterprise';

  perform set_config('request.jwt.claims',
    json_build_object('sub', pa, 'email', 'fp-platform@test.madrasti')::text, true);
  execute 'set local role authenticated';
  org := public.create_organization('مدرسة الأسرة', 'Family School', 'fp-school',
    'SD', 'SDG', 'ar', 'Africa/Khartoum', 'مالك الأسرة', 'fp-owner@test.madrasti',
    plan_ent, 12);
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.respond_to_invitation((e->>'membership_id')::uuid, true)
    from jsonb_array_elements(public.list_my_invitations()) e
   where e->>'state' = 'pending';
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  today := (now() at time zone 'Africa/Khartoum')::date;
  insert into public.branches (organization_id, name, code)
    values (org, 'فرع أ', 'A1') returning id into bra;
  insert into public.branches (organization_id, name, code)
    values (org, 'فرع ب', 'B1') returning id into brb;
  insert into public.academic_years
    (organization_id, name, code, starts_on, ends_on, status, is_current)
    values (org, 'العام الحالي', 'Y1', today - 180, today + 180, 'active', true)
    returning id into year_id;
  insert into public.academic_terms
    (organization_id, academic_year_id, name, code, starts_on, ends_on, status)
    values (org, year_id, 'الفصل الحالي', 'T1', today - 90, today + 90, 'active')
    returning id into term_id;
  insert into public.grade_levels (organization_id, name, code)
    values (org, 'الصف الأول', 'G1') returning id into grade_id;
  insert into public.class_sections
    (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
    values (org, bra, grade_id, year_id, 'أولى أ', '1A') returning id into sec_a;
  insert into public.class_sections
    (organization_id, branch_id, grade_level_id, academic_year_id, name, code)
    values (org, brb, grade_id, year_id, 'أولى ب', '1B') returning id into sec_b;
  insert into public.subjects (organization_id, grade_level_id, name, code)
    values (org, grade_id, 'الرياضيات', 'MATH') returning id into subject_id;

  -- Branch manager (durable, branch A only) and temporary manager.
  insert into public.persons (organization_id, full_name)
    values (org, 'مدير فرع أ') returning id into per;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per, bm, 'fp-branch@test.madrasti', 'active')
    returning id into mem_bm;
  insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org, 'organization', 'fp_bm', 'مدير فرع', 'Branch mgr')
    returning id into role_bm;
  insert into public.role_permissions (role_id, permission_key, organization_id)
  select role_bm, k, org from unnest(array[
    'students.manage','attendance.view','grades.view',
    'timetable.view','finance.view']) k;
  insert into public.user_roles
    (organization_id, membership_id, role_id, scope_type, branch_id)
    values (org, mem_bm, role_bm, 'branch', bra);
  insert into public.persons (organization_id, full_name)
    values (org, 'مدير مؤقت') returning id into per;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per, tmp, 'fp-temp@test.madrasti', 'active')
    returning id into mem_tmp;
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, expires_at)
    values (org, mem_tmp, 'students.manage', 'grant', now() + interval '1 hour');
  -- Registrar: durable students.manage in branch A, but no view
  -- authority over the data modules the family page exposes.
  insert into public.persons (organization_id, full_name)
    values (org, 'مسؤول تسجيل') returning id into per;
  insert into public.organization_memberships
    (organization_id, person_id, user_id, invite_email, status)
    values (org, per, reg, 'fp-registrar@test.madrasti', 'active')
    returning id into mem_tmp;
  insert into public.roles (organization_id, scope, key, name_ar, name_en)
    values (org, 'organization', 'fp_reg', 'مسؤول تسجيل', 'Registrar')
    returning id into role_bm;
  insert into public.role_permissions (role_id, permission_key, organization_id)
    values (role_bm, 'students.manage', org);
  insert into public.user_roles
    (organization_id, membership_id, role_id, scope_type, branch_id)
    values (org, mem_tmp, role_bm, 'branch', bra);

  -- Students and guardians. child1/child2 belong to guard1 (branch A);
  -- other_stu to guard2; b_stu is in branch B; guard3 spans A+B.
  insert into public.persons (organization_id, full_name)
    values (org, 'طفل أول') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, bra, 'enrolled') returning id into child1;
  insert into public.persons (organization_id, full_name)
    values (org, 'طفل ثان') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, bra, 'enrolled') returning id into child2;
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب آخر سري') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, bra, 'enrolled') returning id into other_stu;
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب الفرع ب سري') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, brb, 'enrolled') returning id into b_stu;
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب ج') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, bra, 'enrolled') returning id into c_stu;
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب د') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, bra, 'enrolled') returning id into d_stu;
  insert into public.persons (organization_id, full_name)
    values (org, 'طالب مؤرشف') returning id into per;
  insert into public.students (organization_id, person_id, branch_id, status)
    values (org, per, bra, 'archived') returning id into arch_stu;
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي أول') returning id into per;
  insert into public.guardians (organization_id, person_id)
    values (org, per) returning id into guard1;
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي آخر') returning id into per;
  insert into public.guardians (organization_id, person_id)
    values (org, per) returning id into guard2;
  insert into public.persons (organization_id, full_name)
    values (org, 'ولي عابر للفروع') returning id into per;
  insert into public.guardians (organization_id, person_id)
    values (org, per) returning id into guard3;
  insert into public.student_guardians
    (organization_id, student_id, guardian_id, relationship, is_primary) values
    (org, child1, guard1, 'father', true),
    (org, child2, guard1, 'father', true),
    (org, other_stu, guard2, 'mother', true),
    (org, child1, guard3, 'uncle', false),
    (org, b_stu, guard3, 'uncle', true);
  insert into public.enrollments
    (organization_id, student_id, academic_year_id, academic_term_id,
     class_section_id, branch_id, status) values
    (org, child1, year_id, term_id, sec_a, bra, 'enrolled'),
    (org, child2, year_id, term_id, sec_a, bra, 'enrolled'),
    (org, other_stu, year_id, term_id, sec_a, bra, 'enrolled'),
    (org, b_stu, year_id, term_id, sec_b, brb, 'enrolled');

  -- Second organization with its own student (cross-tenant probes).
  insert into public.organizations (name, slug, status)
    values ('مدرسة ثانية', 'fp-school-2', 'active') returning id into org2;
  insert into public.subscriptions
    (organization_id, plan_id, status, period_start, period_end)
    values (org2, plan_ent, 'active', today - 30, today + 335);
  insert into public.branches (organization_id, name, code)
    values (org2, 'فرع وحيد', 'A1') returning id into per;
  insert into public.persons (organization_id, full_name)
    values (org2, 'طالب مدرسة ثانية') returning id into txt;
  -- per holds the org2 branch id, txt the person id (uuids in text var
  -- would not cast back cleanly, so re-select both).
  select id into per from public.branches where organization_id = org2;
  insert into public.students (organization_id, person_id, branch_id, status)
    select org2, p.id, per, 'enrolled' from public.persons p
     where p.organization_id = org2
    returning id into org2_stu;

  -- Timetable, attendance today, results, fees for child1 (+ secrets
  -- belonging to other students / unpublished / draft rows).
  insert into public.timetable_entries
    (organization_id, branch_id, class_section_id, subject_id,
     academic_year_id, academic_term_id, day_of_week, period, starts_at, ends_at)
    values (org, bra, sec_a, subject_id, year_id, term_id,
            extract(dow from today)::integer, 1, '08:00', '08:45');
  insert into public.attendance_sessions
    (organization_id, branch_id, class_section_id, academic_year_id,
     academic_term_id, session_date, status, closed_at)
    values (org, bra, sec_a, year_id, term_id, today, 'closed', now())
    returning id into per;
  insert into public.attendance_records
    (organization_id, session_id, student_id, status) values
    (org, per, child1, 'present'),
    (org, per, other_stu, 'absent');
  insert into public.grade_assessments
    (organization_id, branch_id, class_section_id, subject_id,
     academic_year_id, academic_term_id, title, max_score,
     assessment_date, status, closed_at, approved_at, published_at)
    values (org, bra, sec_a, subject_id, year_id, term_id,
            'اختبار منشور', 20, today - 1, 'published', now(), now(), now())
    returning id into per;
  insert into public.grade_scores
    (organization_id, assessment_id, student_id, status, score) values
    (org, per, child1, 'scored', 18),
    (org, per, other_stu, 'scored', 20);
  -- Published-assessment id kept in a notification below via dedupe.
  insert into public.notifications
    (organization_id, branch_id, audience, required_permission, kind,
     title_ar, title_en, entity_type, entity_id, expires_at)
    values (org, bra, 'branch', 'grades.view', 'grades_published',
            'نشرت النتائج', 'Results published',
            'grade_assessment', per, now() + interval '30 days');
  insert into public.grade_assessments
    (organization_id, branch_id, class_section_id, subject_id,
     academic_year_id, academic_term_id, title, max_score,
     assessment_date, status, closed_at, approved_at)
    values (org, bra, sec_a, subject_id, year_id, term_id,
            'غير منشور سري', 20, today - 1, 'approved', now(), now())
    returning id into per;
  insert into public.grade_scores
    (organization_id, assessment_id, student_id, status, score)
    values (org, per, child1, 'scored', 7);
  insert into public.student_invoices
    (organization_id, branch_id, student_id, academic_year_id,
     invoice_number, status, currency_code, subtotal, total,
     paid_total, balance, issued_on, due_date)
    values (org, bra, child1, year_id, 'INV-CHILD1', 'partially_paid',
            'SDG', 1000, 1000, 400, 600, today - 5, today + 10)
    returning id into per;
  insert into public.invoice_installments
    (organization_id, invoice_id, seq, due_date, amount, paid_amount, status)
    values (org, per, 1, today + 10, 600, 0, 'pending');
  insert into public.student_payments
    (organization_id, branch_id, student_id, invoice_id, receipt_number,
     amount, method, received_on, status)
    values (org, bra, child1, per, 'RCP-CHILD1', 400, 'cash', today - 2, 'completed');
  insert into public.notifications
    (organization_id, branch_id, audience, required_permission, kind,
     title_ar, title_en, entity_type, entity_id, expires_at)
    values (org, bra, 'branch', 'finance.view', 'invoice_issued',
            'فاتورة طفلك', 'Your child invoice',
            'student_invoice', per, now() + interval '30 days');
  insert into public.student_invoices
    (organization_id, branch_id, student_id, academic_year_id,
     invoice_number, status, currency_code, subtotal, total, balance)
    values (org, bra, child1, year_id, 'INV-DRAFT-SECRET', 'draft',
            'SDG', 500, 500, 500);
  insert into public.student_invoices
    (organization_id, branch_id, student_id, academic_year_id,
     invoice_number, status, currency_code, subtotal, total, balance,
     issued_on, due_date)
    values (org, bra, other_stu, year_id, 'INV-OTHER-SECRET', 'issued',
            'SDG', 900, 900, 900, today - 3, today + 7)
    returning id into per;
  insert into public.notifications
    (organization_id, branch_id, audience, required_permission, kind,
     title_ar, title_en, entity_type, entity_id, expires_at)
    values (org, bra, 'branch', 'finance.view', 'invoice_issued',
            'فاتورة سرية أخرى', 'Other secret invoice',
            'student_invoice', per, now() + interval '30 days');
  insert into public.notifications
    (organization_id, branch_id, audience, kind, title_ar, title_en, expires_at)
    values (org, brb, 'branch', 'announcement',
            'إعلان الفرع ب سري', 'Branch B secret', now() + interval '30 days');
  insert into public.notifications
    (organization_id, branch_id, audience, required_permission, kind,
     title_ar, title_en, expires_at)
    values (org, bra, 'branch', 'attendance.view', 'attendance_absence',
            'غياب مجمع سري', 'Aggregate absence secret', now() + interval '30 days');

  -- ===== Invitation creation authority
  perform set_config('request.jwt.claims',
    json_build_object('sub', bm, 'email', 'fp-branch@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv := public.create_portal_link_invitation(org, 'guardian', null, guard1, 72);
  code1 := inv->>'code';
  if code1 !~ '^[0-9A-F]{4}(-[0-9A-F]{4}){3}$' then
    raise exception 'T4160 branch manager guardian invitation code shape';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into n from public.portal_link_invitations i
   where i.id = (inv->>'invitation_id')::uuid
     and i.token_hash = encode(sha256(convert_to(
           replace(code1, '-', ''), 'UTF8')), 'hex')
     and i.token_hash <> replace(code1, '-', '');
  if n <> 1 then raise exception 'T4161 only the code hash is stored'; end if;
  passed := passed + 1;

  perform set_config('request.jwt.claims',
    json_build_object('sub', tmp, 'email', 'fp-temp@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_portal_link_invitation(org, 'student', child1, null, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_TARGET_NOT_FOUND'); end;
  if not ok then raise exception 'T4162 temporary authority minted a portal invitation'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', bm, 'email', 'fp-branch@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_portal_link_invitation(org, 'student', b_stu, null, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_TARGET_NOT_FOUND'); end;
  if not ok then raise exception 'T4163 branch A manager invited branch B student'; end if;
  passed := passed + 1;
  begin
    perform public.create_portal_link_invitation(org, 'guardian', null, guard3, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_TARGET_NOT_FOUND'); end;
  if not ok then raise exception 'T4164 one-branch manager invited cross-branch guardian'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- ===== Redeem: wrong code, right code, replay, already linked
  perform set_config('request.jwt.claims',
    json_build_object('sub', xacc, 'email', 'fp-stranger@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation('0000-0000-0000-0000');
  if (res->>'ok')::boolean or res->>'error' <> 'PORTAL_CODE_INVALID' then
    raise exception 'T4165 wrong code was not a generic invalid';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', gacc, 'email', 'fp-guardian@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(lower(code1));
  glink := (res->>'link_id')::uuid;
  if not (res->>'ok')::boolean or glink is null then
    raise exception 'T4166 guardian redeem failed';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', xacc, 'email', 'fp-stranger@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(code1);
  if (res->>'ok')::boolean or res->>'error' <> 'PORTAL_CODE_INVALID' then
    raise exception 'T4167 consumed code redeemed twice';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_portal_link_invitation(org, 'guardian', null, guard1, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_ALREADY_LINKED'); end;
  if not ok then raise exception 'T4168 second invitation for linked guardian'; end if;
  passed := passed + 1;
  execute 'reset role';

  -- Announcement sent after linking reaches the guardian.
  insert into public.notifications
    (organization_id, audience, kind, title_ar, title_en, expires_at)
    values (org, 'organization', 'announcement',
            'إعلان المدرسة', 'School announcement', now() + interval '30 days');

  -- ===== Guardian page scope
  perform set_config('request.jwt.claims',
    json_build_object('sub', gacc, 'email', 'fp-guardian@test.madrasti')::text, true);
  execute 'set local role authenticated';
  lst := public.my_portal_links();
  if jsonb_array_length(lst) <> 1 or lst->0->>'status' <> 'active' then
    raise exception 'T4169 guardian my_portal_links';
  end if; passed := passed + 1;
  page := public.my_portal_page(org);
  if jsonb_array_length(page->'students') <> 2
     or page::text like '%طالب آخر سري%'
     or page::text like '%طالب الفرع ب سري%' then
    raise exception 'T4170 guardian page leaked another student';
  end if; passed := passed + 1;
  select count(*) into n
    from jsonb_array_elements(page->'students') s,
         jsonb_array_elements(s->'attendance_today') a
   where s->>'student_id' = child1::text and a->>'status' = 'present';
  if n <> 1 then raise exception 'T4171 child attendance today missing'; end if;
  passed := passed + 1;
  if page::text not like '%اختبار منشور%'
     or page::text like '%غير منشور سري%' then
    raise exception 'T4172 unpublished result leaked or published missing';
  end if; passed := passed + 1;
  select count(*) into n
    from jsonb_array_elements(page->'students') s,
         jsonb_array_elements(s->'timetable') t
   where s->>'student_id' = child1::text and t->>'subject_name' = 'الرياضيات';
  if n <> 1 then raise exception 'T4173 child timetable missing'; end if;
  passed := passed + 1;
  select count(*) into n
    from jsonb_array_elements(page->'students') s
   where s->>'student_id' = child1::text
     and (s->'fees'->>'total_outstanding')::numeric = 600;
  if n <> 1 or page::text like '%INV-DRAFT-SECRET%'
     or page::text like '%INV-OTHER-SECRET%' then
    raise exception 'T4174 fees scope or draft/other invoice leak';
  end if; passed := passed + 1;
  if page::text not like '%إعلان المدرسة%'
     or page::text not like '%فاتورة طفلك%'
     or page::text not like '%نشرت النتائج%' then
    raise exception 'T4175 family notifications missing';
  end if; passed := passed + 1;
  if page::text like '%إعلان الفرع ب سري%'
     or page::text like '%فاتورة سرية أخرى%'
     or page::text like '%غياب مجمع سري%' then
    raise exception 'T4176 staff/other notifications leaked to family';
  end if; passed := passed + 1;
  select count(*) into n from public.portal_account_links;
  if n <> 1 then raise exception 'T4177 guardian direct link read scope'; end if;
  passed := passed + 1;
  begin
    insert into public.portal_account_links
      (organization_id, user_id, link_kind, student_id)
      values (org, gacc, 'student', other_stu);
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T4178 direct link insert was allowed'; end if;
  passed := passed + 1;
  begin
    update public.portal_account_links set status = 'revoked' where id = glink;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T4179 direct link update was allowed'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', xacc, 'email', 'fp-stranger@test.madrasti')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.portal_account_links;
  if n <> 0 then raise exception 'T4180 stranger read portal links'; end if;
  passed := passed + 1;
  page := public.my_portal_page(org);
  if page->'organization' <> 'null'::jsonb
     or jsonb_array_length(page->'students') <> 0 then
    raise exception 'T4181 unlinked account got a family page';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform token_hash from public.portal_link_invitations limit 1;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T4182 manager could read token_hash'; end if;
  passed := passed + 1;
  lst := public.list_portal_account_links(org);
  if lst::text like '%token_hash%' or lst::text like '%' || replace(code1, '-', '') || '%'
     or jsonb_array_length(lst->'links') < 1 then
    raise exception 'T4183 school listing leaked code/hash or missed links';
  end if; passed := passed + 1;
  execute 'reset role';
  execute 'set local role anon';
  begin
    perform count(*) from public.portal_account_links;
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T4184 anon read portal links'; end if;
  passed := passed + 1;
  begin
    perform public.my_portal_page(org);
    ok := false;
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'T4185 anon executed my_portal_page'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  -- ===== Student self link (branch B student sees only themselves)
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv := public.create_portal_link_invitation(org, 'student', b_stu, null, 72);
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', sacc, 'email', 'fp-student@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(inv->>'code');
  if not (res->>'ok')::boolean then
    raise exception 'T4186 student redeem failed';
  end if; passed := passed + 1;
  page := public.my_portal_page(org);
  if jsonb_array_length(page->'students') <> 1
     or page->'students'->0->>'student_id' <> b_stu::text
     or page::text like '%طفل أول%' then
    raise exception 'T4187 student page is not self-only';
  end if; passed := passed + 1;
  execute 'reset role';

  -- Branch A manager listing must not include the branch B link.
  perform set_config('request.jwt.claims',
    json_build_object('sub', bm, 'email', 'fp-branch@test.madrasti')::text, true);
  execute 'set local role authenticated';
  lst := public.list_portal_account_links(org);
  if lst::text like '%' || b_stu::text || '%' then
    raise exception 'T4188 branch manager listing leaked branch B link';
  end if; passed := passed + 1;
  -- Suspend, reactivate, revoke the guardian link.
  res := public.set_portal_account_link_status(glink, 'suspended');
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', gacc, 'email', 'fp-guardian@test.madrasti')::text, true);
  execute 'set local role authenticated';
  page := public.my_portal_page(org);
  if jsonb_array_length(page->'students') <> 0
     or page->'links'->0->>'status' <> 'suspended' then
    raise exception 'T4189 suspended link still shows children';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', bm, 'email', 'fp-branch@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.set_portal_account_link_status(glink, 'active');
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', gacc, 'email', 'fp-guardian@test.madrasti')::text, true);
  execute 'set local role authenticated';
  page := public.my_portal_page(org);
  if jsonb_array_length(page->'students') <> 2 then
    raise exception 'T4190 reactivated link does not show children';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', bm, 'email', 'fp-branch@test.madrasti')::text, true);
  execute 'set local role authenticated';
  perform public.set_portal_account_link_status(glink, 'revoked');
  begin
    perform public.set_portal_account_link_status(glink, 'active');
    ok := false;
  exception when others then
    ok := (sqlerrm = 'PORTAL_LINK_INVALID_TRANSITION'); end;
  if not ok then raise exception 'T4191 revoked link was reactivated'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', gacc, 'email', 'fp-guardian@test.madrasti')::text, true);
  execute 'set local role authenticated';
  page := public.my_portal_page(org);
  lst := public.my_portal_links();
  if page->'organization' <> 'null'::jsonb or jsonb_array_length(lst) <> 0 then
    raise exception 'T4192 revoked link still opens the page';
  end if; passed := passed + 1;
  execute 'reset role';

  -- Relink the same guardian record to a different account.
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv := public.create_portal_link_invitation(org, 'guardian', null, guard1, 72);
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', g2acc, 'email', 'fp-guardian2@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(inv->>'code');
  if not (res->>'ok')::boolean then
    raise exception 'T4193 relink after revoke failed';
  end if; passed := passed + 1;
  page := public.my_portal_page(org2);
  if page->'organization' <> 'null'::jsonb then
    raise exception 'T4194 cross-tenant family page';
  end if; passed := passed + 1;
  page := public.my_portal_page(gen_random_uuid());
  if page->'organization' <> 'null'::jsonb then
    raise exception 'T4195 invented organization oracle';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_portal_link_invitation(org2, 'student', org2_stu, null, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_TARGET_NOT_FOUND'); end;
  if not ok then raise exception 'T4196 cross-tenant invitation created'; end if;
  passed := passed + 1;
  begin
    perform public.create_portal_link_invitation(org, 'student', arch_stu, null, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_TARGET_NOT_FOUND'); end;
  if not ok then raise exception 'T4197 archived student invited'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  -- ===== Expired, revoked and replaced invitations
  insert into public.portal_link_invitations
    (organization_id, link_kind, student_id, token_hash,
     expires_at, created_at)
    values (org, 'student', c_stu,
            encode(sha256(convert_to('0123456789ABCDEF', 'UTF8')), 'hex'),
            now() - interval '1 hour', now() - interval '2 hours');
  perform set_config('request.jwt.claims',
    json_build_object('sub', fresh, 'email', 'fp-fresh@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation('0123-4567-89AB-CDEF');
  if (res->>'ok')::boolean or res->>'error' <> 'PORTAL_CODE_INVALID' then
    raise exception 'T4198 expired code redeemed';
  end if; passed := passed + 1;
  res := public.redeem_portal_link_invitation(c_stu::text);
  if (res->>'ok')::boolean or res->>'error' <> 'PORTAL_CODE_INVALID' then
    raise exception 'T4199 student id alone linked an account';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv := public.create_portal_link_invitation(org, 'student', c_stu, null, 72);
  code1 := inv->>'code';
  inv2 := public.create_portal_link_invitation(org, 'student', c_stu, null, 72);
  code2 := inv2->>'code';
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', fresh, 'email', 'fp-fresh@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(code1);
  if (res->>'ok')::boolean then
    raise exception 'T4200 replaced invitation still redeemed';
  end if; passed := passed + 1;
  res := public.redeem_portal_link_invitation(code2);
  if not (res->>'ok')::boolean then
    raise exception 'T4201 replacement invitation did not redeem';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv := public.create_portal_link_invitation(org, 'student', d_stu, null, 72);
  res := public.revoke_portal_link_invitation((inv->>'invitation_id')::uuid);
  res := public.revoke_portal_link_invitation((inv->>'invitation_id')::uuid);
  if res->>'state' <> 'revoked' then
    raise exception 'T4202 invitation revoke is not idempotent';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', xacc, 'email', 'fp-stranger@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(inv->>'code');
  if (res->>'ok')::boolean then
    raise exception 'T4203 revoked invitation redeemed';
  end if; passed := passed + 1;
  execute 'reset role';

  -- Suspended / unconfirmed accounts cannot redeem; code survives.
  perform set_config('request.jwt.claims',
    json_build_object('sub', ow, 'email', 'fp-owner@test.madrasti')::text, true);
  execute 'set local role authenticated';
  inv := public.create_portal_link_invitation(org, 'student', d_stu, null, 72);
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', susp, 'email', 'fp-suspended@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.redeem_portal_link_invitation(inv->>'code');
    ok := false;
  exception when others then ok := (sqlerrm = 'ACCOUNT_SUSPENDED'); end;
  if not ok then raise exception 'T4204 suspended account redeemed'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', unc, 'email', 'fp-unconfirmed@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.redeem_portal_link_invitation(inv->>'code');
    ok := false;
  exception when others then ok := (sqlerrm = 'EMAIL_NOT_CONFIRMED'); end;
  if not ok then raise exception 'T4205 unconfirmed account redeemed'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims',
    json_build_object('sub', xacc, 'email', 'fp-stranger@test.madrasti')::text, true);
  execute 'set local role authenticated';
  res := public.redeem_portal_link_invitation(inv->>'code');
  if not (res->>'ok')::boolean then
    raise exception 'T4206 code did not survive refused redeems';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  -- ===== Rate limit, feature gate, audit
  perform set_config('request.jwt.claims',
    json_build_object('sub', racc, 'email', 'fp-rate@test.madrasti')::text, true);
  execute 'set local role authenticated';
  for i in 1..10 loop
    res := public.redeem_portal_link_invitation(
      lpad(to_hex(i), 16, '0'));
    if (res->>'ok')::boolean then
      raise exception 'T4207a guessed code redeemed';
    end if;
  end loop;
  res := public.redeem_portal_link_invitation('FFFF-FFFF-FFFF-FFFF');
  if res->>'error' <> 'PORTAL_RATE_LIMITED' then
    raise exception 'T4207 redeem attempts are not capped';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  update public.organization_features set enabled = false
   where organization_id = org and feature_key = 'finance';
  perform set_config('request.jwt.claims',
    json_build_object('sub', g2acc, 'email', 'fp-guardian2@test.madrasti')::text, true);
  execute 'set local role authenticated';
  page := public.my_portal_page(org);
  if (page->'features'->>'finance')::boolean
     or page::text like '%INV-CHILD1%'
     or page::text like '%فاتورة طفلك%' then
    raise exception 'T4208 disabled finance module still shows fees';
  end if; passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);
  update public.organization_features set enabled = true
   where organization_id = org and feature_key = 'finance';

  select count(*) into n from public.audit_logs
   where organization_id = org
     and entity_type in ('portal_link_invitations','portal_account_links');
  if n < 10 then raise exception 'T4209 portal changes are not audited'; end if;
  passed := passed + 1;
  select count(*) into n from public.audit_logs
   where organization_id = org
     and entity_type in ('portal_link_invitations','portal_account_links')
     and (metadata::text like '%' || replace(code2, '-', '') || '%'
          or metadata::text like '%token_hash%');
  if n <> 0 then raise exception 'T4210 code or hash entered the audit trail'; end if;
  passed := passed + 1;

  perform set_config('request.jwt.claims',
    json_build_object('sub', reg, 'email', 'fp-registrar@test.madrasti')::text, true);
  execute 'set local role authenticated';
  begin
    perform public.create_portal_link_invitation(org, 'student', child1, null, 72);
    ok := false;
  exception when others then ok := (sqlerrm = 'PORTAL_TARGET_NOT_FOUND'); end;
  if not ok then raise exception 'T4211 students.manage alone minted a family invitation'; end if;
  passed := passed + 1;
  execute 'reset role';
  perform set_config('request.jwt.claims', '{}', true);

  raise exception 'TESTS_PASSED %', passed;
end $$;
