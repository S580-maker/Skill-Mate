begin;

create table public.admin_roles (
  role text primary key check (role ~ '^[a-z][a-z0-9_]{1,39}$'),
  description text not null check (char_length(btrim(description)) between 1 and 200),
  created_at timestamptz not null default now()
);

create table public.admin_role_permissions (
  role text not null references public.admin_roles(role) on delete cascade,
  permission text not null check (permission ~ '^[a-z][a-z0-9_]{1,63}$'),
  primary key (role, permission)
);

insert into public.admin_roles(role, description)
values
  ('owner', 'Full administrative access, including administrator management and ownership transfer.'),
  ('super_admin', 'Full operational access without ownership or administrator-management authority.')
on conflict (role) do nothing;

insert into public.admin_role_permissions(role, permission)
select 'owner', permission
from unnest(array[
  'view_admins', 'manage_admins', 'view_adminlogs', 'manage_bookings',
  'manage_users', 'manage_services', 'manage_verification', 'manage_payments',
  'view_analytics', 'view_system_health', 'transfer_ownership'
]) as permissions(permission)
on conflict do nothing;

insert into public.admin_role_permissions(role, permission)
select 'super_admin', permission
from unnest(array[
  'view_admins', 'view_adminlogs', 'manage_bookings', 'manage_users',
  'manage_services', 'manage_verification', 'manage_payments',
  'view_analytics', 'view_system_health'
]) as permissions(permission)
on conflict do nothing;

