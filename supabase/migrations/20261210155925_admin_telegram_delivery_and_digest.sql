begin;

create table if not exists public.admin_notifications (
  id bigint generated always as identity primary key,
  event_type text not null,
  dedupe_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  last_attempt_at timestamptz
);

create table if not exists public.admin_recipients (
  chat_id bigint primary key,
  label text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_notification_deliveries (
  notification_id bigint not null
    references public.admin_notifications(id) on delete cascade,
  chat_id bigint not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'skipped')),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  next_attempt_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  claimed_until timestamptz,
  claim_token uuid,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (notification_id, chat_id)
);

create index if not exists admin_notifications_pending_idx
  on public.admin_notifications(created_at) where status = 'pending';
create index if not exists admin_notifications_event_created_idx
  on public.admin_notifications(event_type, created_at);
create index if not exists admin_notifications_payment_failure_idx
  on public.admin_notifications(created_at)
  where event_type = 'payment_issue' and payload ->> 'status' = 'failed';
create index if not exists admin_notifications_service_provider_idx
  on public.admin_notifications((payload ->> 'provider_id'), created_at)
  where event_type = 'service_published' and payload ? 'provider_id';
create index if not exists admin_notification_deliveries_due_idx
  on public.admin_notification_deliveries(next_attempt_at, notification_id)
  where status = 'pending';
create index if not exists profiles_student_created_idx
  on public.profiles(created_at) where role = 'student';
create index if not exists bookings_created_at_idx
  on public.bookings(created_at);
create index if not exists bookings_completed_at_idx
  on public.bookings(customer_completed_at)
  where customer_completed_at is not null;
create index if not exists bookings_pending_status_idx
  on public.bookings(id) where status = 'pending';
create index if not exists paystack_payment_paid_at_idx
  on public.paystack_payment_attempts(paid_at) where paid_at is not null;
create index if not exists paystack_payment_pending_idx
  on public.paystack_payment_attempts(id) where status = 'pending';
create index if not exists verification_requests_open_idx
  on public.verification_requests(id) where status = 'open';

alter table public.admin_notifications enable row level security;
alter table public.admin_recipients enable row level security;
alter table public.admin_notification_deliveries enable row level security;
revoke all on table public.admin_notifications, public.admin_recipients,
  public.admin_notification_deliveries from public, anon, authenticated;
grant select, insert, update, delete on table public.admin_notifications,
  public.admin_recipients, public.admin_notification_deliveries to service_role;

create or replace function public.validate_admin_notification_secret(p_candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    p_candidate <> ''
    and exists (
      select 1
      from vault.decrypted_secrets
      where name = 'notify_secret'
        and decrypted_secret = p_candidate
    ),
    false
  );
$$;

revoke all on function public.validate_admin_notification_secret(text)
  from public, anon, authenticated;
grant execute on function public.validate_admin_notification_secret(text)
  to service_role;

