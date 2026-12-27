-- Reverts migration 20261226200000 (family_portal_links).
-- Drops the portal invitation/link tables, their guards, RLS
-- policies and every portal RPC/helper. Existing portal links stop
-- working immediately and their history rows are deleted, so rows
-- present require the data-loss flag; audit_logs/activity_logs rows
-- written by the feature are kept (they are the trail, not schema).
-- Refuses without, in the same session:
--   set madrasti.rollback_confirm = 'family_portal_200000';
-- and, when invitation/link rows exist, additionally:
--   set madrasti.rollback_allow_data_loss = 'I_UNDERSTAND_THIS_DELETES_DATA';
begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text; _total bigint := 0; _n bigint;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'family_portal_200000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''family_portal_200000'' in this session first (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261226200000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
  if to_regclass('public.portal_link_invitations') is not null then
    execute 'select count(*) from public.portal_link_invitations' into _n; _total := _total + _n;
  end if;
  if to_regclass('public.portal_account_links') is not null then
    execute 'select count(*) from public.portal_account_links' into _n; _total := _total + _n;
  end if;
  if _total > 0
     and coalesce(current_setting('madrasti.rollback_allow_data_loss', true), '')
         <> 'I_UNDERSTAND_THIS_DELETES_DATA' then
    raise exception 'ROLLBACK_REFUSED_DATA_PRESENT: % portal invitation/link row(s) would be deleted. Export/backup first, prefer a forward fix, or set madrasti.rollback_allow_data_loss explicitly (see header).', _total;
  end if;
end $$;

drop function if exists public.my_portal_page(uuid);
drop function if exists public.my_portal_links();
drop function if exists public.redeem_portal_link_invitation(text);
drop function if exists public.list_portal_account_links(uuid, uuid, uuid);
drop function if exists public.set_portal_account_link_status(uuid, text);
drop function if exists public.revoke_portal_link_invitation(uuid);
drop function if exists public.create_portal_link_invitation(uuid, text, uuid, uuid, integer);
drop table if exists public.portal_account_links;
drop table if exists public.portal_link_invitations;
drop function if exists public.portal_visible_student_ids(uuid);
drop function if exists public.portal_target_grantable(uuid, text, uuid, uuid);
drop function if exists public.portal_target_valid(uuid, text, uuid, uuid);
drop function if exists public.portal_target_manageable(uuid, text, uuid, uuid);
drop function if exists public.portal_account_link_guard();
drop function if exists public.portal_link_invitation_guard();

select 'ROLLBACK_FAMILY_PORTAL_200000_OK';
commit;
