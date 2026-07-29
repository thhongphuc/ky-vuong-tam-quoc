begin;

-- A random first-party device cookie is HMACed by the API before it reaches
-- this table. IP addresses and hardware/MAC identifiers are never stored.
create table if not exists public.xiangqi_campaign_progress (
  device_hash text primary key
    check (device_hash ~ '^[0-9a-f]{64}$'),
  cleared_levels smallint[] not null default '{}'::smallint[]
    check (cleared_levels <@ array[1, 2, 3, 4, 5]::smallint[]),
  updated_at timestamptz not null default now()
);

alter table public.xiangqi_campaign_progress enable row level security;
revoke all on public.xiangqi_campaign_progress from anon, authenticated;

-- Merge rather than replace so two tabs finishing different levels at nearly
-- the same time cannot erase one another's progress.
create or replace function public.merge_xiangqi_campaign_progress(
  target_device_hash text,
  target_cleared_levels smallint[]
)
returns smallint[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_levels smallint[];
  merged_levels smallint[];
begin
  if target_device_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid campaign device hash';
  end if;

  select coalesce(array_agg(level order by level), '{}'::smallint[])
  into normalized_levels
  from (
    select distinct level
    from unnest(coalesce(target_cleared_levels, '{}'::smallint[])) as level
    where level between 1 and 5
  ) as valid_levels;

  insert into public.xiangqi_campaign_progress as progress (
    device_hash,
    cleared_levels,
    updated_at
  )
  values (target_device_hash, normalized_levels, now())
  on conflict (device_hash) do update
  set cleared_levels = (
        select coalesce(array_agg(level order by level), '{}'::smallint[])
        from (
          select distinct level
          from unnest(progress.cleared_levels || excluded.cleared_levels) as level
        ) as combined_levels
      ),
      updated_at = now()
  returning progress.cleared_levels into merged_levels;

  return merged_levels;
end;
$$;

revoke all
  on function public.merge_xiangqi_campaign_progress(text, smallint[])
  from public;
grant execute
  on function public.merge_xiangqi_campaign_progress(text, smallint[])
  to service_role;

commit;