create or replace function public.refresh_admin_notification_status(p_notification_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending integer;
  v_failed integer;
  v_sent integer;
  v_errors text;
  v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the notification worker can update delivery status.';
  end if;

  select
    count(*) filter (where delivery.status = 'pending'),
    count(*) filter (where delivery.status = 'failed'),
    count(*) filter (where delivery.status = 'sent'),
    string_agg(delivery.last_error, '; ' order by delivery.chat_id)
      filter (where delivery.last_error is not null)
  into v_pending, v_failed, v_sent, v_errors
  from public.admin_notification_deliveries as delivery
  where delivery.notification_id = p_notification_id;

  v_status := case
    when coalesce(v_pending, 0) > 0 then 'pending'
    when coalesce(v_failed, 0) > 0 then 'failed'
    when coalesce(v_sent, 0) > 0 then 'sent'
    else 'failed'
  end;

  update public.admin_notifications
  set status = v_status,
      sent_at = case when v_status = 'sent' then coalesce(sent_at, now()) else null end,
      last_error = case
        when v_status = 'sent' then null
        when nullif(v_errors, '') is not null then left(v_errors, 500)
        else 'No active Telegram administrators are configured.'
      end
  where id = p_notification_id;
end;
$$;

revoke all on function public.refresh_admin_notification_status(bigint)
  from public, anon, authenticated;
grant execute on function public.refresh_admin_notification_status(bigint)
  to service_role;

create or replace function public.claim_admin_notification_deliveries(p_notification_id bigint)
returns table(state text, chat_id bigint, claim_token uuid, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_notification_status text;
  v_claim record;
  v_claim_count integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the notification worker can claim deliveries.';
  end if;

  select notification.status into v_notification_status
  from public.admin_notifications as notification
  where notification.id = p_notification_id
  for update;

  if not found or v_notification_status <> 'pending' then
    return query select 'done'::text, null::bigint, null::uuid, 0;
    return;
  end if;

  if not exists (
    select 1 from public.admin_notification_deliveries as delivery
    where delivery.notification_id = p_notification_id
  ) then
    insert into public.admin_notification_deliveries(notification_id, chat_id)
    select p_notification_id, recipient.chat_id
    from public.admin_recipients as recipient
    where recipient.is_active
    on conflict on constraint admin_notification_deliveries_pkey do nothing;
  end if;

  update public.admin_notification_deliveries as delivery
  set status = 'skipped',
      last_error = 'Recipient is inactive.',
      claimed_until = null,
      claim_token = null
  where delivery.notification_id = p_notification_id
    and delivery.status = 'pending'
    and not exists (
      select 1 from public.admin_recipients as recipient
      where recipient.chat_id = delivery.chat_id
        and recipient.is_active
    );

  if not exists (
    select 1 from public.admin_notification_deliveries as delivery
    where delivery.notification_id = p_notification_id
  ) then
    update public.admin_notifications
    set status = 'failed',
        last_error = 'No active Telegram administrators are configured.'
    where id = p_notification_id;
    return query select 'no_recipients'::text, null::bigint, null::uuid, 0;
    return;
  end if;

  for v_claim in
    with due as (
      select delivery.notification_id, delivery.chat_id
      from public.admin_notification_deliveries as delivery
      join public.admin_recipients as recipient
        on recipient.chat_id = delivery.chat_id and recipient.is_active
      where delivery.notification_id = p_notification_id
        and delivery.status = 'pending'
        and delivery.next_attempt_at <= now()
        and (delivery.claimed_until is null or delivery.claimed_until <= now())
      order by delivery.next_attempt_at, delivery.chat_id
      limit 50
      for update of delivery skip locked
    )
    update public.admin_notification_deliveries as delivery
    set attempts = delivery.attempts + 1,
        last_attempt_at = now(),
        claimed_until = now() + interval '60 seconds',
        claim_token = gen_random_uuid()
    from due
    where delivery.notification_id = due.notification_id
      and delivery.chat_id = due.chat_id
    returning delivery.chat_id, delivery.claim_token, delivery.attempts
  loop
    v_claim_count := v_claim_count + 1;
    state := 'claimed';
    chat_id := v_claim.chat_id;
    claim_token := v_claim.claim_token;
    attempts := v_claim.attempts;
    return next;
  end loop;

  if v_claim_count > 0 then
    update public.admin_notifications as notification
    set attempts = notification.attempts + 1, last_attempt_at = now()
    where notification.id = p_notification_id;
    return;
  end if;

  if exists (
    select 1 from public.admin_notification_deliveries as delivery
    where delivery.notification_id = p_notification_id
      and delivery.status = 'pending'
  ) then
    return query select 'deferred'::text, null::bigint, null::uuid, 0;
    return;
  end if;

  perform public.refresh_admin_notification_status(p_notification_id);
  return query select 'done'::text, null::bigint, null::uuid, 0;
end;
$$;

revoke all on function public.claim_admin_notification_deliveries(bigint)
  from public, anon, authenticated;
grant execute on function public.claim_admin_notification_deliveries(bigint)
  to service_role;

create or replace function public.finish_admin_notification_delivery(
  p_notification_id bigint,
  p_chat_id bigint,
  p_claim_token uuid,
  p_outcome text,
  p_error text default null,
  p_retry_after_seconds integer default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the notification worker can finish deliveries.';
  end if;
  if p_outcome not in ('sent', 'permanent', 'retry') then
    raise exception 'Unsupported notification delivery outcome.';
  end if;

  update public.admin_notification_deliveries as delivery
  set status = case
        when p_outcome = 'sent' then 'sent'
        when p_outcome = 'permanent' or delivery.attempts >= 5 then 'failed'
        else 'pending'
      end,
      last_error = case when p_outcome = 'sent' then null
        else left(coalesce(nullif(p_error, ''), 'Telegram delivery failed.'), 500)
      end,
      sent_at = case when p_outcome = 'sent' then now() else null end,
      next_attempt_at = case
        when p_outcome = 'retry' and delivery.attempts < 5 then
          now() + make_interval(secs => least(
            3600,
            greatest(
              coalesce(p_retry_after_seconds, 0),
              60 * power(2, least(delivery.attempts, 5))::integer
            )
          )::double precision)
        else now()
      end,
      claimed_until = null,
      claim_token = null
  where delivery.notification_id = p_notification_id
    and delivery.chat_id = p_chat_id
    and delivery.claim_token = p_claim_token
    and delivery.status = 'pending'
    and delivery.claimed_until > now();

  get diagnostics v_updated = row_count;
  if v_updated = 0 then return false; end if;

  perform public.refresh_admin_notification_status(p_notification_id);
  return true;
end;
$$;

revoke all on function public.finish_admin_notification_delivery(bigint, bigint, uuid, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.finish_admin_notification_delivery(bigint, bigint, uuid, text, text, integer)
  to service_role;

create or replace function public.dispatch_admin_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'notify_secret';

  if v_secret is null then
    raise warning 'Admin Telegram webhook secret is missing from Vault.';
    return new;
  end if;

  perform net.http_post(
    url := 'https://xlfaeamweegoxajctrio.supabase.co/functions/v1/smooth-processor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', v_secret
    ),
    body := jsonb_build_object('record', jsonb_build_object('id', new.id)),
    timeout_milliseconds := 5000
  );
  return new;
exception when others then
  raise warning 'Could not dispatch admin Telegram notification: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.dispatch_admin_notification() from public, anon, authenticated;
drop trigger if exists admin_notifications_insert on public.admin_notifications;
create trigger admin_notifications_insert
after insert on public.admin_notifications
for each row execute function public.dispatch_admin_notification();

create or replace function public.notify_booking_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_service text;
begin
  begin
    select service.title into v_service
    from public.services as service where service.id = new.service_id;
  exception when others then
    v_service := null;
  end;

  begin
    insert into public.admin_notifications(event_type, dedupe_key, payload)
    values (
      'booking_created',
      'booking_created:' || new.id::text,
      jsonb_build_object(
        'booking_id', 'BK-' || upper(left(new.id::text, 8)),
        'service', coalesce(v_service, 'Unknown service'),
        'status', new.status::text
      )
    )
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_booking_created failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.notify_payment_issue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is not distinct from old.status
     or new.status in ('pending', 'paid') then
    return new;
  end if;

  begin
    insert into public.admin_notifications(event_type, dedupe_key, payload)
    values (
      'payment_issue',
      'payment_issue:' || new.id::text || ':' || new.status,
      jsonb_build_object(
        'booking_id', 'BK-' || upper(left(new.booking_id::text, 8)),
        'status', new.status,
        'amount', round(new.total_amount_minor / 100.0, 2)::text || ' ' || coalesce(new.currency::text, '')
      )
    )
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_payment_issue failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.notify_service_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce(new.is_active, false)
     or (tg_op = 'UPDATE' and coalesce(old.is_active, false)) then
    return new;
  end if;

  begin
    insert into public.admin_notifications(event_type, dedupe_key, payload)
    values (
      'service_published',
      'service_published:' || new.id::text,
      jsonb_build_object(
        'service_ref', 'SV-' || upper(left(new.id::text, 8)),
        'service_id', new.id::text,
        'provider_id', new.provider_id::text,
        'title', left(coalesce(new.title, 'Untitled'), 80),
        'category', coalesce(new.category, 'Uncategorised'),
        'price', coalesce(new.price::text, '-') || ' ' || coalesce(new.currency::text, '')
      )
    )
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_service_published failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.notify_user_registered()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.admin_notifications(event_type, dedupe_key, payload)
    values (
      'user_registered',
      'user_registered:' || new.id::text,
      jsonb_build_object(
        'user_ref', 'US-' || upper(left(new.id::text, 8)),
        'university', coalesce(new.university, 'Not provided'),
        'role', coalesce(new.role::text, 'Not set')
      )
    )
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_user_registered failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.notify_verification_submitted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.admin_notifications(event_type, dedupe_key, payload)
    values (
      'verification_submitted',
      'verification_submitted:' || new.id::text,
      jsonb_build_object(
        'request_ref', 'VR-' || upper(left(new.id::text, 8)),
        'email_domain', coalesce(nullif(split_part(new.university_email, '@', 2), ''), 'Unknown'),
        'status', coalesce(new.status::text, 'pending')
      )
    )
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_verification_submitted failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.notify_withdrawal_failed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'failed'
     or (tg_op = 'UPDATE' and old.status is not distinct from new.status) then
    return new;
  end if;

  begin
    insert into public.admin_notifications(event_type, dedupe_key, payload)
    values (
      'withdrawal_failed',
      'withdrawal_failed:' || new.id::text,
      jsonb_build_object(
        'withdrawal_ref', 'WD-' || upper(left(new.id::text, 8)),
        'amount', round(new.amount_minor / 100.0, 2)::text || ' ' || coalesce(new.currency::text, ''),
        'detail', left(coalesce(new.gateway_message, 'No message'), 120)
      )
    )
    on conflict (dedupe_key) do nothing;
  exception when others then
    raise warning 'notify_withdrawal_failed failed: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists trg_booking_created on public.bookings;
create trigger trg_booking_created
after insert on public.bookings
for each row execute function public.notify_booking_created();

drop trigger if exists trg_payment_issue on public.paystack_payment_attempts;
create trigger trg_payment_issue
after update of status on public.paystack_payment_attempts
for each row execute function public.notify_payment_issue();

drop trigger if exists trg_service_published on public.services;
create trigger trg_service_published
after insert or update of is_active on public.services
for each row execute function public.notify_service_published();

drop trigger if exists trg_user_registered on public.profiles;
create trigger trg_user_registered
after insert on public.profiles
for each row execute function public.notify_user_registered();

drop trigger if exists trg_verification_submitted on public.verification_requests;
create trigger trg_verification_submitted
after insert on public.verification_requests
for each row execute function public.notify_verification_submitted();

drop trigger if exists trg_withdrawal_failed on public.provider_withdrawals;
create trigger trg_withdrawal_failed
after insert or update of status on public.provider_withdrawals
for each row execute function public.notify_withdrawal_failed();

with matches as (
  select
    notification.id as notification_id,
    service.id as service_id,
    service.provider_id,
    count(*) over (partition by notification.id) as service_match_count
  from public.admin_notifications as notification
  join public.services as service
    on notification.payload ->> 'service_ref' = 'SV-' || upper(left(service.id::text, 8))
  where notification.event_type = 'service_published'
    and not (notification.payload ? 'provider_id')
)
update public.admin_notifications as notification
set payload = notification.payload || jsonb_build_object(
  'service_id', matches.service_id::text,
  'provider_id', matches.provider_id::text
)
from matches
where notification.id = matches.notification_id
  and matches.service_match_count = 1;

create or replace function public.queue_admin_daily_digest(p_day date default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := coalesce(p_day, (now() at time zone 'Africa/Accra')::date - 1);
  v_start timestamptz;
  v_end timestamptz;
  v_payload jsonb;
  v_notification_id bigint;
begin
  v_start := v_day::timestamp at time zone 'Africa/Accra';
  v_end := (v_day + 1)::timestamp at time zone 'Africa/Accra';

  with first_provider_publication as (
    select notification.payload ->> 'provider_id' as provider_id,
      min(notification.created_at) as first_published_at
    from public.admin_notifications as notification
    where notification.event_type = 'service_published'
      and notification.payload ? 'provider_id'
    group by notification.payload ->> 'provider_id'
  )
  select jsonb_build_object(
    'day', v_day::text,
    'new_students', (
      select count(*) from public.profiles as profile
      where profile.role = 'student'
        and profile.created_at >= v_start and profile.created_at < v_end
    ),
    'new_providers', (
      select count(*) from first_provider_publication
      where first_published_at >= v_start and first_published_at < v_end
    ),
    'services_published', (
      select count(*) from public.admin_notifications as notification
      where notification.event_type = 'service_published'
        and notification.created_at >= v_start and notification.created_at < v_end
    ),
    'bookings_received', (
      select count(*) from public.bookings as booking
      where booking.created_at >= v_start and booking.created_at < v_end
    ),
    'completed_bookings', (
      select count(*) from public.bookings as booking
      where booking.customer_completed_at >= v_start
        and booking.customer_completed_at < v_end
    ),
    'successful_payments', (
      select count(*) from public.paystack_payment_attempts as payment
      where payment.paid_at >= v_start and payment.paid_at < v_end
    ),
    'failed_payments', (
      select count(*) from public.admin_notifications as notification
      where notification.event_type = 'payment_issue'
        and notification.payload ->> 'status' = 'failed'
        and notification.created_at >= v_start and notification.created_at < v_end
    ),
    'pending_payments', (
      select count(*) from public.paystack_payment_attempts as payment
      where payment.status = 'pending'
    ),
    'verification_requests', (
      select count(*) from public.verification_requests as request
      where request.status = 'open'
    ),
    'pending_bookings', (
      select count(*) from public.bookings as booking
      where booking.status = 'pending'
    )
  ) into v_payload;

  insert into public.admin_notifications(event_type, dedupe_key, payload)
  values ('daily_digest', 'daily_digest:' || v_day::text, v_payload)
  on conflict (dedupe_key) do nothing
  returning id into v_notification_id;

  return v_notification_id;
end;
$$;

revoke all on function public.queue_admin_daily_digest(date)
  from public, anon, authenticated;
grant execute on function public.queue_admin_daily_digest(date)
  to service_role, postgres;

create or replace function public.retry_pending_notifications()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  r record;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'notify_secret';

  if v_secret is null then
    raise warning 'retry_pending_notifications: notify_secret not found in Vault';
    return;
  end if;

  update public.admin_notification_deliveries as delivery
  set status = 'failed',
      last_error = left(coalesce(delivery.last_error, '') || ' (gave up after 24h)', 500),
      claimed_until = null,
      claim_token = null
  where delivery.status = 'pending'
    and exists (
      select 1 from public.admin_notifications as notification
      where notification.id = delivery.notification_id
        and notification.status = 'pending'
        and notification.created_at < now() - interval '24 hours'
    );

  update public.admin_notifications
  set status = 'failed',
      last_error = left(coalesce(last_error, '') || ' (gave up after 24h)', 500)
  where status = 'pending'
    and created_at < now() - interval '24 hours';

  for r in
    select notification.id
    from public.admin_notifications as notification
    where notification.status = 'pending'
      and notification.created_at < now() - interval '2 minutes'
      and (notification.last_attempt_at is null
        or notification.last_attempt_at < now()
          - (interval '1 minute' * power(2, least(notification.attempts, 6))))
    order by notification.created_at, notification.id
    limit 20
  loop
    perform net.http_post(
      url := 'https://xlfaeamweegoxajctrio.supabase.co/functions/v1/smooth-processor',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-webhook-secret', v_secret
      ),
      body := jsonb_build_object('record', jsonb_build_object('id', r.id)),
      timeout_milliseconds := 5000
    );
  end loop;
end;
$$;

revoke all on function public.retry_pending_notifications()
  from public, anon, authenticated;
grant execute on function public.retry_pending_notifications()
  to postgres, service_role;

do $$
declare
  v_secret_id uuid;
  v_job_id bigint;
begin
  select secret.id into v_secret_id
  from vault.secrets as secret
  where secret.name = 'notify_secret';
  if v_secret_id is null then
    raise exception 'The notify_secret entry is missing from Supabase Vault.';
  end if;

  perform vault.update_secret(
    v_secret_id,
    replace(gen_random_uuid()::text, '-', '')
      || replace(gen_random_uuid()::text, '-', ''),
    null,
    null,
    null
  );

  for v_job_id in
    select job.jobid from cron.job as job
    where job.jobname = 'skillflex-admin-daily-digest'
  loop
    perform cron.unschedule(v_job_id);
  end loop;
  perform cron.schedule(
    'skillflex-admin-daily-digest',
    '5 0 * * *',
    'select public.queue_admin_daily_digest();'
  );
end;
$$;

commit;
