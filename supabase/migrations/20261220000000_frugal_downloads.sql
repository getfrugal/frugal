-- Run once in the Frugal Supabase project's SQL Editor as postgres.
-- GitHub reports cumulative totals per asset. Never add installation counts to downloads.
begin;
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;
create schema if not exists frugal_metrics;
revoke all on schema frugal_metrics from public, anon, authenticated;

create table if not exists frugal_metrics.download_snapshots (
  asset_id bigint not null,
  day_utc date not null,
  version text not null,
  downloads bigint not null check (downloads >= 0),
  checked_at timestamptz not null,
  primary key (asset_id, day_utc)
);
create table if not exists frugal_metrics.installations (
  installation_id uuid not null,
  version text not null,
  first_seen date not null,
  last_seen date not null check (last_seen >= first_seen),
  primary key (installation_id, version)
);
alter table frugal_metrics.download_snapshots enable row level security;
alter table frugal_metrics.installations enable row level security;
revoke all on frugal_metrics.download_snapshots, frugal_metrics.installations from public, anon, authenticated;
create index if not exists frugal_download_version on frugal_metrics.download_snapshots (version);

-- The job has a fixed destination. It requires no GitHub token or app credentials.
create or replace function frugal_metrics.sync_downloads() returns void
language plpgsql security invoker set search_path = '' as $body$
declare
  response extensions.http_response;
  releases jsonb;
  page_num integer := 1;
  checked timestamptz := statement_timestamp();
begin
  if not pg_try_advisory_xact_lock(7923195161001::bigint) then return; end if;
  loop
    select * into strict response from extensions.http((
      'GET',
      'https://api.github.com/repos/getfrugal/frugal/releases?per_page=100&page=' || page_num,
      array[('User-Agent','getfrugal-download-counter')::extensions.http_header,
            ('Accept','application/vnd.github+json')::extensions.http_header],
      null, null
    )::extensions.http_request);
    if response.status is distinct from 200 then
      raise exception 'GitHub releases request failed with HTTP %', response.status;
    end if;
    releases := response.content::jsonb;
    if jsonb_typeof(releases) is distinct from 'array' then
      raise exception 'Unexpected GitHub response';
    end if;
    insert into frugal_metrics.download_snapshots as d
      (asset_id, day_utc, version, downloads, checked_at)
    select (asset->>'id')::bigint, (checked at time zone 'UTC')::date,
           regexp_replace(rel->>'tag_name', '^v', ''), (asset->>'download_count')::bigint, checked
    from jsonb_array_elements(releases) rel
    cross join lateral jsonb_array_elements(rel->'assets') asset
    where asset->>'name' = 'frugal.mcpb' and asset->>'state' = 'uploaded'
      and rel->>'draft' = 'false' and rel->>'tag_name' ~ '^v?[0-9]+[.][0-9]+[.][0-9]+([-+][0-9A-Za-z.+-]+)?$'
    on conflict (asset_id, day_utc) do update
      set downloads = greatest(d.downloads, excluded.downloads), checked_at = excluded.checked_at;
    exit when jsonb_array_length(releases) < 100;
    page_num := page_num + 1;
    if page_num > 20 then raise exception 'Review GitHub pagination limit'; end if;
  end loop;
end $body$;
revoke all on function frugal_metrics.sync_downloads() from public, anon, authenticated;

-- Only the narrow write operation is callable with a publishable key.
-- The database supplies the UTC day. No UUID list or count is returned.
create or replace function public.frugal_record_use(p_installation_id uuid, p_version text)
returns void language plpgsql security definer set search_path = '' as $body$
declare
  today date := (statement_timestamp() at time zone 'UTC')::date;
begin
  if p_installation_id is null or p_installation_id::text !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
     or p_version is null or length(p_version) > 64
     or not exists (select 1 from frugal_metrics.download_snapshots where version = p_version)
  then raise exception 'Invalid installation ID or unpublished version' using errcode = '22023'; end if;
  insert into frugal_metrics.installations as i (installation_id, version, first_seen, last_seen)
  values (p_installation_id, p_version, today, today)
  on conflict (installation_id, version) do update set last_seen = excluded.last_seen
  where i.last_seen < excluded.last_seen;
end $body$;
revoke all on function public.frugal_record_use(uuid,text) from public, anon, authenticated;
grant execute on function public.frugal_record_use(uuid,text) to anon;

-- Keep only the most recent counter for each asset. Group distinct IDs again across versions.
create or replace view frugal_metrics.overview with (security_invoker = true) as
with latest as (
  select distinct on (asset_id) asset_id, version, downloads, checked_at
  from frugal_metrics.download_snapshots order by asset_id, day_utc desc
), totals as (
  select coalesce(version,'ALL') as version, sum(downloads)::bigint as github_downloads,
         max(checked_at) as last_sync
  from latest group by grouping sets ((version), ())
), usage_counts as (
  select coalesce(version,'ALL') as version, count(distinct installation_id) as opted_in_installs,
         count(distinct installation_id) filter
           (where last_seen >= (now() at time zone 'UTC')::date - 6) as active_last_7_days,
         count(distinct installation_id) filter
           (where last_seen >= (now() at time zone 'UTC')::date - 29) as active_last_30_days
  from frugal_metrics.installations group by grouping sets ((version), ())
)
select t.version, coalesce(t.github_downloads,0) as github_downloads,
       coalesce(u.opted_in_installs,0) as opted_in_installs,
       coalesce(u.active_last_7_days,0) as active_last_7_days,
       coalesce(u.active_last_30_days,0) as active_last_30_days, t.last_sync
from totals t left join usage_counts u using (version);
revoke all on frugal_metrics.overview from public, anon, authenticated;

select cron.schedule('frugal-github-downloads', '7,22,37,52 * * * *', 'select frugal_metrics.sync_downloads()');
notify pgrst, 'reload schema';
commit;

-- A temporary GitHub failure leaves the job in place for the next run.
select frugal_metrics.sync_downloads();
select * from frugal_metrics.overview order by version;
