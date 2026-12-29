-- Let the proposer withdraw their own waiting price offer.
-- Stephen: apply this migration in Supabase for the Withdraw button to work.
alter table public.price_offers drop constraint if exists price_offers_status_check;
alter table public.price_offers add constraint price_offers_status_check
  check (status in ('pending', 'accepted', 'rejected', 'countered', 'withdrawn'));

create or replace function public.withdraw_price_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.price_offers;
begin
  if auth.uid() is null then
    raise exception 'Sign in to withdraw an offer.';
  end if;
  select * into v_offer from public.price_offers where id = p_offer_id for update;
  if not found then
    raise exception 'This price offer could not be found.';
  end if;
  if v_offer.proposer_id <> auth.uid() then
    raise exception 'Only the person who made this offer can withdraw it.';
  end if;
  if v_offer.status <> 'pending' then
    raise exception 'This offer has already been answered.';
  end if;
  update public.price_offers set status = 'withdrawn' where id = v_offer.id;
  update public.price_negotiations set updated_at = now() where id = v_offer.negotiation_id;
end;
$$;

revoke all on function public.withdraw_price_offer(uuid) from public, anon;
grant execute on function public.withdraw_price_offer(uuid) to authenticated;
