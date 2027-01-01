-- Private heartbeat registry for the TradePulse V2 background worker.
-- The app's public client must never read or write worker state directly.
create table if not exists public.cloud_trader_v2_workers (
    worker_id text primary key check (worker_id ~ '^[A-Za-z0-9_-]{1,100}$'),
    last_heartbeat_at timestamptz not null,
    worker_version text not null default '0.1.0',
    can_execute_trades boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists cloud_trader_v2_workers_heartbeat_idx
    on public.cloud_trader_v2_workers (last_heartbeat_at desc);

alter table public.cloud_trader_v2_workers enable row level security;
revoke all on public.cloud_trader_v2_workers from public, anon, authenticated;
grant select, insert, update on public.cloud_trader_v2_workers to service_role;

comment on table public.cloud_trader_v2_workers is
    'Private service-role-only heartbeats for the TradePulse V2 background worker. A heartbeat does not mean trade execution is enabled.';
comment on column public.cloud_trader_v2_workers.can_execute_trades is
    'Capability flag. Keep false until the server-side strategy executor, secure account credential vault, and risk controls are deployed and verified.';
