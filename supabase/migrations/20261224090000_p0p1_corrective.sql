-- P0/P1 corrective (2026-12-24, wave P0/P1 on main f67f856 +
-- server-p1 080000). Closes the safely-closable remainder re-proved
-- on the current tree; product-decision items stay documented in
-- hidden_files/wave-agents/p0p1.md and are not claimed here.
--   1. Role-audience notifications reach branch/department-scoped
--      role holders (BE-G4 P0-14 audience half); send_notification
--      refuses a role/branch audience with zero active recipients
--      and rate-limits announcements per sender (30/hour).
--   2. advanced_report requires the source module feature, not only
--      reports (BE-G4 P0-3); generate_due_invoice_notifications
--      requires the finance feature, permission checked first.
--   3. Sub-cent amounts are rejected, never silently rounded
--      (BE-G4 P0-8): fee item, discount, invoice line qty/unit,
--      payment (line qty/unit are unscaled numerics so the raw
--      payload precision survives to the check). INVALID_* reused.
--   4. A fee-item invoice line bills the catalog amount and name;
--      the client cannot override price/description under a fee
--      item identity (BE-G4 P0-6), a grade-scoped item is refused
--      for a student enrolled in another grade level, and a
--      discount from another branch no longer applies after a
--      transfer (BE-G4 P0-9).

create or replace function public.notification_visible(_n public.notifications)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select public.current_membership(_n.organization_id) as id)
  select coalesce((
    select public.notifications_feature_enabled(_n.organization_id)
      and me.id is not null
      and (_n.expires_at is null or _n.expires_at > now())
      and (_n.required_permission is null
           or public.has_permission(_n.organization_id, _n.required_permission, _n.branch_id)
           or (_n.branch_id is null
               and public.has_permission_any(_n.organization_id, _n.required_permission)))
      and case _n.audience
        when 'user' then _n.recipient_membership_id = me.id
        when 'role' then exists (
          select 1 from public.user_roles ur
          where ur.organization_id = _n.organization_id
            and ur.membership_id = me.id
            and ur.role_id = _n.recipient_role_id
            and (_n.branch_id is null
                 or ur.scope_type = 'organization'
                 or (ur.scope_type = 'branch'
                     and ur.branch_id = _n.branch_id)
                 or (_n.branch_id is not null and ur.scope_type = 'department'
                     and exists (select 1 from public.departments d
                                  where d.id = ur.department_id
                                    and d.branch_id = _n.branch_id))))
        when 'branch' then exists (
          select 1 from public.user_branch_access uba
          where uba.organization_id = _n.organization_id
            and uba.membership_id = me.id and uba.branch_id = _n.branch_id)
          or exists (
          select 1 from public.user_roles ur
          where ur.organization_id = _n.organization_id
            and ur.membership_id = me.id
            and (ur.scope_type = 'organization'
                 or (ur.scope_type = 'branch' and ur.branch_id = _n.branch_id)
                 or (ur.scope_type = 'department'
                     and exists (select 1 from public.departments d
                                  where d.id = ur.department_id
                                    and d.branch_id = _n.branch_id))))
        else true
      end
    from me), false)
$$;
-- authenticated needs execute for the RLS policy below; the function
-- only ever answers about the caller's own membership and audience.
revoke execute on function public.notification_visible(public.notifications)
  from public, anon;
grant execute on function public.notification_visible(public.notifications)
  to authenticated, service_role;

