begin;

grant update (period_start_day) on public.profiles to rekap_dompi_backend;

create table public.google_sheet_connections (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  credential text not null,
  spreadsheet_id text unique,
  title text,
  template_id integer,
  periods jsonb not null default '{}',
  active boolean not null default false,
  last_synced_at timestamptz
);

create table public.google_sheet_jobs (
  user_id uuid not null references public.google_sheet_connections(user_id) on delete cascade,
  transaction_id uuid not null,
  revision uuid not null default gen_random_uuid(),
  queued_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0,
  status text not null default 'pending' check (status in ('pending', 'review')),
  error text,
  allow_insert boolean not null default false,
  source jsonb,
  primary key (user_id, transaction_id)
);
create index google_sheet_jobs_ready_idx on public.google_sheet_jobs(next_attempt_at) where status = 'pending';

create table public.google_sheet_rows (
  user_id uuid not null references public.google_sheet_connections(user_id) on delete cascade,
  transaction_id uuid not null,
  sheet_id integer not null,
  snapshot jsonb not null,
  primary key (user_id, transaction_id)
);

do $$
declare target text;
begin
  foreach target in array array['google_sheet_connections','google_sheet_jobs','google_sheet_rows'] loop
    execute format('alter table public.%I enable row level security', target);
    execute format('revoke all on public.%I from public, anon, authenticated', target);
    execute format('grant select, insert, update, delete on public.%I to rekap_dompi_backend', target);
    execute format(
      'create policy own_rows on public.%I for all to rekap_dompi_backend
       using (user_id = nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid)
       with check (user_id = nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid)', target);
  end loop;
end $$;

commit;
