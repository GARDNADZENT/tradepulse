-- Durable server-side state for Telegram-controlled Cloud Trader runners.
-- All tables are private. The browser can only reach the narrowly scoped Vercel API,
-- which validates Deriv OAuth credentials before writes; the worker/webhook use service role.
create table if not exists public.cloud_trader_runner_accounts (
    loginid text primary key check (loginid ~ '^[A-Z0-9]{3,32}$'),
    account_type text not null check (account_type in ('DEMO', 'REAL')),
    currency text not null default 'USD' check (currency ~ '^[A-Z]{3,12}$'),
    access_token_ciphertext text not null,
    bot_config jsonb,
    telegram_chat_id text unique check (telegram_chat_id is null or telegram_chat_id ~ '^-?[0-9]{5,20}$'),
    pending_telegram_chat_id text check (pending_telegram_chat_id is null or pending_telegram_chat_id ~ '^-?[0-9]{5,20}$'),
    link_code_hash text check (link_code_hash is null or link_code_hash ~ '^[a-f0-9]{64}$'),
    link_expires_at timestamptz,
    desired_state text not null default 'stopped'
        check (desired_state in ('stopped', 'running', 'paused', 'awaiting_confirmation')),
    runner_state text not null default 'stopped'
        check (runner_state in ('stopped', 'starting', 'running', 'paused', 'stopping', 'awaiting_real_confirmation', 'reauthorization_required', 'error')),
    runner_message text not null default 'Stopped',
    pending_confirmation_hash text check (pending_confirmation_hash is null or pending_confirmation_hash ~ '^[a-f0-9]{64}$'),
    confirmation_expires_at timestamptz,
    risk_acknowledged_at timestamptz,
    runner_snapshot jsonb not null default '{}'::jsonb,
    last_heartbeat_at timestamptz,
    last_trade_at timestamptz,
    runner_lease_owner text,
    runner_lease_expires_at timestamptz not null default (now() - interval '1 second'),
    updated_at timestamptz not null default now(),
    created_at timestamptz not null default now()
);

create index if not exists cloud_trader_runner_active_idx
    on public.cloud_trader_runner_accounts (desired_state, updated_at);
create index if not exists cloud_trader_runner_link_code_idx
    on public.cloud_trader_runner_accounts (link_code_hash)
    where link_code_hash is not null;

create or replace function public.claim_cloud_trader_runner_lease(p_loginid text, p_worker_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    updated_rows integer;
begin
    update public.cloud_trader_runner_accounts
       set runner_lease_owner = p_worker_id,
           runner_lease_expires_at = now() + interval '30 seconds',
           updated_at = now()
     where loginid = p_loginid
       and (runner_lease_expires_at < now() or runner_lease_owner = p_worker_id);
    get diagnostics updated_rows = row_count;
    return updated_rows > 0;
end;
$$;

create or replace function public.release_cloud_trader_runner_lease(p_loginid text, p_worker_id text)
returns void
language sql
security definer
set search_path = public
as $$
    update public.cloud_trader_runner_accounts
       set runner_lease_expires_at = now() - interval '1 second',
           runner_lease_owner = null,
           updated_at = now()
     where loginid = p_loginid and runner_lease_owner = p_worker_id;
$$;

revoke all on function public.claim_cloud_trader_runner_lease(text, text) from public, anon, authenticated;
revoke all on function public.release_cloud_trader_runner_lease(text, text) from public, anon, authenticated;
grant execute on function public.claim_cloud_trader_runner_lease(text, text) to service_role;
grant execute on function public.release_cloud_trader_runner_lease(text, text) to service_role;

create table if not exists public.cloud_trader_runner_workers (
    worker_id text primary key check (worker_id ~ '^[A-Za-z0-9_-]{1,100}$'),
    last_heartbeat_at timestamptz not null,
    worker_version text not null,
    can_execute_trades boolean not null default false,
    can_execute_real_trades boolean not null default false,
    updated_at timestamptz not null default now()
);

alter table public.cloud_trader_runner_accounts enable row level security;
alter table public.cloud_trader_runner_workers enable row level security;
revoke all on public.cloud_trader_runner_accounts from public, anon, authenticated;
revoke all on public.cloud_trader_runner_workers from public, anon, authenticated;
grant select, insert, update, delete on public.cloud_trader_runner_accounts to service_role;
grant select, insert, update, delete on public.cloud_trader_runner_workers to service_role;

comment on table public.cloud_trader_runner_accounts is
    'Private Deriv-account-owned bot configuration, encrypted OAuth token, Telegram link and durable runner control state. Never expose through the public Supabase client.';
comment on column public.cloud_trader_runner_accounts.access_token_ciphertext is
    'AES-256-GCM encrypted Deriv OAuth bearer token; decryption key must exist only in API/worker environment secrets.';
comment on column public.cloud_trader_runner_accounts.runner_lease_owner is
    'Unique persistent worker ID currently holding the per-account execution lease.';
comment on column public.cloud_trader_runner_accounts.runner_lease_expires_at is
    'Short lease to prevent two worker replicas from executing one account concurrently; a crashed worker lease expires.';
comment on column public.cloud_trader_runner_accounts.risk_acknowledged_at is
    'Timestamp set only after the linked Telegram user presses the explicit REAL-account start confirmation button.';
comment on table public.cloud_trader_runner_workers is
    'Service-role-only persistent worker liveness/capability registry. Stale heartbeat means commands must not claim execution.';
