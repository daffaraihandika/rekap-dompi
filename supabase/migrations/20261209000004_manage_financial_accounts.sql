begin;

create index transactions_user_account_idx on public.transactions (user_id, account_id);

create function public.manage_financial_account(target_id uuid, operation text, changes jsonb default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  saved_account public.accounts%rowtype;
  account_name text;
  balance bigint;
begin
  perform 1 from public.profiles where user_id = owner_id for update;
  select * into saved_account from public.accounts
  where user_id = owner_id and id = target_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  case operation
    when 'edit' then
      account_name := case when changes->>'kind' = 'cash' then 'Tunai' else btrim(changes->>'name') end;
      balance := (changes->>'balance')::bigint;
      if balance < 0 and balance <> saved_account.opening_balance_idr then
        raise exception 'Opening balance must be nonnegative' using errcode = '22023';
      end if;
      if exists (
        select 1 from public.accounts where user_id = owner_id and id <> target_id
        and lower(btrim(name)) = lower(account_name)
      ) then
        raise exception 'Account name already exists' using errcode = '23505';
      end if;
      update public.accounts set name = account_name, kind = changes->>'kind', opening_balance_idr = balance
      where user_id = owner_id and id = target_id;
    when 'archive' then
      update public.accounts set archived_at = coalesce(archived_at, now()) where user_id = owner_id and id = target_id;
    when 'restore' then
      update public.accounts set archived_at = null where user_id = owner_id and id = target_id;
    when 'delete' then
      if exists (select 1 from public.transactions where user_id = owner_id and account_id = target_id) then
        raise exception 'Account has transactions' using errcode = '23503';
      end if;
      delete from public.accounts where user_id = owner_id and id = target_id;
    else
      raise exception 'Invalid account operation' using errcode = '22023';
  end case;
end;
$$;

revoke execute on function public.manage_financial_account(uuid, text, jsonb) from public, anon;
grant execute on function public.manage_financial_account(uuid, text, jsonb) to authenticated;

create function public.require_active_transaction_account()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.accounts where user_id = new.user_id and id = new.account_id
    and archived_at is null for share;
  if not found then
    raise exception 'Transaction account is unavailable or archived' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger require_active_transaction_account
  before insert or update of user_id, account_id on public.transactions
  for each row execute function public.require_active_transaction_account();

commit;
