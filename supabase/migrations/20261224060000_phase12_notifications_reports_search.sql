-- =====================================================================
-- MADRASTI · Phase 12 · Notifications, advanced reports, global search
-- In-app notifications addressed to a user, a role, a branch or the
-- whole organization, with per-member read/archive state and an unread
-- counter. Event notifications are emitted by trusted triggers/RPCs
-- only (attendance absence on session close, invoice issued, invoice
-- installment due/overdue, grades published, invitation lifecycle) and
-- carry a required_permission gate so a branch audience never leaks
-- finance/attendance/grades data to members without that permission
-- in that branch. Writes go through security-definer RPCs only;
-- authenticated users get SELECT under RLS. Global search (⌘K) and
-- advanced reports are permission-gated RPCs that re-check the
-- caller's branch scope inside the aggregation. Tenant isolation
-- follows phases 01/07-11: organization_id everywhere, composite
-- foreign keys, default privileges revoked before intended grants.
-- Re-founded on int11 (phase-09/10/11 pattern): seeded plans carry
-- notifications/reports, existing tenants are seeded conditionally on
-- their current plan, create_organization stays package-gated, the
-- notifications/reports features are enforced on reads and writes
-- (event triggers skip silently when notifications are off so source
-- transactions never break), starter-role widening matches starter
-- names (G11), and report aggregates exclude draft invoices/sessions.
-- Global search stays permission-gated only (it spans core modules).
-- =====================================================================

-- ---------------------------------------------------------------- permissions
insert into public.permissions (key, module, scope, name_ar, name_en, sort_order) values
  ('notifications.view','notifications','organization','عرض الإشعارات','View notifications',190),
  ('notifications.send','notifications','organization','إرسال إشعارات للمؤسسة/الفرع','Send organization/branch notifications',191),
  ('reports.view','reports','organization','عرض التقارير المتقدمة','View advanced reports',192),
  ('reports.export','reports','organization','تصدير التقارير','Export reports',193)
on conflict (key) do nothing;

insert into public.platform_features (key, name_ar, name_en, is_core, is_available, sort_order)
values ('notifications','الإشعارات','Notifications',false,true,17),
       ('reports','التقارير المتقدمة','Advanced reports',false,true,18)
on conflict (key) do update set is_available = true;
-- Package gate (phase-08..11 pattern): seeded plans carry both
-- features; custom plans are untouched.
update public.subscription_plans
   set features = features || '["notifications"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'notifications');
update public.subscription_plans
   set features = features || '["reports"]'::jsonb
 where code in ('starter', 'growth', 'enterprise')
   and not (features ? 'reports');
-- Existing tenants: enabled only when their current plan includes the
-- feature; others get a disabled row they can enable after upgrading.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, f.key, exists (
    select 1 from public.subscriptions sub
    join public.subscription_plans p on p.id = sub.plan_id
    where sub.organization_id = o.id
      and sub.status in ('trialing', 'active', 'past_due')
      and sub.period_end >= current_date
      and p.features ? f.key)
  from public.organizations o
 cross join (values ('notifications'), ('reports')) as f(key)
on conflict (organization_id, feature_key) do nothing;

create or replace function public.notifications_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'notifications' and f.enabled)
$$;
revoke execute on function public.notifications_feature_enabled(uuid) from public, anon;
grant execute on function public.notifications_feature_enabled(uuid)
  to authenticated, service_role;
create or replace function public.reports_feature_enabled(_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organization_features f
                  where f.organization_id = _org
                    and f.feature_key = 'reports' and f.enabled)
