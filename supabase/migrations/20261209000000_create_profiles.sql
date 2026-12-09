begin;

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  time_zone text not null default 'Asia/Jakarta',
  period_start_day smallint not null default 1 check (period_start_day between 1 and 31)
);

alter table public.profiles enable row level security;
revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;

create policy "Users read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id);

create function public.create_user_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 80), ''), 'Pengguna'));
  return new;
end;
$$;

revoke execute on function public.create_user_profile() from public, anon, authenticated;

create trigger create_profile_after_signup
  after insert on auth.users for each row execute function public.create_user_profile();

insert into public.profiles (user_id, display_name)
select id, coalesce(nullif(left(btrim(raw_user_meta_data ->> 'display_name'), 80), ''), 'Pengguna')
from auth.users
on conflict (user_id) do nothing;

commit;
