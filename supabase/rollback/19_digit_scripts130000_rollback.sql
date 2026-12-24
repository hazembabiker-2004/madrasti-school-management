-- =====================================================================
-- MADRASTI · ROLLBACK / COMPENSATION · digitscripts130000
-- Reverts migration 20261224130000 by restoring the exact
-- pre-130000 definition of public.sanitize_metadata_at (the
-- 20261224110000 five-script, 50-char translate). NOT a casual
-- down-migration: after real data exists, recovery is a FORWARD
-- FIX or restore from a verified backup
-- (supabase/rollback/README.md). Strict reverse order: roll back
-- any later migration first. One transaction; refuses without, in
-- the same session:
--   set madrasti.rollback_confirm = 'digitscripts130000';
--   set madrasti.rollback_allow_security_regression = 'I_UNDERSTAND_THIS_REOPENS_DIGIT_SCRIPT_GAP';
-- This rollback reopens g31-01-a (Thai/Myanmar/mathematical-bold
-- digits in metadata "name" stop being counted); never expose the
-- result to users. Migration history is not touched; mark reverted
-- afterwards:
--   supabase migration repair --status reverted 20261224130000
-- =====================================================================

begin;
set local lock_timeout = '10s';
set local statement_timeout = '5min';

do $$
declare _later text;
begin
  if coalesce(current_setting('madrasti.rollback_confirm', true), '') <> 'digitscripts130000' then
    raise exception 'ROLLBACK_NOT_CONFIRMED: set madrasti.rollback_confirm = ''digitscripts130000'' in this session first (see header)';
  end if;
  if coalesce(current_setting('madrasti.rollback_allow_security_regression', true), '')
       <> 'I_UNDERSTAND_THIS_REOPENS_DIGIT_SCRIPT_GAP' then
    raise exception 'ROLLBACK_REFUSED_SECURITY_REGRESSION: set madrasti.rollback_allow_security_regression explicitly (see header)';
  end if;
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute $q$select string_agg(version, ', ') from supabase_migrations.schema_migrations
      where version > '20261224130000'$q$ into _later;
    if _later is not null then
      raise exception 'ROLLBACK_OUT_OF_ORDER: later migration(s) still applied: %. Roll them back first, in reverse order.', _later;
    end if;
  end if;
end $$;

-- Metadata sanitization is an ALLOWLIST, not a denylist (V-02). The
-- only legitimate producer is audit_row_change, whose descriptive
-- fields are exactly: changed[], status_from, name, code, key,
-- status, permission_key, role_id, membership_id, scope_type,
-- branch_id, plan_id, effect, period_end. Every other key is dropped
-- outright (a key name can itself be PII), a non-object root becomes
-- {}, and each allowlisted value must match its operational shape:
-- enum-like status/scope/effect, dotted permission_key, strict
-- code/key patterns with NO digit exemption (a phone under "code" is
-- redacted; only an academic-year range 2026-2027 keeps its digits),
-- exact UUIDs for id keys, an exact date for period_end, column-name
-- items for changed[], and an entity name (<=120 chars, no e-mail,
-- no credential keywords, fewer than 7 digits in TOTAL across the
-- whole string, Arabic-Indic digits normalized first -- so
-- "Ahmed 0912x345x678" cannot hide a phone behind separators).
-- Digits are also totalled across the kept free-form values and
-- across changed[] items: splitting a phone (even the 9-digit
-- subscriber part) over several keys or array items reaches the
-- same 7-digit ceiling and redacts every digit-bearing value.
-- Digit counting normalizes Arabic-Indic, Eastern Arabic, fullwidth,
-- Devanagari and Bengali digits first, so a phone written in another
-- digit script cannot slip the count. Nested
-- objects/arrays under scalar keys and non-string scalars are
-- redacted; there is no recursion into attacker-shaped structure.
-- Residual, by design: "name" is the audit trail's entity name
-- (organization/branch/role/plan), so a plain two-word name under
-- that exact key is indistinguishable from a legitimate entity name
-- and survives; every other name-shaped key (name_ar, full_name,
-- Arabic name keys, note, ...) is dropped.
create or replace function public.sanitize_metadata_at(_v jsonb, _key text) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  _out jsonb := '{}'::jsonb;
  _r record;
  _s text;
  _digits text;
  _value_digits integer;
  _free_digits integer := 0;
  _ok boolean;
  _changed jsonb;
  _item jsonb;
  _changed_digits integer;
