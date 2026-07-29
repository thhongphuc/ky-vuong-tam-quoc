begin;

-- Names belong to a room membership rather than auth.users because room
-- players currently use anonymous Supabase accounts. Keep the field private
-- to the server API and expose only the red/black display names in a session.
alter table public.xiangqi_game_members
  add column if not exists display_name text;

-- Backfill memberships created by the first migration before enforcing the
-- new requirement. `left` counts characters (not bytes) in PostgreSQL.
update public.xiangqi_game_members
set display_name = coalesce(
  nullif(left(btrim(display_name), 24), ''),
  case seat
    when 'red' then 'Người chơi Đỏ'
    when 'black' then 'Người chơi Đen'
    else 'Khán giả'
  end
);

alter table public.xiangqi_game_members
  alter column display_name set default 'Người chơi';

alter table public.xiangqi_game_members
  alter column display_name set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'xiangqi_member_display_name_length'
      and conrelid = 'public.xiangqi_game_members'::regclass
  ) then
    alter table public.xiangqi_game_members
      add constraint xiangqi_member_display_name_length
      check (char_length(btrim(display_name)) between 1 and 24);
  end if;
end
$$;

-- Publish membership changes so a client can refresh the room roster when a
-- guest arrives or changes their name. Writes still go through the server.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'xiangqi_game_members'
  ) then
    alter publication supabase_realtime add table public.xiangqi_game_members;
  end if;
end
$$;

comment on column public.xiangqi_game_members.display_name is
  'Room-scoped player name; validated to 1-24 trimmed characters by the API.';

commit;
