begin;

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  unique (user_id, id)
);
create unique index assets_user_name_idx on public.assets (user_id, lower(btrim(name)));

create table public.asset_valuations (
  user_id uuid not null,
  asset_id uuid not null,
  valued_on date not null,
  value_idr bigint not null check (value_idr between 0 and 1000000000000),
  primary key (user_id, asset_id, valued_on),
  foreign key (user_id, asset_id) references public.assets(user_id, id) on delete cascade
);

alter table public.transactions
  add column asset_id uuid,
  alter column account_id drop not null,
  drop constraint transactions_kind_check,
  add foreign key (user_id, asset_id) references public.assets(user_id, id),
  add constraint transactions_kind_and_links_check check (
    (kind in ('income', 'expense') and account_id is not null and asset_id is null)
    or (kind = 'investment' and account_id is not null and asset_id is not null)
    or (kind = 'investment_pending' and asset_id is null)
  );
update public.transactions t set kind = 'investment_pending'
from public.accounts a where t.user_id = a.user_id and t.account_id = a.id
  and lower(btrim(a.name)) = 'alokasi investasi';
create index transactions_user_history_idx on public.transactions (user_id, occurred_on desc, id desc);

alter table public.assets enable row level security;
alter table public.asset_valuations enable row level security;
revoke all on public.assets, public.asset_valuations from public, anon, authenticated;
grant select, insert on public.assets to rekap_dompi_backend;
grant select, insert, update on public.asset_valuations to rekap_dompi_backend;
grant update, delete on public.transactions to rekap_dompi_backend;
create policy "Backend owns assets" on public.assets for all to rekap_dompi_backend
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
create policy "Backend owns asset valuations" on public.asset_valuations for all to rekap_dompi_backend
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);

commit;
