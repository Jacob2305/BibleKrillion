-- Bible Dive — migration 0008: the host can turn autocorrect on or off during a live room.
-- Run in Supabase → SQL Editor after 0007 (paste the whole file, click Run). Safe to re-run.

-- true/false = the host's choice for this room; null = the app's default (AUTOCORRECT, on unless set to off).
alter table public.rooms add column if not exists autocorrect boolean;

-- Same security model as earlier migrations: only the server (service role) touches rooms.
grant select, insert, update, delete on public.rooms to service_role;
