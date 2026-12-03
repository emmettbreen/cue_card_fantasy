-- Cue Card Fantasy: database schema, security rules and game actions for Supabase.
-- Run this once in the Supabase SQL editor, then run seed.sql. Safe to re-run.
-- Every write goes through the functions at the bottom, which enforce the game rules.
-- The browser can read only the matchups its user plays in.

create extension if not exists pgcrypto;

/* ---------- Season data ---------- */
create table if not exists public.episodes (
  episode_id     text primary key,
  episode_number int  not null unique,
  air_date       date not null,
  starts_at      timestamptz not null,   -- lineups lock when the live show starts
  host           text
);

-- The one table of aired shows: one row per cast member per sketch.
create table if not exists public.sketches (
  id            bigserial primary key,
  episode_id    text not null references public.episodes(episode_id) on delete cascade,
  cast_name     text not null,
  sketch_name   text not null,
  sketch_number int  not null,
  sketch_type   text not null  -- cold_open, commercial, live_sketch, weekend_update (score); anything else (monologue...) scores nothing
);
create index if not exists sketches_episode_idx on public.sketches(episode_id);
create index if not exists sketches_cast_idx on public.sketches(cast_name);

/* ---------- Players and matchups ---------- */
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  username   text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.matchups (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('short', 'long')),
  created_by    uuid not null references public.profiles(id) on delete cascade,
  opponent      uuid not null references public.profiles(id) on delete cascade,
  first_episode text not null references public.episodes(episode_id),
  weeks         int  not null check (weeks between 1 and 40),
  status        text not null default 'invited' check (status in ('invited', 'drafting', 'active', 'declined', 'canceled')),
  first_pick    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  check (created_by <> opponent)
);
create index if not exists matchups_created_by_idx on public.matchups(created_by);
create index if not exists matchups_opponent_idx on public.matchups(opponent);

create table if not exists public.picks (
  matchup_id uuid not null references public.matchups(id) on delete cascade,
  pick_no    int  not null check (pick_no between 0 and 11),
  user_id    uuid not null references public.profiles(id),
  cast_name  text not null,
  picked_at  timestamptz not null default now(),
  primary key (matchup_id, pick_no),
  unique (matchup_id, cast_name)
);

-- Current rosters. A cast member can be on at most one roster per matchup.
create table if not exists public.rosters (
  matchup_id uuid not null references public.matchups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id),
  cast_name  text not null,
  added_at   timestamptz not null default clock_timestamp(),
  primary key (matchup_id, cast_name)
);

-- A lineup applies to its show and every later show until a newer one is saved.
create table if not exists public.lineups (
  matchup_id     uuid not null references public.matchups(id) on delete cascade,
  user_id        uuid not null references public.profiles(id),
  episode_id     text not null references public.episodes(episode_id),
  cold_open      text not null,
  commercial     text not null,
  live_sketch    text not null,
  weekend_update text not null,
  updated_at     timestamptz not null default now(),
  primary key (matchup_id, user_id, episode_id)
);

create table if not exists public.trades (
  id          uuid primary key default gen_random_uuid(),
  matchup_id  uuid not null references public.matchups(id) on delete cascade,
  proposer    uuid not null references public.profiles(id),
  receiver    uuid not null references public.profiles(id),
  give        text[] not null,  -- proposer's cast going to the receiver
  get         text[] not null,  -- receiver's cast going to the proposer
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'canceled')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

-- History of roster moves after the draft.
create table if not exists public.moves (
  id         bigserial primary key,
  matchup_id uuid not null references public.matchups(id) on delete cascade,
  user_id    uuid not null references public.profiles(id),
  kind       text not null check (kind in ('free_agent', 'trade')),
  added      text[] not null,
  dropped    text[] not null,
  created_at timestamptz not null default now()
);

/* ---------- Read access (row level security) ---------- */
alter table public.episodes enable row level security;
alter table public.sketches enable row level security;
alter table public.profiles enable row level security;
alter table public.matchups enable row level security;
alter table public.picks    enable row level security;
alter table public.rosters  enable row level security;
alter table public.lineups  enable row level security;
alter table public.trades   enable row level security;
alter table public.moves    enable row level security;

create or replace function public.is_member(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from matchups m where m.id = mid and auth.uid() in (m.created_by, m.opponent));
$$;

do $$
declare t text;
begin
  -- drop and recreate so the file can be re-run
  for t in select unnest(array['episodes','sketches','profiles','matchups','picks','rosters','lineups','trades','moves']) loop
    execute format('drop policy if exists read_%1$s on public.%1$s', t);
  end loop;
