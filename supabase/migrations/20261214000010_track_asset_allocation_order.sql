begin;

create sequence public.asset_value_event_order;
revoke all on sequence public.asset_value_event_order from public, anon, authenticated;
grant usage on sequence public.asset_value_event_order to rekap_dompi_backend;

-- A manual valuation already on file is treated as including existing same-day transactions.
alter table public.transactions
  add column allocation_order bigint not null default 0;

alter table public.transactions
  alter column allocation_order set default nextval('public.asset_value_event_order');

alter table public.asset_valuations
  add column recorded_order bigint not null default 0;

alter table public.asset_valuations
  alter column recorded_order set default nextval('public.asset_value_event_order');

commit;
