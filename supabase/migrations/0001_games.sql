-- 5letters: two-player games on Supabase.
--
-- Paste this whole file into the Supabase SQL editor and run it. It is safe to
-- run more than once.
--
-- The point of the design: a player's secret word lives in game_secrets, which
-- no client can read. Every write goes through the functions below, which run
-- on the server, check whose turn it is and do the scoring. The browser only
-- ever receives match counts, and sees the opponent's word once the game is
-- over.

-- ---------------------------------------------------------------- tables

create table if not exists public.games (
    id                 text primary key,
    lang               text not null default 'en',
    created_by         uuid not null,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now(),
    started            boolean not null default false,
    current_turn       uuid,
    game_over          boolean not null default false,
    blitz_mode         boolean not null default false,
    blitz_requested_by uuid,
    previous_game_id   text,
    rematch_game_id    text
);

create table if not exists public.game_players (
    game_id           text not null references public.games (id) on delete cascade,
    user_id           uuid not null references auth.users (id) on delete cascade,
    seat              smallint not null check (seat in (1, 2)),
    name              text not null,
    word_set          boolean not null default false,
    won               boolean not null default false,
    letter_states     jsonb not null default '{}'::jsonb,
    confirmed_letters jsonb not null default '[]'::jsonb,
    joined_at         timestamptz not null default now(),
    primary key (game_id, user_id),
    unique (game_id, seat)
);

create table if not exists public.game_secrets (
    game_id text not null,
    user_id uuid not null,
    word    text not null,
    primary key (game_id, user_id),
    foreign key (game_id, user_id)
        references public.game_players (game_id, user_id) on delete cascade
);

create table if not exists public.game_guesses (
    id         bigint generated always as identity primary key,
    game_id    text not null,
    user_id    uuid not null,
    word       text not null,
    matches    smallint not null,
    created_at timestamptz not null default now(),
    foreign key (game_id, user_id)
        references public.game_players (game_id, user_id) on delete cascade
);
create index if not exists game_guesses_game_idx on public.game_guesses (game_id, id);

create table if not exists public.events (
    id         bigint generated always as identity primary key,
    name       text not null,
    user_id    uuid,
    data       jsonb,
    created_at timestamptz not null default now()
);
create index if not exists events_name_time_idx on public.events (name, created_at);

create index if not exists games_updated_idx on public.games (updated_at);
create index if not exists games_creator_idx on public.games (created_by, created_at);

-- ---------------------------------------------------------------- access

alter table public.games        enable row level security;
alter table public.game_players enable row level security;
alter table public.game_secrets enable row level security;
alter table public.game_guesses enable row level security;
alter table public.events       enable row level security;

-- Clients get no direct table access at all. Reading goes through
-- game_state(); the one exception is SELECT on games, which Realtime needs in
-- order to tell a player that their game changed (that table holds no secrets).
revoke all on public.games, public.game_players, public.game_secrets,
              public.game_guesses, public.events
    from anon, authenticated;
grant select on public.games to authenticated;

create or replace function public.is_game_member(p_game_id text)
returns boolean
language sql stable security definer set search_path = public
as $$
    select exists (
        select 1 from public.game_players
        where game_id = p_game_id and user_id = auth.uid()
    );
$$;

drop policy if exists "players can see their own games" on public.games;
create policy "players can see their own games" on public.games
    for select to authenticated
    using (public.is_game_member(id));

-- Realtime: announce changes to games rows.
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (
           select 1 from pg_publication_tables
           where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'games')
    then
        alter publication supabase_realtime add table public.games;
    end if;
end $$;

-- ---------------------------------------------------------------- helpers

-- Upper-cases a word and checks it is five different letters. Whether it is a
-- real word is still checked in the browser.
create or replace function public.clean_word(p_word text)
returns text
language plpgsql immutable set search_path = public
as $$
declare
    w text := upper(btrim(coalesce(p_word, '')));
begin
    if w !~ '^[A-ZÄÖÜ]{5}$' then
        raise exception 'Word must be 5 letters';
    end if;
    if (select count(distinct c) from unnest(string_to_array(w, null)) as c) <> 5 then
        raise exception 'Letters must all be different';
    end if;
    return w;
