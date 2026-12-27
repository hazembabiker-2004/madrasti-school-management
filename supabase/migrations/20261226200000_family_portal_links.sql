-- =====================================================================
-- MADRASTI · family portal links (20261226200000)
-- Server side of the student/guardian page («لي» / «أبنائي»).
--
-- Model, deliberately narrow:
--   * The school (durable students.manage plus durable view authority
--     over the attendance/grades/timetable/finance modules the page
--     exposes, in the student's branch; every linked child's branch
--     for a guardian) creates a one-time,
--     expiring invitation for ONE student or guardian record. The
--     short code is returned exactly once; only its SHA-256 hash is
--     stored. There is no public sign-up path here and no linking by
--     student number/id alone: redeeming needs an authenticated,
--     e-mail-confirmed, active account holding the code.
--   * Redeeming consumes the invitation and creates exactly one
--     portal_account_links row. A link grants NO membership, role or
--     permission; the only data surface it opens is my_portal_page /
--     my_portal_links, which return minimal fields for the linked
--     student (self) or the guardian's linked children only.
--   * The school lists, suspends, reactivates and revokes links and
--     revokes outstanding invitations. Revoked is terminal; a new
--     link needs a new invitation. Every invitation/link row change
--     is audited (audit_row_change; the code and its hash are never
--     copied into the trail — the hash column is not a `code` column
--     and audit metadata carries changed field names only).
--   * Direct table access is select-only under RLS (own link, or a
--     school manager in scope) and the token_hash column is not
--     granted to authenticated at all. All writes go through the
--     security-definer RPCs below; anon gets nothing.
--
-- Local only: applying live stays behind the coordinator's manifest /
-- rollback / backup gates. Rollback:
-- supabase/rollback/26_family_portal_200000_rollback.sql.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- ---------------------------------------------------------------- tables
create table public.portal_link_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  link_kind text not null check (link_kind in ('student','guardian')),
  student_id uuid,
  guardian_id uuid,
  -- SHA-256 hex of the normalized one-time code. The code itself is
  -- returned once by create_portal_link_invitation and never stored.
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  created_by uuid,
  consumed_at timestamptz,
  consumed_by uuid references public.user_accounts(id),
  revoked_at timestamptz,
  revoked_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((link_kind = 'student') = (student_id is not null)),
  check ((link_kind = 'guardian') = (guardian_id is not null)),
  check (expires_at > created_at
         and expires_at <= created_at + interval '30 days'),
  check (consumed_at is null or revoked_at is null),
  check ((consumed_at is null) = (consumed_by is null)),
  check ((revoked_at is null) = (revoked_by is null)),
  unique (token_hash),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, student_id)
    references public.students(organization_id, id) on delete cascade,
  foreign key (organization_id, guardian_id)
    references public.guardians(organization_id, id) on delete cascade,
  foreign key (organization_id, created_by)
    references public.organization_memberships(organization_id, id),
  foreign key (organization_id, revoked_by)
    references public.organization_memberships(organization_id, id)
);
-- One outstanding invitation per target record: creating a new one
-- revokes the previous unconsumed/unrevoked row first (audited).
create unique index portal_link_invitations_one_outstanding_idx
  on public.portal_link_invitations
     (organization_id, link_kind, coalesce(student_id, guardian_id))
  where consumed_at is null and revoked_at is null;
create index portal_link_invitations_org_created_idx
  on public.portal_link_invitations (organization_id, created_at desc);
create index portal_link_invitations_student_fk_idx
  on public.portal_link_invitations (organization_id, student_id);
create index portal_link_invitations_guardian_fk_idx
  on public.portal_link_invitations (organization_id, guardian_id);
create index portal_link_invitations_created_by_fk_idx
  on public.portal_link_invitations (organization_id, created_by);
create index portal_link_invitations_revoked_by_fk_idx
  on public.portal_link_invitations (organization_id, revoked_by);
create index portal_link_invitations_consumed_by_fk_idx
  on public.portal_link_invitations (consumed_by);

create table public.portal_account_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null references public.user_accounts(id) on delete cascade,
  link_kind text not null check (link_kind in ('student','guardian')),
  student_id uuid,
  guardian_id uuid,
  status text not null default 'active'
    check (status in ('active','suspended','revoked')),
  invitation_id uuid,
  linked_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now(),
  status_changed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((link_kind = 'student') = (student_id is not null)),
  check ((link_kind = 'guardian') = (guardian_id is not null)),
  unique (organization_id, id),
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  foreign key (organization_id, student_id)
    references public.students(organization_id, id) on delete cascade,
  foreign key (organization_id, guardian_id)
    references public.guardians(organization_id, id) on delete cascade,
  foreign key (organization_id, invitation_id)
    references public.portal_link_invitations(organization_id, id),
  foreign key (organization_id, status_changed_by)
    references public.organization_memberships(organization_id, id)
);
-- One live (active or suspended) account per target record, and one
-- live link per account+target. Revoking frees the target for a new
-- invitation; the revoked row stays as audited history.
create unique index portal_account_links_one_live_target_idx
  on public.portal_account_links
     (organization_id, link_kind, coalesce(student_id, guardian_id))
  where status <> 'revoked';
create unique index portal_account_links_one_live_account_idx
  on public.portal_account_links
     (organization_id, user_id, link_kind, coalesce(student_id, guardian_id))
  where status <> 'revoked';
create unique index portal_account_links_one_per_invitation_idx
  on public.portal_account_links (invitation_id)
  where invitation_id is not null;
create index portal_account_links_user_idx
  on public.portal_account_links (user_id, organization_id, status);
create index portal_account_links_org_created_idx
  on public.portal_account_links (organization_id, created_at desc);
create index portal_account_links_student_fk_idx
  on public.portal_account_links (organization_id, student_id);
create index portal_account_links_guardian_fk_idx
  on public.portal_account_links (organization_id, guardian_id);
create index portal_account_links_invitation_fk_idx
  on public.portal_account_links (organization_id, invitation_id);
create index portal_account_links_status_by_fk_idx
  on public.portal_account_links (organization_id, status_changed_by);