-- Internal emitter used by triggers and trusted RPCs. Idempotent on
-- (organization_id, dedupe_key); never callable by API users.
create or replace function public.emit_notification(
  _org uuid, _branch uuid, _audience text, _membership uuid, _role uuid,
  _required_permission text, _kind text, _severity text,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _entity_type text, _entity_id uuid, _link_path text, _dedupe_key text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.notifications_feature_enabled(_org) then return null; end if;
  insert into public.notifications (
    organization_id, branch_id, audience, recipient_membership_id,
    recipient_role_id, required_permission, kind, severity,
    title_ar, title_en, body_ar, body_en, entity_type, entity_id,
    link_path, dedupe_key, created_by)
  values (_org, _branch, _audience, _membership, _role,
    _required_permission, _kind, _severity,
    _title_ar, _title_en, _body_ar, _body_en, _entity_type, _entity_id,
    _link_path, _dedupe_key, public.current_membership(_org))
  on conflict (organization_id, dedupe_key) where dedupe_key is not null
  do nothing
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.emit_notification(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.emit_notification(
  uuid, uuid, text, uuid, uuid, text, text, text, text, text, text, text,
  text, uuid, text, text) to service_role;

create or replace function public.academics_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.feature_enabled_for_caller(_org, 'academics')
$$;
revoke execute on function public.academics_feature_enabled(uuid)
  from public, anon;
grant execute on function public.academics_feature_enabled(uuid)
  to authenticated, service_role;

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
    -- Permission before branch existence (F-fix in 080000): a caller
    -- without branch scope must not learn whether the branch exists.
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
  -- An announcement nobody can receive is a silent failure, not a send.
  if _audience = 'role' and not exists (
    select 1 from public.user_roles ur
      join public.organization_memberships m
        on m.id = ur.membership_id and m.organization_id = _org
       and m.status = 'active'
     where ur.organization_id = _org and ur.role_id = _role) then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  if _audience = 'branch' and not exists (
    select 1 from public.organization_memberships m
     where m.organization_id = _org and m.status = 'active'
       and (exists (select 1 from public.user_branch_access uba
                     where uba.organization_id = _org
                       and uba.membership_id = m.id
                       and uba.branch_id = _branch)
            or exists (select 1 from public.user_roles ur
                        where ur.organization_id = _org
                          and ur.membership_id = m.id
                          and (ur.scope_type = 'organization'
                               or (ur.scope_type = 'branch'
                                   and ur.branch_id = _branch)
                               or (ur.scope_type = 'department'
                                   and exists (
                                     select 1 from public.departments d
                                      where d.id = ur.department_id
                                        and d.branch_id = _branch)))))) then
    raise exception 'NOTIFICATION_RECIPIENT_NOT_FOUND';
  end if;
  -- Broadcast rate limit: 30 announcements per sender per hour per org.
  if (select count(*) from public.notifications n
       where n.organization_id = _org and n.kind = 'announcement'
         and n.created_by = public.current_membership(_org)
         and n.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'NOTIFICATION_RATE_LIMITED';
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
  -- Permission before branch existence (F-fix in 080000): no branch
  -- existence oracle for callers without reports.view on that branch.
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
  -- The source module must be on too: disabling finance/attendance/
  -- grades/academics must not leave its numbers extractable here.
  if (_kind = 'attendance' and not public.attendance_feature_enabled(_org))
     or (_kind = 'grades' and not public.grades_feature_enabled(_org))
     or (_kind = 'finance' and not public.finance_feature_enabled(_org))
     or (_kind = 'admissions' and not public.academics_feature_enabled(_org)) then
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

create or replace function public.generate_due_invoice_notifications(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _created integer := 0; _row record; _id uuid;
begin
  if not public.has_permission_any(_org, 'finance.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.notifications_feature_enabled(_org)
     or not public.finance_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  for _row in
    select x.id as installment_id, x.due_date, x.amount - x.paid_amount as remaining,
           i.id as invoice_id, i.invoice_number, i.branch_id, i.currency_code
      from public.invoice_installments x
      join public.student_invoices i
        on i.id = x.invoice_id and i.organization_id = x.organization_id
     where x.organization_id = _org
       and x.status in ('pending','partial')
       and x.due_date <= current_date + 3
       and x.due_date >= current_date - 365
       and i.status in ('issued','partially_paid')
       and public.has_permission(_org, 'finance.view', i.branch_id)
     order by x.due_date
     limit 500
  loop
    _id := public.emit_notification(
      _org, _row.branch_id, 'branch', null, null,
      'finance.view',
      case when _row.due_date < current_date then 'invoice_overdue' else 'invoice_due' end,
      case when _row.due_date < current_date then 'danger' else 'warning' end,
      case when _row.due_date < current_date
           then 'قسط متأخر من فاتورة ' || _row.invoice_number
           else 'قسط مستحق قريباً من فاتورة ' || _row.invoice_number end,
      case when _row.due_date < current_date
           then 'Overdue installment on invoice ' || _row.invoice_number
           else 'Installment due soon on invoice ' || _row.invoice_number end,
      'المتبقي: ' || _row.remaining::text || ' ' || _row.currency_code
        || ' · الاستحقاق: ' || _row.due_date::text,
      'Remaining: ' || _row.remaining::text || ' ' || _row.currency_code
        || ' · Due: ' || _row.due_date::text,
      'student_invoice', _row.invoice_id, '/org/fees',
      'installment:' || _row.installment_id::text || ':'
        || (case when _row.due_date < current_date then 'overdue' else 'due' end)
        || ':' || _row.due_date::text);
    if _id is not null then _created := _created + 1; end if;
  end loop;
  return _created;
end $$;
revoke execute on function public.generate_due_invoice_notifications(uuid)
  from public, anon;
grant execute on function public.generate_due_invoice_notifications(uuid)
  to authenticated, service_role;

create or replace function public.save_fee_item(
  _org uuid, _id uuid, _branch uuid, _grade_level uuid, _year uuid,
  _name text, _code text, _category text, _amount numeric
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _item uuid; _existing public.fee_items%rowtype;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not public.has_permission(_org, 'finance.manage', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_org);
  if _id is not null then
    select * into _existing from public.fee_items
     where id = _id and organization_id = _org for update;
    if _existing.id is null or _existing.status = 'archived' then
      raise exception 'FEE_ITEM_NOT_FOUND';
    end if;
    if not public.has_permission(_org, 'finance.manage', _existing.branch_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if char_length(btrim(coalesce(_name, ''))) not between 1 and 120
     or coalesce(_code, '') !~ '^[A-Za-z0-9_-]{1,30}$'
     or _category is null
     or _category not in ('tuition','registration','transport','books','exam','activity','other')
     or _amount is null or _amount <> round(_amount, 2)
     or _amount <= 0 or _amount > 100000000 then
    raise exception 'INVALID_FEE_ITEM';
  end if;
  if _branch is not null and not exists (select 1 from public.branches
      where id = _branch and organization_id = _org and status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _grade_level is not null and not exists (select 1 from public.grade_levels
      where id = _grade_level and organization_id = _org) then
    raise exception 'GRADE_LEVEL_NOT_FOUND';
  end if;
  if _year is not null and not exists (select 1 from public.academic_years
      where id = _year and organization_id = _org) then
    raise exception 'ACADEMIC_YEAR_NOT_FOUND';
  end if;
  if _id is null then
    insert into public.fee_items (organization_id, branch_id, grade_level_id, academic_year_id,
      name, code, category, amount, created_by)
    values (_org, _branch, _grade_level, _year, btrim(_name), upper(btrim(_code)),
      _category, _amount, _membership)
    returning id into _item;
  else
    update public.fee_items
       set branch_id = _branch, grade_level_id = _grade_level, academic_year_id = _year,
           name = btrim(_name), code = upper(btrim(_code)), category = _category,
           amount = _amount
     where id = _id and organization_id = _org and status <> 'archived'
    returning id into _item;
    if _item is null then raise exception 'FEE_ITEM_NOT_FOUND'; end if;
  end if;
  return _item;
exception when unique_violation then
  raise exception 'FEE_CODE_TAKEN';
end $$;
revoke execute on function public.save_fee_item(uuid, uuid, uuid, uuid, uuid, text, text, text, numeric) from public, anon;
grant execute on function public.save_fee_item(uuid, uuid, uuid, uuid, uuid, text, text, text, numeric) to authenticated, service_role;

create or replace function public.save_student_discount(
  _org uuid, _id uuid, _student uuid, _year uuid,
  _kind text, _value numeric, _reason text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _s public.students%rowtype; _d uuid;
  _existing public.student_discounts%rowtype;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _s from public.students where id = _student and organization_id = _org;
  if _s.id is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  if not public.has_permission(_org, 'finance.manage', _s.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_org);
  if _id is not null then
    select * into _existing from public.student_discounts
     where id = _id and organization_id = _org for update;
    if _existing.id is null or _existing.status = 'archived'
       or _existing.student_id <> _student then
      raise exception 'DISCOUNT_NOT_FOUND';
    end if;
    if not public.has_permission(_org, 'finance.manage', _existing.branch_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if _s.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  if _kind is null or _kind not in ('percent','fixed') or _value is null
     or _value <> round(_value, 2) or _value <= 0
     or (_kind = 'percent' and _value > 100)
     or (_kind = 'fixed' and _value > 100000000)
     or char_length(btrim(coalesce(_reason, ''))) not between 1 and 300 then
    raise exception 'INVALID_DISCOUNT';
  end if;
  if _year is not null and not exists (select 1 from public.academic_years
      where id = _year and organization_id = _org) then
    raise exception 'ACADEMIC_YEAR_NOT_FOUND';
  end if;
  if _id is null then
    insert into public.student_discounts (organization_id, branch_id, student_id,
      academic_year_id, kind, value, reason, created_by)
    values (_org, _s.branch_id, _student, _year, _kind, _value, btrim(_reason), _membership)
    returning id into _d;
  else
    update public.student_discounts
       set branch_id = _s.branch_id, academic_year_id = _year, kind = _kind,
           value = _value, reason = btrim(_reason)
     where id = _id and organization_id = _org and student_id = _student and status <> 'archived'
    returning id into _d;
    if _d is null then raise exception 'DISCOUNT_NOT_FOUND'; end if;
  end if;
  return _d;
end $$;
revoke execute on function public.save_student_discount(uuid, uuid, uuid, uuid, text, numeric, text) from public, anon;
grant execute on function public.save_student_discount(uuid, uuid, uuid, uuid, text, numeric, text) to authenticated, service_role;

create or replace function public.create_student_invoice(
  _org uuid, _student uuid, _year uuid, _term uuid, _lines jsonb,
  _installments integer default 1, _first_due date default current_date,
  _interval_months integer default 1, _issue boolean default true,
  _notes text default null, _idempotency_key uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _s public.students%rowtype;
  _currency text;
  _year_status text;
  _subtotal numeric := 0;
  _discount numeric := 0;
  _total numeric(14,2);
  _invoice uuid;
  _existing public.student_invoices%rowtype;
  _line jsonb;
  _item public.fee_items%rowtype;
  _qty numeric;
  _unit numeric;
  _desc text;
  _cents bigint;
  _base bigint;
  _remainder integer;
  _i integer;
  _membership uuid := public.current_membership(_org);
begin
  if _membership is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _s from public.students where id = _student and organization_id = _org;
  if _s.id is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  if not public.has_permission(_org, 'finance.invoice', _s.branch_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.require_finance_feature(_org);
  if _s.status = 'archived' then raise exception 'STUDENT_ARCHIVED'; end if;
  select status into _year_status from public.academic_years
   where id = _year and organization_id = _org;
  if _year_status is null then raise exception 'ACADEMIC_YEAR_NOT_FOUND'; end if;
  if _year_status in ('closed','archived') then raise exception 'ACADEMIC_YEAR_CLOSED'; end if;
  if not exists (select 1 from public.branches b
                  where b.id = _s.branch_id and b.organization_id = _org
                    and b.status = 'active') then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if _term is not null then
    if not exists (select 1 from public.academic_terms
        where id = _term and organization_id = _org and academic_year_id = _year) then
      raise exception 'TERM_YEAR_MISMATCH';
    end if;
    if exists (select 1 from public.academic_terms
        where id = _term and organization_id = _org
          and status in ('closed', 'archived')) then
      raise exception 'TERM_CLOSED';
    end if;
  end if;
  if _lines is null or jsonb_typeof(_lines) <> 'array'
     or jsonb_array_length(_lines) not between 1 and 50
     or _installments is null or _installments not between 1 and 60
     or _interval_months is null or _interval_months not between 1 and 12
     or _first_due is null or _issue is null
     or char_length(coalesce(_notes, '')) > 500 then
    raise exception 'INVALID_INVOICE';
  end if;
  select currency_code into _currency from public.organizations where id = _org;

  -- Serialize retries of the same submit; the loser then sees the
  -- winner's invoice below instead of creating a duplicate.
  if _idempotency_key is not null then
    perform pg_advisory_xact_lock(
      hashtext('invoice:' || _org::text || ':' || _idempotency_key::text));
  end if;

  for _line in select * from jsonb_array_elements(_lines) loop
    if jsonb_typeof(_line) <> 'object' then raise exception 'INVALID_INVOICE_LINE'; end if;
    begin
      _qty := coalesce((_line ->> 'quantity')::numeric, 1);
      _unit := (_line ->> 'unit_amount')::numeric;
    exception when others then
      raise exception 'INVALID_INVOICE_LINE';
    end;
    if _qty <> round(_qty, 2)
       or (_unit is not null and _unit <> round(_unit, 2)) then
      raise exception 'INVALID_INVOICE_LINE';
    end if;
    if (_line ->> 'fee_item_id') is not null then
      begin
        select * into _item from public.fee_items
         where id = (_line ->> 'fee_item_id')::uuid and organization_id = _org;
      exception when others then
        raise exception 'INVALID_INVOICE_LINE';
      end;
      if _item.id is null or _item.status <> 'active'
         or (_item.branch_id is not null and _item.branch_id <> _s.branch_id)
         or (_item.academic_year_id is not null and _item.academic_year_id <> _year)
         or (_item.grade_level_id is not null and exists (
               select 1 from public.enrollments e
                 join public.class_sections cs
                   on cs.id = e.class_section_id
                  and cs.organization_id = _org
                where e.organization_id = _org and e.student_id = _student
                  and e.academic_year_id = _year and e.status = 'enrolled'
                  and cs.grade_level_id <> _item.grade_level_id)) then
        raise exception 'FEE_ITEM_NOT_FOUND';
      end if;
      -- Catalog identity: price and name come from the fee item,
      -- never from the client payload.
      _desc := _item.name;
      _unit := _item.amount;
    else
      _desc := btrim(coalesce(_line ->> 'description', ''));
    end if;
    if char_length(_desc) not between 1 and 200 or _qty <= 0 or _qty > 10000
       or _unit is null or _unit < 0 or _unit > 100000000 then
      raise exception 'INVALID_INVOICE_LINE';
    end if;
    _subtotal := _subtotal + round(_qty * _unit, 2);
  end loop;
  if _subtotal <= 0 or _subtotal > 999999999999.99 then
    raise exception 'INVALID_INVOICE';
  end if;

  select coalesce(sum(case when kind = 'percent'
                           then round(_subtotal * value / 100, 2)
                           else value end), 0)
    into _discount
    from public.student_discounts
   where organization_id = _org and student_id = _student and status = 'active'
     and branch_id = _s.branch_id
     and (academic_year_id is null or academic_year_id = _year);
  _discount := least(_discount, _subtotal);
  _total := _subtotal - _discount;

  if _idempotency_key is not null then
    select * into _existing from public.student_invoices
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.student_id <> _student
         or _existing.academic_year_id <> _year
         or _existing.academic_term_id is distinct from _term
         or _existing.subtotal <> _subtotal
         or _existing.discount_total <> _discount
         or _existing.total <> _total then
        raise exception 'IDEMPOTENCY_KEY_REUSED';
      end if;
      return _existing.id;
    end if;
  end if;

  insert into public.student_invoices (organization_id, branch_id, student_id,
    academic_year_id, academic_term_id, invoice_number, status, currency_code,
    subtotal, discount_total, total, paid_total, balance, issued_on, due_date,
    notes, idempotency_key, created_by)
  values (_org, _s.branch_id, _student, _year, _term,
    public.next_finance_number(_org, 'INV'),
    case when not _issue then 'draft'
         when _total = 0 then 'paid'
         else 'issued' end, _currency,
    _subtotal, _discount, _total, 0, _total,
    case when _issue then current_date else null end, _first_due,
    nullif(btrim(coalesce(_notes, '')), ''), _idempotency_key, _membership)
  returning id into _invoice;

  for _line in select * from jsonb_array_elements(_lines) loop
    _qty := coalesce((_line ->> 'quantity')::numeric, 1);
    _unit := (_line ->> 'unit_amount')::numeric;
    if (_line ->> 'fee_item_id') is not null then
      select * into _item from public.fee_items
       where id = (_line ->> 'fee_item_id')::uuid and organization_id = _org;
      _desc := _item.name;
      _unit := _item.amount;
    else
      _desc := btrim(coalesce(_line ->> 'description', ''));
    end if;
    insert into public.invoice_lines (organization_id, invoice_id, fee_item_id,
      description, quantity, unit_amount, amount)
    values (_org, _invoice, nullif(_line ->> 'fee_item_id', '')::uuid,
      _desc, _qty, _unit, round(_qty * _unit, 2));
  end loop;

  _cents := round(_total * 100)::bigint;
  _base := _cents / _installments;
  _remainder := (_cents % _installments)::integer;
  for _i in 1 .. _installments loop
    insert into public.invoice_installments
      (organization_id, invoice_id, seq, due_date, amount, status)
    values (_org, _invoice, _i,
      (_first_due + make_interval(months => (_i - 1) * _interval_months))::date,
      (_base + case when _i <= _remainder then 1 else 0 end)::numeric / 100,
      case when _base + case when _i <= _remainder then 1 else 0 end = 0
           then 'paid' else 'pending' end);
  end loop;
  return _invoice;
end $$;
revoke execute on function public.create_student_invoice(uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid) from public, anon;
grant execute on function public.create_student_invoice(uuid, uuid, uuid, uuid, jsonb, integer, date, integer, boolean, text, uuid) to authenticated, service_role;

create or replace function public.record_student_payment(
  _invoice uuid, _amount numeric, _method text default 'cash',
  _reference text default null, _received_on date default current_date,
  _idempotency_key uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _inv public.student_invoices%rowtype;
  _org uuid;
  _branch uuid;
  _existing public.student_payments%rowtype;
  _payment uuid;
  _remaining numeric(14,2);
  _inst record;
  _take numeric(14,2);
  _membership uuid;
begin
  select organization_id, branch_id into _org, _branch
    from public.student_invoices where id = _invoice;
  if _org is null then raise exception 'INVOICE_NOT_FOUND'; end if;
  _membership := public.current_membership(_org);
  if _membership is null
     or not public.has_permission(_org, 'finance.collect', _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _amount is not null and _amount <> round(_amount, 2) then
    raise exception 'INVALID_PAYMENT';
  end if;
  -- Advisory lock before the invoice row lock, always in this order:
  -- a retried collect returns its first receipt, never a second one.
  if _idempotency_key is not null then
    perform pg_advisory_xact_lock(
      hashtext('payment:' || _org::text || ':' || _idempotency_key::text));
    select * into _existing from public.student_payments
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.invoice_id <> _invoice
         or _amount is null or _existing.amount <> _amount
         or _existing.method <> coalesce(_method, 'cash')
         or _existing.received_on <> coalesce(_received_on, current_date) then
        raise exception 'IDEMPOTENCY_KEY_REUSED';
      end if;
      return _existing.id;
    end if;
  end if;
  select * into _inv from public.student_invoices where id = _invoice for update;
  perform public.require_finance_feature(_inv.organization_id);
  if _inv.status = 'draft' then raise exception 'INVOICE_NOT_ISSUED'; end if;
  if _inv.status = 'cancelled' then raise exception 'INVOICE_CANCELLED'; end if;
  if _amount is null or _amount <= 0 or _amount > 100000000
     or _method is null
     or _method not in ('cash','bank_transfer','card','cheque','other')
     or _received_on is null or _received_on > current_date
     or char_length(coalesce(_reference, '')) > 120 then
    raise exception 'INVALID_PAYMENT';
  end if;
  if _amount > _inv.balance then raise exception 'PAYMENT_EXCEEDS_BALANCE'; end if;

  insert into public.student_payments (organization_id, branch_id, student_id, invoice_id,
    receipt_number, amount, method, reference, received_on, idempotency_key, received_by)
  values (_inv.organization_id, _inv.branch_id, _inv.student_id, _invoice,
    public.next_finance_number(_inv.organization_id, 'RCP'),
    _amount, _method, nullif(btrim(coalesce(_reference, '')), ''),
    _received_on, _idempotency_key, _membership)
  returning id into _payment;

  _remaining := _amount;
  for _inst in
    select * from public.invoice_installments
     where invoice_id = _invoice and status in ('pending','partial')
     order by due_date, seq
     for update
  loop
    exit when _remaining <= 0;
    _take := least(_remaining, _inst.amount - _inst.paid_amount);
    if _take > 0 then
      insert into public.payment_allocations (organization_id, payment_id, installment_id, amount)
      values (_inv.organization_id, _payment, _inst.id, _take);
      _remaining := _remaining - _take;
    end if;
  end loop;
  if _remaining > 0 then raise exception 'PAYMENT_ALLOCATION_FAILED'; end if;
  perform public.refresh_invoice_payments(_invoice);
  return _payment;
end $$;
revoke execute on function public.record_student_payment(uuid, numeric, text, text, date, uuid) from public, anon;
grant execute on function public.record_student_payment(uuid, numeric, text, text, date, uuid) to authenticated, service_role;
