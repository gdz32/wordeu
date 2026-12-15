# Supabase backend

Two-player games run on Supabase. The database keeps each player's secret word
to itself and does the scoring; the app only calls the functions defined in
`migrations/`.

## Setting up a project

1. Create a project at supabase.com (pick a European region).
2. **Authentication > Sign In / Providers**: turn on **Allow anonymous
   sign-ins**. Players are signed in silently; there are no accounts yet.
3. **SQL Editor**: paste and run each file in `migrations/`, in number order.
   Each is safe to run again.
4. **Project Settings > API**: copy the project URL and the anon (publishable)
   key into `config.js` at the top of the repo. That key is meant to be public.
5. Optional: to clear out games untouched for 30 days, enable the `pg_cron`
   extension and run the `cron.schedule` line from the comment near the end of
   the migration.

Until step 4 is done the app still loads and solo play works, but creating or
joining a two-player game shows "not available right now".

## What lives where

| Table | Holds | Who can read it |
|---|---|---|
| `games` | code, whose turn, started/over, blitz, rematch link | the two players (needed for live updates) |
| `game_players` | names, notes, won | nobody directly — via `game_state()` |
| `game_secrets` | the secret words | nobody directly; `game_state()` gives you your own, and the other one after the game ends |
| `game_guesses` | every guess and its score | nobody directly — via `game_state()` |
| `events` | anonymous usage events | nobody (dashboard only) |
| `words` | the word lists the daily word is picked from | nobody directly |
| `daily_words` | the word picked for each day and language | nobody directly — today's via `daily_word()` |

Changes are new numbered files in `migrations/`, written so they can be run
twice. `tests/backend` runs them against a local Postgres.

The word lists in the database are generated from `lang/*.json` by
`tools/build-word-migration.js`. After adding words to a language file, generate
a new migration from it so the server's list matches the app's.