$$;
revoke execute on function public.reports_feature_enabled(uuid) from public, anon;
grant execute on function public.reports_feature_enabled(uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------- tables
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid,
  audience text not null check (audience in ('user','role','branch','organization')),
  recipient_membership_id uuid,
  recipient_role_id uuid,
  -- Extra gate: when set, only members holding this permission (in
  -- branch_id when present) may see the notification, whatever the
  -- audience says. This is what keeps finance alerts inside finance.
  required_permission text references public.permissions(key),
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  severity text not null default 'info'
    check (severity in ('info','success','warning','danger')),
  title_ar text not null check (char_length(btrim(title_ar)) between 2 and 160),
  title_en text not null check (char_length(btrim(title_en)) between 2 and 160),
  body_ar text check (body_ar is null or char_length(body_ar) <= 600),
  body_en text check (body_en is null or char_length(body_en) <= 600),
  entity_type text check (entity_type is null or entity_type ~ '^[a-z_]{2,40}$'),
  entity_id uuid,
  link_path text check (link_path is null or link_path ~ '^/(org|dashboard)(/[a-z0-9/_-]*)?$'),
  dedupe_key text check (dedupe_key is null or char_length(dedupe_key) between 3 and 200),
  expires_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((audience = 'user') = (recipient_membership_id is not null)),
  check ((audience = 'role') = (recipient_role_id is not null)),
  check (audience <> 'branch' or branch_id is not null),
  check (audience <> 'organization' or branch_id is null),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, branch_id) references public.branches(organization_id, id),
  foreign key (organization_id, recipient_membership_id)
    references public.organization_memberships(organization_id, id) on delete cascade,
  foreign key (organization_id, recipient_role_id) references public.roles(organization_id, id),
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id)
);
create unique index notifications_dedupe_idx
  on public.notifications (organization_id, dedupe_key) where dedupe_key is not null;
create index notifications_org_created_idx
  on public.notifications (organization_id, created_at desc);
create index notifications_recipient_idx
  on public.notifications (organization_id, recipient_membership_id, created_at desc)
  where recipient_membership_id is not null;
create index notifications_branch_idx
  on public.notifications (organization_id, branch_id, created_at desc)
  where branch_id is not null;

-- Per-member state, so role/branch/organization audiences still get
-- individual read/archive tracking and unread counters.
create table public.notification_reads (
  organization_id uuid not null,
  notification_id uuid not null,
  membership_id uuid not null,
  read_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (notification_id, membership_id),
  unique (organization_id, notification_id, membership_id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, notification_id)
    references public.notifications(organization_id, id) on delete cascade,
  foreign key (organization_id, membership_id)
    references public.organization_memberships(organization_id, id) on delete cascade
);
create index notification_reads_member_idx
  on public.notification_reads (organization_id, membership_id, archived_at, read_at);

