begin;

alter table public.assets add column archived_at timestamptz;
grant update (archived_at), delete on public.assets to rekap_dompi_backend;
create index transactions_user_asset_idx on public.transactions (user_id, asset_id)
  where asset_id is not null;

commit;
