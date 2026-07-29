begin;

create table if not exists public.xiangqi_games (
  id uuid primary key,
  state jsonb not null,
  version bigint not null default 0 check (version >= 0),
  status text not null default 'waiting'
    check (status in ('waiting', 'active', 'finished', 'expired')),
  red_user_id uuid not null references auth.users(id) on delete cascade,
  black_user_id uuid references auth.users(id) on delete set null,
  winner text check (winner is null or winner in ('red', 'black')),
  result_reason text,
  last_action text not null default 'create'
    check (last_action in ('create', 'join', 'move', 'reset')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists xiangqi_games_expires_at_idx
  on public.xiangqi_games (expires_at);

create table if not exists public.xiangqi_room_invites (
  game_id uuid primary key references public.xiangqi_games(id) on delete cascade,
  invite_hash text not null unique check (length(invite_hash) = 64),
  created_at timestamptz not null default now()
);

create table if not exists public.xiangqi_game_members (
  game_id uuid not null references public.xiangqi_games(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seat text not null check (seat in ('red', 'black', 'spectator')),
  joined_at timestamptz not null default now(),
  primary key (game_id, user_id)
);

create unique index if not exists xiangqi_one_red_per_game_idx
  on public.xiangqi_game_members (game_id)
  where seat = 'red';

create unique index if not exists xiangqi_one_black_per_game_idx
  on public.xiangqi_game_members (game_id)
  where seat = 'black';

create index if not exists xiangqi_members_user_game_idx
  on public.xiangqi_game_members (user_id, game_id);

create table if not exists public.xiangqi_room_messages (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.xiangqi_games(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  text text not null check (text in ('😂', '🍜', '❤️', '😱')),
  created_at timestamptz not null default now()
);

create index if not exists xiangqi_messages_game_created_idx
  on public.xiangqi_room_messages (game_id, created_at desc);

create index if not exists xiangqi_messages_sender_created_idx
  on public.xiangqi_room_messages (sender_id, created_at desc);

alter table public.xiangqi_games enable row level security;
alter table public.xiangqi_room_invites enable row level security;
alter table public.xiangqi_game_members enable row level security;
alter table public.xiangqi_room_messages enable row level security;

create or replace function public.is_xiangqi_game_member(target_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.xiangqi_game_members member
    where member.game_id = target_game_id
      and member.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_xiangqi_game_member(uuid) from public;
grant execute on function public.is_xiangqi_game_member(uuid) to authenticated;

drop policy if exists "Members can read their Xiangqi games" on public.xiangqi_games;
create policy "Members can read their Xiangqi games"
  on public.xiangqi_games
  for select
  to authenticated
  using ((select public.is_xiangqi_game_member(id)));

drop policy if exists "Members can read their own membership" on public.xiangqi_game_members;
create policy "Members can read their own membership"
  on public.xiangqi_game_members
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Members can read room messages" on public.xiangqi_room_messages;
create policy "Members can read room messages"
  on public.xiangqi_room_messages
  for select
  to authenticated
  using ((select public.is_xiangqi_game_member(game_id)));

revoke all on public.xiangqi_games from anon, authenticated;
revoke all on public.xiangqi_room_invites from anon, authenticated;
revoke all on public.xiangqi_game_members from anon, authenticated;
revoke all on public.xiangqi_room_messages from anon, authenticated;

grant select on public.xiangqi_games to authenticated;
grant select on public.xiangqi_game_members to authenticated;
grant select on public.xiangqi_room_messages to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'xiangqi_games'
  ) then
    alter publication supabase_realtime add table public.xiangqi_games;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'xiangqi_room_messages'
  ) then
    alter publication supabase_realtime add table public.xiangqi_room_messages;
  end if;
end
$$;

commit;
