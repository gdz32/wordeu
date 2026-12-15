-- Stand-in for the parts of Supabase the migration relies on (tests only).
create role anon nologin; create role authenticated nologin; create role authenticator login password 'pw' noinherit;
grant anon, authenticated to authenticator;
create schema auth; grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
