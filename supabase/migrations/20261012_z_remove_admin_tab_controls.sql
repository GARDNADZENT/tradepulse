-- Remove the navigation visibility controls used by the retired owner admin panel.
alter table if exists public.studio_platform_settings
    drop column if exists enabled_tabs;

alter table if exists public.managed_sites
    drop column if exists enabled_tabs;
