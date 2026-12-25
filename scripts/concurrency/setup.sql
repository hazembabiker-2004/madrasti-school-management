-- Two-session concurrency harness fixture (SUPA-G5-03).
-- Runs once on the throwaway ci-db Postgres after the SQL suites:
-- builds one organization whose owner can exercise the three raced
-- paths, seeds 29 announcements (one below the 30/hour cap), and
-- records every id the sessions need in madrasti_concurrency.fixture.
-- Not idempotent by design: a second run on the same database fails
-- closed on the fixed user ids / organization slug instead of racing
-- against leftover state.
create schema if not exists madrasti_concurrency;
-- Conditional drop without the NOTICE a bare DROP IF EXISTS emits on a
-- fresh database (the gate is zero WARNING/NOTICE).
do $$
begin
  if to_regclass('madrasti_concurrency.fixture') is not null then
    drop table madrasti_concurrency.fixture;
  end if;
end $$;
create table madrasti_concurrency.fixture (
  key text primary key,
  value uuid not null
);
grant usage on schema madrasti_concurrency to authenticated;
grant select on madrasti_concurrency.fixture to authenticated;

do $$
declare
  admin_id uuid := '11111111-1111-4111-8111-111111111111';
  owner_id uuid := '22222222-2222-4222-8222-222222222222';
  plan_growth uuid;
  org uuid;
  branch uuid;
  year uuid;
  term uuid;
  stage uuid;
  grade uuid;
  section uuid;
  student uuid;
  enrollment uuid;
  invoice uuid;
  membership uuid;
begin
  insert into public.user_accounts (id, email) values
    (admin_id, 'concurrency-admin@test.madrasti'),
    (owner_id, 'concurrency-owner@test.madrasti');
  insert into auth.users (id, email, email_confirmed_at) values
    (admin_id, 'concurrency-admin@test.madrasti', now()),
    (owner_id, 'concurrency-owner@test.madrasti', now())
  on conflict (id) do update
    set email = excluded.email, email_confirmed_at = excluded.email_confirmed_at;
  insert into public.user_roles (user_id, role_id, scope_type)
  values (admin_id, '00000000-0000-4000-a000-000000000001', 'platform');
  select id into plan_growth from public.subscription_plans where code = 'growth';

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', admin_id, 'email', 'concurrency-admin@test.madrasti')::text,
    true
  );
  execute 'set local role authenticated';
  org := public.create_organization(
    'مدرسة التزامن', 'Concurrency School', 'concurrency-test', 'SD', 'SDG', 'ar',
    'Africa/Khartoum', 'مالك التزامن', 'concurrency-owner@test.madrasti', plan_growth, 12
  );
  execute 'reset role';

  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_id, 'email', 'concurrency-owner@test.madrasti')::text,
    true
  );
  execute 'set local role authenticated';
  perform public.respond_to_invitation(
    (e->>'membership_id')::uuid, true)
    from jsonb_array_elements(public.list_my_invitations()) e
   where e->>'state' = 'pending';
  insert into public.branches (organization_id, name, code)
  values (org, 'الفرع الرئيسي', '01') returning id into branch;
  insert into public.academic_years
    (organization_id, name, code, starts_on, ends_on, status, is_current)
  values (org, 'عام التزامن', 'CONC', current_date - 30, current_date + 300, 'active', true)
  returning id into year;
  insert into public.academic_terms
    (organization_id, academic_year_id, name, code, starts_on, ends_on, status, sort_order)
  values (org, year, 'فصل التزامن', 'T1', current_date - 30, current_date + 120, 'active', 1)
  returning id into term;
  insert into public.education_stages (organization_id, name, code, sort_order)
  values (org, 'الابتدائية', 'PRIMARY', 1) returning id into stage;
  insert into public.grade_levels (organization_id, stage_id, name, code, sort_order)
  values (org, stage, 'الصف الأول', 'G1', 1) returning id into grade;
  insert into public.class_sections
    (organization_id, branch_id, grade_level_id, academic_year_id, name, code, capacity)
  values (org, branch, grade, year, 'أ', 'A', 40) returning id into section;
  student := public.create_student(org, branch, 'طالب التزامن', null, 'male', '2019-01-01');
  insert into public.enrollments
    (organization_id, student_id, academic_year_id, academic_term_id, class_section_id,
     branch_id, status)
  values (org, student, year, term, section, branch, 'accepted')
  returning id into enrollment;
  update public.enrollments set status = 'enrolled' where id = enrollment;
  invoice := public.create_student_invoice(
    org, student, year, term,
    jsonb_build_array(
      jsonb_build_object('description', 'رسوم التزامن', 'quantity', 1, 'unit_amount', 1000)
    ),
    1, current_date, 1, true, null
  );
  membership := public.current_membership(org);
  execute 'reset role';

  if membership is null then
    raise exception 'CONCURRENCY_SETUP_FAILED owner membership missing';
  end if;

  -- 29 announcements in the last hour: session A takes the 30th slot,
  -- session B must be refused by the cap after A commits.
  insert into public.notifications
    (organization_id, audience, kind, title_ar, title_en, created_by)
  select org, 'organization', 'announcement', 'إعلان سابق', 'Earlier announcement', membership
    from generate_series(1, 29);

  insert into madrasti_concurrency.fixture (key, value) values
    ('org', org),
    ('branch', branch),
    ('section', section),
    ('invoice', invoice),
    ('membership', membership),
    ('idempotency_key', '33333333-3333-4333-8333-333333333333');
end $$;

select 'CONCURRENCY_SETUP_OK';
