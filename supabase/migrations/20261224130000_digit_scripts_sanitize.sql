-- =====================================================================
-- MADRASTI · wave300-live team A · digit-script sanitize corrective
-- =====================================================================
-- g31-01-a: the sanitize_metadata_at digit normalization in
-- 20261224110000 covered five digit scripts (50-char translate);
-- Thai (U+0E50..U+0E59), Myanmar (U+1040..U+1049) and mathematical
-- bold (U+1D7CE..U+1D7D7) digits in an entity "name" were not
-- counted, so a phone written in those scripts survived the
-- 7-digit ceiling. This migration replaces ONLY
-- public.sanitize_metadata_at with its current definition copied
-- verbatim and both translate strings widened 50 -> 80 characters
-- with exact length parity (eight scripts x 0..9). The published
-- 110000 migration is not edited. Signature is unchanged, so the
-- generated Supabase types need no regeneration. Safe to re-run.
-- Rollback: supabase/rollback/19_digit_scripts130000_rollback.sql
-- (security regression: it reopens the three-script gap above;
-- forward-fix is preferred). Not applied live by this change.
-- =====================================================================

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
-- Devanagari, Bengali, Thai, Myanmar and mathematical bold digits
-- first (eight scripts, 80-char translate), so a phone written in
-- another digit script cannot slip the count. Nested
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
    _digits := translate(_s, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９०१२३४५६७८९০১২৩৪৫৬৭৮৯๐๑๒๓๔๕๖๗๘๙၀၁၂၃၄၅၆၇၈၉𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗',
                      '01234567890123456789012345678901234567890123456789012345678901234567890123456789');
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
                            '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９०१२३४५६७८९০১২৩৪৫৬৭৮৯๐๑๒๓๔๕๖๗๘๙၀၁၂၃၄၅၆၇၈၉𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗',
                            '01234567890123456789012345678901234567890123456789012345678901234567890123456789'),
                  '[^0-9]', '', 'g')) > 0 then
        _out := jsonb_set(_out, array[_r.key], to_jsonb('[redacted]'::text));
      end if;
    end loop;
  end if;
  return _out;
end $$;
revoke execute on function public.sanitize_metadata_at(jsonb, text)
  from public, anon, authenticated;