begin
  -- _key is retained for signature compatibility with the earlier
  -- recursive helper; the allowlist is root-only and never recurses.
  if jsonb_typeof(_v) <> 'object' then
    return '{}'::jsonb;
  end if;
  for _r in select key, value from jsonb_each(_v) loop
    if _r.key not in ('changed', 'status_from', 'name', 'code', 'key',
                      'status', 'permission_key', 'role_id',
                      'membership_id', 'scope_type', 'branch_id',
                      'plan_id', 'effect', 'period_end') then
      continue;
    end if;
    if _r.key = 'changed' then
      _ok := jsonb_typeof(_r.value) = 'array'
             and jsonb_array_length(_r.value) <= 64;
      _changed := '[]'::jsonb;
      _changed_digits := 0;
      if _ok then
        for _item in select value from jsonb_array_elements(_r.value) loop
          if jsonb_typeof(_item) <> 'string'
             or (_item #>> '{}') !~ '^[a-z][a-z0-9_]{0,63}$' then
            _ok := false;
            exit;
          end if;
          _changed_digits := _changed_digits
            + length(regexp_replace(_item #>> '{}', '[^0-9]', '', 'g'));
          _changed := _changed || jsonb_build_array(_item #>> '{}');
        end loop;
      end if;
      if _ok and _changed_digits < 7 then
        _out := _out || jsonb_build_object('changed', _changed);
        _free_digits := _free_digits + _changed_digits;
      else
        _out := _out || jsonb_build_object('changed', '[redacted]');
      end if;
      continue;
    end if;
    if jsonb_typeof(_r.value) <> 'string' then
      _out := _out || jsonb_build_object(_r.key, '[redacted]');
      continue;
    end if;
    _s := _r.value #>> '{}';
    _digits := translate(_s, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９०१२३४५६७८९০১২৩৪৫৬৭৮৯',
                      '01234567890123456789012345678901234567890123456789');
    _value_digits := length(regexp_replace(_digits, '[^0-9]', '', 'g'));
    if _r.key = 'name' then
      _ok := char_length(btrim(_s)) between 1 and 120
             and _value_digits < 7
             and _s !~ '[@＠[:cntrl:]]'
             and translate(_s, E'\u200b\u200c\u200d\u200e\u200f\ufeff', '') = _s
             and _s !~ '://'
             and _s !~ '[A-Za-z0-9_-]{24,}'
             and _s !~* '(password|passwd|token|secret|authorization|bearer|api[_ -]?key|cookie|session|passport|salary|phone|mobile|whatsapp|e-?mail)'
             and _s !~ '(كلمة المرور|رقم الهاتف|الهاتف|الجوال|العنوان|تاريخ الميلاد|الراتب|جواز السفر|الرقم الوطني|البريد الإلكتروني|واتساب)';
    elsif _r.key = 'code' then
      _ok := _s ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
             and (_value_digits < 7 or _s ~ '^\d{4}-\d{4}$');
    elsif _r.key = 'key' then
      _ok := _s ~ '^[a-z][a-z0-9_.]{1,59}$' and _value_digits < 7;
    elsif _r.key = 'permission_key' then
      _ok := _s ~ '^[a-z][a-z_.]{2,59}$';
    elsif _r.key in ('status', 'status_from', 'scope_type', 'effect') then
      _ok := _s ~ '^[a-z][a-z_]{1,31}$';
    elsif _r.key in ('role_id', 'membership_id', 'branch_id', 'plan_id') then
      _ok := _s ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
    else  -- period_end: a real calendar date, not date-shaped digits
      _ok := _s ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
             and substring(_s from 9 for 2)::integer <= case
                   when substring(_s from 6 for 2) in ('04', '06', '09', '11') then 30
                   when substring(_s from 6 for 2) = '02' then
                     case when (substring(_s from 1 for 4)::integer % 4 = 0
                                and substring(_s from 1 for 4)::integer % 100 <> 0)
                               or substring(_s from 1 for 4)::integer % 400 = 0
                          then 29 else 28 end
                   else 31 end;
    end if;
    if _ok then
      _out := _out || jsonb_build_object(_r.key, _s);
      -- UUIDs and the operational date carry digits by design and are
      -- excluded; every other kept value contributes to the split-PII
      -- total (an academic-year code range is likewise operational).
      if _r.key in ('name', 'code', 'key', 'permission_key', 'status',
                    'status_from', 'scope_type', 'effect')
         and _s !~ '^\d{4}-\d{4}$' then
        _free_digits := _free_digits + _value_digits;
      end if;
    else
      _out := _out || jsonb_build_object(_r.key, '[redacted]');
    end if;
  end loop;
  if _free_digits >= 7 then
    -- A phone/national-id split across keys or changed[] items:
    -- redact every digit-bearing free-form value, keep the rest.
    for _r in select key, value from jsonb_each(_out) loop
      if _r.key = 'changed' and jsonb_typeof(_r.value) = 'array'
         and length(regexp_replace(_r.value::text, '[^0-9]', '', 'g')) > 0 then
        _out := jsonb_set(_out, array['changed'], to_jsonb('[redacted]'::text));
      elsif _r.key in ('name', 'code', 'key', 'permission_key', 'status',
                       'status_from', 'scope_type', 'effect')
            and jsonb_typeof(_r.value) = 'string'
            and (_r.value #>> '{}') !~ '^\d{4}-\d{4}$'
            and length(regexp_replace(
                  translate(_r.value #>> '{}',
                            '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９०१२३४५६७८९০১২৩৪৫৬৭৮৯',
                            '01234567890123456789012345678901234567890123456789'),
                  '[^0-9]', '', 'g')) > 0 then
        _out := jsonb_set(_out, array[_r.key], to_jsonb('[redacted]'::text));
      end if;
    end loop;
  end if;
  return _out;
end $$;
revoke execute on function public.sanitize_metadata_at(jsonb, text)
  from public, anon, authenticated;

do $$
begin
  if to_regprocedure('public.sanitize_metadata_at(jsonb,text)') is null then
    raise exception 'ROLLBACK_VERIFY_FAILED: sanitize_metadata_at missing after restore';
  end if;
end $$;

select 'ROLLBACK_DIGITSCRIPTS130000_OK' as rollback_marker;

commit;
