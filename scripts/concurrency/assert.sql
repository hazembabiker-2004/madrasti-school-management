-- Final pinned counts for the two-session concurrency harness
-- (SUPA-G5-03). Each count is exact: a race that let both sessions
-- through (or neither) fails here even if the session output looked
-- plausible.
do $$
declare
  org uuid := (select value from madrasti_concurrency.fixture where key = 'org');
  section uuid := (select value from madrasti_concurrency.fixture where key = 'section');
  invoice uuid := (select value from madrasti_concurrency.fixture where key = 'invoice');
  membership uuid := (select value from madrasti_concurrency.fixture where key = 'membership');
  idem uuid := (select value from madrasti_concurrency.fixture where key = 'idempotency_key');
  n integer;
  amt numeric;
begin
  select count(*) into n
    from public.notifications
   where organization_id = org and kind = 'announcement' and created_by = membership;
  if n <> 30 then
    raise exception 'CONCURRENCY_FAILED announcement cap: % announcements, expected exactly 30', n;
  end if;

  select count(*) into n
    from public.attendance_sessions
   where organization_id = org and class_section_id = section
     and session_date = current_date and session_type = 'daily';
  if n <> 1 then
    raise exception 'CONCURRENCY_FAILED attendance double-open: % sessions, expected exactly 1', n;
  end if;

  select count(*) into n
    from public.student_payments
   where organization_id = org and idempotency_key = idem;
  if n <> 1 then
    raise exception 'CONCURRENCY_FAILED payment idempotency: % payments, expected exactly 1', n;
  end if;

  select balance into amt from public.student_invoices where id = invoice;
  if amt <> 900 then
    raise exception 'CONCURRENCY_FAILED invoice balance %, expected 900 after one 100 payment', amt;
  end if;
end $$;

select 'CONCURRENCY_PASSED 3';
