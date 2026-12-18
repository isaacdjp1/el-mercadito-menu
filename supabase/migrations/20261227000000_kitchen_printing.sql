-- ════════════════════════════════════════════════════════════════════════════
-- 14 · Automatic kitchen ticket printing (Kitchen Print Agent)
--
-- Additive and safe to re-run. No existing table, row, function or policy is
-- changed: orders, tickets, items, payments and settlements are untouched.
--
--  • print_devices: one row per paired Kitchen Print Agent (a Windows PC with
--    a receipt printer). The agent authenticates with a random device token;
--    only its SHA-256 hash is stored. Pairing codes are short-lived, single
--    use and also stored only as a hash. Station is KITCHEN only.
--  • print_jobs: the persistent print queue. One row per (ticket, device)
--    with a unique idempotency key, so realtime reconnects, retries and agent
--    restarts can never print a ticket twice. Reprints and test prints are
--    separate rows, clearly marked.
--  • Kitchen only, enforced here as well as on the server: a job can only
--    reference a KITCHEN ticket of the same order, only go to a KITCHEN
--    device, and its payload may only contain KITCHEN items. Barista tickets,
--    drinks and payment information can never reach the kitchen printer.
--  • Both tables are server only (RLS on, no browser privileges), like the
--    payment and push tables.
--  • Why a migration: nothing existing can hold devices, tokens or a durable
--    print queue. The kitchen auto-acceptance needs no schema change.
--  • Rollout: the app runs normally before this is applied; only the
--    Devices & Printers screen and the print agent need it.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists print_devices (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (char_length(name) between 1 and 60),
  station             prep_station not null default 'KITCHEN' check (station = 'KITCHEN'),
  connection          text not null default 'WINDOWS' check (connection in ('WINDOWS', 'NETWORK', 'TEXT')),
  printer_name        text check (char_length(printer_name) <= 120),
  printer_model       text check (char_length(printer_model) <= 120),
  network_host        text check (char_length(network_host) <= 120),
  network_port        int check (network_port between 1 and 65535),
  paper_width_mm      int not null default 80 check (paper_width_mm in (58, 80)),
  encoding            text not null default 'PC850' check (encoding in ('PC850', 'ASCII')),
  language            text not null default 'en' check (language in ('en', 'es')),
  auto_print          boolean not null default true,
  active              boolean not null default true,
  token_hash          text unique,
  pairing_code_hash   text unique,
  pairing_expires_at  timestamptz,
  paired_at           timestamptz,
  last_seen_at        timestamptz,
  last_print_at       timestamptz,
  last_error          text,
  agent_version       text,
  agent_host          text,
  available_printers  jsonb not null default '[]'::jsonb,
  created_by          uuid references employees(id),
  created_at          timestamptz not null default now(),
  revoked_at          timestamptz
);

create table if not exists print_jobs (
  id                uuid primary key default gen_random_uuid(),
  device_id         uuid not null references print_devices(id),
  ticket_id         uuid references station_tickets(id),
  order_id          uuid references orders(id),
  kind              text not null check (kind in ('ORIGINAL', 'REPRINT', 'TEST')),
  idempotency_key   text not null unique,
  status            text not null default 'PENDING' check (status in ('PENDING', 'PRINTING', 'PRINTED', 'FAILED', 'CANCELLED')),
  payload           jsonb not null,
  attempts          int not null default 0,
  next_attempt_at   timestamptz not null default now(),
  claimed_at        timestamptz,
  claim_expires_at  timestamptz,
  printed_at        timestamptz,
  last_error        text,
  requested_by      uuid references employees(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint print_jobs_ticket_kind check ((kind = 'TEST') = (ticket_id is null))
);
create index if not exists print_jobs_queue on print_jobs (device_id, status, next_attempt_at);
create index if not exists print_jobs_ticket on print_jobs (ticket_id);

-- Kitchen only, whatever the server sends.
create or replace function print_jobs_kitchen_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from print_devices where id = new.device_id and station = 'KITCHEN') then
    raise exception 'Print jobs can only go to a kitchen printer' using errcode = 'check_violation';
  end if;
  if new.ticket_id is not null and not exists (
    select 1 from station_tickets where id = new.ticket_id and station = 'KITCHEN' and order_id = new.order_id
  ) then
    raise exception 'Only kitchen tickets can be printed' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(new.payload->'items') = 'array' and exists (
    select 1 from jsonb_array_elements(new.payload->'items') e where e->>'station' is distinct from 'KITCHEN'
  ) then
    raise exception 'A kitchen ticket may only contain kitchen items' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists print_jobs_kitchen_only on print_jobs;
create trigger print_jobs_kitchen_only before insert or update of device_id, ticket_id, order_id, payload on print_jobs
  for each row execute function print_jobs_kitchen_only();

alter table print_devices enable row level security;
alter table print_jobs enable row level security;
revoke all on print_devices from public, anon, authenticated;
revoke all on print_jobs from public, anon, authenticated;
grant all on print_devices to service_role;
grant all on print_jobs to service_role;
revoke all on function print_jobs_kitchen_only() from public, anon, authenticated;
