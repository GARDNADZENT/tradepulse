-- Global navigation configuration for the owner-only TradersPulse admin page.
-- Existing installations already have studio_platform_settings (id = 1).
alter table public.studio_platform_settings
    add column if not exists enabled_tabs text[];

comment on column public.studio_platform_settings.enabled_tabs is
    'Global list of visible TradersPulse navigation tab IDs. NULL or an empty array means all built-in tabs are enabled.';
