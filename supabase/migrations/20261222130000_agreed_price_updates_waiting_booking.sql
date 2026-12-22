-- When two students agree a price in chat, a booking request that is already
-- waiting for the provider takes that price. Accepted, paid, group and earlier
-- negotiated bookings never change. With no such request, or more than one, the
-- agreement waits for the customer to book, as before.
begin;

create or replace function public.guard_booking_agreement_terms()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.scheduled_at is distinct from old.scheduled_at
     and not exists (
       select 1 from public.booking_appointment_proposals p
       where p.booking_id = old.id and p.proposed_at = new.scheduled_at
         and p.status = 'accepted' and p.responded_by = auth.uid()
     ) then
    raise exception 'An appointment change must be approved by the customer.';
  end if;
  -- A request still waiting for the provider, with nothing paid, may take on the
  -- price both students have just agreed: exactly that agreement, nothing else.
  if old.price_agreement_id is null and new.price_agreement_id is not null
     and old.price_negotiation_id is null
     and old.status = 'pending' and new.status = 'pending'
     and old.provider_accepted_at is null and new.provider_accepted_at is null
     and old.payment_status = 'not_due' and new.payment_status = 'not_due'
     and exists (
       select 1 from public.price_agreements a
       where a.id = new.price_agreement_id
         and a.negotiation_id = new.price_negotiation_id
         and a.service_id = old.service_id and a.customer_id = old.customer_id
         and a.provider_id = old.provider_id and a.agreed_price = new.agreed_price
         and a.listed_price = new.listed_price and a.currency = new.currency
         and a.scope_snapshot = new.scope_snapshot
     ) then
    null;
  elsif old.price_agreement_id is not null or new.price_agreement_id is not null then
    if new.price_agreement_id is distinct from old.price_agreement_id
       or new.price_negotiation_id is distinct from old.price_negotiation_id
       or new.agreed_price is distinct from old.agreed_price
       or new.listed_price is distinct from old.listed_price
       or new.currency is distinct from old.currency
       or new.scope_snapshot is distinct from old.scope_snapshot then
      raise exception 'The accepted service terms and price cannot be changed after booking.';
    end if;
  end if;
  if old.status is distinct from new.status
     and new.status in ('confirmed', 'completed')
     and exists (
       select 1 from public.booking_appointment_proposals p
       where p.booking_id = old.id and p.status = 'pending'
     ) then
    raise exception 'Wait for the customer to approve or decline the suggested appointment time.';
  end if;
  if old.status = 'pending' and new.status = 'confirmed'
     and auth.uid() = old.provider_id then
    new.provider_confirmed_by := auth.uid();
    new.provider_confirmed_at := now();
  end if;
  if old.status = 'pending' and new.status = 'declined'
     and auth.uid() = old.provider_id then
    new.provider_declined_by := auth.uid();
    new.provider_declined_at := now();
  end if;
  return new;
end;
$$;

create or replace function public.apply_price_agreement_to_waiting_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  select array_agg(waiting.id) into v_ids
  from (
    select b.id from public.bookings b
    where b.service_id = new.service_id and b.customer_id = new.customer_id
      and b.provider_id = new.provider_id and b.status = 'pending'
      and b.group_booking_id is null and b.price_negotiation_id is null
      and b.price_agreement_id is null and b.provider_accepted_at is null
      and b.payment_status = 'not_due' and b.scheduled_at > now()
    order by b.id
    for update
  ) waiting;
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    update public.bookings set
      agreed_price = new.agreed_price, listed_price = new.listed_price,
      currency = new.currency, price_negotiation_id = new.negotiation_id,
      price_agreement_id = new.id, scope_snapshot = new.scope_snapshot,
      updated_at = now()
    where id = v_ids[1];
  end if;
  return new;
end;
$$;
revoke all on function public.apply_price_agreement_to_waiting_booking() from public, anon, authenticated;

drop trigger if exists price_agreement_updates_waiting_booking on public.price_agreements;
create trigger price_agreement_updates_waiting_booking
after insert on public.price_agreements
for each row execute function public.apply_price_agreement_to_waiting_booking();

notify pgrst, 'reload schema';
commit;
