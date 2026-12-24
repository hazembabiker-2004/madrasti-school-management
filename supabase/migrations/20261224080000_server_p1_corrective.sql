-- =====================================================================
-- MADRASTI · server P1 corrective (2026-12-24, after PR #72 / main
-- 731b928). Closes the server-side P1 items re-proved still open in
-- integration-final against febe-100 BE-G2/G3/G4/G5 FINAL reports and
-- the wave-p1 remaining list. Local/isolated only until Tech Lead
-- review; live Supabase stays NO-GO.
--
-- 1. VALIDATE the four constraints phase06 left NOT VALID (the two
--    subscription caps were already validated in 043000).
-- 2. Feature-flag oracle: the six *_feature_enabled(uuid) helpers were
--    executable by any authenticated caller for any organization id,
--    revealing another tenant's module switches. They now answer only
--    for a caller with a relationship to the organization (active
--    member, live support grant, platform viewer) or a non-user
--    internal caller (service_role / migration / trigger, auth.uid()
--    is null). RLS policies and RPCs keep working: they evaluate for
--    members/support exactly as before.
-- 3. Arabic-normalized global_search (BE-G4 P0-16): «ابراهيم» finds
--    «إبراهيم», «مدرسه» finds «مدرسة». The folding mirrors the web
--    client's normalizeSearchText (src/lib/notifications.ts) exactly:
--    lower, strip harakat/tatweel, إأآٱ→ا, ة→ه, ى→ي, ؤ→و, ئ→ي,
--    Arabic-Indic and Eastern digits→ASCII, collapse whitespace.
--    Query length is capped (BE-G4 search P1).
-- 4. advanced_report aggregates by entity id, not display name
--    (BE-G4 reports P1): two sections/branches/subjects sharing a
--    name no longer merge into one row. Rows gain branch_id /
--    section_id / subject_id; existing name/count fields unchanged.
-- 5. my_notifications: deterministic order (created_at, id) and a
--    bounded offset (BE-G5 P1-6 / TL 3.3).
-- 6. Corrections trails are append-only in fact, not only by grant
--    (BE-G3 P0-8 / BE-G4 P0-12): UPDATE always rejected; DELETE
--    rejected while the organization exists, so the documented
--    organization-delete cascade still works.
-- 7. Permission before feature in send_notification / advanced_report,
--    so a non-member still gets FORBIDDEN (not a feature-state leak)
--    after change 2.
-- =====================================================================

-- ---------------------------------------------------------------- 1. validate
-- A violation fails this migration loudly for operator cleanup instead
-- of leaving unenforced constraints (same rule as 043000 F7).
alter table public.registration_codes
  validate constraint registration_codes_expiry_window;
alter table public.registration_codes
  validate constraint registration_codes_used_window;
alter table public.registration_codes
  validate constraint registration_codes_purpose_len;
alter table public.organizations
  validate constraint organizations_logo_path_scope;

-- ---------------------------------------------------------------- 2. feature oracle
create or replace function public.feature_enabled_for_caller(
  _org uuid, _feature text
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = _feature and f.enabled)
     and ((select auth.uid()) is null
          or public.current_membership(_org) is not null
          or public.has_support_access(_org)
          or public.has_platform_permission('platform.organizations.view'))
$$;
revoke execute on function public.feature_enabled_for_caller(uuid, text)
  from public, anon, authenticated;
grant execute on function public.feature_enabled_for_caller(uuid, text)
  to service_role;

