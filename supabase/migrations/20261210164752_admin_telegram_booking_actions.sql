begin;

alter table public.admin_recipients
  add constraint admin_recipients_private_chat_id_check check (chat_id > 0);

create table public.admin_booking_alert_actions (
  id bigint generated always as identity primary key,
  notification_id bigint not null references public.admin_notifications(id),
  booking_id uuid not null references public.bookings(id),
  action text not null check (action in ('viewed', 'assigned', 'reviewed')),
  actor_chat_id bigint not null check (actor_chat_id > 0),
  actor_label text not null check (char_length(btrim(actor_label)) between 1 and 100),
  callback_query_id text not null unique
    check (char_length(callback_query_id) between 1 and 256),
  created_at timestamptz not null default now()
);

create unique index admin_booking_alert_assignment_once_idx
  on public.admin_booking_alert_actions(booking_id)
  where action = 'assigned';
create unique index admin_booking_alert_review_once_idx
  on public.admin_booking_alert_actions(notification_id)
  where action = 'reviewed';
create index admin_booking_alert_actions_recent_idx
  on public.admin_booking_alert_actions(booking_id, created_at desc);

alter table public.admin_booking_alert_actions enable row level security;
revoke all on table public.admin_booking_alert_actions from public, anon, authenticated;
grant select on table public.admin_booking_alert_actions to service_role;

create or replace function public.record_admin_booking_alert_action(
  p_notification_id bigint,
  p_booking_id uuid,
  p_action text,
  p_actor_chat_id bigint,
  p_callback_query_id text
)
returns table(
  outcome text,
  assigned_to_chat_id bigint,
  assigned_to_label text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_label text;
  v_existing public.admin_booking_alert_actions;
  v_inserted public.admin_booking_alert_actions;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram notification worker can record booking-alert actions.';
  end if;
  if p_action not in ('viewed', 'assigned', 'reviewed')
    or p_actor_chat_id is null or p_actor_chat_id <= 0
    or p_callback_query_id is null
    or char_length(p_callback_query_id) not between 1 and 256 then
    raise exception 'Invalid Telegram booking-alert action.';
  end if;

  select recipient.label into v_actor_label
  from public.admin_recipients as recipient
  where recipient.chat_id = p_actor_chat_id
    and recipient.is_active;
  if not found then
    raise exception 'An active Telegram administrator is required.';
  end if;

  if not exists (
    select 1
    from public.admin_notifications as notification
    where notification.id = p_notification_id
      and notification.event_type = 'booking_created'
      and notification.dedupe_key = 'booking_created:' || p_booking_id::text
  ) or not exists (
    select 1 from public.bookings as booking where booking.id = p_booking_id
  ) then
    raise exception 'The booking alert does not match an existing booking.';
  end if;

  select action_row.* into v_existing
  from public.admin_booking_alert_actions as action_row
  where action_row.callback_query_id = p_callback_query_id;
  if found then
    if v_existing.notification_id <> p_notification_id
      or v_existing.booking_id <> p_booking_id
      or v_existing.action <> p_action
      or v_existing.actor_chat_id <> p_actor_chat_id then
      raise exception 'Telegram callback identifier was reused for a different action.';
    end if;
    return query select
      'replayed'::text,
      case when v_existing.action = 'assigned' then v_existing.actor_chat_id end,
      case when v_existing.action = 'assigned' then v_existing.actor_label end;
    return;
  end if;

  insert into public.admin_booking_alert_actions(
    notification_id, booking_id, action, actor_chat_id, actor_label, callback_query_id
  ) values (
    p_notification_id, p_booking_id, p_action, p_actor_chat_id, v_actor_label, p_callback_query_id
  )
  on conflict do nothing
  returning * into v_inserted;

  if found then
    return query select
      p_action,
      case when p_action = 'assigned' then p_actor_chat_id end,
      case when p_action = 'assigned' then v_actor_label end;
    return;
  end if;

  select action_row.* into v_existing
  from public.admin_booking_alert_actions as action_row
  where action_row.callback_query_id = p_callback_query_id;
  if found then
    if v_existing.notification_id <> p_notification_id
      or v_existing.booking_id <> p_booking_id
      or v_existing.action <> p_action
      or v_existing.actor_chat_id <> p_actor_chat_id then
      raise exception 'Telegram callback identifier was reused for a different action.';
    end if;
    return query select
      'replayed'::text,
      case when v_existing.action = 'assigned' then v_existing.actor_chat_id end,
      case when v_existing.action = 'assigned' then v_existing.actor_label end;
    return;
  end if;

  if p_action = 'assigned' then
    select action_row.* into v_existing
    from public.admin_booking_alert_actions as action_row
    where action_row.booking_id = p_booking_id
      and action_row.action = 'assigned';
    if found then
      return query select 'already_assigned'::text, v_existing.actor_chat_id, v_existing.actor_label;
      return;
    end if;
  elsif p_action = 'reviewed' then
    select action_row.* into v_existing
    from public.admin_booking_alert_actions as action_row
    where action_row.notification_id = p_notification_id
      and action_row.action = 'reviewed';
    if found then
      return query select 'already_reviewed'::text, v_existing.actor_chat_id, v_existing.actor_label;
      return;
    end if;
  end if;

  raise exception 'The Telegram booking-alert action could not be recorded.';
end;
$$;

revoke all on function public.record_admin_booking_alert_action(bigint, uuid, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.record_admin_booking_alert_action(bigint, uuid, text, bigint, text)
  to service_role;

commit;
