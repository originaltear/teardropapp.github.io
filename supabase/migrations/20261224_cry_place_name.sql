-- The city a cry happened in, named by the phone that logged it. Never closer
-- than that: whoever may see the cry sees this, and nobody else.
-- Undo: alter table public.cries drop column place_name;
set local lock_timeout = '5s';
alter table public.cries
  add column place_name text,
  add constraint cries_place_name_valid check (
    place_name is null
    or (char_length(place_name) between 1 and 80 and place_name !~* '[[:cntrl:]<>]|://|www\.')
  );
comment on column public.cries.place_name is 'The city it happened in, never closer. Named by the phone that logged it.';
