begin;

-- Upgrade the original sticker allowlist into bounded single-line text chat.
-- The API performs the stricter control-character validation.
alter table public.xiangqi_room_messages
  drop constraint if exists xiangqi_room_messages_text_check;
alter table public.xiangqi_room_messages
  add constraint xiangqi_room_messages_text_check
  check (
    text = btrim(text)
    and char_length(text) between 1 and 160
  );

-- Database Broadcast is the low-latency delivery path. Only a signed-in room
-- member may join the private topic for that game. Clients receive messages
-- but never receive INSERT permission, so game/chat events still originate
-- exclusively from authoritative database triggers.
drop policy if exists "Xiangqi members receive room broadcasts"
  on realtime.messages;

create policy "Xiangqi members receive room broadcasts"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and exists (
      select 1
      from public.xiangqi_game_members member
      where member.user_id = (select auth.uid())
        and (select realtime.topic()) = 'xiangqi-room:' || member.game_id::text
    )
  );

-- A move/reset/chat used to resolve invite -> game -> membership in three
-- sequential Data API requests. This server-only function performs the same
-- lookup in one database round trip; the TypeScript API still validates the
-- move and commits it with compare-and-set.
create or replace function public.get_xiangqi_room_for_member(
  target_invite_hash text,
  target_user_id uuid
)
returns table (
  id uuid,
  state jsonb,
  version bigint,
  status text,
  red_user_id uuid,
  black_user_id uuid,
  last_action text,
  expires_at timestamptz,
  seat text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    game.id,
    game.state,
    game.version,
    game.status,
    game.red_user_id,
    game.black_user_id,
    game.last_action,
    game.expires_at,
    member.seat
  from public.xiangqi_room_invites invite
  join public.xiangqi_games game on game.id = invite.game_id
  join public.xiangqi_game_members member on member.game_id = game.id
  where invite.invite_hash = target_invite_hash
    and member.user_id = target_user_id
  limit 1;
$$;

revoke all
  on function public.get_xiangqi_room_for_member(text, uuid)
  from public;
grant execute
  on function public.get_xiangqi_room_for_member(text, uuid)
  to service_role;

create or replace function public.broadcast_xiangqi_game_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'game_id', new.id,
      'state', new.state,
      'version', new.version,
      'status', new.status,
      'black_user_id', new.black_user_id,
      'last_action', new.last_action
    ),
    'game-update',
    'xiangqi-room:' || new.id::text,
    true
  );
  return null;
end;
$$;

revoke all on function public.broadcast_xiangqi_game_update() from public;

drop trigger if exists broadcast_xiangqi_game_update
  on public.xiangqi_games;

create trigger broadcast_xiangqi_game_update
after update on public.xiangqi_games
for each row
when (old.version is distinct from new.version)
execute function public.broadcast_xiangqi_game_update();

create or replace function public.broadcast_xiangqi_room_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'id', new.id,
      'game_id', new.game_id,
      'sender_id', new.sender_id,
      'text', new.text,
      'created_at', new.created_at
    ),
    'chat-message',
    'xiangqi-room:' || new.game_id::text,
    true
  );
  return null;
end;
$$;

revoke all on function public.broadcast_xiangqi_room_message() from public;

drop trigger if exists broadcast_xiangqi_room_message
  on public.xiangqi_room_messages;

create trigger broadcast_xiangqi_room_message
after insert on public.xiangqi_room_messages
for each row
execute function public.broadcast_xiangqi_room_message();

commit;