end $$;

create or replace function public.clean_name(p_name text)
returns text
language plpgsql immutable set search_path = public
as $$
declare
    n text := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 30);
begin
    if n = '' then
        raise exception 'Please enter your name';
    end if;
    return n;
end $$;

create or replace function public.require_user()
returns uuid
language plpgsql stable set search_path = public
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then
        raise exception 'Not signed in';
    end if;
    return me;
end $$;

-- Makes a new, empty game with the caller in seat 1 and returns its code.
create or replace function public.new_game(p_me uuid, p_name text, p_lang text, p_previous text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
    -- no 0/O or 1/I, which get misread when a code is typed in by hand
    chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    code text;
    lang text := case when p_lang ~ '^[a-z]{2}$' then p_lang else 'en' end;
begin
    if (select count(*) from public.games
        where created_by = p_me and created_at > now() - interval '1 hour') >= 30 then
        raise exception 'Too many games created, try again later';
    end if;
    loop
        select string_agg(substr(chars, 1 + floor(random() * length(chars))::int, 1), '')
            into code from generate_series(1, 6);
        begin
            insert into public.games (id, lang, created_by, previous_game_id)
                values (code, lang, p_me, p_previous);
            exit;
        exception when unique_violation then
            -- code already in use, pick another
        end;
    end loop;
    insert into public.game_players (game_id, user_id, seat, name)
        values (code, p_me, 1, p_name);
    return code;
end $$;

-- ---------------------------------------------------------------- game API

create or replace function public.create_game(p_name text, p_lang text default 'en')
returns text
language plpgsql security definer set search_path = public
as $$
declare
    me uuid := public.require_user();
begin
    return public.new_game(me, public.clean_name(p_name), p_lang, null);
end $$;

-- Returns 'joined' or 'rejoined'.
create or replace function public.join_game(p_game_id text, p_name text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
    me uuid := public.require_user();
    g  public.games;
    nm text := public.clean_name(p_name);
begin
    select * into g from public.games where id = upper(btrim(p_game_id)) for update;
    if not found then
        raise exception 'Game not found';
    end if;
    if exists (select 1 from public.game_players where game_id = g.id and user_id = me) then
        return 'rejoined';
    end if;
    if (select count(*) from public.game_players where game_id = g.id) >= 2 then
        raise exception 'Game is full';
    end if;
    insert into public.game_players (game_id, user_id, seat, name) values (g.id, me, 2, nm);
    update public.games set updated_at = now() where id = g.id;
    return 'joined';
end $$;

create or replace function public.set_word(p_game_id text, p_word text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
    me uuid := public.require_user();
    g  public.games;
    w  text := public.clean_word(p_word);
begin
    select * into g from public.games where id = upper(btrim(p_game_id)) for update;
    if not found or not exists (
        select 1 from public.game_players where game_id = g.id and user_id = me) then
        raise exception 'Game not found';
    end if;
    if g.started or exists (
        select 1 from public.game_secrets where game_id = g.id and user_id = me) then
        raise exception 'Word already set';
    end if;

    insert into public.game_secrets (game_id, user_id, word) values (g.id, me, w);
    update public.game_players set word_set = true where game_id = g.id and user_id = me;

    -- Both words in: the game starts and the player who created it goes first.
    if (select count(*) from public.game_players where game_id = g.id and word_set) = 2 then
        update public.games
            set started = true,
                current_turn = (select user_id from public.game_players
                                where game_id = g.id and seat = 1),
                updated_at = now()
            where id = g.id;
    else
        update public.games set updated_at = now() where id = g.id;
    end if;
end $$;

-- Scores a guess against the opponent's word. Returns {"matches": n, "won": bool}.
create or replace function public.make_guess(p_game_id text, p_word text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
    me     uuid := public.require_user();
    g      public.games;
    w      text := public.clean_word(p_word);
    opp    uuid;
    secret text;
    m      int;
    win    boolean;
begin
    select * into g from public.games where id = upper(btrim(p_game_id)) for update;
    if not found or not exists (
        select 1 from public.game_players where game_id = g.id and user_id = me) then
        raise exception 'Game not found';
    end if;
    if not g.started then
        raise exception 'Waiting for opponent';
    end if;
    if g.game_over then
        raise exception 'Game is over';
    end if;
    if not g.blitz_mode and g.current_turn is distinct from me then
        raise exception 'Not your turn';
    end if;
    if (select count(*) from public.game_guesses where game_id = g.id and user_id = me) >= 300 then
        raise exception 'Too many guesses';
    end if;

    select user_id into opp from public.game_players where game_id = g.id and user_id <> me;
    select word into secret from public.game_secrets where game_id = g.id and user_id = opp;

    select count(*) into m
        from unnest(string_to_array(w, null)) as c
        where position(c in secret) > 0;
    win := (w = secret);

    insert into public.game_guesses (game_id, user_id, word, matches) values (g.id, me, w, m);

    if win then
        update public.game_players set won = true where game_id = g.id and user_id = me;
        update public.games
            set game_over = true, blitz_requested_by = null, updated_at = now()
            where id = g.id;
    else
        update public.games
            set current_turn = case when g.blitz_mode then current_turn else opp end,
                updated_at = now()
            where id = g.id;
    end if;

    return jsonb_build_object('matches', m, 'won', win);
end $$;

create or replace function public.request_blitz(p_game_id text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
    me uuid := public.require_user();
begin
    update public.games
        set blitz_requested_by = me, updated_at = now()
        where id = upper(btrim(p_game_id))
          and started and not game_over and not blitz_mode
          and blitz_requested_by is null
          and public.is_game_member(id);
end $$;

-- Only the player who was asked can answer.
create or replace function public.respond_blitz(p_game_id text, p_accept boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare
    me uuid := public.require_user();
begin
    update public.games
        set blitz_mode = coalesce(p_accept, false),
            blitz_requested_by = null,
            updated_at = now()
        where id = upper(btrim(p_game_id))
          and not game_over and not blitz_mode
          and blitz_requested_by is not null
          and blitz_requested_by <> me
          and public.is_game_member(id);
end $$;

-- A player's own notes: which letters they have ruled in or out.
create or replace function public.set_letter_notes(
    p_game_id text, p_letter_states jsonb, p_confirmed jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
    me     uuid := public.require_user();
    gid    text := upper(btrim(p_game_id));
    states jsonb := coalesce(p_letter_states, '{}'::jsonb);
    conf   jsonb := coalesce(p_confirmed, '[]'::jsonb);
    before int;
begin
    if jsonb_typeof(states) <> 'object' or jsonb_typeof(conf) <> 'array'
       or jsonb_array_length(conf) > 5 or length(states::text) > 2000 then
        raise exception 'Invalid letter notes';
    end if;

    select jsonb_array_length(confirmed_letters) into before
        from public.game_players where game_id = gid and user_id = me;
    if not found then
        raise exception 'Game not found';
    end if;

    update public.game_players
        set letter_states = states, confirmed_letters = conf
        where game_id = gid and user_id = me;

    -- The opponent only sees how many letters have been confirmed, so only
    -- wake them when that number changes.
    if before <> jsonb_array_length(conf) then
        update public.games set updated_at = now() where id = gid;
    end if;
end $$;

-- Starts a rematch, or joins the one the other player already started.
-- Returns the code of the new game.
create or replace function public.rematch(p_game_id text, p_name text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
    me   uuid := public.require_user();
    g    public.games;
    nm   text := public.clean_name(p_name);
    code text;
begin
    select * into g from public.games where id = upper(btrim(p_game_id)) for update;
    if not found or not exists (
        select 1 from public.game_players where game_id = g.id and user_id = me) then
        raise exception 'Game not found';
    end if;
    if not g.game_over then
        raise exception 'Game is not over';
    end if;

    if g.rematch_game_id is not null then
        if not exists (select 1 from public.game_players
                       where game_id = g.rematch_game_id and user_id = me) then
            insert into public.game_players (game_id, user_id, seat, name)
                values (g.rematch_game_id, me, 2, nm);
            update public.games set updated_at = now() where id = g.rematch_game_id;
        end if;
        return g.rematch_game_id;
    end if;

    code := public.new_game(me, nm, g.lang, g.id);
    update public.games set rematch_game_id = code, updated_at = now() where id = g.id;
    return code;
end $$;

-- Everything the browser needs to draw a game, in the shape the app has always
-- used. Returns null if there is no such game, and only {"member": false, ...}
-- to someone who has not joined it.
create or replace function public.game_state(p_game_id text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
    me      uuid := public.require_user();
    g       public.games;
    players jsonb;
begin
    select * into g from public.games where id = upper(btrim(p_game_id));
    if not found then
        return null;
    end if;

    if not exists (select 1 from public.game_players where game_id = g.id and user_id = me) then
        return jsonb_build_object(
            'id', g.id,
            'member', false,
            'lang', g.lang,
            'gameOver', g.game_over,
            'playerCount', (select count(*) from public.game_players where game_id = g.id));
    end if;

    select jsonb_object_agg(p.user_id::text, jsonb_build_object(
            'name', p.name,
            'seat', p.seat,
            'wordSet', p.word_set,
            'won', p.won,
            -- your own word always; the other player's only when it is all over
            'word', case when p.user_id = me or g.game_over
                         then coalesce(s.word, '') else '' end,
            'letterStates', case when p.user_id = me then p.letter_states else '{}'::jsonb end,
            'confirmedLetters', p.confirmed_letters,
            'guesses', coalesce((
                select jsonb_agg(jsonb_build_object(
                        'word', q.word,
                        'matches', q.matches,
                        'timestamp', floor(extract(epoch from q.created_at) * 1000))
                    order by q.id)
                from public.game_guesses q
                where q.game_id = g.id and q.user_id = p.user_id), '[]'::jsonb)))
        into players
        from public.game_players p
        left join public.game_secrets s on s.game_id = p.game_id and s.user_id = p.user_id
        where p.game_id = g.id;

    return jsonb_build_object(
        'id', g.id,
        'member', true,
        'lang', g.lang,
        'players', players,
        'started', g.started,
        'currentTurn', g.current_turn,
        'gameOver', g.game_over,
        'blitzMode', g.blitz_mode,
        'blitzModeRequestedBy', g.blitz_requested_by,
        'previousGameId', g.previous_game_id,
        'rematchGameId', g.rematch_game_id,
        'createdAt', floor(extract(epoch from g.created_at) * 1000),
        'updatedAt', floor(extract(epoch from g.updated_at) * 1000));
end $$;

-- ---------------------------------------------------------------- analytics

create or replace function public.log_event(p_name text, p_data jsonb default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
    if p_name !~ '^[a-z0-9_]{1,40}$' or length(coalesce(p_data::text, '')) > 1000 then
        return;
    end if;
    insert into public.events (name, user_id, data) values (p_name, auth.uid(), p_data);
end $$;

-- ---------------------------------------------------------------- housekeeping

-- Deletes games nobody has touched for 30 days. To run it nightly, enable the
-- pg_cron extension (Database > Extensions) and then run, once:
--   select cron.schedule('cleanup-old-games', '17 3 * * *', 'select public.cleanup_old_games()');
create or replace function public.cleanup_old_games()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
    n integer;
begin
    delete from public.games where updated_at < now() - interval '30 days';
    get diagnostics n = row_count;
    return n;
end $$;

-- ---------------------------------------------------------------- who may call what

revoke execute on function
    public.is_game_member(text),
    public.clean_word(text),
    public.clean_name(text),
    public.require_user(),
    public.new_game(uuid, text, text, text),
    public.create_game(text, text),
    public.join_game(text, text),
    public.set_word(text, text),
    public.make_guess(text, text),
    public.request_blitz(text),
    public.respond_blitz(text, boolean),
    public.set_letter_notes(text, jsonb, jsonb),
    public.rematch(text, text),
    public.game_state(text),
    public.log_event(text, jsonb),
    public.cleanup_old_games()
from public, anon, authenticated;

grant execute on function
    public.is_game_member(text),
    public.create_game(text, text),
    public.join_game(text, text),
    public.set_word(text, text),
    public.make_guess(text, text),
    public.request_blitz(text),
    public.respond_blitz(text, boolean),
    public.set_letter_notes(text, jsonb, jsonb),
    public.rematch(text, text),
    public.game_state(text),
    public.log_event(text, jsonb)
to authenticated;
