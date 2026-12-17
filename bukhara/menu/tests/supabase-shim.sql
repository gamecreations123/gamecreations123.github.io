-- TEST ONLY. Recreates the small part of a Supabase project that schema.sql depends on,
-- so the schema can be tested in a plain local Postgres. Never run this on Supabase.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role authenticator login noinherit password 'authenticator';
grant anon, authenticated, service_role to authenticator;

grant usage on schema public to anon, authenticated, service_role;
-- Supabase grants everything on new public tables by default; schema.sql must still be safe with that.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, password text not null);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         current_setting('request.jwt.claims', true)::jsonb->>'sub'), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to anon, authenticated;

-- realtime.send(): forwarded to the local fake realtime server through NOTIFY
create schema realtime;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language sql as $$ select pg_notify('rt_broadcast', jsonb_build_object('payload', payload, 'event', event, 'topic', topic, 'private', private)::text) $$;
create publication supabase_realtime;
