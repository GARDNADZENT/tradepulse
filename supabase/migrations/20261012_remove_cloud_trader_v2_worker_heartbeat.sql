-- Cloud Trader V2 was removed from the TradePulse product surface.
-- The heartbeat registry contained no rows when decommissioned.
drop table if exists public.cloud_trader_v2_workers;