end $$;
create policy read_episodes on public.episodes for select using (true);
create policy read_sketches on public.sketches for select using (true);
create policy read_profiles on public.profiles for select to authenticated using (true);
create policy read_matchups on public.matchups for select to authenticated using (auth.uid() in (created_by, opponent));
create policy read_picks    on public.picks    for select to authenticated using (public.is_member(matchup_id));
create policy read_rosters  on public.rosters  for select to authenticated using (public.is_member(matchup_id));
create policy read_lineups  on public.lineups  for select to authenticated using (public.is_member(matchup_id));
create policy read_trades   on public.trades   for select to authenticated using (public.is_member(matchup_id));
create policy read_moves    on public.moves    for select to authenticated using (public.is_member(matchup_id));
-- No insert/update/delete policies: writes happen only inside the functions below.

/* ---------- Accounts ---------- */
-- Creates the profile from the username given at sign-up.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, username)
  values (new.id, lower(coalesce(new.raw_user_meta_data->>'username', 'player_' || substr(new.id::text, 1, 8))));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.username_available(name text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where username = lower(name));
$$;

/* ---------- Helpers ---------- */
create or replace function public.episode_locked(eid text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select now() >= e.starts_at from episodes e where e.episode_id = eid), true)
      or exists (select 1 from sketches s where s.episode_id = eid);
$$;

-- The shows a matchup covers, in order.
create or replace function public.matchup_episodes(mid uuid)
returns table (episode_id text, episode_number int)
language sql stable security definer set search_path = public as $$
  select e.episode_id, e.episode_number
  from matchups m
  join episodes f on f.episode_id = m.first_episode
  join episodes e on e.episode_number >= f.episode_number
  where m.id = mid
  order by e.episode_number
  limit (select weeks from matchups where id = mid);
$$;

-- The first show of the matchup that hasn't locked yet, if any.
create or replace function public.next_open_episode(mid uuid) returns text
language sql stable security definer set search_path = public as $$
  select me.episode_id from public.matchup_episodes(mid) me
  where not public.episode_locked(me.episode_id)
  order by me.episode_number limit 1;
$$;

create or replace function public.is_cast_member(name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from sketches s where s.cast_name = name)
     and not exists (select 1 from episodes e where e.host = name);
$$;

-- After a roster move, make sure no unlocked lineup still uses the departed cast member.
-- The lineup in force for the next open show is copied there first, so locked shows keep their history.
create or replace function public.swap_in_lineups(mid uuid, uid uuid, gone text, arrived text) returns void
language plpgsql security definer set search_path = public as $$
declare
  nxt text := public.next_open_episode(mid);
  nxt_num int;
begin
  if nxt is null then return; end if;
  select episode_number into nxt_num from episodes where episode_id = nxt;
  insert into lineups (matchup_id, user_id, episode_id, cold_open, commercial, live_sketch, weekend_update)
  select mid, uid, nxt, l.cold_open, l.commercial, l.live_sketch, l.weekend_update
  from lineups l join episodes e on e.episode_id = l.episode_id
  where l.matchup_id = mid and l.user_id = uid and e.episode_number <= nxt_num
  order by e.episode_number desc limit 1
  on conflict (matchup_id, user_id, episode_id) do nothing;

  update lineups l set
    cold_open      = case when l.cold_open      = gone then arrived else l.cold_open end,
    commercial     = case when l.commercial     = gone then arrived else l.commercial end,
    live_sketch    = case when l.live_sketch    = gone then arrived else l.live_sketch end,
    weekend_update = case when l.weekend_update = gone then arrived else l.weekend_update end,
    updated_at = now()
  from episodes e
  where e.episode_id = l.episode_id and l.matchup_id = mid and l.user_id = uid
    and e.episode_number >= nxt_num and gone in (l.cold_open, l.commercial, l.live_sketch, l.weekend_update);
end $$;

/* ---------- Game actions (called from the site with supabase.rpc) ---------- */
create or replace function public.create_matchup(opponent_username text, kind text, first_episode text, weeks int)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  opp uuid;
  first_num int;
  remaining int;
  new_id uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select id into opp from profiles where username = lower(trim(opponent_username));
  if opp is null then raise exception 'No player named %', opponent_username; end if;
  if opp = me then raise exception 'Pick someone other than yourself'; end if;
  if kind not in ('short', 'long') then raise exception 'Unknown matchup length'; end if;
  select episode_number into first_num from episodes where episode_id = first_episode;
  if first_num is null then raise exception 'Unknown show'; end if;
  if public.episode_locked(first_episode) then raise exception 'That show has already started'; end if;
  select count(*) into remaining from episodes where episode_number >= first_num;
  if kind = 'short' then weeks := 1;
  elsif weeks is null or weeks <= 0 then weeks := remaining;  -- rest of season
  elsif weeks < 2 then raise exception 'Long-term matchups last at least 2 weeks';
  elsif weeks > remaining then raise exception 'Only % shows are left in the season', remaining;
  end if;
  insert into matchups (kind, created_by, opponent, first_episode, weeks)
  values (kind, me, opp, first_episode, weeks) returning id into new_id;
  return new_id;
