begin;

create index if not exists transactions_user_account_idx on public.transactions (user_id, account_id);

-- Only the server connection can assume this role. The Data API roles retain their existing read access.
create role rekap_dompi_backend nologin;
grant rekap_dompi_backend to postgres;
grant usage on schema public to rekap_dompi_backend;

grant select, insert on public.profiles to rekap_dompi_backend;
grant update (onboarding_completed_at) on public.profiles to rekap_dompi_backend;
grant select, insert, update, delete on public.accounts to rekap_dompi_backend;
grant select, insert on public.transactions, public.onboarding_imports to rekap_dompi_backend;

create policy "Backend owns profiles" on public.profiles for all to rekap_dompi_backend
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
create policy "Backend owns accounts" on public.accounts for all to rekap_dompi_backend
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
create policy "Backend owns transactions" on public.transactions for all to rekap_dompi_backend
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);
create policy "Backend owns imports" on public.onboarding_imports for all to rekap_dompi_backend
  using (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid)
  with check (user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid);

drop trigger if exists create_profile_after_signup on auth.users;
drop trigger if exists require_active_transaction_account on public.transactions;
drop function if exists public.create_user_profile();
drop function if exists public.require_active_transaction_account();
drop function if exists public.complete_onboarding(jsonb, jsonb, text);
drop function if exists public.manage_financial_account(uuid, text, jsonb);

commit;
