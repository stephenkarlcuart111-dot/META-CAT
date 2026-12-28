-- One row per game run. Only the server (service role key) can read or write: RLS is on with no policies.
create table if not exists public.tournament_runs (
  id uuid primary key default gen_random_uuid(),
  week bigint not null,
  wallet text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  score integer check (score >= 0),
  duration_s numeric,
  flag text
);
alter table public.tournament_runs enable row level security;
create index if not exists tournament_runs_board on public.tournament_runs (week, score desc) where score is not null;
-- best score of each wallet per week
create or replace view public.tournament_best with (security_invoker = true) as
  select distinct on (week, wallet) week, wallet, score, duration_s, finished_at, id as run_id
  from public.tournament_runs where score is not null and flag is null
  order by week, wallet, score desc, finished_at;
-- only the server (service role) may touch these
revoke all on public.tournament_runs, public.tournament_best from anon, authenticated;
grant select, insert, update on public.tournament_runs to service_role;
grant select on public.tournament_best to service_role;
