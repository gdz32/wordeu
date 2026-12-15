# Backend tests

These check the rules in `supabase/migrations` without needing a Supabase
project: the migration is applied to a throwaway local Postgres, and
`server.js` stands in for Supabase (anonymous sign-in, the REST API via
PostgREST, and the app's own files). There is no Realtime in this setup, so the
app's polling fallback is what gets exercised.

- `api.test.js` — two players and an outsider calling the server functions
  directly, including attempts to read the other player's word, play out of
  turn and write to tables.
- `e2e.js` — a full game played through the real UI in two browsers.

## Running

Needs Postgres 16 (`initdb`, `pg_ctl`, `psql`), a
[PostgREST](https://github.com/PostgREST/postgrest/releases) binary and Node.

```bash
# 1. database (Postgres will not run as root; use any other user)
initdb -D /tmp/pg5l -E UTF8 --locale=C.UTF-8 -A trust
pg_ctl -D /tmp/pg5l -o '-p 54329' start
psql -h 127.0.0.1 -p 54329 -d postgres -c 'create database t'
psql -h 127.0.0.1 -p 54329 -d t -f shim.sql
psql -h 127.0.0.1 -p 54329 -d t -f ../../supabase/migrations/0001_games.sql
psql -h 127.0.0.1 -p 54329 -d t -f ../../supabase/migrations/0002_daily_word.sql

# 2. API and app (the scripts expect a database user called "postgres")
postgrest pgrst.conf &
npm install
node server.js &

# 3. tests
npm run api
npm run e2e
```