-- ---------------------------------------------------------------- helpers
-- May the caller administer portal links for this target? Durable
-- students.manage only: a temporary grant must not mint a persistent
-- account link (pentest3 durable-authority rule). A student target
-- needs the permission in the student's branch; a guardian target
-- needs it in every linked (non-archived) child's branch, or
-- organization-wide when the guardian has no linked child yet —
-- mirroring can_manage_guardian, in its durable form.
create or replace function public.portal_target_manageable(
  _org uuid, _link_kind text, _student_id uuid, _guardian_id uuid
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when _link_kind = 'student' and _student_id is not null and _guardian_id is null then
      exists (select 1 from public.students s
               where s.id = _student_id and s.organization_id = _org
                 and public.has_permission_durable(_org, 'students.manage', s.branch_id))
    when _link_kind = 'guardian' and _guardian_id is not null and _student_id is null then
      exists (select 1 from public.guardians g
               where g.id = _guardian_id and g.organization_id = _org)
      and (
        (not exists (select 1 from public.student_guardians sg
                       join public.students s
                         on s.id = sg.student_id and s.organization_id = sg.organization_id
                      where sg.organization_id = _org and sg.guardian_id = _guardian_id
                        and s.status <> 'archived')
         and public.has_permission_durable(_org, 'students.manage'))
        or (exists (select 1 from public.student_guardians sg
                      join public.students s
                        on s.id = sg.student_id and s.organization_id = sg.organization_id
                     where sg.organization_id = _org and sg.guardian_id = _guardian_id
                       and s.status <> 'archived')
            and not exists (select 1 from public.student_guardians sg
                              join public.students s
                                on s.id = sg.student_id and s.organization_id = sg.organization_id
                             where sg.organization_id = _org and sg.guardian_id = _guardian_id
                               and s.status <> 'archived'
                               and not public.has_permission_durable(
                                     _org, 'students.manage', s.branch_id))))
    else false
  end
$$;
revoke execute on function public.portal_target_manageable(uuid, text, uuid, uuid)
  from public, anon;
grant execute on function public.portal_target_manageable(uuid, text, uuid, uuid)
  to authenticated, service_role;

-- Is the target record itself linkable right now? Checked when the
-- invitation is created and again when it is redeemed, so archiving
-- the record in between closes the code without consuming it.
-- Internal only.
create or replace function public.portal_target_valid(
  _org uuid, _link_kind text, _student_id uuid, _guardian_id uuid
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.organizations o
                  where o.id = _org and o.status = 'active')
    and case
      when _link_kind = 'student' and _student_id is not null and _guardian_id is null then
        exists (select 1 from public.students s
                  join public.persons p
                    on p.id = s.person_id and p.organization_id = s.organization_id
                  join public.branches b
                    on b.id = s.branch_id and b.organization_id = s.organization_id
                 where s.id = _student_id and s.organization_id = _org
                   and s.status in ('applicant','enrolled','suspended','graduated')
                   and p.status = 'active' and b.status <> 'archived')
      when _link_kind = 'guardian' and _guardian_id is not null and _student_id is null then
        exists (select 1 from public.guardians g
                  join public.persons p
                    on p.id = g.person_id and p.organization_id = g.organization_id
                 where g.id = _guardian_id and g.organization_id = _org
                   and g.status = 'active' and p.status = 'active')
        and exists (select 1 from public.student_guardians sg
                      join public.students s
                        on s.id = sg.student_id and s.organization_id = sg.organization_id
                      join public.persons p
                        on p.id = s.person_id and p.organization_id = s.organization_id
                     where sg.organization_id = _org and sg.guardian_id = _guardian_id
                       and s.status in ('applicant','enrolled','suspended','graduated')
                       and p.status = 'active')
      else false
    end
$$;
revoke execute on function public.portal_target_valid(uuid, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.portal_target_valid(uuid, text, uuid, uuid)
  to service_role;

-- May the caller GRANT family access to this target? Manageable
-- (above) plus durable view authority over every data module the
-- page exposes, in every branch the target touches: a registrar
-- holding only students.manage must not mint an invitation, redeem
-- it with a personal account and read fees/results they could not
-- read as staff. A disabled module needs no authority (its section
-- is empty on the page). Suspending/revoking a link stays
-- students.manage-only: removing access is never the escalation.
-- Internal only.
create or replace function public.portal_target_grantable(
  _org uuid, _link_kind text, _student_id uuid, _guardian_id uuid
) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with branches as (
    select s.branch_id from public.students s
     where _link_kind = 'student' and s.id = _student_id
       and s.organization_id = _org
    union
    select s.branch_id from public.student_guardians sg
      join public.students s
        on s.id = sg.student_id and s.organization_id = sg.organization_id
     where _link_kind = 'guardian' and sg.guardian_id = _guardian_id
       and sg.organization_id = _org and s.status <> 'archived'
  ), modules(perm, feature) as (
    values ('attendance.view','attendance'), ('grades.view','grades'),
           ('timetable.view','timetable'), ('finance.view','finance')
  )
  select public.portal_target_manageable(_org, _link_kind, _student_id, _guardian_id)
     and exists (select 1 from branches)
     and not exists (
       select 1 from branches b cross join modules m
        where public.org_feature_enabled(_org, m.feature)
          and not public.has_permission_durable(_org, m.perm, b.branch_id))
$$;
revoke execute on function public.portal_target_grantable(uuid, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.portal_target_grantable(uuid, text, uuid, uuid)
  to service_role;

-- The exact student set the caller may see in one organization
-- through active portal links: themselves, or their linked children.
-- Suspended links, suspended accounts, inactive organizations and
-- archived/withdrawn records see nothing. Internal only; the page
-- RPC is the single read surface built on it.
create or replace function public.portal_visible_student_ids(_org uuid)
returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct x.student_id
    from (
      select l.student_id as student_id
        from public.portal_account_links l
        join public.students s
          on s.id = l.student_id and s.organization_id = l.organization_id
        join public.persons p
          on p.id = s.person_id and p.organization_id = s.organization_id
       where l.organization_id = _org and l.user_id = (select auth.uid())
         and l.status = 'active' and l.link_kind = 'student'
         and s.status in ('applicant','enrolled','suspended','graduated')
         and p.status = 'active'
      union
      select sg.student_id
        from public.portal_account_links l
        join public.guardians g
          on g.id = l.guardian_id and g.organization_id = l.organization_id
        join public.persons gp
          on gp.id = g.person_id and gp.organization_id = g.organization_id
        join public.student_guardians sg
          on sg.guardian_id = g.id and sg.organization_id = l.organization_id
        join public.students s
          on s.id = sg.student_id and s.organization_id = sg.organization_id
        join public.persons p
          on p.id = s.person_id and p.organization_id = s.organization_id
       where l.organization_id = _org and l.user_id = (select auth.uid())
         and l.status = 'active' and l.link_kind = 'guardian'
         and g.status = 'active' and gp.status = 'active'
         and s.status in ('applicant','enrolled','suspended','graduated')
         and p.status = 'active'
    ) x
   where exists (select 1 from public.organizations o
                  where o.id = _org and o.status = 'active')
     and exists (select 1 from public.user_accounts ua
                  where ua.id = (select auth.uid()) and ua.status = 'active')
$$;
revoke execute on function public.portal_visible_student_ids(uuid)
  from public, anon, authenticated;
grant execute on function public.portal_visible_student_ids(uuid) to service_role;

-- ---------------------------------------------------------------- guards
-- Shape guards for every write path. Authenticated has no direct
-- insert/update/delete grant on either table, so these bind the RPCs
-- and any trusted writer; auth.uid() null is the trusted-writer path
-- the rest of the schema uses.
create or replace function public.portal_link_invitation_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if auth.uid() is not null then raise exception 'PORTAL_INVITATION_IMMUTABLE'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.consumed_at is not null or new.revoked_at is not null then
      raise exception 'PORTAL_INVITATION_INVALID';
    end if;
    if auth.uid() is not null then
      if not public.portal_target_manageable(
           new.organization_id, new.link_kind, new.student_id, new.guardian_id)
         or new.created_by is distinct from public.current_membership(new.organization_id) then
        raise exception 'FORBIDDEN' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  -- UPDATE: identity is immutable; exactly one terminal transition.
  if new.organization_id is distinct from old.organization_id
     or new.link_kind is distinct from old.link_kind
     or new.student_id is distinct from old.student_id
     or new.guardian_id is distinct from old.guardian_id
     or new.token_hash is distinct from old.token_hash
     or new.expires_at is distinct from old.expires_at
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'PORTAL_INVITATION_IMMUTABLE';
  end if;
  if old.consumed_at is not null or old.revoked_at is not null then
    if new.consumed_at is distinct from old.consumed_at
       or new.consumed_by is distinct from old.consumed_by
       or new.revoked_at is distinct from old.revoked_at
       or new.revoked_by is distinct from old.revoked_by then
      raise exception 'PORTAL_INVITATION_IMMUTABLE';
    end if;
    return new;
  end if;
  if new.consumed_at is not null then
    if new.consumed_by is null or new.revoked_at is not null
       or new.consumed_at > old.expires_at
       or new.consumed_at > now() + interval '5 minutes' then
      raise exception 'PORTAL_INVITATION_INVALID';
    end if;
  elsif new.revoked_at is not null then
    if new.revoked_by is null then
      raise exception 'PORTAL_INVITATION_INVALID';
    end if;
    if auth.uid() is not null
       and not public.portal_target_manageable(
             old.organization_id, old.link_kind, old.student_id, old.guardian_id) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.portal_link_invitation_guard()
  from public, anon, authenticated;

create or replace function public.portal_account_link_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if auth.uid() is not null then raise exception 'PORTAL_LINK_IMMUTABLE'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'active' then raise exception 'PORTAL_LINK_INVALID'; end if;
    -- A link minted from an invitation must match the consumed
    -- invitation exactly: same organization, kind, target and account.
    if new.invitation_id is not null and not exists (
      select 1 from public.portal_link_invitations i
       where i.id = new.invitation_id
         and i.organization_id = new.organization_id
         and i.link_kind = new.link_kind
         and i.student_id is not distinct from new.student_id
         and i.guardian_id is not distinct from new.guardian_id
         and i.consumed_at is not null
         and i.consumed_by = new.user_id) then
      raise exception 'PORTAL_LINK_INVALID';
    end if;
    return new;
  end if;
  if new.organization_id is distinct from old.organization_id
     or new.user_id is distinct from old.user_id
     or new.link_kind is distinct from old.link_kind
     or new.student_id is distinct from old.student_id
     or new.guardian_id is distinct from old.guardian_id
     or new.invitation_id is distinct from old.invitation_id
     or new.linked_at is distinct from old.linked_at
     or new.created_at is distinct from old.created_at then
    raise exception 'PORTAL_LINK_IMMUTABLE';
  end if;
  if new.status is distinct from old.status then
    if not ((old.status = 'active' and new.status in ('suspended','revoked'))
            or (old.status = 'suspended' and new.status in ('active','revoked'))) then
      raise exception 'PORTAL_LINK_INVALID_TRANSITION';
    end if;
    if auth.uid() is not null then
      if not public.portal_target_manageable(
           old.organization_id, old.link_kind, old.student_id, old.guardian_id)
         or new.status_changed_by is distinct from
              public.current_membership(old.organization_id) then
        raise exception 'FORBIDDEN' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.portal_account_link_guard()
  from public, anon, authenticated;

create trigger portal_link_invitations_guard
  before insert or update or delete on public.portal_link_invitations
  for each row execute function public.portal_link_invitation_guard();
create trigger portal_account_links_guard
  before insert or update or delete on public.portal_account_links
  for each row execute function public.portal_account_link_guard();
create trigger portal_link_invitations_set_updated_at
  before update on public.portal_link_invitations
  for each row execute function public.set_updated_at();
create trigger portal_account_links_set_updated_at
  before update on public.portal_account_links
  for each row execute function public.set_updated_at();
-- Every link/invitation change is audited. audit_row_change copies
-- only changed field names plus descriptive non-secret fields; the
-- token hash is never copied (it is not a `code` column).
create trigger portal_link_invitations_audit
  after insert or update or delete on public.portal_link_invitations
  for each row execute function public.audit_row_change();
create trigger portal_account_links_audit
  after insert or update or delete on public.portal_account_links
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------- RLS
alter table public.portal_link_invitations enable row level security;
alter table public.portal_account_links enable row level security;
revoke all on public.portal_link_invitations from public, anon, authenticated;
revoke all on public.portal_account_links from public, anon, authenticated;
-- Select-only, and token_hash is withheld from authenticated entirely:
-- a school manager can list invitation metadata, never a usable hash.
grant select (id, organization_id, link_kind, student_id, guardian_id,
              expires_at, created_by, consumed_at, consumed_by,
              revoked_at, revoked_by, created_at, updated_at)
  on public.portal_link_invitations to authenticated;
grant select on public.portal_account_links to authenticated;
grant select, insert, update, delete
  on public.portal_link_invitations, public.portal_account_links to service_role;

create policy portal_link_invitations_read on public.portal_link_invitations
  for select to authenticated
  using (public.portal_target_manageable(
           organization_id, link_kind, student_id, guardian_id));
create policy portal_account_links_read on public.portal_account_links
  for select to authenticated
  using ((user_id = (select auth.uid())
          and exists (select 1 from public.user_accounts ua
                       where ua.id = (select auth.uid()) and ua.status = 'active'))
         or public.portal_target_manageable(
              organization_id, link_kind, student_id, guardian_id));

-- ---------------------------------------------------------------- school RPCs
-- Create a one-time invitation. Returns the short code exactly once
-- (XXXX-XXXX-XXXX-XXXX, 64 bits from gen_random_uuid); only its
-- SHA-256 hash is stored. An inaccessible or invented target answers
-- PORTAL_TARGET_NOT_FOUND either way (no UUID oracle, F5 pattern).
create or replace function public.create_portal_link_invitation(
  _org uuid, _link_kind text,
  _student_id uuid default null, _guardian_id uuid default null,
  _expires_in_hours integer default 72
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _me uuid; _count integer; _raw text; _hash text; _id uuid;
  _expires timestamptz; _attempt integer := 0;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if _link_kind is null or _link_kind not in ('student','guardian')
     or (_link_kind = 'student') <> (_student_id is not null)
     or (_link_kind = 'guardian') <> (_guardian_id is not null)
     or _expires_in_hours is null
     or _expires_in_hours not between 1 and 720 then
    raise exception 'PORTAL_INVITATION_INVALID';
  end if;
  if not public.portal_target_grantable(_org, _link_kind, _student_id, _guardian_id)
     or not public.portal_target_valid(_org, _link_kind, _student_id, _guardian_id) then
    raise exception 'PORTAL_TARGET_NOT_FOUND';
  end if;
  _me := public.current_membership(_org);
  -- Creation rate limit per creator account, serialized like the
  -- registration-code cap (pentest5 item 7).
  perform pg_advisory_xact_lock(
    hashtextextended('portal-invite-create:' || auth.uid()::text, 0));
  select count(*) into _count
    from public.portal_link_invitations i
    join public.organization_memberships m on m.id = i.created_by
   where m.user_id = auth.uid() and i.created_at > now() - interval '1 hour';
  if _count >= 60 then raise exception 'PORTAL_RATE_LIMITED'; end if;
  select count(*) into _count
    from public.portal_link_invitations i
    join public.organization_memberships m on m.id = i.created_by
   where m.user_id = auth.uid() and i.created_at > now() - interval '24 hours';
  if _count >= 300 then raise exception 'PORTAL_RATE_LIMITED'; end if;
  if exists (select 1 from public.portal_account_links l
              where l.organization_id = _org and l.link_kind = _link_kind
                and l.student_id is not distinct from _student_id
                and l.guardian_id is not distinct from _guardian_id
                and l.status <> 'revoked') then
    raise exception 'PORTAL_ALREADY_LINKED';
  end if;
  -- One outstanding code per target: the previous one dies here,
  -- audited, before the new one is minted.
  update public.portal_link_invitations
     set revoked_at = now(), revoked_by = _me
   where organization_id = _org and link_kind = _link_kind
     and student_id is not distinct from _student_id
     and guardian_id is not distinct from _guardian_id
     and consumed_at is null and revoked_at is null;
  _expires := now() + make_interval(hours => _expires_in_hours);
  loop
    _attempt := _attempt + 1;
    _raw := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
    _hash := encode(sha256(convert_to(_raw, 'UTF8')), 'hex');
    begin
      insert into public.portal_link_invitations
        (organization_id, link_kind, student_id, guardian_id,
         token_hash, expires_at, created_by)
      values (_org, _link_kind, _student_id, _guardian_id,
              _hash, _expires, _me)
      returning id into _id;
      exit;
    exception when unique_violation then
      if _attempt >= 5 then raise; end if;
    end;
  end loop;
  return jsonb_build_object(
    'invitation_id', _id,
    'code', substr(_raw, 1, 4) || '-' || substr(_raw, 5, 4) || '-'
            || substr(_raw, 9, 4) || '-' || substr(_raw, 13, 4),
    'expires_at', _expires,
    'organization_id', _org,
    'link_kind', _link_kind,
    'student_id', _student_id,
    'guardian_id', _guardian_id);
end $$;
revoke execute on function public.create_portal_link_invitation(uuid, text, uuid, uuid, integer)
  from public, anon;
grant execute on function public.create_portal_link_invitation(uuid, text, uuid, uuid, integer)
  to authenticated, service_role;

-- Revoke an outstanding invitation (idempotent for an already
-- revoked one). Inaccessible and invented ids answer alike.
create or replace function public.revoke_portal_link_invitation(_invitation uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare _inv public.portal_link_invitations%rowtype;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  select * into _inv from public.portal_link_invitations
   where id = _invitation for update;
  if _inv.id is null
     or not public.portal_target_manageable(
          _inv.organization_id, _inv.link_kind, _inv.student_id, _inv.guardian_id) then
    raise exception 'PORTAL_INVITATION_NOT_FOUND';
  end if;
  if _inv.consumed_at is not null then
    raise exception 'PORTAL_INVITATION_CONSUMED';
  end if;
  if _inv.revoked_at is null then
    update public.portal_link_invitations
       set revoked_at = now(),
           revoked_by = public.current_membership(_inv.organization_id)
     where id = _inv.id;
  end if;
  return jsonb_build_object('invitation_id', _inv.id, 'state', 'revoked');
end $$;
revoke execute on function public.revoke_portal_link_invitation(uuid) from public, anon;
grant execute on function public.revoke_portal_link_invitation(uuid)
  to authenticated, service_role;

-- Suspend / reactivate / revoke a link. Revoked is terminal.
create or replace function public.set_portal_account_link_status(
  _link uuid, _status text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare _row public.portal_account_links%rowtype;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if _status is null or _status not in ('active','suspended','revoked') then
    raise exception 'PORTAL_LINK_INVALID';
  end if;
  select * into _row from public.portal_account_links
   where id = _link for update;
  if _row.id is null
     or not public.portal_target_manageable(
          _row.organization_id, _row.link_kind, _row.student_id, _row.guardian_id) then
    raise exception 'PORTAL_LINK_NOT_FOUND';
  end if;
  if _row.status is distinct from _status then
    if not ((_row.status = 'active' and _status in ('suspended','revoked'))
            or (_row.status = 'suspended' and _status in ('active','revoked'))) then
      raise exception 'PORTAL_LINK_INVALID_TRANSITION';
    end if;
    if _status = 'active'
       and not public.portal_target_grantable(
             _row.organization_id, _row.link_kind, _row.student_id, _row.guardian_id) then
      raise exception 'PORTAL_LINK_NOT_FOUND';
    end if;
    update public.portal_account_links
       set status = _status, status_changed_at = now(),
           status_changed_by = public.current_membership(_row.organization_id)
     where id = _row.id;
    _row.status := _status;
  end if;
  return jsonb_build_object('link_id', _row.id, 'status', _row.status);
end $$;
revoke execute on function public.set_portal_account_link_status(uuid, text)
  from public, anon;
grant execute on function public.set_portal_account_link_status(uuid, text)
  to authenticated, service_role;

-- School-side listing: links and invitations the caller may
-- administer in one organization, optionally for one target.
-- Metadata only — never a code or hash. Rows outside the caller's
-- durable scope are simply absent.
create or replace function public.list_portal_account_links(
  _org uuid, _student_id uuid default null, _guardian_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'links', coalesce((
      select jsonb_agg(row_data order by created_at desc)
        from (
          select l.created_at,
                 jsonb_build_object(
                   'link_id', l.id, 'link_kind', l.link_kind,
                   'student_id', l.student_id, 'guardian_id', l.guardian_id,
                   'target_name', p.full_name, 'target_name_en', p.full_name_en,
                   'user_id', l.user_id, 'account_email', ua.email,
                   'account_display_name', ua.display_name,
                   'status', l.status, 'linked_at', l.linked_at,
                   'status_changed_at', l.status_changed_at) as row_data
            from public.portal_account_links l
            left join public.students s
              on s.id = l.student_id and s.organization_id = l.organization_id
            left join public.guardians g
              on g.id = l.guardian_id and g.organization_id = l.organization_id
            join public.persons p
              on p.id = coalesce(s.person_id, g.person_id)
             and p.organization_id = l.organization_id
            join public.user_accounts ua on ua.id = l.user_id
           where l.organization_id = _org
             and (_student_id is null or l.student_id = _student_id)
             and (_guardian_id is null or l.guardian_id = _guardian_id)
             and public.portal_target_manageable(
                   l.organization_id, l.link_kind, l.student_id, l.guardian_id)
           order by l.created_at desc
           limit 200) rows), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(row_data order by created_at desc)
        from (
          select i.created_at,
                 jsonb_build_object(
                   'invitation_id', i.id, 'link_kind', i.link_kind,
                   'student_id', i.student_id, 'guardian_id', i.guardian_id,
                   'target_name', p.full_name, 'target_name_en', p.full_name_en,
                   'state', case when i.consumed_at is not null then 'consumed'
                                 when i.revoked_at is not null then 'revoked'
                                 when i.expires_at <= now() then 'expired'
                                 else 'pending' end,
                   'expires_at', i.expires_at,
                   'consumed_at', i.consumed_at,
                   'revoked_at', i.revoked_at,
                   'created_at', i.created_at) as row_data
            from public.portal_link_invitations i
            left join public.students s
              on s.id = i.student_id and s.organization_id = i.organization_id
            left join public.guardians g
              on g.id = i.guardian_id and g.organization_id = i.organization_id
            join public.persons p
              on p.id = coalesce(s.person_id, g.person_id)
             and p.organization_id = i.organization_id
           where i.organization_id = _org
             and (_student_id is null or i.student_id = _student_id)
             and (_guardian_id is null or i.guardian_id = _guardian_id)
             and public.portal_target_manageable(
                   i.organization_id, i.link_kind, i.student_id, i.guardian_id)
           order by i.created_at desc
           limit 200) rows), '[]'::jsonb));
end $$;
revoke execute on function public.list_portal_account_links(uuid, uuid, uuid)
  from public, anon;
grant execute on function public.list_portal_account_links(uuid, uuid, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------- redeem
-- Redeem a one-time code with the signed-in account. Invalid,
-- expired, revoked and consumed codes all answer the same
-- {ok:false,error:'PORTAL_CODE_INVALID'} — no state oracle — and the
-- attempt is counted (activity_logs) before returning, so the cap
-- cannot be rolled back by raising. The code alone is never enough
-- without an authenticated, e-mail-confirmed, active account.
create or replace function public.redeem_portal_link_invitation(_code text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _uid uuid := auth.uid(); _email text;
  _normalized text; _hash text; _count integer;
  _inv public.portal_link_invitations%rowtype; _link uuid;
  _result text;
begin
  if _uid is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if not public.caller_email_confirmed() then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  _email := lower(nullif(auth.jwt()->>'email', ''));
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(coalesce(_email, ''), '@', 1))
  on conflict (id) do nothing;
  if exists (select 1 from public.user_accounts
              where id = _uid and status <> 'active') then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = '42501';
  end if;
  -- Attempt cap: 10 per account per 10 minutes, serialized per
  -- account so parallel guesses cannot race the count.
  perform pg_advisory_xact_lock(
    hashtextextended('portal-redeem:' || _uid::text, 0));
  select count(*) into _count from public.activity_logs
   where user_id = _uid and activity = 'portal.redeem_attempt'
     and created_at > now() - interval '10 minutes';
  if _count >= 10 then
    return jsonb_build_object('ok', false, 'error', 'PORTAL_RATE_LIMITED');
  end if;
  _normalized := upper(regexp_replace(coalesce(_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if _normalized ~ '^[0-9A-F]{16}$' then
    _hash := encode(sha256(convert_to(_normalized, 'UTF8')), 'hex');
    select * into _inv from public.portal_link_invitations
     where token_hash = _hash for update;
  end if;
  if _inv.id is null or _inv.consumed_at is not null
     or _inv.revoked_at is not null or _inv.expires_at <= now()
     or not public.portal_target_valid(
          _inv.organization_id, _inv.link_kind, _inv.student_id, _inv.guardian_id) then
    _result := 'invalid';
  elsif exists (select 1 from public.portal_account_links l
                 where l.organization_id = _inv.organization_id
                   and l.link_kind = _inv.link_kind
                   and l.student_id is not distinct from _inv.student_id
                   and l.guardian_id is not distinct from _inv.guardian_id
                   and l.status <> 'revoked') then
    _result := 'already_linked';
  else
    _result := 'ok';
  end if;
  insert into public.activity_logs (organization_id, user_id, activity, metadata)
  values (_inv.organization_id, _uid, 'portal.redeem_attempt',
          jsonb_build_object('result', _result));
  if _result = 'invalid' then
    return jsonb_build_object('ok', false, 'error', 'PORTAL_CODE_INVALID');
  end if;
  if _result = 'already_linked' then
    return jsonb_build_object('ok', false, 'error', 'PORTAL_ALREADY_LINKED');
  end if;
  update public.portal_link_invitations
     set consumed_at = now(), consumed_by = _uid
   where id = _inv.id;
  insert into public.portal_account_links
    (organization_id, user_id, link_kind, student_id, guardian_id,
     status, invitation_id)
  values (_inv.organization_id, _uid, _inv.link_kind, _inv.student_id,
          _inv.guardian_id, 'active', _inv.id)
  returning id into _link;
  return jsonb_build_object(
    'ok', true, 'link_id', _link,
    'organization_id', _inv.organization_id,
    'link_kind', _inv.link_kind,
    'student_id', _inv.student_id,
    'guardian_id', _inv.guardian_id);
end $$;
revoke execute on function public.redeem_portal_link_invitation(text) from public, anon;
grant execute on function public.redeem_portal_link_invitation(text)
  to authenticated, service_role;

-- ---------------------------------------------------------------- family reads
-- The caller's own live links across organizations, so the interface
-- can discover which schools this account is linked to. Revoked
-- links are history and are not returned.
create or replace function public.my_portal_links() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'link_id', l.id, 'organization_id', o.id,
             'organization_name', o.name, 'organization_name_en', o.name_en,
             'organization_status', o.status,
             'link_kind', l.link_kind,
             'student_id', l.student_id, 'guardian_id', l.guardian_id,
             'target_name', p.full_name, 'target_name_en', p.full_name_en,
             'status', l.status, 'linked_at', l.linked_at)
           order by o.name, l.created_at)
      from public.portal_account_links l
      join public.organizations o on o.id = l.organization_id
      left join public.students s
        on s.id = l.student_id and s.organization_id = l.organization_id
      left join public.guardians g
        on g.id = l.guardian_id and g.organization_id = l.organization_id
      join public.persons p
        on p.id = coalesce(s.person_id, g.person_id)
       and p.organization_id = l.organization_id
      join public.user_accounts ua
        on ua.id = l.user_id and ua.status = 'active'
     where l.user_id = auth.uid() and l.status in ('active','suspended')),
    '[]'::jsonb);
end $$;
revoke execute on function public.my_portal_links() from public, anon;
grant execute on function public.my_portal_links() to authenticated, service_role;

-- One student's page, or one guardian's children, in one
-- organization. Minimal fields only: no notes, addresses, phones,
-- national ids, staff ids or other students. Published results only;
-- draft/cancelled invoices never appear; a disabled module returns
-- its section empty with the feature flag false (honest state, not
-- an error). Notifications are limited to organization/branch
-- announcements for the child's branch (sent after linking) and
-- invoice/results snapshots whose entity belongs to a visible
-- student; staff role/user audiences and aggregate attendance
-- snapshots never reach the family page.
create or replace function public.my_portal_page(_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  _org_row public.organizations%rowtype;
  _today date;
  _feat_attendance boolean; _feat_grades boolean;
  _feat_timetable boolean; _feat_finance boolean;
  _feat_notifications boolean;
  _links jsonb; _students jsonb; _notifications jsonb;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  select * into _org_row from public.organizations where id = _org;
  select coalesce(jsonb_agg(jsonb_build_object(
           'link_id', l.id, 'link_kind', l.link_kind,
           'student_id', l.student_id, 'guardian_id', l.guardian_id,
           'target_name', p.full_name, 'target_name_en', p.full_name_en,
           'status', l.status, 'linked_at', l.linked_at)
         order by l.created_at), '[]'::jsonb)
    into _links
    from public.portal_account_links l
    left join public.students s
      on s.id = l.student_id and s.organization_id = l.organization_id
    left join public.guardians g
      on g.id = l.guardian_id and g.organization_id = l.organization_id
    join public.persons p
      on p.id = coalesce(s.person_id, g.person_id)
     and p.organization_id = l.organization_id
    join public.user_accounts ua
      on ua.id = l.user_id and ua.status = 'active'
   where l.organization_id = _org and l.user_id = auth.uid()
     and l.status in ('active','suspended');
  -- No link (or an invented organization): the same empty page, so
  -- the response never confirms that an organization exists.
  if _org_row.id is null or jsonb_array_length(_links) = 0 then
    return jsonb_build_object(
      'organization', null, 'links', '[]'::jsonb,
      'students', '[]'::jsonb, 'notifications', '[]'::jsonb,
      'features', jsonb_build_object(
        'attendance', false, 'grades', false, 'timetable', false,
        'finance', false, 'notifications', false));
  end if;
  _today := (now() at time zone coalesce(nullif(btrim(_org_row.timezone), ''),
                                         'Africa/Khartoum'))::date;
  _feat_attendance := public.org_feature_enabled(_org, 'attendance');
  _feat_grades := public.org_feature_enabled(_org, 'grades');
  _feat_timetable := public.org_feature_enabled(_org, 'timetable');
  _feat_finance := public.org_feature_enabled(_org, 'finance');
  _feat_notifications := public.org_feature_enabled(_org, 'notifications');

  select coalesce(jsonb_agg(student_data order by student_name), '[]'::jsonb)
    into _students
    from (
      select p.full_name as student_name,
             jsonb_build_object(
               'student_id', s.id,
               'name', p.full_name, 'name_en', p.full_name_en,
               'status', s.status,
               'is_self', exists (select 1 from public.portal_account_links l
                                   where l.organization_id = _org
                                     and l.user_id = auth.uid()
                                     and l.status = 'active'
                                     and l.link_kind = 'student'
                                     and l.student_id = s.id),
               'relationship', (
                 select sg.relationship
                   from public.portal_account_links l
                   join public.student_guardians sg
                     on sg.guardian_id = l.guardian_id
                    and sg.organization_id = l.organization_id
                    and sg.student_id = s.id
                  where l.organization_id = _org and l.user_id = auth.uid()
                    and l.status = 'active' and l.link_kind = 'guardian'
                  limit 1),
               'branch', jsonb_build_object(
                 'id', b.id, 'name', b.name),
               'section', (
                 select jsonb_build_object(
                          'id', cs.id, 'name', cs.name, 'code', cs.code,
                          'grade_level_name', gl.name,
                          'grade_level_name_en', gl.name_en,
                          'academic_year_id', e.academic_year_id,
                          'enrollment_status', e.status)
                   from public.enrollments e
                   join public.class_sections cs
                     on cs.id = e.class_section_id
                    and cs.organization_id = e.organization_id
                   join public.grade_levels gl
                     on gl.id = cs.grade_level_id
                    and gl.organization_id = cs.organization_id
                   left join public.academic_years ay
                     on ay.id = e.academic_year_id
                    and ay.organization_id = e.organization_id
                  where e.organization_id = _org and e.student_id = s.id
                    and e.class_section_id is not null
                    and e.status in ('enrolled','accepted')
                  order by (e.status = 'enrolled') desc,
                           coalesce(ay.is_current, false) desc,
                           e.created_at desc
                  limit 1),
               'attendance_today', case when not _feat_attendance
                 then '[]'::jsonb else coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'session_id', ses.id,
                          'session_type', ses.session_type,
                          'period_number', ses.period_number,
                          'session_status', ses.status,
                          'status', r.status,
                          'minutes_late', r.minutes_late)
                        order by ses.period_number nulls first, ses.created_at)
                   from public.attendance_records r
                   join public.attendance_sessions ses
                     on ses.id = r.session_id
                    and ses.organization_id = r.organization_id
                  where r.organization_id = _org and r.student_id = s.id
                    and ses.session_date = _today), '[]'::jsonb) end,
               'timetable', case when not _feat_timetable
                 then '[]'::jsonb else coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', t.id, 'day_of_week', t.day_of_week,
                          'period', t.period,
                          'starts_at', t.starts_at, 'ends_at', t.ends_at,
                          'subject_name', sub.name,
                          'subject_name_en', sub.name_en,
                          'room_name', room.name)
                        order by t.day_of_week, t.period)
                   from public.enrollments e
                   join public.timetable_entries t
                     on t.class_section_id = e.class_section_id
                    and t.organization_id = e.organization_id
                    and t.academic_year_id = e.academic_year_id
                    and t.status = 'active'
                   join public.subjects sub
                     on sub.id = t.subject_id
                    and sub.organization_id = t.organization_id
                   left join public.timetable_rooms room
                     on room.id = t.room_id
                    and room.organization_id = t.organization_id
                  where e.organization_id = _org and e.student_id = s.id
                    and e.status = 'enrolled'
                    and e.id = (
                      select e2.id from public.enrollments e2
                        left join public.academic_years ay2
                          on ay2.id = e2.academic_year_id
                         and ay2.organization_id = e2.organization_id
                       where e2.organization_id = _org
                         and e2.student_id = s.id
                         and e2.status = 'enrolled'
                         and e2.class_section_id is not null
                       order by coalesce(ay2.is_current, false) desc,
                                e2.created_at desc
                       limit 1)
                    and (not exists (select 1 from public.academic_terms at2
                                      where at2.organization_id = _org
                                        and at2.academic_year_id = e.academic_year_id
                                        and at2.status = 'active')
                         or t.academic_term_id in (
                              select at3.id from public.academic_terms at3
                               where at3.organization_id = _org
                                 and at3.academic_year_id = e.academic_year_id
                                 and at3.status = 'active'))),
                 '[]'::jsonb) end,
               'results', case when not _feat_grades
                 then '[]'::jsonb else coalesce((
                 select jsonb_agg(row_data order by assessment_date desc, title)
                   from (
                     select a.assessment_date, a.title,
                            jsonb_build_object(
                              'assessment_id', a.id, 'title', a.title,
                              'kind', a.kind,
                              'subject_name', sub.name,
                              'subject_name_en', sub.name_en,
                              'status', sc.status, 'score', sc.score,
                              'max_score', a.max_score,
                              'assessment_date', a.assessment_date,
                              'published_at', a.published_at) as row_data
                       from public.grade_scores sc
                       join public.grade_assessments a
                         on a.id = sc.assessment_id
                        and a.organization_id = sc.organization_id
                        and a.status = 'published'
                       join public.subjects sub
                         on sub.id = a.subject_id
                        and sub.organization_id = a.organization_id
                      where sc.organization_id = _org
                        and sc.student_id = s.id
                        and sc.status is not null
                      order by a.assessment_date desc, a.title
                      limit 20) rows), '[]'::jsonb) end,
               'fees', case when not _feat_finance
                 then jsonb_build_object(
                        'total_outstanding', 0, 'currency_code', null,
                        'invoices', '[]'::jsonb, 'payments', '[]'::jsonb)
                 else jsonb_build_object(
                   'total_outstanding', coalesce((
                     select sum(i.balance) from public.student_invoices i
                      where i.organization_id = _org and i.student_id = s.id
                        and i.status in ('issued','partially_paid')), 0),
                   'currency_code', (
                     select i.currency_code from public.student_invoices i
                      where i.organization_id = _org and i.student_id = s.id
                        and i.status in ('issued','partially_paid','paid')
                      order by i.created_at desc limit 1),
                   'invoices', coalesce((
                     select jsonb_agg(row_data order by created_at desc)
                       from (
                         select i.created_at,
                                jsonb_build_object(
                                  'id', i.id,
                                  'invoice_number', i.invoice_number,
                                  'status', i.status, 'total', i.total,
                                  'paid_total', i.paid_total,
                                  'balance', i.balance,
                                  'currency_code', i.currency_code,
                                  'issued_on', i.issued_on,
                                  'due_date', i.due_date,
                                  'installments', coalesce((
                                    select jsonb_agg(jsonb_build_object(
                                             'seq', x.seq,
                                             'due_date', x.due_date,
                                             'amount', x.amount,
                                             'paid_amount', x.paid_amount,
                                             'status', x.status)
                                           order by x.seq)
                                      from public.invoice_installments x
                                     where x.organization_id = i.organization_id
                                       and x.invoice_id = i.id
                                       and x.status <> 'cancelled'),
                                    '[]'::jsonb)) as row_data
                           from public.student_invoices i
                          where i.organization_id = _org
                            and i.student_id = s.id
                            and i.status in ('issued','partially_paid','paid')
                          order by i.created_at desc
                          limit 20) rows), '[]'::jsonb),
                   'payments', coalesce((
                     select jsonb_agg(row_data order by received_on desc, created_at desc)
                       from (
                         select pay.received_on, pay.created_at,
                                jsonb_build_object(
                                  'id', pay.id,
                                  'receipt_number', pay.receipt_number,
                                  'amount', pay.amount,
                                  'method', pay.method,
                                  'received_on', pay.received_on,
                                  'invoice_id', pay.invoice_id) as row_data
                           from public.student_payments pay
                          where pay.organization_id = _org
                            and pay.student_id = s.id
                            and pay.status = 'completed'
                          order by pay.received_on desc, pay.created_at desc
                          limit 10) rows), '[]'::jsonb)) end
             ) as student_data
        from public.students s
        join public.persons p
          on p.id = s.person_id and p.organization_id = s.organization_id
        join public.branches b
          on b.id = s.branch_id and b.organization_id = s.organization_id
       where s.organization_id = _org
         and s.id in (select public.portal_visible_student_ids(_org))
    ) students;

  if not _feat_notifications then
    _notifications := '[]'::jsonb;
  else
    select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
      into _notifications
      from (
        select n.created_at,
               jsonb_build_object(
                 'id', n.id, 'kind', n.kind, 'severity', n.severity,
                 'title_ar', n.title_ar, 'title_en', n.title_en,
                 'body_ar', n.body_ar, 'body_en', n.body_en,
                 'branch_id', n.branch_id,
                 'entity_type', n.entity_type, 'entity_id', n.entity_id,
                 'created_at', n.created_at) as row_data
          from public.notifications n
         where n.organization_id = _org
           and (n.expires_at is null or n.expires_at > now())
           and (
             -- Announcements addressed to the whole organization or
             -- to a visible student's branch, sent after linking.
             (n.kind = 'announcement'
              and n.required_permission is null
              and ((n.audience = 'organization' and n.branch_id is null)
                   or (n.audience = 'branch' and exists (
                         select 1 from public.students s
                          where s.organization_id = _org
                            and s.branch_id = n.branch_id
                            and s.id in (select public.portal_visible_student_ids(_org)))))
              and n.created_at >= coalesce((
                    select min(l.linked_at) from public.portal_account_links l
                     where l.organization_id = _org and l.user_id = auth.uid()
                       and l.status = 'active'), 'infinity'::timestamptz))
             -- Invoice snapshots for a visible student's own invoice.
             or (_feat_finance
                 and n.kind in ('invoice_issued','invoice_due','invoice_overdue')
                 and n.entity_type = 'student_invoice'
                 and exists (select 1 from public.student_invoices i
                              where i.id = n.entity_id
                                and i.organization_id = _org
                                and i.status in ('issued','partially_paid')
                                and i.student_id in
                                    (select public.portal_visible_student_ids(_org))))
             -- Results-published snapshots for an assessment in which
             -- a visible student has a published score.
             or (_feat_grades
                 and n.kind = 'grades_published'
                 and n.entity_type = 'grade_assessment'
                 and exists (select 1 from public.grade_assessments a
                               join public.grade_scores sc
                                 on sc.assessment_id = a.id
                                and sc.organization_id = a.organization_id
                              where a.id = n.entity_id
                                and a.organization_id = _org
                                and a.status = 'published'
                                and sc.status is not null
                                and sc.student_id in
                                    (select public.portal_visible_student_ids(_org)))))
         order by n.created_at desc
         limit 50) rows;
  end if;

  return jsonb_build_object(
    'organization', jsonb_build_object(
      'id', _org_row.id, 'name', _org_row.name,
      'name_en', _org_row.name_en, 'status', _org_row.status,
      'locale', _org_row.locale, 'timezone', _org_row.timezone,
      'currency_code', _org_row.currency_code, 'today', _today),
    'links', _links,
    'students', _students,
    'notifications', _notifications,
    'features', jsonb_build_object(
      'attendance', _feat_attendance, 'grades', _feat_grades,
      'timetable', _feat_timetable, 'finance', _feat_finance,
      'notifications', _feat_notifications));
end $$;
revoke execute on function public.my_portal_page(uuid) from public, anon;
grant execute on function public.my_portal_page(uuid) to authenticated, service_role;

commit;