create table public.admin_users (
  telegram_user_id bigint primary key check (telegram_user_id > 0),
  role text not null references public.admin_roles(role) on update cascade on delete restrict,
  profile_id uuid unique references public.profiles(id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by_telegram_user_id bigint,
  created_by_profile_id uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  check ((status = 'active' and revoked_at is null) or (status = 'revoked' and revoked_at is not null))
);

create unique index admin_users_single_active_owner_idx
  on public.admin_users(role) where role = 'owner' and status = 'active';
create index admin_users_active_role_idx
  on public.admin_users(role, telegram_user_id) where status = 'active';

create table public.admin_invitations (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  intended_telegram_user_id bigint not null check (intended_telegram_user_id > 0),
  role text not null references public.admin_roles(role) on update cascade on delete restrict,
  created_by_telegram_user_id bigint,
  created_by_profile_id uuid references public.profiles(id) on delete set null,
  telegram_update_id bigint unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by_telegram_user_id bigint,
  revoked_at timestamptz,
  check (expires_at > created_at),
  check ((accepted_at is null) = (accepted_by_telegram_user_id is null))
);

create unique index admin_invitations_one_pending_owner_idx
  on public.admin_invitations(role)
  where role = 'owner' and accepted_at is null and revoked_at is null;
create index admin_invitations_target_pending_idx
  on public.admin_invitations(intended_telegram_user_id, expires_at desc)
  where accepted_at is null and revoked_at is null;

create table public.admin_link_challenges (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  telegram_user_id bigint not null references public.admin_users(telegram_user_id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  consumed_by_profile_id uuid references public.profiles(id) on delete set null,
  check (expires_at > created_at),
  check ((consumed_at is null) = (consumed_by_profile_id is null))
);

create index admin_link_challenges_pending_idx
  on public.admin_link_challenges(expires_at)
  where consumed_at is null;

create table public.admin_audit_logs (
  id bigint generated always as identity primary key,
  actor_telegram_user_id bigint,
  actor_profile_id uuid references public.profiles(id) on delete set null,
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  target_telegram_user_id bigint,
  target_profile_id uuid references public.profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  telegram_update_id bigint unique,
  created_at timestamptz not null default now()
);

create index admin_audit_logs_recent_idx on public.admin_audit_logs(created_at desc, id desc);
create index admin_audit_logs_target_idx
  on public.admin_audit_logs(target_telegram_user_id, created_at desc)
  where target_telegram_user_id is not null;

alter table public.admin_roles enable row level security;
alter table public.admin_role_permissions enable row level security;
alter table public.admin_users enable row level security;
alter table public.admin_invitations enable row level security;
alter table public.admin_link_challenges enable row level security;
alter table public.admin_audit_logs enable row level security;

revoke all on table public.admin_roles, public.admin_role_permissions, public.admin_users,
  public.admin_invitations, public.admin_link_challenges, public.admin_audit_logs
  from public, anon, authenticated;
grant select, insert, update, delete on table public.admin_roles,
  public.admin_role_permissions, public.admin_users, public.admin_invitations,
  public.admin_link_challenges to service_role;
grant select, insert on table public.admin_audit_logs to service_role;
grant usage, select on sequence public.admin_audit_logs_id_seq to service_role;

create or replace function public.telegram_admin_registry_bootstrapped()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.role(), '') = 'service_role'
    and exists (select 1 from public.admin_users where role = 'owner');
$$;

create or replace function public.telegram_admin_has_permission(
  p_telegram_user_id bigint,
  p_permission text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.role(), '') = 'service_role'
    and exists (
      select 1
      from public.admin_users as admin
      join public.admin_role_permissions as permission
        on permission.role = admin.role
      where admin.telegram_user_id = p_telegram_user_id
        and admin.status = 'active'
        and permission.permission = p_permission
    );
$$;

create or replace function public.telegram_admin_context(
  p_telegram_user_id bigint,
  p_permission text default null
)
returns table(
  registry_bootstrapped boolean,
  is_active_admin boolean,
  role text,
  label text,
  permitted boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with state as (
    select exists (
      select 1 from public.admin_users where role = 'owner'
    ) as bootstrapped
  )
  select
    state.bootstrapped,
    coalesce(state.bootstrapped and admin.status = 'active', false),
    admin.role,
    recipient.label,
    case
      when state.bootstrapped then
        coalesce(
          admin.status = 'active'
          and recipient.is_active
          and (
            p_permission is null
            or exists (
              select 1 from public.admin_role_permissions as permission
              where permission.role = admin.role
                and permission.permission = p_permission
            )
          ),
          false
        )
      else coalesce(
        not state.bootstrapped
          and recipient.is_active
          and p_permission = 'manage_bookings',
        false
      )
    end
  from state
  left join public.admin_users as admin
    on admin.telegram_user_id = p_telegram_user_id
  left join public.admin_recipients as recipient
    on recipient.chat_id = p_telegram_user_id;
$$;

create or replace function public.list_telegram_admins(p_actor_telegram_user_id bigint)
returns table(telegram_user_id bigint, role text, status text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can list administrators.';
  end if;
  if not public.telegram_admin_has_permission(p_actor_telegram_user_id, 'view_admins') then
    raise insufficient_privilege using message = 'The Telegram administrator cannot view the administrator list.';
  end if;
  return query
  select admin.telegram_user_id, admin.role, admin.status, admin.created_at
  from public.admin_users as admin
  order by admin.created_at desc
  limit 30;
end;
$$;

create or replace function public.list_telegram_admin_audit_logs(p_actor_telegram_user_id bigint)
returns table(
  actor_telegram_user_id bigint,
  actor_profile_id uuid,
  action text,
  target_telegram_user_id bigint,
  target_profile_id uuid,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can read administrator audit logs.';
  end if;
  if not public.telegram_admin_has_permission(p_actor_telegram_user_id, 'view_adminlogs') then
    raise insufficient_privilege using message = 'The Telegram administrator cannot view audit logs.';
  end if;
  return query
  select audit.actor_telegram_user_id, audit.actor_profile_id, audit.action,
    audit.target_telegram_user_id, audit.target_profile_id, audit.created_at
  from public.admin_audit_logs as audit
  order by audit.created_at desc, audit.id desc
  limit 15;
end;
$$;

create or replace function public.create_telegram_owner_invitation(
  p_intended_telegram_user_id bigint,
  p_token_hash text,
  p_inviter_profile_id uuid,
  p_inviter_session_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the verified admin setup endpoint can create the Owner pairing.';
  end if;
  if p_intended_telegram_user_id is null or p_intended_telegram_user_id <= 0
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Owner pairing request.';
  end if;
  if not exists (
    select 1
    from public.profiles as profile
    join public.verified_auth_sessions as verified
      on verified.user_id = profile.id
    where profile.id = p_inviter_profile_id
      and profile.role = 'admin'
      and profile.moderation_status = 'active'
      and verified.session_id = p_inviter_session_id
      and verified.expires_at > now()
  ) then
    raise exception 'A verified Skillflex administrator session is required.';
  end if;
  if exists (
    select 1 from public.admin_users
    where role = 'owner'
  ) then
    raise exception 'Owner pairing is already complete; ownership transfer must be used instead.';
  end if;

  update public.admin_invitations
  set revoked_at = now()
  where role = 'owner'
    and accepted_at is null
    and revoked_at is null
    and expires_at <= now();

  insert into public.admin_invitations(
    token_hash, intended_telegram_user_id, role, created_by_profile_id,
    created_at, expires_at
  )
  values (
    p_token_hash, p_intended_telegram_user_id, 'owner', p_inviter_profile_id,
    now(), now() + interval '15 minutes'
  )
  returning id into v_invitation_id;

  insert into public.admin_audit_logs(
    actor_profile_id, action, target_telegram_user_id, metadata
  )
  values (
    p_inviter_profile_id, 'owner_pairing_created', p_intended_telegram_user_id,
    jsonb_build_object('expires_in_seconds', 900)
  );
  return v_invitation_id;
end;
$$;

create or replace function public.create_telegram_admin_invitation(
  p_actor_telegram_user_id bigint,
  p_intended_telegram_user_id bigint,
  p_role text,
  p_token_hash text,
  p_telegram_update_id bigint
)
returns table(outcome text, invitation_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can create administrator invitations.';
  end if;
  if p_actor_telegram_user_id is null or p_actor_telegram_user_id <= 0
    or p_intended_telegram_user_id is null or p_intended_telegram_user_id <= 0
    or p_role is null or p_role = 'owner'
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_telegram_update_id is null or p_telegram_update_id < 0 then
    raise exception 'Invalid administrator invitation request.';
  end if;
  if exists (
    select 1 from public.admin_audit_logs
    where telegram_update_id = p_telegram_update_id
  ) then
    return query select 'duplicate_update'::text, null::uuid;
    return;
  end if;
  if not public.telegram_admin_has_permission(p_actor_telegram_user_id, 'manage_admins') then
    raise insufficient_privilege using message = 'Only an Owner can invite administrators.';
  end if;
  if not exists (select 1 from public.admin_roles where role = p_role) then
    raise exception 'The requested administrator role is not configured.';
  end if;
  if exists (
    select 1 from public.admin_users
    where telegram_user_id = p_intended_telegram_user_id and status = 'active'
  ) then
    raise exception 'This Telegram account is already an active administrator.';
  end if;

  update public.admin_invitations
  set revoked_at = now()
  where intended_telegram_user_id = p_intended_telegram_user_id
    and accepted_at is null
    and revoked_at is null;

  insert into public.admin_invitations(
    token_hash, intended_telegram_user_id, role,
    created_by_telegram_user_id, telegram_update_id, created_at, expires_at
  )
  values (
    p_token_hash, p_intended_telegram_user_id, p_role,
    p_actor_telegram_user_id, p_telegram_update_id, now(), now() + interval '15 minutes'
  )
  returning id into v_invitation_id;

  insert into public.admin_audit_logs(
    actor_telegram_user_id, action, target_telegram_user_id,
    telegram_update_id, metadata
  )
  values (
    p_actor_telegram_user_id, 'admin_invitation_created',
    p_intended_telegram_user_id, p_telegram_update_id,
    jsonb_build_object('role', p_role, 'expires_in_seconds', 900)
  );

  return query select 'created'::text, v_invitation_id;
end;
$$;

create or replace function public.accept_telegram_admin_invitation(
  p_token_hash text,
  p_telegram_user_id bigint,
  p_telegram_update_id bigint
)
returns table(outcome text, role text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.admin_invitations;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can accept invitations.';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_telegram_user_id is null or p_telegram_user_id <= 0
    or p_telegram_update_id is null or p_telegram_update_id < 0 then
    raise exception 'Invalid administrator invitation acceptance.';
  end if;

  select invitation.* into v_invitation
  from public.admin_invitations as invitation
  where invitation.token_hash = p_token_hash
  for update;
  if not found or v_invitation.intended_telegram_user_id <> p_telegram_user_id
    or v_invitation.revoked_at is not null or v_invitation.expires_at <= now() then
    return query select 'invalid_invitation'::text, null::text;
    return;
  end if;
  if v_invitation.accepted_at is not null then
    if v_invitation.accepted_by_telegram_user_id = p_telegram_user_id
      and exists (
        select 1 from public.admin_users as existing_admin
        where existing_admin.telegram_user_id = p_telegram_user_id
          and existing_admin.role = v_invitation.role
          and existing_admin.status = 'active'
      ) then
      return query select 'already_accepted'::text, v_invitation.role;
    else
      return query select 'invalid_invitation'::text, null::text;
    end if;
    return;
  end if;
  if exists (
    select 1 from public.admin_audit_logs
    where telegram_update_id = p_telegram_update_id
  ) then
    return query select 'duplicate_update'::text, null::text;
    return;
  end if;
  if v_invitation.role = 'owner' and exists (
    select 1 from public.admin_users as current_admin
    where current_admin.role = 'owner' and current_admin.status = 'active'
  ) then
    return query select 'owner_already_registered'::text, null::text;
    return;
  end if;
  if exists (
    select 1 from public.admin_users as existing_admin
    where existing_admin.telegram_user_id = p_telegram_user_id
      and existing_admin.status = 'active'
  ) then
    return query select 'already_admin'::text, null::text;
    return;
  end if;

  update public.admin_invitations
  set accepted_at = now(), accepted_by_telegram_user_id = p_telegram_user_id
  where id = v_invitation.id;

  insert into public.admin_users(
    telegram_user_id, role, profile_id, status,
    created_by_telegram_user_id, created_by_profile_id
  )
  values (
    p_telegram_user_id, v_invitation.role,
    case when v_invitation.role = 'owner' then v_invitation.created_by_profile_id end,
    'active', v_invitation.created_by_telegram_user_id, v_invitation.created_by_profile_id
  )
  on conflict (telegram_user_id) do update
  set role = excluded.role,
      profile_id = coalesce(public.admin_users.profile_id, excluded.profile_id),
      status = 'active',
      updated_at = now(),
      revoked_at = null;

  if v_invitation.role = 'owner' then
    update public.admin_recipients set is_active = false where chat_id <> p_telegram_user_id;
  end if;
  insert into public.admin_recipients(chat_id, label, is_active)
  values (p_telegram_user_id, 'Telegram admin ' || p_telegram_user_id::text, true)
  on conflict (chat_id) do update
  set is_active = true,
      label = excluded.label;

  insert into public.admin_audit_logs(
    actor_telegram_user_id, actor_profile_id, action,
    target_telegram_user_id, target_profile_id, telegram_update_id, metadata
  )
  values (
    p_telegram_user_id, v_invitation.created_by_profile_id,
    case when v_invitation.role = 'owner' then 'owner_registered' else 'admin_invitation_accepted' end,
    p_telegram_user_id,
    case when v_invitation.role = 'owner' then v_invitation.created_by_profile_id end,
    p_telegram_update_id, jsonb_build_object('role', v_invitation.role)
  );

  return query select 'accepted'::text, v_invitation.role;
end;
$$;

create or replace function public.create_telegram_admin_link_challenge(
  p_telegram_user_id bigint,
  p_token_hash text,
  p_telegram_update_id bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can create profile-link challenges.';
  end if;
  if p_telegram_user_id is null or p_telegram_user_id <= 0
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_telegram_update_id is null or p_telegram_update_id < 0 then
    raise exception 'Invalid profile-link challenge.';
  end if;
  if exists (
    select 1 from public.admin_audit_logs
    where telegram_update_id = p_telegram_update_id
  ) then
    return 'duplicate_update';
  end if;
  if not exists (
    select 1 from public.admin_users
    where telegram_user_id = p_telegram_user_id and status = 'active'
  ) then
    raise exception 'Only an active administrator can link a Skillflex account.';
  end if;

  update public.admin_link_challenges
  set revoked_at = now()
  where telegram_user_id = p_telegram_user_id and consumed_at is null;
  insert into public.admin_link_challenges(token_hash, telegram_user_id, expires_at)
  values (p_token_hash, p_telegram_user_id, now() + interval '15 minutes');
  insert into public.admin_audit_logs(
    actor_telegram_user_id, action, target_telegram_user_id,
    telegram_update_id, metadata
  )
  values (
    p_telegram_user_id, 'admin_profile_link_challenge_created',
    p_telegram_user_id, p_telegram_update_id,
    jsonb_build_object('expires_in_seconds', 900)
  );
  return 'created';
end;
$$;

create or replace function public.complete_telegram_admin_profile_link(
  p_token_hash text,
  p_profile_id uuid,
  p_session_id uuid
)
returns table(outcome text, telegram_user_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_challenge public.admin_link_challenges;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the verified admin setup endpoint can link profiles.';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid profile-link token.';
  end if;
  if not exists (
    select 1
    from public.profiles as profile
    join public.verified_auth_sessions as verified
      on verified.user_id = profile.id
    where profile.id = p_profile_id
      and profile.role = 'admin'
      and profile.moderation_status = 'active'
      and verified.session_id = p_session_id
      and verified.expires_at > now()
  ) then
    raise exception 'A verified Skillflex administrator session is required.';
  end if;

  select challenge.* into v_challenge
  from public.admin_link_challenges as challenge
  where challenge.token_hash = p_token_hash
  for update;
  if not found or v_challenge.consumed_at is not null
    or v_challenge.revoked_at is not null or v_challenge.expires_at <= now()
    or not exists (
      select 1 from public.admin_users as admin
      where admin.telegram_user_id = v_challenge.telegram_user_id
        and admin.status = 'active'
    ) then
    return query select 'invalid_or_expired'::text, null::bigint;
    return;
  end if;
  if exists (
    select 1 from public.admin_users as existing_admin
    where existing_admin.profile_id = p_profile_id
      and existing_admin.telegram_user_id <> v_challenge.telegram_user_id
  ) then
    return query select 'profile_already_linked'::text, null::bigint;
    return;
  end if;

  update public.admin_users
  set profile_id = p_profile_id, updated_at = now()
  where admin_users.telegram_user_id = v_challenge.telegram_user_id
    and status = 'active'
    and (profile_id is null or profile_id = p_profile_id);
  if not found then
    return query select 'telegram_account_already_linked'::text, null::bigint;
    return;
  end if;

  update public.admin_link_challenges
  set consumed_at = now(), consumed_by_profile_id = p_profile_id
  where token_hash = p_token_hash;

  insert into public.admin_audit_logs(
    actor_telegram_user_id, actor_profile_id, action,
    target_telegram_user_id, target_profile_id, metadata
  )
  values (
    v_challenge.telegram_user_id, p_profile_id, 'admin_profile_linked',
    v_challenge.telegram_user_id, p_profile_id, '{}'::jsonb
  );
  return query select 'linked'::text, v_challenge.telegram_user_id;
end;
$$;

create or replace function public.revoke_telegram_admin(
  p_actor_telegram_user_id bigint,
  p_target_telegram_user_id bigint,
  p_telegram_update_id bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.admin_users;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can revoke administrators.';
  end if;
  if p_actor_telegram_user_id is null or p_actor_telegram_user_id <= 0
    or p_target_telegram_user_id is null or p_target_telegram_user_id <= 0
    or p_telegram_update_id is null or p_telegram_update_id < 0 then
    raise exception 'Invalid administrator revocation request.';
  end if;
  if exists (select 1 from public.admin_audit_logs where telegram_update_id = p_telegram_update_id) then
    return 'duplicate_update';
  end if;
  if not public.telegram_admin_has_permission(p_actor_telegram_user_id, 'manage_admins') then
    raise insufficient_privilege using message = 'Only an Owner can revoke administrators.';
  end if;

  select admin.* into v_target
  from public.admin_users as admin
  where admin.telegram_user_id = p_target_telegram_user_id
  for update;
  if not found then
    update public.admin_invitations
    set revoked_at = now()
    where intended_telegram_user_id = p_target_telegram_user_id
      and accepted_at is null and revoked_at is null;
    if not found then
      raise exception 'The administrator or pending invitation does not exist.';
    end if;
    insert into public.admin_audit_logs(
      actor_telegram_user_id, action, target_telegram_user_id,
      telegram_update_id, metadata
    )
    values (
      p_actor_telegram_user_id, 'admin_invitation_revoked', p_target_telegram_user_id,
      p_telegram_update_id, '{}'::jsonb
    );
    return 'invitation_revoked';
  end if;
  if v_target.role = 'owner' then
    raise exception 'The Owner cannot be revoked with this command.';
  end if;
  if v_target.status = 'revoked' then
    return 'already_revoked';
  end if;

  update public.admin_users
  set status = 'revoked', revoked_at = now(), updated_at = now()
  where telegram_user_id = p_target_telegram_user_id;
  update public.admin_recipients set is_active = false where chat_id = p_target_telegram_user_id;
  update public.admin_invitations set revoked_at = now()
  where intended_telegram_user_id = p_target_telegram_user_id
    and accepted_at is null and revoked_at is null;
  insert into public.admin_audit_logs(
    actor_telegram_user_id, action, target_telegram_user_id,
    telegram_update_id, metadata
  )
  values (
    p_actor_telegram_user_id, 'admin_revoked', p_target_telegram_user_id,
    p_telegram_update_id, jsonb_build_object('previous_role', v_target.role)
  );
  return 'revoked';
end;
$$;

create or replace function public.change_telegram_admin_role(
  p_actor_telegram_user_id bigint,
  p_target_telegram_user_id bigint,
  p_role text,
  p_telegram_update_id bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.admin_users;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can change administrator roles.';
  end if;
  if p_actor_telegram_user_id is null or p_actor_telegram_user_id <= 0
    or p_target_telegram_user_id is null or p_target_telegram_user_id <= 0
    or p_role is null or p_telegram_update_id is null or p_telegram_update_id < 0 then
    raise exception 'Invalid administrator role-change request.';
  end if;
  if exists (select 1 from public.admin_audit_logs where telegram_update_id = p_telegram_update_id) then
    return 'duplicate_update';
  end if;
  if not public.telegram_admin_has_permission(p_actor_telegram_user_id, 'manage_admins') then
    raise insufficient_privilege using message = 'Only an Owner can change administrator roles.';
  end if;
  if p_role = 'owner' or not exists (
    select 1 from public.admin_roles where role = p_role
  ) then
    raise exception 'The requested role cannot be assigned.';
  end if;

  select admin.* into v_target
  from public.admin_users as admin
  where admin.telegram_user_id = p_target_telegram_user_id
  for update;
  if not found or v_target.status <> 'active' then
    raise exception 'An active non-Owner administrator is required.';
  end if;
  if v_target.role = 'owner' then
    raise exception 'The Owner role cannot be changed here.';
  end if;

  update public.admin_users
  set role = p_role, updated_at = now()
  where telegram_user_id = p_target_telegram_user_id;
  insert into public.admin_audit_logs(
    actor_telegram_user_id, action, target_telegram_user_id,
    telegram_update_id, metadata
  )
  values (
    p_actor_telegram_user_id, 'admin_role_changed', p_target_telegram_user_id,
    p_telegram_update_id, jsonb_build_object('previous_role', v_target.role, 'role', p_role)
  );
  return 'updated';
end;
$$;

create or replace function public.claim_admin_notification_deliveries(p_notification_id bigint)
returns table(state text, chat_id bigint, claim_token uuid, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_notification_status text;
  v_registry_bootstrapped boolean;
  v_claim record;
  v_claim_count integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the notification worker can claim deliveries.';
  end if;

  v_registry_bootstrapped := public.telegram_admin_registry_bootstrapped();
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
      and (
        not v_registry_bootstrapped
        or exists (
          select 1 from public.admin_users as admin
          where admin.telegram_user_id = recipient.chat_id and admin.status = 'active'
        )
      )
    on conflict on constraint admin_notification_deliveries_pkey do nothing;
  end if;

  update public.admin_notification_deliveries as delivery
  set status = 'skipped',
      last_error = 'Recipient is inactive or is not a registered administrator.',
      claimed_until = null,
      claim_token = null
  where delivery.notification_id = p_notification_id
    and delivery.status = 'pending'
    and (
      not exists (
        select 1 from public.admin_recipients as recipient
        where recipient.chat_id = delivery.chat_id and recipient.is_active
      )
      or (
        v_registry_bootstrapped
        and not exists (
          select 1 from public.admin_users as admin
          where admin.telegram_user_id = delivery.chat_id and admin.status = 'active'
        )
      )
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
        and (
          not v_registry_bootstrapped
          or exists (
            select 1 from public.admin_users as admin
            where admin.telegram_user_id = delivery.chat_id and admin.status = 'active'
          )
        )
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

  if public.telegram_admin_registry_bootstrapped()
    and not public.telegram_admin_has_permission(p_actor_chat_id, 'manage_bookings') then
    raise exception 'An active booking administrator is required.';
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

create or replace function public.transfer_telegram_ownership(
  p_actor_telegram_user_id bigint,
  p_target_telegram_user_id bigint,
  p_telegram_update_id bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner public.admin_users;
  v_target public.admin_users;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the Telegram admin worker can transfer ownership.';
  end if;
  if p_actor_telegram_user_id is null or p_actor_telegram_user_id <= 0
    or p_target_telegram_user_id is null or p_target_telegram_user_id <= 0
    or p_actor_telegram_user_id = p_target_telegram_user_id
    or p_telegram_update_id is null or p_telegram_update_id < 0 then
    raise exception 'Invalid ownership-transfer request.';
  end if;
  if exists (
    select 1 from public.admin_audit_logs
    where telegram_update_id = p_telegram_update_id
  ) then
    return 'duplicate_update';
  end if;
  if not public.telegram_admin_has_permission(p_actor_telegram_user_id, 'transfer_ownership') then
    raise insufficient_privilege using message = 'Only the Owner can transfer ownership.';
  end if;

  select admin.* into v_owner
  from public.admin_users as admin
  where admin.telegram_user_id = p_actor_telegram_user_id
    and admin.role = 'owner' and admin.status = 'active'
  for update;
  if not found then
    raise exception 'The active Owner could not be verified.';
  end if;
  select admin.* into v_target
  from public.admin_users as admin
  where admin.telegram_user_id = p_target_telegram_user_id
    and admin.role = 'super_admin'
    and admin.status = 'active'
    and admin.profile_id is not null
  for update;
  if not found then
    raise exception 'Ownership can only be transferred to a linked active Super Admin.';
  end if;

  update public.admin_users
  set role = 'super_admin', updated_at = now()
  where telegram_user_id = p_actor_telegram_user_id;
  update public.admin_users
  set role = 'owner', updated_at = now()
  where telegram_user_id = p_target_telegram_user_id;

  insert into public.admin_audit_logs(
    actor_telegram_user_id, action, target_telegram_user_id,
    telegram_update_id, metadata
  )
  values (
    p_actor_telegram_user_id, 'ownership_transferred', p_target_telegram_user_id,
    p_telegram_update_id, jsonb_build_object('previous_owner_role', 'owner')
  );
  return 'transferred';
end;
$$;

revoke all on function public.telegram_admin_registry_bootstrapped() from public, anon, authenticated;
revoke all on function public.telegram_admin_has_permission(bigint, text) from public, anon, authenticated;
revoke all on function public.telegram_admin_context(bigint, text) from public, anon, authenticated;
revoke all on function public.list_telegram_admins(bigint) from public, anon, authenticated;
revoke all on function public.list_telegram_admin_audit_logs(bigint) from public, anon, authenticated;
revoke all on function public.create_telegram_owner_invitation(bigint, text, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.create_telegram_admin_invitation(bigint, bigint, text, text, bigint)
  from public, anon, authenticated;
revoke all on function public.accept_telegram_admin_invitation(text, bigint, bigint)
  from public, anon, authenticated;
revoke all on function public.create_telegram_admin_link_challenge(bigint, text, bigint)
  from public, anon, authenticated;
revoke all on function public.complete_telegram_admin_profile_link(text, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.revoke_telegram_admin(bigint, bigint, bigint)
  from public, anon, authenticated;
revoke all on function public.change_telegram_admin_role(bigint, bigint, text, bigint)
  from public, anon, authenticated;
revoke all on function public.transfer_telegram_ownership(bigint, bigint, bigint)
  from public, anon, authenticated;
revoke all on function public.claim_admin_notification_deliveries(bigint)
  from public, anon, authenticated;
revoke all on function public.record_admin_booking_alert_action(bigint, uuid, text, bigint, text)
  from public, anon, authenticated;

grant execute on function public.telegram_admin_registry_bootstrapped() to service_role;
grant execute on function public.telegram_admin_has_permission(bigint, text) to service_role;
grant execute on function public.telegram_admin_context(bigint, text) to service_role;
grant execute on function public.list_telegram_admins(bigint) to service_role;
grant execute on function public.list_telegram_admin_audit_logs(bigint) to service_role;
grant execute on function public.create_telegram_owner_invitation(bigint, text, uuid, uuid)
  to service_role;
grant execute on function public.create_telegram_admin_invitation(bigint, bigint, text, text, bigint)
  to service_role;
grant execute on function public.accept_telegram_admin_invitation(text, bigint, bigint)
  to service_role;
grant execute on function public.create_telegram_admin_link_challenge(bigint, text, bigint)
  to service_role;
grant execute on function public.complete_telegram_admin_profile_link(text, uuid, uuid)
  to service_role;
grant execute on function public.revoke_telegram_admin(bigint, bigint, bigint)
  to service_role;
grant execute on function public.change_telegram_admin_role(bigint, bigint, text, bigint)
  to service_role;
grant execute on function public.transfer_telegram_ownership(bigint, bigint, bigint)
  to service_role;
grant execute on function public.claim_admin_notification_deliveries(bigint)
  to service_role;
grant execute on function public.record_admin_booking_alert_action(bigint, uuid, text, bigint, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
