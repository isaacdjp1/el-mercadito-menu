-- ════════════════════════════════════════════════════════════════════════════
-- 9 · Order acceptance, cancellation review, preparation estimate, web push
--
-- Additive only: new nullable columns / columns with defaults, two new
-- server-only tables and one default setting. No existing row is deleted and
-- no existing value is overwritten (the backfills only fill NULLs).
--
--   orders.accepted_by / accepted_at   who accepted the order at the counter, when
--   orders.cancel_reason               the reason given when an employee cancelled it
--   orders.refund_review               paid order cancelled → the Boss must review a
--                                      refund (nothing is refunded automatically)
--   orders.prep_minutes                estimated preparation time, 5-minute steps
--   orders.prep_started_at             start of the estimate (acceptance time)
--   orders.prep_updated_at / _by       last change of the estimate
--   payments.received_cents            cash actually handed over (change = received − amount)
--   push_subscriptions                 browser push endpoints, one order each (server only)
--   push_config                        VAPID key pair generated on first use (server only)
--   app_settings.default_prep_minutes  default estimate (Admin → Settings)
--
-- Safe to re-run.
-- ════════════════════════════════════════════════════════════════════════════

alter table orders add column if not exists accepted_by     uuid references employees(id);
alter table orders add column if not exists accepted_at     timestamptz;
alter table orders add column if not exists cancel_reason   text;
alter table orders add column if not exists refund_review   boolean not null default false;
alter table orders add column if not exists prep_minutes    int;
alter table orders add column if not exists prep_started_at timestamptz;
alter table orders add column if not exists prep_updated_at timestamptz;
alter table orders add column if not exists prep_updated_by uuid references employees(id);

alter table payments add column if not exists received_cents int;

do $$ begin
  alter table orders add constraint orders_prep_minutes_range
    check (prep_minutes is null or (prep_minutes between 5 and 240 and prep_minutes % 5 = 0));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table orders add constraint orders_cancel_reason_len
    check (cancel_reason is null or char_length(cancel_reason) <= 300);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table payments add constraint payments_received_nonneg
    check (received_cents is null or received_cents >= 0);
exception when duplicate_object then null; end $$;

-- Orders already accepted through a station ticket: acceptance = first ticket accepted.
update orders o
   set accepted_at = t.accepted_at, accepted_by = t.accepted_by
  from (select distinct on (order_id) order_id, accepted_at, accepted_by
          from station_tickets where accepted_at is not null
         order by order_id, accepted_at) t
 where o.id = t.order_id and o.accepted_at is null;

-- Cancelled orders: the reason was only in the activity log until now.
update orders o
   set cancel_reason = left(a.details, 300)
  from (select distinct on (order_id) order_id, details
          from order_activity where action = 'ORDER_CANCELLED' and coalesce(details, '') <> ''
         order by order_id, created_at desc) a
 where o.id = a.order_id and o.status = 'CANCELLED' and o.cancel_reason is null;

create index if not exists orders_refund_review_idx on orders (refund_review) where refund_review;
create index if not exists orders_table_open_idx on orders (table_id, created_at);

-- ───────────────────────────── Web push (server only) ───────────────────────
create table if not exists push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references orders(id) on delete cascade,
  endpoint     text not null check (endpoint like 'https://%' and char_length(endpoint) <= 2048),
  p256dh       text not null check (char_length(p256dh) between 20 and 200),
  auth         text not null check (char_length(auth) between 8 and 100),
  lang         text not null default 'en' check (lang in ('en', 'es')),
  created_at   timestamptz not null default now(),
  last_sent_at timestamptz,
  failures     int not null default 0,
  unique (order_id, endpoint)
);
create index if not exists push_subscriptions_order_idx on push_subscriptions (order_id);

create table if not exists push_config (
  id                smallint primary key default 1 check (id = 1),
  vapid_public_key  text not null,
  vapid_private_key text not null,
  created_at        timestamptz not null default now()
);

-- RLS on with no policies, and no privileges for the browser roles: only the
-- server (service_role) can read or write. The default privileges of
-- migration 7 would grant SELECT to anon/authenticated, so revoke explicitly.
alter table push_subscriptions enable row level security;
alter table push_config        enable row level security;
revoke all on push_subscriptions from public, anon, authenticated;
revoke all on push_config        from public, anon, authenticated;
grant all on push_subscriptions to service_role;
grant all on push_config        to service_role;

-- ───────────────────────────── Default estimate ─────────────────────────────
insert into app_settings (key, value) values ('default_prep_minutes', '15'::jsonb)
on conflict (key) do nothing;
