-- Switches for new features, read by lib/flags.ts. A feature that misbehaves
-- can be turned off for everyone without a new version:
--   update public.app_config set features = features || '{"app_lock": false}' where id = 1;
-- A missing key means off. Versions before 1.2.0 never read this column.
alter table public.app_config
  add column if not exists features jsonb not null default '{}'::jsonb;