end $$;

create or replace function public.respond_invite(mid uuid, accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m matchups;
begin
  select * into m from matchups where id = mid for update;
  if m.id is null or m.opponent <> auth.uid() then raise exception 'This invite is not yours to answer'; end if;
  if m.status <> 'invited' then raise exception 'This invite has already been answered'; end if;
  if accept and public.episode_locked(m.first_episode) then raise exception 'This invite expired when its first show started'; end if;
  update matchups set
    status = case when accept then 'drafting' else 'declined' end,
    first_pick = case when accept then (case when random() < 0.5 then m.created_by else m.opponent end) end
  where id = mid;
end $$;

create or replace function public.cancel_invite(mid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update matchups set status = 'canceled' where id = mid and created_by = auth.uid() and status = 'invited';
  if not found then raise exception 'Only a pending invite you sent can be canceled'; end if;
end $$;

create or replace function public.make_pick(mid uuid, cast_member text) returns void
language plpgsql security definer set search_path = public as $$
declare
  m matchups;
  n int;
  second uuid;
  picker uuid;
  rnd int;
begin
  select * into m from matchups where id = mid for update;
  if m.id is null or auth.uid() not in (m.created_by, m.opponent) then raise exception 'Not your matchup'; end if;
  if m.status <> 'drafting' then raise exception 'The draft is not open'; end if;
  if public.episode_locked(m.first_episode) then raise exception 'The draft closed when the first show started'; end if;
  select count(*) into n from picks where matchup_id = mid;
  second := case when m.first_pick = m.created_by then m.opponent else m.created_by end;
  rnd := n / 2;
  picker := case when (rnd % 2 = 0) = (n % 2 = 0) then m.first_pick else second end;
  if picker <> auth.uid() then raise exception 'It is not your pick'; end if;
  if not public.is_cast_member(cast_member) then raise exception '% is not a cast member', cast_member; end if;
  if exists (select 1 from picks where matchup_id = mid and cast_name = cast_member) then raise exception '% was already drafted', cast_member; end if;

  insert into picks (matchup_id, pick_no, user_id, cast_name) values (mid, n, picker, cast_member);
  insert into rosters (matchup_id, user_id, cast_name) values (mid, picker, cast_member);

  if n + 1 = 12 then
    update matchups set status = 'active' where id = mid;
    -- Starting lineups: each player's first four picks, one per multiplier.
    insert into lineups (matchup_id, user_id, episode_id, cold_open, commercial, live_sketch, weekend_update)
    select mid, p.user_id, m.first_episode, a[1], a[2], a[3], a[4]
    from (select user_id, array_agg(cast_name order by pick_no) a from picks where matchup_id = mid group by user_id) p;
  end if;
end $$;

create or replace function public.save_lineup(mid uuid, eid text, co text, com text, live text, wu text) returns void
language plpgsql security definer set search_path = public as $$
declare m matchups;
begin
  select * into m from matchups where id = mid;
  if m.id is null or auth.uid() not in (m.created_by, m.opponent) then raise exception 'Not your matchup'; end if;
  if m.status <> 'active' then raise exception 'Lineups open after the draft'; end if;
  if not exists (select 1 from public.matchup_episodes(mid) x where x.episode_id = eid) then raise exception 'That show is not part of this matchup'; end if;
  if public.episode_locked(eid) then raise exception 'This lineup is locked'; end if;
  if (select count(distinct x) from unnest(array[co, com, live, wu]) x) <> 4 then raise exception 'Use four different cast members, one per multiplier'; end if;
  if (select count(*) from rosters where matchup_id = mid and user_id = auth.uid() and cast_name in (co, com, live, wu)) <> 4 then
    raise exception 'Everyone in the lineup has to be on your roster';
  end if;
  insert into lineups (matchup_id, user_id, episode_id, cold_open, commercial, live_sketch, weekend_update)
  values (mid, auth.uid(), eid, co, com, live, wu)
  on conflict (matchup_id, user_id, episode_id) do update
    set cold_open = excluded.cold_open, commercial = excluded.commercial, live_sketch = excluded.live_sketch,
        weekend_update = excluded.weekend_update, updated_at = now();
end $$;

create or replace function public.check_moves_open(m matchups) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if m.id is null or auth.uid() not in (m.created_by, m.opponent) then raise exception 'Not your matchup'; end if;
  if m.kind <> 'long' then raise exception 'Cast changes are only for long-term matchups'; end if;
  if m.status <> 'active' then raise exception 'Cast changes open after the draft'; end if;
  if public.next_open_episode(m.id) is null then raise exception 'This matchup has no shows left'; end if;
end $$;

create or replace function public.claim_free_agent(mid uuid, add_cast text, drop_cast text) returns void
language plpgsql security definer set search_path = public as $$
declare m matchups;
begin
  select * into m from matchups where id = mid for update;
  perform public.check_moves_open(m);
  if not public.is_cast_member(add_cast) then raise exception '% is not a cast member', add_cast; end if;
  if exists (select 1 from rosters where matchup_id = mid and cast_name = add_cast) then raise exception '% is already on a roster', add_cast; end if;
  delete from rosters where matchup_id = mid and user_id = auth.uid() and cast_name = drop_cast;
  if not found then raise exception '% is not on your roster', drop_cast; end if;
  insert into rosters (matchup_id, user_id, cast_name) values (mid, auth.uid(), add_cast);
  perform public.swap_in_lineups(mid, auth.uid(), drop_cast, add_cast);
  insert into moves (matchup_id, user_id, kind, added, dropped) values (mid, auth.uid(), 'free_agent', array[add_cast], array[drop_cast]);
  -- Pending trades that involve the dropped cast member can't happen any more.
  update trades set status = 'canceled', resolved_at = now()
  where matchup_id = mid and status = 'pending' and (drop_cast = any(give) or drop_cast = any(get));
end $$;

create or replace function public.propose_trade(mid uuid, give_cast text[], get_cast text[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare m matchups; other uuid; tid uuid;
begin
  select * into m from matchups where id = mid;
  perform public.check_moves_open(m);
  other := case when m.created_by = auth.uid() then m.opponent else m.created_by end;
  if coalesce(cardinality(give_cast), 0) = 0 or cardinality(give_cast) <> coalesce(cardinality(get_cast), 0) then
    raise exception 'Trade the same number each way so both rosters stay at 6';
  end if;
  if (select count(*) from rosters where matchup_id = mid and user_id = auth.uid() and cast_name = any(give_cast)) <> cardinality(give_cast)
     or (select count(*) from rosters where matchup_id = mid and user_id = other and cast_name = any(get_cast)) <> cardinality(get_cast) then
    raise exception 'Those cast members are not on the rosters you picked them from';
  end if;
  insert into trades (matchup_id, proposer, receiver, give, get) values (mid, auth.uid(), other, give_cast, get_cast) returning id into tid;
  return tid;
end $$;

create or replace function public.respond_trade(tid uuid, accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t trades; m matchups; i int;
begin
  select * into t from trades where id = tid for update;
  if t.id is null or t.status <> 'pending' then raise exception 'This offer is no longer open'; end if;
  if auth.uid() = t.proposer and not accept then
    update trades set status = 'canceled', resolved_at = now() where id = tid; return;
  end if;
  if auth.uid() <> t.receiver then raise exception 'This offer is not yours to answer'; end if;
  if not accept then update trades set status = 'declined', resolved_at = now() where id = tid; return; end if;

  select * into m from matchups where id = t.matchup_id for update;
  perform public.check_moves_open(m);
  if (select count(*) from rosters where matchup_id = m.id and user_id = t.proposer and cast_name = any(t.give)) <> cardinality(t.give)
     or (select count(*) from rosters where matchup_id = m.id and user_id = t.receiver and cast_name = any(t.get)) <> cardinality(t.get) then
    update trades set status = 'canceled', resolved_at = now() where id = tid;
    raise exception 'The rosters changed since this offer was made, so it was canceled';
  end if;
  update rosters set user_id = t.receiver, added_at = clock_timestamp() where matchup_id = m.id and cast_name = any(t.give);
  update rosters set user_id = t.proposer, added_at = clock_timestamp() where matchup_id = m.id and cast_name = any(t.get);
  for i in 1 .. cardinality(t.give) loop
    perform public.swap_in_lineups(m.id, t.proposer, t.give[i], t.get[i]);
    perform public.swap_in_lineups(m.id, t.receiver, t.get[i], t.give[i]);
  end loop;
  update trades set status = 'accepted', resolved_at = now() where id = tid;
  insert into moves (matchup_id, user_id, kind, added, dropped) values
    (m.id, t.proposer, 'trade', t.get, t.give),
    (m.id, t.receiver, 'trade', t.give, t.get);
  update trades set status = 'canceled', resolved_at = now()
  where matchup_id = m.id and status = 'pending' and id <> tid
    and (give && (t.give || t.get) or get && (t.give || t.get));
end $$;

-- Only signed-in players may call the game actions; helpers stay private.
revoke all on function public.swap_in_lineups(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.check_moves_open(public.matchups) from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['create_matchup(text,text,text,int)', 'respond_invite(uuid,boolean)', 'cancel_invite(uuid)',
    'make_pick(uuid,text)', 'save_lineup(uuid,text,text,text,text,text)', 'claim_free_agent(uuid,text,text)',
    'propose_trade(uuid,text[],text[])', 'respond_trade(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
