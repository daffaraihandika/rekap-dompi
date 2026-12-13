begin;

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null check (kind in ('cash', 'bank', 'ewallet', 'other')),
  opening_balance_idr bigint not null check (opening_balance_idr between -1000000000000 and 1000000000000),
  archived_at timestamptz,
  unique (user_id, name),
  unique (user_id, id)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  account_id uuid not null,
  kind text not null check (kind in ('income', 'expense')),
  occurred_on date not null,
  amount_idr bigint not null check (amount_idr between 1 and 1000000000000),
  note text not null check (char_length(note) <= 255),
  foreign key (user_id, account_id) references public.accounts(user_id, id) deferrable initially deferred
);

create table public.onboarding_imports (
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  primary key (user_id, fingerprint)
);

alter table public.accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.onboarding_imports enable row level security;
revoke all on public.accounts, public.transactions, public.onboarding_imports from anon, authenticated;
grant select on public.accounts, public.transactions to authenticated;
create policy "Read own accounts" on public.accounts for select to authenticated using ((select auth.uid()) = user_id);
create policy "Read own transactions" on public.transactions for select to authenticated using ((select auth.uid()) = user_id);

create function public.complete_onboarding(account jsonb, import_rows jsonb, fingerprint text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  imported boolean;
begin
  perform 1 from public.profiles where user_id = owner_id for update;
  if not found then raise exception 'Profile required' using errcode = '42501'; end if;

  if account is not null and import_rows is not null then
    raise exception 'Choose one setup method' using errcode = '22023';
  end if;

  if account is not null then
    insert into public.accounts (user_id, name, kind, opening_balance_idr)
    values (owner_id, btrim(account->>'name'), account->>'kind', (account->>'balance')::bigint)
    on conflict (user_id, name) do nothing;
  end if;

  if import_rows is not null then
    if jsonb_array_length(import_rows) not between 1 and 5000 then
      raise exception 'Invalid import size' using errcode = '22023';
    end if;
    insert into public.onboarding_imports (user_id, fingerprint)
    values (owner_id, fingerprint) on conflict do nothing
    returning true into imported;

    if imported then
      insert into public.accounts (user_id, name, kind, opening_balance_idr)
      select distinct owner_id, r.account, 'other', 0
      from jsonb_to_recordset(import_rows) as r(account text)
      on conflict (user_id, name) do nothing;

      insert into public.transactions (user_id, account_id, kind, occurred_on, amount_idr, note)
      select owner_id, a.id, r.kind, r.date, r.amount, r.note
      from jsonb_to_recordset(import_rows) as r(account text, kind text, date date, amount bigint, note text)
      left join public.accounts a on a.user_id = owner_id and a.name = r.account;
    end if;
  end if;

  update public.profiles set onboarding_completed_at = coalesce(onboarding_completed_at, now())
  where user_id = owner_id;
end;
$$;

revoke execute on function public.complete_onboarding(jsonb, jsonb, text) from public, anon;
grant execute on function public.complete_onboarding(jsonb, jsonb, text) to authenticated;

commit;
