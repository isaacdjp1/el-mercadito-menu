-- ════════════════════════════════════════════════════════════════════════════
-- 10 · Personal notification sounds (each employee: Barista, Kitchen, Boss)
--
-- Additive only. Nothing existing is changed: the restaurant's default sound
-- (app_settings.notification_sound, set by the Boss) stays as it is and is
-- used by everyone who has no personal sound.
--
--   employee_sound_settings   one row per employee: personal MP3 (optional),
--                             volume and mute. Server only (no browser access).
--   storage bucket staff-sounds  PRIVATE: personal MP3s are only served through
--                             the app to the employee who owns them.
--
-- Safe to re-run.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists employee_sound_settings (
  employee_id       uuid primary key references employees(id) on delete cascade,
  sound_path        text check (sound_path is null or sound_path ~ '^staff/[0-9a-f-]{36}/[0-9a-f-]{36}\.mp3$'),
  sound_name        text check (sound_name is null or char_length(sound_name) <= 120),
  sound_bytes       int  check (sound_bytes is null or sound_bytes between 1 and 3145728),
  sound_duration_ms int  check (sound_duration_ms is null or sound_duration_ms between 1 and 5050),
  volume_pct        int  not null default 80 check (volume_pct between 0 and 100),
  muted             boolean not null default false,
  updated_at        timestamptz not null default now(),
  -- a sound is either fully described or absent
  constraint employee_sound_complete check (
    (sound_path is null and sound_name is null and sound_bytes is null and sound_duration_ms is null)
    or (sound_path is not null and sound_name is not null and sound_bytes is not null and sound_duration_ms is not null)
  )
);

-- RLS on with no policies and no privileges for the browser roles: only the
-- server (service_role) reads or writes, always for the signed-in employee.
-- (Migration 7's default privileges would grant SELECT, so revoke explicitly.)
alter table employee_sound_settings enable row level security;
revoke all on employee_sound_settings from public, anon, authenticated;
grant all on employee_sound_settings to service_role;

-- Private bucket: no public URL, no storage policies (service role only).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-sounds', 'staff-sounds', false, 3145728, array['audio/mpeg'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['audio/mpeg'];