create or replace function public.attendance_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'attendance')
$$;
create or replace function public.grades_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'grades')
$$;
create or replace function public.timetable_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'timetable')
$$;
create or replace function public.finance_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'finance')
$$;
create or replace function public.notifications_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'notifications')
$$;
create or replace function public.reports_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'reports')
$$;
-- Explicit ACL (defense in depth): never rely on preserved ACL or
-- default privileges for the oracle wrappers.
revoke execute on function public.attendance_feature_enabled(uuid) from public, anon;
revoke execute on function public.grades_feature_enabled(uuid) from public, anon;
revoke execute on function public.timetable_feature_enabled(uuid) from public, anon;
revoke execute on function public.finance_feature_enabled(uuid) from public, anon;
revoke execute on function public.notifications_feature_enabled(uuid) from public, anon;
revoke execute on function public.reports_feature_enabled(uuid) from public, anon;
grant execute on function public.attendance_feature_enabled(uuid) to authenticated, service_role;
grant execute on function public.grades_feature_enabled(uuid) to authenticated, service_role;
grant execute on function public.timetable_feature_enabled(uuid) to authenticated, service_role;
grant execute on function public.finance_feature_enabled(uuid) to authenticated, service_role;
grant execute on function public.notifications_feature_enabled(uuid) to authenticated, service_role;
grant execute on function public.reports_feature_enabled(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 3. arabic search
create or replace function public.normalize_arabic_search(_v text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(
    translate(
      translate(
        regexp_replace(lower(coalesce(_v, '')),
          '[' || chr(1611) || '-' || chr(1631) || chr(1648) || chr(1600) || ']',
          '', 'g'),
        'إأآٱةىؤئ', 'ااااهيوي'),
      '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
    '\s+', ' ', 'g'))
$$;
revoke execute on function public.normalize_arabic_search(text)
  from public, anon, authenticated;
grant execute on function public.normalize_arabic_search(text)
  to service_role;

create or replace function public.global_search(
  _org uuid, _q text, _limit integer default 30
) returns table (
  kind text, id uuid, organization_id uuid, branch_id uuid,
  title text, subtitle text, link_path text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _term text; _like text; _cap integer;
begin
  if char_length(coalesce(_q, '')) > 200 then return; end if;
  if (select auth.uid()) is not null
     and public.current_membership(_org) is null
     and not public.has_support_access(_org)
     and not public.has_platform_permission('platform.organizations.view') then
    return;
  end if;
  _term := public.normalize_arabic_search(coalesce(_q, ''));
  if char_length(_term) < 2 or char_length(_term) > 100 then return; end if;
  _like := '%' || replace(replace(replace(_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  _cap := least(greatest(coalesce(_limit, 30), 1), 50);
  return query
    select * from (
      select 'student'::text, s.id, s.organization_id, s.branch_id,
             p.full_name,
             coalesce(b.name, '') || ' · ' || s.status,
             '/org/students'::text
        from public.students s
        join public.persons p
          on p.id = s.person_id and p.organization_id = s.organization_id
        left join public.branches b
          on b.id = s.branch_id and b.organization_id = s.organization_id
       where s.organization_id = _org and s.status <> 'archived'
         and (public.normalize_arabic_search(p.full_name) like _like
              or public.normalize_arabic_search(p.full_name_en) like _like)
         and public.has_permission(_org, 'students.view', s.branch_id)
       order by p.full_name limit 10
    ) students
    union all
    select * from (
      select 'staff'::text, st.id, st.organization_id, st.branch_id,
             p.full_name,
             coalesce(st.specialization, st.staff_type) || ' · ' || st.status,
             '/org/staff'::text
        from public.staff_members st
        join public.persons p
          on p.id = st.person_id and p.organization_id = st.organization_id
       where st.organization_id = _org and st.status <> 'archived'
         and (public.normalize_arabic_search(p.full_name) like _like
              or public.normalize_arabic_search(p.full_name_en) like _like)
         and (public.has_permission(_org, 'staff.view', st.branch_id)
              or (st.branch_id is null
                  and public.has_permission_any(_org, 'staff.view')))
       order by p.full_name limit 10
    ) staff
    union all
    select * from (
      select 'section'::text, cs.id, cs.organization_id, cs.branch_id,
             cs.name,
             coalesce(g.name, '') || ' · ' || cs.code,
             '/org/academics'::text
        from public.class_sections cs
        left join public.grade_levels g
          on g.id = cs.grade_level_id and g.organization_id = cs.organization_id
       where cs.organization_id = _org and cs.status = 'active'
         and (public.normalize_arabic_search(cs.name) like _like
              or public.normalize_arabic_search(cs.code) like _like)
         and public.has_permission(_org, 'academics.view', cs.branch_id)
       order by cs.name limit 10
    ) sections
    union all
    select * from (
      select 'branch'::text, b.id, b.organization_id, b.id,
             b.name, b.code || ' · ' || b.status, '/org/branches'::text
        from public.branches b
       where b.organization_id = _org and b.status <> 'archived'
         and (public.normalize_arabic_search(b.name) like _like
              or public.normalize_arabic_search(b.code) like _like)
         and public.has_permission(_org, 'branches.view', b.id)
       order by b.name limit 10
    ) branches
    union all
    select * from (
      select 'organization'::text, o.id, o.id, null::uuid,
             o.name, coalesce(o.name_en, o.slug), '/org'::text
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = auth.uid()
         and m.status = 'active'
       where o.status = 'active'
         and (public.normalize_arabic_search(o.name) like _like
              or public.normalize_arabic_search(o.name_en) like _like
              or public.normalize_arabic_search(o.slug) like _like)
       order by o.name limit 10
    ) organizations
    limit _cap;
end $$;
revoke execute on function public.global_search(uuid, text, integer) from public, anon;
grant execute on function public.global_search(uuid, text, integer)
  to authenticated, service_role;

-- ---------------------------------------------------------------- 4. report by id
create or replace function public.advanced_report(
  _org uuid, _kind text, _from date, _to date, _branch uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _rows jsonb;
begin
  if _kind is null
     or _kind not in ('attendance','grades','finance','admissions') then
    raise exception 'INVALID_REPORT';
  end if;
  if _from is null or _to is null or _to < _from or _to - _from > 1830 then
    raise exception 'INVALID_REPORT_RANGE';
  end if;
  if (_branch is not null
        and not public.has_permission(_org, 'reports.view', _branch))
     or (_branch is null
        and not public.has_permission_any(_org, 'reports.view')) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _branch is not null and not exists (
    select 1 from public.branches where id = _branch and organization_id = _org) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if not public.reports_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;

  if _kind = 'attendance' then
    if not public.has_permission_any(_org, 'attendance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb
                     order by r.branch_name, r.section_name, r.section_id), '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name,
               cs.id as section_id, cs.name as section_name,
               count(*) filter (where ar.status is not null) as marked,
               count(*) filter (where ar.status = 'present') as present,
               count(*) filter (where ar.status = 'absent') as absent,
               count(*) filter (where ar.status = 'late') as late,
               count(*) filter (where ar.status = 'excused') as excused,
               case when count(*) filter (where ar.status is not null) = 0 then null
                    else round(100.0 * count(*) filter (where ar.status in ('present','late'))
                               / count(*) filter (where ar.status is not null), 1)
               end as attendance_pct
          from public.attendance_sessions s
          join public.attendance_records ar
            on ar.session_id = s.id and ar.organization_id = s.organization_id
          join public.class_sections cs
            on cs.id = s.class_section_id and cs.organization_id = s.organization_id
          join public.branches b
            on b.id = s.branch_id and b.organization_id = s.organization_id
         where s.organization_id = _org and s.status in ('closed','approved')
           and s.session_date between _from and _to
           and (_branch is null or s.branch_id = _branch)
           and public.has_permission(_org, 'attendance.view', s.branch_id)
           and public.has_permission(_org, 'reports.view', s.branch_id)
         group by b.id, b.name, cs.id, cs.name
      ) r;
  elsif _kind = 'grades' then
    if not public.has_permission_any(_org, 'grades.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb
                     order by r.branch_name, r.section_name, r.subject_name, r.subject_id),
                    '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name,
               cs.id as section_id, cs.name as section_name,
               sub.id as subject_id, sub.name as subject_name,
               count(distinct a.id) as assessments,
               count(gs.id) filter (where gs.status = 'scored') as scored,
               count(gs.id) filter (where gs.status = 'absent') as absent,
               count(gs.id) filter (where gs.status = 'excused') as excused,
               round(avg(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as average_pct,
               round(min(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as lowest_pct,
               round(max(gs.score / a.max_score * 100)
                     filter (where gs.status = 'scored'), 1) as highest_pct
          from public.grade_assessments a
          join public.grade_scores gs
            on gs.assessment_id = a.id and gs.organization_id = a.organization_id
          join public.class_sections cs
            on cs.id = a.class_section_id and cs.organization_id = a.organization_id
          join public.subjects sub
            on sub.id = a.subject_id and sub.organization_id = a.organization_id
          join public.branches b
            on b.id = a.branch_id and b.organization_id = a.organization_id
         where a.organization_id = _org and a.status = 'published'
           and a.assessment_date between _from and _to
           and (_branch is null or a.branch_id = _branch)
           and public.has_permission(_org, 'grades.view', a.branch_id)
           and public.has_permission(_org, 'reports.view', a.branch_id)
         group by b.id, b.name, cs.id, cs.name, sub.id, sub.name
      ) r;
  elsif _kind = 'finance' then
    if not public.has_permission_any(_org, 'finance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.branch_id),
                    '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name,
               (select currency_code from public.organizations where id = _org) as currency_code,
               coalesce(sum(i.total) filter (where i.status in ('issued','partially_paid','paid')), 0) as invoiced_total,
               coalesce(sum(i.discount_total) filter (where i.status in ('issued','partially_paid','paid')), 0) as discount_total,
               coalesce(sum(i.balance) filter (where i.status in ('issued','partially_paid')), 0) as outstanding_total,
               count(*) filter (where i.status in ('issued','partially_paid','paid')) as invoice_count,
               count(*) filter (where i.status = 'paid') as paid_count,
               coalesce((select sum(p.amount) from public.student_payments p
                          where p.organization_id = _org and p.branch_id = b.id
                            and p.status = 'completed'
                            and p.received_on between _from and _to), 0) as collected_total,
               coalesce((select sum(x.amount - x.paid_amount)
                           from public.invoice_installments x
                           join public.student_invoices y
                             on y.id = x.invoice_id and y.organization_id = x.organization_id
                          where x.organization_id = _org and y.branch_id = b.id
                            and x.status in ('pending','partial')
                            and x.due_date < current_date
                            and y.status in ('issued','partially_paid')), 0) as overdue_total
          from public.branches b
          left join public.student_invoices i
            on i.branch_id = b.id and i.organization_id = _org
           and coalesce(i.issued_on, i.created_at::date) between _from and _to
         where b.organization_id = _org and b.status <> 'archived'
           and (_branch is null or b.id = _branch)
           and public.has_permission(_org, 'finance.view', b.id)
           and public.has_permission(_org, 'reports.view', b.id)
         group by b.id, b.name
      ) r;
  else
    if not public.has_permission_any(_org, 'enrollments.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb
                     order by r.branch_name, r.status, r.branch_id), '[]'::jsonb)
      into _rows
      from (
        select b.id as branch_id, b.name as branch_name, e.status,
               count(*) as applications,
               count(*) filter (where e.status = 'enrolled') as enrolled
          from public.enrollments e
          join public.branches b
            on b.id = e.branch_id and b.organization_id = e.organization_id
         where e.organization_id = _org
           and e.applied_at::date between _from and _to
           and (_branch is null or e.branch_id = _branch)
           and public.has_permission(_org, 'enrollments.view', e.branch_id)
           and public.has_permission(_org, 'reports.view', e.branch_id)
         group by b.id, b.name, e.status
      ) r;
  end if;
  return jsonb_build_object('kind', _kind, 'from', _from, 'to', _to, 'rows', _rows);
end $$;
revoke execute on function public.advanced_report(uuid, text, date, date, uuid)
  from public, anon;
grant execute on function public.advanced_report(uuid, text, date, date, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------- 5. notifications page
create or replace function public.my_notifications(
  _org uuid, _filter text default 'all',
  _limit integer default 50, _offset integer default 0
) returns table (
  id uuid, organization_id uuid, branch_id uuid, audience text, kind text,
  severity text, title_ar text, title_en text, body_ar text, body_en text,
  entity_type text, entity_id uuid, link_path text,
  read_at timestamptz, archived_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _me uuid;
begin
  _me := public.current_membership(_org);
  if _me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _filter is null or _filter not in ('all','unread','read','archived') then
    raise exception 'INVALID_NOTIFICATION_FILTER';
  end if;
  return query
    select n.id, n.organization_id, n.branch_id, n.audience, n.kind,
           n.severity, n.title_ar, n.title_en, n.body_ar, n.body_en,
           n.entity_type, n.entity_id, n.link_path,
           r.read_at, r.archived_at, n.created_at
      from public.notifications n
      left join public.notification_reads r
        on r.notification_id = n.id and r.membership_id = _me
     where n.organization_id = _org
       and public.notification_visible(n)
       and case _filter
             when 'unread' then r.read_at is null and r.archived_at is null
             when 'read' then r.read_at is not null and r.archived_at is null
             when 'archived' then r.archived_at is not null
             else r.archived_at is null
           end
     order by n.created_at desc, n.id desc
     limit least(greatest(coalesce(_limit, 50), 1), 200)
     offset least(greatest(coalesce(_offset, 0), 0), 10000);
end $$;
revoke execute on function public.my_notifications(uuid, text, integer, integer)
  from public, anon;
grant execute on function public.my_notifications(uuid, text, integer, integer)
  to authenticated, service_role;

-- ---------------------------------------------------------------- 6. append-only corrections
create or replace function public.guard_corrections_immutable() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'CORRECTIONS_IMMUTABLE' using errcode = '42501';
  end if;
  -- DELETE: only as part of deleting the organization itself (the
  -- parent row is already gone inside the cascade transaction).
  if exists (select 1 from public.organizations o where o.id = old.organization_id) then
    raise exception 'CORRECTIONS_IMMUTABLE' using errcode = '42501';
  end if;
  return old;
end $$;
revoke execute on function public.guard_corrections_immutable()
  from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'attendance_corrections_immutable'
               and tgrelid = 'public.attendance_corrections'::regclass and not tgisinternal) then
    execute 'drop trigger attendance_corrections_immutable on public.attendance_corrections';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'grade_corrections_immutable'
               and tgrelid = 'public.grade_corrections'::regclass and not tgisinternal) then
    execute 'drop trigger grade_corrections_immutable on public.grade_corrections';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'finance_corrections_immutable'
               and tgrelid = 'public.finance_corrections'::regclass and not tgisinternal) then
    execute 'drop trigger finance_corrections_immutable on public.finance_corrections';
  end if;
end $$;
create trigger attendance_corrections_immutable
  before update or delete on public.attendance_corrections
  for each row execute function public.guard_corrections_immutable();
create trigger grade_corrections_immutable
  before update or delete on public.grade_corrections
  for each row execute function public.guard_corrections_immutable();
create trigger finance_corrections_immutable
  before update or delete on public.finance_corrections
  for each row execute function public.guard_corrections_immutable();

-- ---------------------------------------------------------------- 7. permission before feature
create or replace function public.send_notification(
  _org uuid, _audience text, _branch uuid, _membership uuid, _role uuid,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _severity text default 'info', _link_path text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if _audience is null
     or _audience not in ('user','role','branch','organization') then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if _severity is null
     or _severity not in ('info','success','warning','danger') then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if char_length(btrim(coalesce(_title_ar, ''))) not between 2 and 160
     or char_length(btrim(coalesce(_title_en, ''))) not between 2 and 160
     or char_length(coalesce(_body_ar, '')) > 600
     or char_length(coalesce(_body_en, '')) > 600 then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if _link_path is not null
     and _link_path !~ '^/(org|dashboard)(/[a-z0-9/_-]*)?$' then
    raise exception 'INVALID_NOTIFICATION';
  end if;
  if _audience = 'branch' then
    if _branch is not null
       and not public.has_permission(_org, 'notifications.send', _branch) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if _branch is null or not exists (
      select 1 from public.branches
       where id = _branch and organization_id = _org and status = 'active') then
      raise exception 'BRANCH_NOT_FOUND';
    end if;
  else
    if not public.has_permission(_org, 'notifications.send') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    _branch := null;
  end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _audience = 'user' and not exists (
    select 1 from public.organization_memberships
     where id = _membership and organization_id = _org and status = 'active') then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  if _audience = 'role' and not exists (
    select 1 from public.roles
     where id = _role and organization_id = _org and scope = 'organization') then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  _id := public.emit_notification(
    _org, _branch, _audience,
    case when _audience = 'user' then _membership end,
    case when _audience = 'role' then _role end,
    null, 'announcement', _severity,
    btrim(_title_ar), btrim(_title_en),
    nullif(btrim(coalesce(_body_ar, '')), ''),
    nullif(btrim(coalesce(_body_en, '')), ''),
    null, null, _link_path, null);
  return _id;
end $$;
revoke execute on function public.send_notification(uuid, text, uuid, uuid, uuid, text, text, text, text, text, text)
  from public, anon;
grant execute on function public.send_notification(uuid, text, uuid, uuid, uuid, text, text, text, text, text, text)
  to authenticated, service_role;
