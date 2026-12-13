create or replace function public.complete_onboarding(account jsonb, import_rows jsonb, fingerprint text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  imported boolean;
  account_name text;
begin
  perform 1 from public.profiles where user_id = owner_id for update;
  if not found then raise exception 'Profile required' using errcode = '42501'; end if;

  if account is not null and import_rows is not null then
    raise exception 'Choose one setup method' using errcode = '22023';
  end if;

  if account is not null then
    if (account->>'balance')::bigint < 0 then
      raise exception 'Opening balance must be nonnegative' using errcode = '22023';
    end if;
    account_name := case when account->>'kind' = 'cash' then 'Tunai' else btrim(account->>'name') end;
    if exists (
      select 1 from public.accounts
      where user_id = owner_id and lower(btrim(name)) = lower(account_name)
    ) then
      raise exception 'Account name already exists' using errcode = '23505';
    end if;

    insert into public.accounts (user_id, name, kind, opening_balance_idr)
    values (owner_id, account_name, account->>'kind', (account->>'balance')::bigint);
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
