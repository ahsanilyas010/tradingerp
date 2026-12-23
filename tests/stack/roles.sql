-- The roles and default permissions every Supabase project starts with.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login noinherit password 'postgres';
grant anon, authenticated, service_role to authenticator;
create role supabase_auth_admin login createrole noinherit password 'postgres';
create schema auth authorization supabase_auth_admin;
alter role supabase_auth_admin set search_path = auth;
grant usage on schema public, auth to anon, authenticated, service_role;
-- New tables and functions are open to the API unless a migration takes that away. The tests rely on this: a migration
-- that forgets to revoke access must fail here, as it would on the live project.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