-- ---------------------------------------------------------------- visibility
-- The single rule every read path shares. The caller must be an active
-- member of the notification's organization (current_membership also
-- requires an active organization and account), pass the optional
-- required_permission gate in the notification's branch, and belong
-- to the addressed audience.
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
            and (ur.scope_type = 'organization'
                 or (_n.branch_id is not null and ur.scope_type = 'branch'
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

-- ---------------------------------------------------------------- event triggers
-- Absence summary when an attendance session closes/approves. Counts
-- only, never student names, gated to attendance.view in the branch.
create or replace function public.notify_attendance_closed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _absent integer; _late integer; _section text;
begin
  if new.status in ('closed','approved') and old.status is distinct from new.status then
    select count(*) filter (where status = 'absent'),
           count(*) filter (where status = 'late')
      into _absent, _late
      from public.attendance_records where session_id = new.id;
    if coalesce(_absent, 0) + coalesce(_late, 0) > 0 then
      select name into _section from public.class_sections where id = new.class_section_id;
      perform public.emit_notification(
        new.organization_id, new.branch_id, 'branch', null, null,
        'attendance.view', 'attendance_absence', 'warning',
        'غياب وتأخير في شعبة ' || coalesce(_section, ''),
        'Absence and lateness in section ' || coalesce(_section, ''),
        'غائب: ' || _absent || ' · متأخر: ' || _late || ' · التاريخ: ' || new.session_date::text,
        'Absent: ' || _absent || ' · Late: ' || _late || ' · Date: ' || new.session_date::text,
        'attendance_session', new.id, '/org/attendance',
        'attendance:' || new.id::text || ':' || new.status);
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.notify_attendance_closed()
  from public, anon, authenticated;
create trigger attendance_sessions_notify
  after update of status on public.attendance_sessions
  for each row execute function public.notify_attendance_closed();

-- Invoice issued: finance.view in the invoice branch only.
create or replace function public.notify_invoice_issued() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status = 'issued'
     and (tg_op = 'INSERT' or old.status is distinct from 'issued') then
    perform public.emit_notification(
      new.organization_id, new.branch_id, 'branch', null, null,
      'finance.view', 'invoice_issued', 'info',
      'صدرت فاتورة ' || new.invoice_number,
      'Invoice ' || new.invoice_number || ' issued',
      'المبلغ المستحق: ' || new.balance::text || ' ' || new.currency_code
        || coalesce(' · الاستحقاق: ' || new.due_date::text, ''),
      'Amount due: ' || new.balance::text || ' ' || new.currency_code
        || coalesce(' · Due: ' || new.due_date::text, ''),
      'student_invoice', new.id, '/org/fees',
      'invoice-issued:' || new.id::text);
  end if;
  return new;
end $$;
revoke execute on function public.notify_invoice_issued()
  from public, anon, authenticated;
create trigger student_invoices_notify
  after insert or update of status on public.student_invoices
  for each row execute function public.notify_invoice_issued();

-- Results published: grades.view in the assessment branch only.
create or replace function public.notify_grades_published() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _subject text; _section text;
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    select name into _subject from public.subjects where id = new.subject_id;
    select name into _section from public.class_sections where id = new.class_section_id;
    perform public.emit_notification(
      new.organization_id, new.branch_id, 'branch', null, null,
      'grades.view', 'grades_published', 'success',
      'نُشرت نتائج ' || coalesce(_subject, ''),
      'Results published: ' || coalesce(_subject, ''),
      'الشعبة: ' || coalesce(_section, '') || ' · ' || new.title,
      'Section: ' || coalesce(_section, '') || ' · ' || new.title,
      'grade_assessment', new.id, '/org/grades',
      'grades-published:' || new.id::text);
  end if;
  return new;
end $$;
revoke execute on function public.notify_grades_published()
  from public, anon, authenticated;
create trigger grade_assessments_notify
  after update of status on public.grade_assessments
  for each row execute function public.notify_grades_published();

-- Invitation lifecycle: the invitee gets a personal notification
-- (visible once the membership activates); owner/admin roles learn
-- when an invitation is accepted.
create or replace function public.notify_membership_invited() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org_name text; _r record;
begin
  select name into _org_name from public.organizations where id = new.organization_id;
  if tg_op = 'INSERT' and new.status = 'invited' then
    perform public.emit_notification(
      new.organization_id, null, 'user', new.id, null,
      null, 'invitation_received', 'info',
      'دعوة للانضمام إلى ' || coalesce(_org_name, ''),
      'Invitation to join ' || coalesce(_org_name, ''),
      'لديك دعوة عضوية في هذه المؤسسة. أكّد بريدك ثم اقبل الدعوة للبدء.',
      'You have a membership invitation in this organization. Confirm your email, then accept it to begin.',
      'organization_membership', new.id, '/dashboard',
      'invitation:' || new.id::text);
  elsif tg_op = 'UPDATE' and old.status = 'invited' and new.status = 'active' then
    for _r in select id from public.roles
               where organization_id = new.organization_id
                 and scope = 'organization' and key in ('owner','admin')
    loop
      perform public.emit_notification(
        new.organization_id, null, 'role', null, _r.id,
        'users.view', 'invitation_accepted', 'success',
        'قُبلت دعوة عضوية',
        'Membership invitation accepted',
        'انضم عضو جديد إلى المؤسسة بعد قبول دعوته.',
        'A new member joined the organization after accepting their invitation.',
        'organization_membership', new.id, '/org/users',
        'invitation-accepted:' || new.id::text || ':' || _r.id::text);
    end loop;
  end if;
  return new;
end $$;
revoke execute on function public.notify_membership_invited()
  from public, anon, authenticated;
create trigger organization_memberships_notify
  after insert or update of status on public.organization_memberships
  for each row execute function public.notify_membership_invited();

-- ---------------------------------------------------------------- RPCs
-- Manual broadcast. notifications.send is checked in the target
-- branch; organization/role audiences need it organization-wide.
create or replace function public.send_notification(
  _org uuid, _audience text, _branch uuid, _membership uuid, _role uuid,
  _title_ar text, _title_en text, _body_ar text, _body_en text,
  _severity text default 'info', _link_path text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid;
begin
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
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
    if _branch is null or not exists (
      select 1 from public.branches
       where id = _branch and organization_id = _org and status = 'active') then
      raise exception 'BRANCH_NOT_FOUND';
    end if;
    if not public.has_permission(_org, 'notifications.send', _branch) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  else
    if not public.has_permission(_org, 'notifications.send') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    _branch := null;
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

-- Due/overdue installment alerts, generated on demand (the UI calls
-- this when the notification center opens). Deduped per installment,
-- kind and due date; only branches the caller can view in finance.
create or replace function public.generate_due_invoice_notifications(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _created integer := 0; _row record; _id uuid;
begin
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if not public.has_permission_any(_org, 'finance.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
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
     order by n.created_at desc
     limit least(greatest(coalesce(_limit, 50), 1), 200)
     offset greatest(coalesce(_offset, 0), 0);
end $$;

create or replace function public.my_unread_notifications(_org uuid)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _me uuid; _n integer;
begin
  _me := public.current_membership(_org);
  if _me is null then return 0; end if;
  select count(*) into _n
    from public.notifications n
    left join public.notification_reads r
      on r.notification_id = n.id and r.membership_id = _me
   where n.organization_id = _org
     and public.notification_visible(n)
     and r.read_at is null and r.archived_at is null;
  return _n;
end $$;

create or replace function public.set_notification_state(
  _notification uuid, _read boolean, _archived boolean
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _n public.notifications; _me uuid;
begin
  select * into _n from public.notifications where id = _notification;
  if not found or not public.notification_visible(_n) then
    raise exception 'NOTIFICATION_NOT_FOUND';
  end if;
  _me := public.current_membership(_n.organization_id);
  insert into public.notification_reads (
    organization_id, notification_id, membership_id, read_at, archived_at)
  values (_n.organization_id, _notification, _me,
    case when _read then now() end,
    case when _archived then now() end)
  on conflict (notification_id, membership_id) do update set
    read_at = case when _read is null then public.notification_reads.read_at
                   when _read then coalesce(public.notification_reads.read_at, now())
                   else null end,
    archived_at = case when _archived is null then public.notification_reads.archived_at
                       when _archived then coalesce(public.notification_reads.archived_at, now())
                       else null end,
    updated_at = now();
end $$;

create or replace function public.mark_all_notifications_read(_org uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare _me uuid; _n integer;
begin
  _me := public.current_membership(_org);
  if _me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.notifications_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  insert into public.notification_reads (
    organization_id, notification_id, membership_id, read_at)
  select _org, n.id, _me, now()
    from public.notifications n
    left join public.notification_reads r
      on r.notification_id = n.id and r.membership_id = _me
   where n.organization_id = _org
     and public.notification_visible(n)
     and r.read_at is null and r.archived_at is null
  on conflict (notification_id, membership_id) do update
    set read_at = coalesce(public.notification_reads.read_at, now()),
        updated_at = now();
  get diagnostics _n = row_count;
  return _n;
end $$;

-- ---------------------------------------------------------------- global search
-- ⌘K search across the caller's current organization (students,
-- staff, sections, branches) plus every organization the caller
-- belongs to. Each kind re-checks its view permission in the row's
-- branch; LIKE wildcards in the query are escaped.
create or replace function public.global_search(
  _org uuid, _q text, _limit integer default 30
) returns table (
  kind text, id uuid, organization_id uuid, branch_id uuid,
  title text, subtitle text, link_path text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _term text; _like text; _cap integer;
begin
  _term := btrim(coalesce(_q, ''));
  if char_length(_term) < 2 then return; end if;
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
         and (p.full_name ilike _like or coalesce(p.full_name_en, '') ilike _like)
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
         and (p.full_name ilike _like or coalesce(p.full_name_en, '') ilike _like)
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
         and (cs.name ilike _like or cs.code ilike _like)
         and public.has_permission(_org, 'academics.view', cs.branch_id)
       order by cs.name limit 10
    ) sections
    union all
    select * from (
      select 'branch'::text, b.id, b.organization_id, b.id,
             b.name, b.code || ' · ' || b.status, '/org/branches'::text
        from public.branches b
       where b.organization_id = _org and b.status <> 'archived'
         and (b.name ilike _like or b.code ilike _like)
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
         and (o.name ilike _like or coalesce(o.name_en, '') ilike _like
              or o.slug ilike _like)
       order by o.name limit 10
    ) organizations
    limit _cap;
end $$;

-- ---------------------------------------------------------------- advanced reports
-- One permission-gated aggregation per kind; branch scope is checked
-- per row inside the aggregation, never trusted from the client.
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
  if not public.reports_feature_enabled(_org) then
    raise exception 'FEATURE_NOT_ENABLED';
  end if;
  if _from is null or _to is null or _to < _from or _to - _from > 1830 then
    raise exception 'INVALID_REPORT_RANGE';
  end if;
  if _branch is not null and not exists (
    select 1 from public.branches where id = _branch and organization_id = _org) then
    raise exception 'BRANCH_NOT_FOUND';
  end if;
  if not public.has_permission_any(_org, 'reports.view') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if _kind = 'attendance' then
    if not public.has_permission_any(_org, 'attendance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.section_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, cs.name as section_name,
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
         group by b.name, cs.name
      ) r;
  elsif _kind = 'grades' then
    if not public.has_permission_any(_org, 'grades.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.section_name, r.subject_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, cs.name as section_name,
               sub.name as subject_name,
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
         group by b.name, cs.name, sub.name
      ) r;
  elsif _kind = 'finance' then
    if not public.has_permission_any(_org, 'finance.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name,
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
         group by b.id, b.name
      ) r;
  else
    if not public.has_permission_any(_org, 'enrollments.view') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.branch_name, r.status), '[]'::jsonb)
      into _rows
      from (
        select b.name as branch_name, e.status, count(*) as applications,
               count(*) filter (where e.status = 'enrolled') as enrolled
          from public.enrollments e
          join public.branches b
            on b.id = e.branch_id and b.organization_id = e.organization_id
         where e.organization_id = _org
           and e.applied_at::date between _from and _to
           and (_branch is null or e.branch_id = _branch)
           and public.has_permission(_org, 'enrollments.view', e.branch_id)
         group by b.name, e.status
      ) r;
  end if;
  return jsonb_build_object('kind', _kind, 'from', _from, 'to', _to, 'rows', _rows);
end $$;

revoke execute on function public.send_notification(uuid, text, uuid, uuid, uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.send_notification(uuid, text, uuid, uuid, uuid, text, text, text, text, text, text) to authenticated, service_role;
revoke execute on function public.generate_due_invoice_notifications(uuid) from public, anon;
grant execute on function public.generate_due_invoice_notifications(uuid) to authenticated, service_role;
revoke execute on function public.my_notifications(uuid, text, integer, integer) from public, anon;
grant execute on function public.my_notifications(uuid, text, integer, integer) to authenticated, service_role;
revoke execute on function public.my_unread_notifications(uuid) from public, anon;
grant execute on function public.my_unread_notifications(uuid) to authenticated, service_role;
revoke execute on function public.set_notification_state(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_notification_state(uuid, boolean, boolean) to authenticated, service_role;
revoke execute on function public.mark_all_notifications_read(uuid) from public, anon;
grant execute on function public.mark_all_notifications_read(uuid) to authenticated, service_role;
revoke execute on function public.global_search(uuid, text, integer) from public, anon;
grant execute on function public.global_search(uuid, text, integer) to authenticated, service_role;
revoke execute on function public.advanced_report(uuid, text, date, date, uuid) from public, anon;
grant execute on function public.advanced_report(uuid, text, date, date, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- triggers + RLS
alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;
create trigger notifications_audit
  after insert or update or delete on public.notifications
  for each row execute function public.audit_row_change();
create trigger notifications_set_updated_at
  before update on public.notifications
  for each row execute function public.set_updated_at();
create trigger notification_reads_set_updated_at
  before update on public.notification_reads
  for each row execute function public.set_updated_at();

-- Read-only for authenticated; every write is an RPC/trigger above.
-- Revoke first so live default privileges cannot widen access.
revoke all on public.notifications, public.notification_reads
  from public, anon, authenticated;
grant select on public.notifications, public.notification_reads to authenticated;
grant all on public.notifications, public.notification_reads to service_role;

create policy notifications_read on public.notifications for select to authenticated
  using (public.notification_visible(notifications));
create policy notification_reads_read on public.notification_reads for select to authenticated
  using (membership_id = public.current_membership(organization_id));

-- ---------------------------------------------------------------- starter roles
-- Widen only provable starter roles (phase-09 G11 pattern).
insert into public.role_permissions (role_id, permission_key, organization_id)
select r.id, p.key, r.organization_id
  from public.roles r
  join public.permissions p on p.scope = 'organization'
   and p.module in ('notifications','reports')
  join (values
    ('owner', 'مالك المؤسسة', 'Organization owner'),
    ('admin', 'مدير النظام', 'Administrator'),
    ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator'),
    ('branch_manager', 'مدير فرع', 'Branch manager'),
    ('accountant', 'محاسب', 'Accountant'),
    ('registrar', 'مسؤول التسجيل', 'Registrar'),
    ('teacher', 'معلم', 'Teacher'),
    ('viewer', 'مطّلع', 'Viewer')) as starter(key, name_ar, name_en)
    on starter.key = r.key
   and (r.is_system
        or (r.name_ar = starter.name_ar and r.name_en = starter.name_en))
 where r.scope = 'organization' and r.organization_id is not null and (
   r.key in ('owner','admin')
   or (r.key in ('academic_admin','branch_manager')
       and p.key in ('notifications.view','notifications.send','reports.view','reports.export'))
   or (r.key in ('accountant','registrar')
       and p.key in ('notifications.view','reports.view','reports.export'))
   or (r.key = 'teacher' and p.key = 'notifications.view')
   or (r.key = 'viewer' and p.key in ('notifications.view','reports.view')))
on conflict (role_id, permission_key) do nothing;

-- New tenants: same starter set as phase 11 plus notifications/reports.
create or replace function public.create_organization(
  _name text, _name_en text, _slug text, _country text, _currency text, _locale text, _timezone text,
  _owner_name text, _owner_email text, _plan_id uuid, _period_months integer default 12
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org uuid; _person uuid; _membership uuid; _owner_role uuid; _r record; _rid uuid;
begin
  if not public.has_platform_permission('platform.organizations.manage')
     or not public.has_platform_permission('platform.organizations.view')
     or not public.has_platform_permission('platform.subscriptions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if lower(btrim(coalesce(_slug, ''))) in
     ('admin','api','app','auth','dashboard','login','logout','org','platform','public','register','settings','setup','support','www') then
    raise exception 'RESERVED_SLUG';
  end if;
  if coalesce(_owner_email, '') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'INVALID_EMAIL';
  end if;
  if _period_months is null or _period_months < 1 or _period_months > 60 then raise exception 'INVALID_PERIOD'; end if;
  if not exists (select 1 from public.subscription_plans where id = _plan_id and is_active) then raise exception 'PLAN_NOT_FOUND'; end if;

  insert into public.organizations (name, name_en, slug, country_code, currency_code, locale, timezone, contact_email, created_by)
  values (btrim(_name), nullif(btrim(coalesce(_name_en, '')), ''), lower(btrim(_slug)), upper(_country), upper(_currency), _locale, _timezone, lower(btrim(_owner_email)), auth.uid())
  returning id into _org;

  insert into public.organization_settings (organization_id) values (_org);
  insert into public.subscriptions (organization_id, plan_id, status, period_start, period_end, created_by)
  values (_org, _plan_id, 'active', current_date, (current_date + make_interval(months => _period_months))::date, auth.uid());
  -- Only core or in-plan features start enabled (notifications and
  -- reports included only when the plan carries them).
  insert into public.organization_features (organization_id, feature_key, enabled)
  select _org, f.key, true
    from public.platform_features f
    join public.subscription_plans p on p.id = _plan_id
   where f.is_available and (f.is_core or p.features ? f.key);

  for _r in select * from (values
      ('owner', 'مالك المؤسسة', 'Organization owner', true),
      ('admin', 'مدير النظام', 'Administrator', false),
      ('academic_admin', 'مدير الشؤون الأكاديمية', 'Academic administrator', false),
      ('branch_manager', 'مدير فرع', 'Branch manager', false),
      ('accountant', 'محاسب', 'Accountant', false),
      ('registrar', 'مسؤول التسجيل', 'Registrar', false),
      ('teacher', 'معلم', 'Teacher', false),
      ('viewer', 'مطّلع', 'Viewer', false)) as t(key, name_ar, name_en, is_system)
  loop
    insert into public.roles (organization_id, scope, key, name_ar, name_en, is_system, created_by)
    values (_org, 'organization', _r.key, _r.name_ar, _r.name_en, _r.is_system, auth.uid()) returning id into _rid;
    if _r.key = 'owner' then _owner_role := _rid; end if;
    insert into public.role_permissions (role_id, permission_key, organization_id, granted_by)
    select _rid, p.key, _org, auth.uid() from public.permissions p
    where p.scope = 'organization' and (
      _r.key = 'owner'
      or (_r.key = 'admin' and p.key not in ('organizations.manage', 'subscriptions.manage'))
      or (_r.key = 'academic_admin' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','academics.view','academics.manage','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage','notifications.view','notifications.send','reports.view','reports.export'))
      or (_r.key = 'branch_manager' and p.key in
          ('organizations.view','branches.view','branches.update','departments.view','users.view',
           'registration.view','registration.generate','academics.view','students.view','students.manage',
           'staff.view','staff.manage','enrollments.view','enrollments.manage',
           'attendance.view','attendance.record','attendance.approve','attendance.correct',
           'grades.view','grades.record','grades.approve','grades.publish','grades.correct',
           'timetable.view','timetable.manage',
           'finance.view','finance.invoice','finance.collect','notifications.view','notifications.send','reports.view','reports.export'))
      or (_r.key = 'accountant' and p.key in
          ('organizations.view','branches.view','students.view','enrollments.view',
           'finance.view','finance.manage','finance.invoice','finance.collect','finance.correct','notifications.view','reports.view','reports.export'))
      or (_r.key = 'registrar' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','registration.view',
           'registration.generate','registration.import','academics.view','students.view','students.manage',
           'enrollments.view','enrollments.manage','attendance.view','attendance.record','grades.view',
           'timetable.view','finance.view','finance.collect','notifications.view','reports.view','reports.export'))
      or (_r.key = 'teacher' and p.key in
          ('organizations.view','branches.view','departments.view','academics.view','students.view',
           'staff.view','enrollments.view','attendance.view','attendance.record',
           'grades.view','grades.record','timetable.view','notifications.view'))
      or (_r.key = 'viewer' and p.key in
          ('organizations.view','branches.view','departments.view','users.view','roles.view',
           'registration.view','subscriptions.view','academics.view','students.view','staff.view',
           'enrollments.view','attendance.view','grades.view','timetable.view','finance.view','notifications.view','reports.view')));
  end loop;

  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_owner_name), lower(btrim(_owner_email)), auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, lower(btrim(_owner_email)), 'invited', auth.uid()) returning id into _membership;
  insert into public.user_roles (organization_id, membership_id, role_id, scope_type, assigned_by)
  values (_org, _membership, _owner_role, 'organization', auth.uid());

  insert into public.identifier_schemes (organization_id, name, entity_type, prefix, include_year, sequence_length, created_by)
  values (_org, 'أرقام تسجيل الطلاب', 'student', 'STD', true, 5, auth.uid()),
         (_org, 'أرقام تسجيل الموظفين', 'staff', 'EMP', true, 5, auth.uid());
  return _org;
end $$;
revoke execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) from public, anon;
grant execute on function public.create_organization(text,text,text,text,text,text,text,text,text,uuid,integer) to authenticated, service_role;
