-- =====================================================================
-- MADRASTI · wave324 · SQL/RBAC corrective (2026-12-25)
-- Closes the wave324 vulnerability re-scan items owned by SQL/RBAC.
-- No published migration is edited; every function below is a
-- create-or-replace of the current definition with only the stated
-- guard added, so the rollback script can restore the prior bodies
-- verbatim. Rollback: supabase/rollback/22_wave324160000_rollback.sql
-- (security regression: it reopens every finding below).
--
--   1  HIGH  invite_member let a non-owner mint an owner whenever the
--            caller held (or was granted) every owner permission, so
--            role_within_authority passed. The system owner role is
--            now guarded centrally in the user_roles trigger on
--            INSERT and UPDATE (plus a BEFORE DELETE guard):
--            organization scope only, and the caller must already be
--            a current owner of that organization. The only other
--            paths are the trusted no-JWT writer (service_role /
--            migration) and the create_organization bootstrap, where
--            no owner assignment exists yet and the caller holds
--            platform.organizations.manage. invite_member repeats
--            the check for a precise error before any row is written.
--   2        set_membership_status could suspend/archive an owner
--            (owner immunity existed for overrides/access, not for
--            membership status). Changing an owner's membership
--            status is owner-only now, and a missing membership
--            answers FORBIDDEN exactly like a foreign one (no UUID
--            oracle through NOT_FOUND vs FORBIDDEN).
--   5        remove_user_role / delete_role had no authority
--            ceiling: a holder of users.assign_roles / roles.delete
--            could strip or delete a role carrying permissions they
--            do not hold. Both now require role_within_authority in
--            the assignment's own scope.
--   7/8      Invitation consent was client-only: the bulk
--            accept_invitations() still auto-joined every pending
--            invitation for a confirmed e-mail, expired invitations
--            could never be re-issued (MEMBER_EXISTS forever), a
--            second membership in the same organization was skipped
--            silently, and user_accounts.email went stale after an
--            Auth e-mail change. Consent is now explicit per
--            organization on the server: list_my_invitations() /
--            respond_to_invitation() with pending/expired/blocked/
--            org_inactive states and explicit errors, the bulk RPC
--            raises INVITATION_CONSENT_REQUIRED, invite_member
--            atomically renews an expired invitation (or revives an
--            archived account-less one) in place, and an auth.users
--            trigger plus every invitation response keep
--            user_accounts.email synced to the confirmed Auth e-mail.
--            Removing (or replacing, via set_permission_override) a
--            governance-permission grant is owner-only, mirroring
--            the item-6 deny closure: a non-owner admin could
--            otherwise strip another admin's governance grant.
--   6        The org-wide sensitive-deny list missed roles.* and
--            users.create/users.suspend (and users.update,
--            organizations.update): a non-owner admin could deny
--            them on another admin and lock them out of governance.
--            The list is expanded, and ANY deny (org- or
--            branch-scoped) against a membership holding a sensitive
--            governance permission organization-wide is owner-only.
--   9        registration_codes were readable with registration.view,
--            which the starter viewer role holds, exposing live
--            enrollment codes. Reading codes now requires
--            registration.generate (the issuers who must distribute
--            them); view-only roles see zero rows.
--   10       record_student_payment idempotency replay returned the
--            payment id as success even after the payment was
--            voided. A matching replay of a voided payment now
--            raises PAYMENT_VOIDED explicitly.
-- Low items closed in the same migration:
--   * log_activity: reserved system namespaces (payment.*, role.*,
--     *.insert/update/delete, ...) can no longer be impersonated by
--     a client, and each user is capped at 120 rows/hour.
--   * UUID-oracle helpers membership_is_owner / role_within_authority
--     / role_is_editable answered any authenticated caller about any
--     organization; they now answer only active members of that
--     organization (or the trusted no-JWT writer). An empty role no
--     longer makes role_within_authority true for a stranger.
--   * A payment can no longer be received before its invoice was
--     issued (received_on < issued_on is INVALID_PAYMENT).
--   * devices: at most 10 rows per user, with bounded
--     device_name/app_version/push_token lengths.
--   * Subscription limits: applicant students require a live
--     subscription (create_student previously treated "no live
--     subscription" as unlimited), enforced centrally on students
--     insert/transition into applicant; and moving an active branch
--     or a counted membership into another organization re-checks
--     that organization's limit instead of riding the old status.
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

-- ---------------------------------------------------------------------
-- Oracle helpers: answer only members of the organization asked about.
-- Internal definer callers and RLS policies always run for a member of
-- that organization (or with no JWT at all: service_role/migrations),
-- so the gate changes nothing for legitimate paths.
-- ---------------------------------------------------------------------
create or replace function public.membership_is_owner(_org uuid, _membership uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select ((select auth.uid()) is null
          or public.current_membership(_org) is not null)
     and exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.organization_id = _org and ur.membership_id = _membership
      and ur.scope_type = 'organization'
      and r.key = 'owner' and r.is_system and r.scope = 'organization')
$$;
revoke execute on function public.membership_is_owner(uuid, uuid) from public, anon;
grant execute on function public.membership_is_owner(uuid, uuid) to authenticated, service_role;

create or replace function public.role_within_authority(_org uuid, _role uuid, _branch uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select ((select auth.uid()) is null
          or public.current_membership(_org) is not null)
    and exists (select 1 from public.roles r where r.id = _role and r.organization_id = _org and r.scope = 'organization')
    and not exists (
      select 1 from public.role_permissions rp
      where rp.role_id = _role and not public.has_permission_raw(_org, rp.permission_key, _branch))
$$;
revoke execute on function public.role_within_authority(uuid, uuid, uuid) from public, anon;
grant execute on function public.role_within_authority(uuid, uuid, uuid) to authenticated, service_role;

create or replace function public.role_is_editable(_role uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.roles r
                  where r.id = _role and not r.is_system and r.scope = 'organization'
                    and ((select auth.uid()) is null
                         or public.current_membership(r.organization_id) is not null))
$$;
revoke execute on function public.role_is_editable(uuid) from public, anon;
grant execute on function public.role_is_editable(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 1) Central owner-assignment guard on every user_roles write.
-- ---------------------------------------------------------------------
create or replace function public.user_roles_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.roles;
  _old_owner boolean := false;
  _new_owner boolean := false;
begin
  select * into r from public.roles where id = new.role_id;
  if r.id is null then raise exception 'NOT_FOUND'; end if;
  if r.organization_id is distinct from new.organization_id then raise exception 'ROLE_TENANT_MISMATCH'; end if;
  if (r.scope = 'platform') <> (new.scope_type = 'platform') then raise exception 'ROLE_SCOPE_MISMATCH'; end if;
  _new_owner := r.key = 'owner' and r.is_system and r.scope = 'organization';
  if tg_op = 'UPDATE' then
    select exists (select 1 from public.roles o
                    where o.id = old.role_id and o.key = 'owner'
                      and o.is_system and o.scope = 'organization')
      into _old_owner;
  end if;
  if _new_owner or _old_owner then
    -- A system owner assignment is organization-scoped, full stop:
    -- a branch/department "owner" must never carry owner immunity.
    if _new_owner and (new.organization_id is null
                       or new.membership_id is null
                       or new.scope_type <> 'organization'
                       or new.branch_id is not null
                       or new.department_id is not null) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if auth.uid() is not null then
      -- Serialize owner-assignment writes per organization so a
      -- concurrent owner removal cannot race a second-owner invite.
      perform pg_advisory_xact_lock(
        hashtext('owner:' || coalesce(new.organization_id, old.organization_id)::text));
      if tg_op = 'UPDATE' and _old_owner
         and not public.membership_is_owner(
               old.organization_id,
               public.current_membership(old.organization_id)) then
        raise exception 'FORBIDDEN' using errcode = '42501';
      end if;
      if _new_owner
         and not public.membership_is_owner(
               new.organization_id,
               public.current_membership(new.organization_id))
         and not (
           -- create_organization bootstrap: no owner assignment exists
           -- in this organization yet and the caller is platform staff
           -- allowed to create organizations. Once an owner exists,
           -- only an owner (or the trusted no-JWT writer) adds one.
           not exists (select 1 from public.user_roles ur
                        join public.roles o on o.id = ur.role_id
                       where ur.organization_id = new.organization_id
                         and ur.scope_type = 'organization'
                         and o.key = 'owner' and o.is_system
                         and ur.id <> new.id)
           and public.has_platform_permission('platform.organizations.manage')) then
        raise exception 'FORBIDDEN' using errcode = '42501';
      end if;
    end if;
  end if;
  new.assigned_by := coalesce(auth.uid(), new.assigned_by);
  return new;
end $$;
revoke execute on function public.user_roles_guard() from public, anon, authenticated;

create or replace function public.user_roles_owner_delete_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Cascade deletes (organization/membership/role already gone) and
  -- the trusted no-JWT writer pass; protect_last_owner still guards
  -- the final owner row for everyone, owner included.
  if old.organization_id is not null
     and auth.uid() is not null
     and exists (select 1 from public.roles r
                  where r.id = old.role_id and r.key = 'owner'
                    and r.is_system and r.scope = 'organization')
     and exists (select 1 from public.organizations o
                  where o.id = old.organization_id)
     and exists (select 1 from public.organization_memberships m
                  where m.id = old.membership_id)
     and not public.membership_is_owner(
           old.organization_id,
           public.current_membership(old.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return old;
end $$;
revoke execute on function public.user_roles_owner_delete_guard() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'user_roles_owner_delete_guard'
             and tgrelid = 'public.user_roles'::regclass and not tgisinternal) then
    execute 'drop trigger user_roles_owner_delete_guard on public.user_roles';
  end if;
end $$;
create trigger user_roles_owner_delete_guard before delete on public.user_roles
  for each row execute function public.user_roles_owner_delete_guard();

-- invite_member: same body as phase 01, plus the explicit owner rule
-- before any person/membership row is written (the trigger above is
-- the central backstop for every other write path).
create or replace function public.invite_member(
  _org uuid, _full_name text, _email text, _role_id uuid,
  _scope_type text default 'organization', _branch_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _person uuid; _membership uuid; _mail text := lower(btrim(_email));
  _existing public.organization_memberships;
begin
  if not public.has_permission(_org, 'users.create') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if _scope_type not in ('organization','branch') then raise exception 'INVALID_SCOPE'; end if;
  if (_scope_type = 'branch') <> (_branch_id is not null) then raise exception 'BRANCH_REQUIRED'; end if;
  if _role_id is not null then
    if not public.has_permission(_org, 'users.assign_roles', _branch_id) or not public.role_within_authority(_org, _role_id, _branch_id) then
      raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
    end if;
    -- Holding every owner permission is not being an owner: only a
    -- current owner may invite another owner, organization-wide.
    if exists (select 1 from public.roles r
                where r.id = _role_id and r.key = 'owner' and r.is_system)
       and (_scope_type <> 'organization'
            or not public.membership_is_owner(
                 _org, public.current_membership(_org))) then
      raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
    end if;
  end if;
  -- Serialize concurrent invites for the same (organization, e-mail)
  -- so renewal/revival below is atomic: exactly one caller renews or
  -- creates the invitation, the rest see the fresh row and fail with
  -- MEMBER_EXISTS instead of racing the partial unique index.
  perform pg_advisory_xact_lock(
    hashtextextended('invite:' || _org::text || ':' || _mail, 0));
  select * into _existing from public.organization_memberships
   where organization_id = _org and lower(invite_email) = _mail
     and status <> 'archived'
   for update;
  if found then
    -- A live member or a still-valid invitation is never duplicated,
    -- and an expired invitation already linked to an account is not
    -- renewed into an unclaimable row for a different invitee.
    if _existing.status <> 'invited'
       or _existing.user_id is not null
       or _existing.invited_at > now() - interval '30 days' then
      raise exception 'MEMBER_EXISTS';
    end if;
    -- Expired invitation: renew it in place (same membership id, so
    -- its notification and history survive) with the newly requested
    -- name and role assignment, exactly like a fresh invite. The
    -- user_roles guards still apply: stripping an invited owner's
    -- assignment while renewing stays owner-only.
    update public.persons
       set full_name = btrim(_full_name), email = _mail
     where id = _existing.person_id and organization_id = _org;
    update public.organization_memberships
       set invited_at = now(), invited_by = auth.uid(),
           activated_at = null, suspended_at = null
     where id = _existing.id;
    delete from public.user_roles where membership_id = _existing.id;
    if _role_id is not null then
      insert into public.user_roles (organization_id, membership_id, role_id, scope_type, branch_id, assigned_by)
      values (_org, _existing.id, _role_id, _scope_type, _branch_id, auth.uid());
    end if;
    return _existing.id;
  end if;
  -- An archived membership still linked to an account is a former
  -- member: reactivation is the path, never a fresh e-mail invite
  -- that could never be claimed (it would list as blocked).
  if exists (select 1 from public.organization_memberships
              where organization_id = _org and lower(invite_email) = _mail
                and status = 'archived' and user_id is not null) then
    raise exception 'MEMBER_EXISTS';
  end if;
  -- Archived without an account (declined or withdrawn invitation):
  -- revive the most recent row as a fresh invitation in place.
  select * into _existing from public.organization_memberships
   where organization_id = _org and lower(invite_email) = _mail
     and status = 'archived' and user_id is null
   order by invited_at desc
   limit 1
   for update;
  if found then
    update public.persons
       set full_name = btrim(_full_name), email = _mail
     where id = _existing.person_id and organization_id = _org;
    update public.organization_memberships
       set status = 'invited', invited_at = now(),
           invited_by = auth.uid(), activated_at = null,
           suspended_at = null
     where id = _existing.id;
    delete from public.user_roles where membership_id = _existing.id;
    if _role_id is not null then
      insert into public.user_roles (organization_id, membership_id, role_id, scope_type, branch_id, assigned_by)
      values (_org, _existing.id, _role_id, _scope_type, _branch_id, auth.uid());
    end if;
    return _existing.id;
  end if;
  insert into public.persons (organization_id, full_name, email, created_by)
  values (_org, btrim(_full_name), _mail, auth.uid()) returning id into _person;
  insert into public.organization_memberships (organization_id, person_id, invite_email, status, invited_by)
  values (_org, _person, _mail, 'invited', auth.uid()) returning id into _membership;
  if _role_id is not null then
    insert into public.user_roles (organization_id, membership_id, role_id, scope_type, branch_id, assigned_by)
    values (_org, _membership, _role_id, _scope_type, _branch_id, auth.uid());
  end if;
  return _membership;
end $$;
revoke execute on function public.invite_member(uuid, text, text, uuid, text, uuid) from public, anon;
grant execute on function public.invite_member(uuid, text, text, uuid, text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2) Owner membership status is owner-only; no NOT_FOUND oracle.
-- ---------------------------------------------------------------------
create or replace function public.set_membership_status(_membership uuid, _status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.organization_memberships; _new text;
begin
  select * into m from public.organization_memberships where id = _membership for update;
  -- A missing membership and a membership the caller may not touch
  -- answer identically; existence is not leaked by error code.
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.has_permission(m.organization_id, 'users.suspend') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if _status not in ('active','suspended','archived') then raise exception 'INVALID_STATUS'; end if;
  if m.user_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;
  -- Owner immunity covers membership status too, not only overrides
  -- and access grants: only an owner changes an owner's status.
  if public.membership_is_owner(m.organization_id, m.id)
     and not public.membership_is_owner(
           m.organization_id, public.current_membership(m.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_roles ur where ur.membership_id = m.id
             and not public.role_within_authority(m.organization_id, ur.role_id, ur.branch_id)) then
    raise exception 'ROLE_EXCEEDS_AUTHORITY' using errcode = '42501';
  end if;
  if _status <> 'active'
     and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.membership_id = m.id and r.key = 'owner')
     and not exists (
       select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
       join public.organization_memberships o on o.id = ur.membership_id
       where o.organization_id = m.organization_id and r.key = 'owner' and o.id <> m.id and o.status in ('active','invited')) then
    raise exception 'LAST_OWNER';
  end if;
  _new := case when _status = 'active' and m.user_id is null then 'invited' else _status end;
  update public.organization_memberships
     set status = _new, suspended_at = case when _new = 'suspended' then now() else null end
   where id = _membership;
end $$;
revoke execute on function public.set_membership_status(uuid, text) from public, anon;
grant execute on function public.set_membership_status(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5) Authority ceiling on role removal and role deletion.
-- ---------------------------------------------------------------------
create or replace function public.delete_role(_role uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _r public.roles;
begin
  select * into _r from public.roles where id = _role;
  if not found or _r.organization_id is null or _r.is_system
     or not public.has_permission(_r.organization_id, 'roles.delete') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Deleting a role destroys its permission set for everyone; the
  -- deleter must hold every permission in it (an empty role is
  -- within any member-deleter's authority).
  if not public.role_within_authority(_r.organization_id, _role) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_roles where role_id = _role) then
    raise exception 'ROLE_IN_USE';
  end if;
  delete from public.roles where id = _role;
end $$;
revoke execute on function public.delete_role(uuid) from public, anon;
grant execute on function public.delete_role(uuid) to authenticated, service_role;

create or replace function public.remove_user_role(_assignment uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _a public.user_roles; _r public.roles; _dept_branch uuid;
begin
  select * into _a from public.user_roles where id = _assignment;
  if not found or _a.organization_id is null
     or _a.membership_id = public.current_membership(_a.organization_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _r from public.roles where id = _a.role_id;
  if not (( _a.scope_type = 'organization'
            and public.has_permission(_a.organization_id, 'users.assign_roles'))
       or (_a.scope_type = 'branch'
            and public.has_permission(
                  _a.organization_id, 'users.assign_roles', _a.branch_id))
       or (_a.scope_type = 'department'
            and public.has_permission_in_department(
                  _a.organization_id, 'users.assign_roles', _a.department_id))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Stripping a role is bounded by the same ceiling as granting it:
  -- the remover must hold every permission the role carries, in the
  -- assignment's own scope.
  if _a.department_id is not null then
    select branch_id into _dept_branch from public.departments
     where id = _a.department_id and organization_id = _a.organization_id;
  end if;
  if not public.role_within_authority(
       _a.organization_id, _a.role_id, coalesce(_a.branch_id, _dept_branch)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if _r.key = 'owner' and _r.is_system
     and not public.membership_is_owner(
           _a.organization_id, public.current_membership(_a.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- protect_last_owner trigger still guards the final owner row.
  delete from public.user_roles where id = _assignment;
end $$;
revoke execute on function public.remove_user_role(uuid) from public, anon;
grant execute on function public.remove_user_role(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6) Sensitive denies: expanded list + any deny against an admin.
-- ---------------------------------------------------------------------
create or replace function public.set_permission_override(
  _org uuid, _membership uuid, _permission_key text, _effect text,
  _branch uuid default null, _reason text default null,
  _expires_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _existing public.user_permission_overrides; _id uuid;
begin
  if _effect not in ('grant', 'deny')
     or _membership = public.current_membership(_org)
     or public.membership_is_owner(_org, _membership)
     or not exists (select 1 from public.organization_memberships m
                     where m.id = _membership and m.organization_id = _org)
     or not exists (select 1 from public.permissions p
                     where p.key = _permission_key and p.scope = 'organization')
     or (_expires_at is not null and _expires_at <= now())
     or (_branch is not null and not exists (
           select 1 from public.branches b
            where b.id = _branch and b.organization_id = _org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Management authority bound to the override's branch: org-wide
  -- manage for org overrides, manage-in-branch for branch overrides.
  -- A branch deny on permissions.manage therefore blocks touching
  -- that branch's overrides (g2-04 F5).
  if not public.has_permission(_org, 'permissions.manage', _branch)
     or not public.membership_in_caller_scope(
          _org, _membership, 'permissions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Both grant and deny require holding the permission in the same
  -- scope (deny mirror of the grant ceiling, g2-06 F3).
  if not public.has_permission(_org, _permission_key, _branch) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Organization-wide deny of sensitive governance permissions:
  -- owner only. The list covers every permission whose org-wide
  -- denial locks an administrator out of governing the tenant
  -- (roles.*, users.create/update/suspend included).
  if _effect = 'deny' and _branch is null
     and _permission_key in ('permissions.manage', 'users.assign_roles',
                             'users.create', 'users.update', 'users.suspend',
                             'roles.create', 'roles.update', 'roles.delete',
                             'roles.assign_permissions',
                             'organizations.manage', 'organizations.update',
                             'subscriptions.manage')
     and not public.membership_is_owner(
           _org, public.current_membership(_org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Any deny at all (org- or branch-scoped) against an administrator
  -- — a membership holding a sensitive governance permission
  -- organization-wide, by role or by grant override — is owner-only,
  -- so one admin cannot trim another admin piecemeal.
  if _effect = 'deny'
     and not public.membership_is_owner(
           _org, public.current_membership(_org))
     and (exists (select 1 from public.user_roles ur
                   join public.role_permissions rp on rp.role_id = ur.role_id
                  where ur.organization_id = _org
                    and ur.membership_id = _membership
                    and ur.scope_type = 'organization'
                    and rp.permission_key in (
                      'permissions.manage', 'users.assign_roles',
                      'users.create', 'users.update', 'users.suspend',
                      'roles.create', 'roles.update', 'roles.delete',
                      'roles.assign_permissions',
                      'organizations.manage', 'organizations.update',
                      'subscriptions.manage'))
          or exists (select 1 from public.user_permission_overrides o
                      where o.organization_id = _org
                        and o.membership_id = _membership
                        and o.effect = 'grant' and o.branch_id is null
                        and (o.expires_at is null or o.expires_at > now())
                        and o.permission_key in (
                          'permissions.manage', 'users.assign_roles',
                          'users.create', 'users.update', 'users.suspend',
                          'roles.create', 'roles.update', 'roles.delete',
                          'roles.assign_permissions',
                          'organizations.manage', 'organizations.update',
                          'subscriptions.manage'))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into _existing from public.user_permission_overrides
   where membership_id = _membership and permission_key = _permission_key
     and branch_id is not distinct from _branch;
  -- Replacing an override deletes it first, so replacement obeys the
  -- same closure as removal: another admin's deny is replaceable
  -- only by its creator or the owner, and a governance-permission
  -- grant (item 8) only by the owner — a non-owner must not trim
  -- another admin's governance by swapping in an expiring grant.
  if found
     and ((_existing.effect = 'deny'
           and _existing.created_by is distinct from auth.uid())
          or (_existing.effect = 'grant'
              and _permission_key in (
                'permissions.manage', 'users.assign_roles',
                'users.create', 'users.update', 'users.suspend',
                'roles.create', 'roles.update', 'roles.delete',
                'roles.assign_permissions',
                'organizations.manage', 'organizations.update',
                'subscriptions.manage')))
     and not public.membership_is_owner(
           _org, public.current_membership(_org)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_permission_overrides
   where membership_id = _membership and permission_key = _permission_key
     and branch_id is not distinct from _branch;
  insert into public.user_permission_overrides
    (organization_id, membership_id, permission_key, effect, branch_id,
     reason, expires_at, created_by)
  values (_org, _membership, _permission_key, _effect, _branch,
          nullif(btrim(coalesce(_reason, '')), ''), _expires_at, auth.uid())
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.set_permission_override(uuid, uuid, text, text, uuid, text, timestamptz) from public, anon;
grant execute on function public.set_permission_override(uuid, uuid, text, text, uuid, text, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 9) Registration codes are issuer-only reads. The starter viewer
-- role holds registration.view; live codes must not ride along.
-- ---------------------------------------------------------------------
drop policy if exists registration_codes_read on public.registration_codes;
create policy registration_codes_read on public.registration_codes for select to authenticated
  using (public.has_permission(organization_id, 'registration.generate'));

-- ---------------------------------------------------------------------
-- 10) Voided-payment idempotency replay + payment-before-invoice.
-- Body is the 120000 definition with exactly those two guards.
-- ---------------------------------------------------------------------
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
  _fingerprint text;
begin
  select organization_id, branch_id into _org, _branch
    from public.student_invoices where id = _invoice;
  _membership := public.current_membership(_org);
  -- No UUID oracle: this RPC takes an invoice id with no org
  -- context, so a real invoice in another organization (or a branch
  -- the caller cannot collect in) must answer exactly like an
  -- invented id, never FORBIDDEN-vs-NOT_FOUND.
  if _org is null or _membership is null
     or not public.has_permission(_org, 'finance.collect', _branch) then
    raise exception 'INVOICE_NOT_FOUND';
  end if;
  if _amount is not null and _amount <> round(_amount, 2) then
    raise exception 'INVALID_PAYMENT';
  end if;
  -- Advisory lock before the invoice row lock, always in this order:
  -- a retried collect returns its first receipt, never a second one.
  if _idempotency_key is not null then
    perform pg_advisory_xact_lock(
      hashtext('payment:' || _org::text || ':' || _idempotency_key::text));
    -- Full canonical payload fingerprint (BE-G4-02), reference
    -- included; legacy rows fall back to the full comparison below.
    _fingerprint := md5(jsonb_build_object(
      'organization_id', _org, 'invoice_id', _invoice,
      'amount', round(_amount, 2)::text, 'method', coalesce(_method, 'cash'),
      'reference', nullif(btrim(coalesce(_reference, '')), ''),
      'received_on', coalesce(_received_on, current_date))::text);
    select * into _existing from public.student_payments
     where organization_id = _org and idempotency_key = _idempotency_key;
    if _existing.id is not null then
      if _existing.idempotency_fingerprint is not null then
        if _existing.idempotency_fingerprint <> _fingerprint then
          raise exception 'IDEMPOTENCY_KEY_REUSED';
        end if;
      elsif _existing.invoice_id <> _invoice
         or _amount is null or _existing.amount <> _amount
         or _existing.method <> coalesce(_method, 'cash')
         or _existing.reference is distinct from
              nullif(btrim(coalesce(_reference, '')), '')
         or _existing.received_on <> coalesce(_received_on, current_date) then
        raise exception 'IDEMPOTENCY_KEY_REUSED';
      end if;
      -- A replay must not report success for money that was voided:
      -- the caller has to collect again under a fresh key.
      if _existing.status = 'voided' then
        raise exception 'PAYMENT_VOIDED';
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
     or (_inv.issued_on is not null and _received_on < _inv.issued_on)
     or char_length(coalesce(_reference, '')) > 120 then
    raise exception 'INVALID_PAYMENT';
  end if;
  if _amount > _inv.balance then raise exception 'PAYMENT_EXCEEDS_BALANCE'; end if;

  insert into public.student_payments (organization_id, branch_id, student_id, invoice_id,
    receipt_number, amount, method, reference, received_on, idempotency_key,
    idempotency_fingerprint, received_by)
  values (_inv.organization_id, _inv.branch_id, _inv.student_id, _invoice,
    public.next_finance_number(_inv.organization_id, 'RCP'),
    _amount, _method, nullif(btrim(coalesce(_reference, '')), ''),
    _received_on, _idempotency_key, _fingerprint, _membership)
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
revoke execute on function public.record_student_payment(
  uuid, numeric, text, text, date, uuid) from public, anon;
grant execute on function public.record_student_payment(
  uuid, numeric, text, text, date, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Low: log_activity impersonation namespaces + per-user flood cap.
-- ---------------------------------------------------------------------
create or replace function public.log_activity(_org uuid, _activity text, _metadata jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare _id uuid; _count integer;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if coalesce(_activity, '') !~ '^[a-z][a-z0-9_.]{1,59}$' then
    raise exception 'INVALID_ACTIVITY';
  end if;
  -- Client activity may not impersonate system/audit events: the
  -- reserved namespaces and the audit row-change suffixes are for
  -- server producers only, so a forged 'payment.voided' or
  -- 'user_roles.insert' can never enter the activity readers' view.
  if _activity ~ '^(platform|auth|security|audit|system|payment|payments|invoice|invoices|membership|memberships|role|roles|permission|permissions|subscription|subscriptions|organization|organizations|user|users)\.'
     or _activity ~ '\.(insert|update|delete)$' then
    raise exception 'INVALID_ACTIVITY';
  end if;
  if _org is not null and public.current_membership(_org) is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if octet_length(coalesce(_metadata, '{}'::jsonb)::text) > 2048 then
    raise exception 'INVALID_ACTIVITY';
  end if;
  -- Flood cap, serialized per user so concurrent calls cannot race
  -- past the count: 120 client rows per rolling hour is far above
  -- any interface telemetry this RPC exists for.
  perform pg_advisory_xact_lock(hashtext('activity:' || auth.uid()::text));
  select count(*) into _count from public.activity_logs
   where user_id = auth.uid() and created_at > now() - interval '1 hour';
  if _count >= 120 then raise exception 'ACTIVITY_RATE_LIMITED'; end if;
  insert into public.activity_logs (organization_id, user_id, activity, metadata)
  values (_org, auth.uid(), _activity, public.sanitize_metadata(coalesce(_metadata, '{}'::jsonb)))
  returning id into _id;
  return _id;
end $$;
revoke execute on function public.log_activity(uuid, text, jsonb) from public, anon;
grant execute on function public.log_activity(uuid, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Low: devices cap + bounded fields (push_token stays write-only).
-- ---------------------------------------------------------------------
create or replace function public.devices_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _count integer;
begin
  if char_length(coalesce(new.device_name, '')) > 120
     or char_length(coalesce(new.app_version, '')) > 40
     or char_length(coalesce(new.push_token, '')) > 4096 then
    raise exception 'INVALID_DEVICE';
  end if;
  if tg_op = 'INSERT' or new.user_id is distinct from old.user_id then
    perform pg_advisory_xact_lock(hashtext('devices:' || new.user_id::text));
    select count(*) into _count from public.devices
     where user_id = new.user_id and id <> new.id;
    if _count >= 10 then raise exception 'DEVICE_LIMIT_REACHED'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.devices_guard() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'devices_guard'
             and tgrelid = 'public.devices'::regclass and not tgisinternal) then
    execute 'drop trigger devices_guard on public.devices';
  end if;
end $$;
create trigger devices_guard before insert or update on public.devices
  for each row execute function public.devices_guard();

-- ---------------------------------------------------------------------
-- Low: subscription limits — applicants need a live subscription,
-- and organization moves re-check the target organization's cap.
-- ---------------------------------------------------------------------
create or replace function public.student_applicant_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _max integer; _count integer; _found boolean;
begin
  if new.status = 'applicant'
     and (tg_op = 'INSERT'
          or old.status <> 'applicant'
          or old.organization_id is distinct from new.organization_id) then
    perform 1 from public.organizations where id = new.organization_id for update;
    select p.max_students, true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id
       and ((s.status in ('trialing','active') and s.period_end >= current_date)
         or (s.status = 'past_due' and s.period_end >= current_date - 30));
    -- "No live subscription" is not "unlimited": an unlimited plan
    -- still has a live subscription row with a null cap.
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    if _max is not null then
      select count(*) into _count from public.students
       where organization_id = new.organization_id
         and status = 'applicant' and id <> new.id;
      if _count >= _max then raise exception 'LIMIT_APPLICANTS_REACHED'; end if;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.student_applicant_guard() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'students_applicant_guard'
             and tgrelid = 'public.students'::regclass and not tgisinternal) then
    execute 'drop trigger students_applicant_guard on public.students';
  end if;
end $$;
create trigger students_applicant_guard
  before insert or update of status, organization_id on public.students
  for each row execute function public.student_applicant_guard();

create or replace function public.enforce_plan_limits() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _max integer; _count integer; _found boolean;
begin
  perform 1 from public.organizations where id = new.organization_id for update;
  if tg_table_name = 'branches' then
    if new.status <> 'active'
       or (tg_op = 'UPDATE' and old.status = 'active'
           and old.organization_id = new.organization_id) then return new; end if;
    select coalesce(s.max_branches_override, p.max_branches), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id
       and ((s.status in ('trialing','active') and s.period_end >= current_date)
         or (s.status = 'past_due' and s.period_end >= current_date - 30));
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.branches where organization_id = new.organization_id and status = 'active' and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_BRANCHES_REACHED'; end if;
  else
    if new.status not in ('invited','active')
       or (tg_op = 'UPDATE' and old.status in ('invited','active')
           and old.organization_id = new.organization_id) then return new; end if;
    select coalesce(s.max_users_override, p.max_users), true into _max, _found
      from public.subscriptions s join public.subscription_plans p on p.id = s.plan_id
     where s.organization_id = new.organization_id
       and ((s.status in ('trialing','active') and s.period_end >= current_date)
         or (s.status = 'past_due' and s.period_end >= current_date - 30));
    if _found is not true then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
    select count(*) into _count from public.organization_memberships
     where organization_id = new.organization_id and status in ('invited','active') and id <> new.id;
    if _max is not null and _count >= _max then raise exception 'LIMIT_USERS_REACHED'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.enforce_plan_limits() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger where tgname = 'branches_enforce_limits'
             and tgrelid = 'public.branches'::regclass and not tgisinternal) then
    execute 'drop trigger branches_enforce_limits on public.branches';
  end if;
  if exists (select 1 from pg_trigger where tgname = 'memberships_enforce_limits'
             and tgrelid = 'public.organization_memberships'::regclass and not tgisinternal) then
    execute 'drop trigger memberships_enforce_limits on public.organization_memberships';
  end if;
end $$;
create trigger branches_enforce_limits
  before insert or update of status, organization_id on public.branches
  for each row execute function public.enforce_plan_limits();
create trigger memberships_enforce_limits
  before insert or update of status, organization_id on public.organization_memberships
  for each row execute function public.enforce_plan_limits();

-- ---------------------------------------------------------------------
-- 8) Removing a governance-permission grant is owner-only.
-- Body is the 070000 definition with the row lock and that one guard:
-- item 6 closed denying an admin; without this, a non-owner holding
-- permissions.manage could achieve the same lockout by deleting the
-- grant that makes another membership an administrator.
-- ---------------------------------------------------------------------
create or replace function public.remove_permission_override(_override uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare _o public.user_permission_overrides;
begin
  select * into _o from public.user_permission_overrides
   where id = _override for update;
  if not found
     or _o.membership_id = public.current_membership(_o.organization_id)
     or public.membership_is_owner(_o.organization_id, _o.membership_id)
     or not public.has_permission(
          _o.organization_id, 'permissions.manage', _o.branch_id)
     or not public.membership_in_caller_scope(
          _o.organization_id, _o.membership_id, 'permissions.manage') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- Another admin's deny is removable only by its creator or the owner.
  if _o.effect = 'deny'
     and _o.created_by is distinct from auth.uid()
     and not public.membership_is_owner(
           _o.organization_id, public.current_membership(_o.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- A governance-permission grant, organization- or branch-scoped,
  -- is removable only by the owner (no creator exception: the grant
  -- is part of the tenant's governance, whoever issued it).
  if _o.effect = 'grant'
     and _o.permission_key in (
       'permissions.manage', 'users.assign_roles',
       'users.create', 'users.update', 'users.suspend',
       'roles.create', 'roles.update', 'roles.delete',
       'roles.assign_permissions',
       'organizations.manage', 'organizations.update',
       'subscriptions.manage')
     and not public.membership_is_owner(
           _o.organization_id, public.current_membership(_o.organization_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from public.user_permission_overrides where id = _override;
end $$;
revoke execute on function public.remove_permission_override(uuid) from public, anon;
grant execute on function public.remove_permission_override(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 7/8) Explicit per-organization invitation consent.
-- Signing in, restoring a session, or setting a password never joins
-- anyone to an organization: the invitee lists their own invitations
-- and accepts or declines each one explicitly. States are explicit
-- (pending/expired/blocked/org_inactive) instead of the old bulk
-- accept silently skipping expired, blocked, and inactive-org rows.
-- ---------------------------------------------------------------------
create or replace function public.list_my_invitations() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare _uid uuid := auth.uid(); _email text; _result jsonb;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  -- The confirmed Auth e-mail is the identity, verified against
  -- auth.users (never the JWT claim alone).
  select lower(u.email) into _email from auth.users u
   where u.id = _uid and u.email_confirmed_at is not null
     and lower(u.email) = lower(nullif(auth.jwt()->>'email', ''));
  if _email is null then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_accounts
              where id = _uid and status <> 'active') then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(item order by invited_at desc), '[]'::jsonb)
    into _result
    from (
      select m.invited_at,
             jsonb_build_object(
               'membership_id', m.id,
               'organization_id', m.organization_id,
               'organization_name', o.name,
               'organization_name_en', o.name_en,
               'invited_at', m.invited_at,
               'expires_at', m.invited_at + interval '30 days',
               'state', case
                 when o.status <> 'active' then 'org_inactive'
                 when m.invited_at <= now() - interval '30 days'
                   then 'expired'
                 when exists (select 1
                                from public.organization_memberships x
                               where x.organization_id = m.organization_id
                                 and x.user_id = _uid and x.id <> m.id)
                   then 'blocked'
                 else 'pending'
               end) as item
        from public.organization_memberships m
        join public.organizations o on o.id = m.organization_id
       where m.status = 'invited'
         and lower(m.invite_email) = _email
         and (m.user_id is null or m.user_id = _uid)
    ) listed;
  return _result;
end $$;
revoke execute on function public.list_my_invitations() from public, anon;
grant execute on function public.list_my_invitations() to authenticated, service_role;

create or replace function public.respond_to_invitation(
  _membership uuid, _accept boolean
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  _uid uuid := auth.uid(); _email text;
  _m public.organization_memberships; _org_status text;
begin
  if _uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  select lower(u.email) into _email from auth.users u
   where u.id = _uid and u.email_confirmed_at is not null
     and lower(u.email) = lower(nullif(auth.jwt()->>'email', ''));
  if _email is null then
    raise exception 'EMAIL_NOT_CONFIRMED' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_accounts
              where id = _uid and status <> 'active') then
    raise exception 'ACCOUNT_SUSPENDED' using errcode = '42501';
  end if;
  -- Lock the invitation row: a concurrent response, renewal, or
  -- archival serializes here and the loser re-reads the settled row.
  -- A foreign, settled, or invented id answers identically
  -- (INVITATION_NOT_FOUND): no UUID oracle.
  select * into _m from public.organization_memberships
   where id = _membership and status = 'invited'
     and lower(invite_email) = _email
     and (user_id is null or user_id = _uid)
   for update;
  if not found or _accept is null then
    raise exception 'INVITATION_NOT_FOUND';
  end if;
  select status into _org_status from public.organizations
   where id = _m.organization_id for share;
  if _org_status <> 'active' then
    raise exception 'INVITATION_ORG_INACTIVE';
  end if;
  if _m.invited_at <= now() - interval '30 days' then
    raise exception 'INVITATION_EXPIRED';
  end if;
  if _accept and exists (select 1 from public.organization_memberships x
                          where x.organization_id = _m.organization_id
                            and x.user_id = _uid and x.id <> _m.id) then
    raise exception 'INVITATION_MEMBERSHIP_EXISTS';
  end if;
  -- Every settled response syncs the account mirror to the confirmed
  -- Auth e-mail, so a stale mirror never outlives the response.
  insert into public.user_accounts (id, email, display_name)
  values (_uid, _email, split_part(_email, '@', 1))
  on conflict (id) do update
    set email = excluded.email, last_seen_at = now();
  if _accept then
    update public.organization_memberships
       set user_id = _uid, status = 'active', activated_at = now(),
           suspended_at = null
     where id = _m.id;
    return 'active';
  end if;
  -- Declining archives the invitation account-less, so the
  -- organization may invite the same e-mail again later (revival in
  -- invite_member) instead of the decline bricking the address.
  update public.organization_memberships
     set user_id = null, status = 'archived', activated_at = null,
         suspended_at = null
   where id = _m.id;
  return 'archived';
end $$;
revoke execute on function public.respond_to_invitation(uuid, boolean) from public, anon;
grant execute on function public.respond_to_invitation(uuid, boolean) to authenticated, service_role;

-- The bulk auto-accept is revoked server-side: an old client that
-- still calls it on sign-in gets an explicit consent error and joins
-- nothing, instead of silently accepting every pending invitation.
create or replace function public.accept_invitations() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  raise exception 'INVITATION_CONSENT_REQUIRED' using errcode = '42501';
end $$;
revoke execute on function public.accept_invitations() from public, anon;
grant execute on function public.accept_invitations() to authenticated, service_role;

-- user_accounts.email mirrors the confirmed Auth e-mail: an Auth
-- e-mail change (which lands in auth.users only once confirmed)
-- updates the mirror in the same transaction, so invitation
-- matching and account displays never see the old address.
create or replace function public.sync_user_account_email() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.email is not null and new.email_confirmed_at is not null
     and (old.email is distinct from new.email
          or old.email_confirmed_at is null) then
    insert into public.user_accounts (id, email)
    values (new.id, lower(new.email))
    on conflict (id) do update
      set email = excluded.email, updated_at = now()
      where public.user_accounts.email is distinct from excluded.email;
  end if;
  return new;
end $$;
revoke execute on function public.sync_user_account_email()
  from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger
              where tgname = 'auth_users_email_sync'
                and tgrelid = 'auth.users'::regclass
                and not tgisinternal) then
    execute 'drop trigger auth_users_email_sync on auth.users';
  end if;
end $$;
create trigger auth_users_email_sync
  after update of email, email_confirmed_at on auth.users
  for each row execute function public.sync_user_account_email();

-- Renewal/revival re-issues the invitation alert: entering 'invited'
-- from archived, or a renewed invited_at while invited, emits the
-- personal invitation_received snapshot again (fresh 30-day expiry)
-- instead of leaving the settled/expired alert in place. Body is
-- the 120000 definition with exactly that branch widened.
create or replace function public.notify_membership_invited() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare _org_name text; _r record;
begin
  select name into _org_name from public.organizations
   where id = new.organization_id;
  if new.status = 'invited'
     and (tg_op = 'INSERT'
          or old.status is distinct from 'invited'
          or new.invited_at > old.invited_at) then
    perform public.emit_notification(
      new.organization_id, null, 'user', new.id, null,
      null, 'invitation_received', 'info',
      'دعوة للانضمام إلى ' || coalesce(_org_name, ''),
      'Invitation to join ' || coalesce(_org_name, ''),
      'لديك دعوة عضوية في هذه المؤسسة. أكّد بريدك ثم اقبل الدعوة للبدء.',
      'You have a membership invitation in this organization. Confirm your email, then accept it to begin.',
      'organization_membership', new.id, '/dashboard',
      'invitation:' || new.id::text);
  elsif tg_op = 'UPDATE' and old.status = 'invited'
        and new.status is distinct from 'invited' then
    perform public.expire_notifications(new.organization_id, array[
      'invitation:' || new.id::text]);
    if new.status = 'active' then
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
  end if;
  return new;
end $$;
revoke execute on function public.notify_membership_invited()
  from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_trigger
              where tgname = 'organization_memberships_notify'
                and tgrelid = 'public.organization_memberships'::regclass
                and not tgisinternal) then
    execute 'drop trigger organization_memberships_notify '
         || 'on public.organization_memberships';
  end if;
end $$;
create trigger organization_memberships_notify
  after insert or update of status, invited_at
  on public.organization_memberships
  for each row execute function public.notify_membership_invited();

commit;
