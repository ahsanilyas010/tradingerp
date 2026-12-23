-- A small stand-in for the other app that shares the live accounts database (see supabase/shared). Not its real schema:
-- only what TradeDesk's install file touches, with rules as open as any of them, so the tests prove that TradeDesk's
-- own rules keep its customers out.
create table public.profiles (id uuid primary key, full_name text);
create table public.user_roles (user_id uuid not null, role text not null);
create table public.app_settings (id int primary key);
create table public.areas (id int primary key);
create table public.products (id int primary key, name text);
create table public.stores (id int primary key);
create table public.push_subscriptions (id int primary key);
create table public.orders (id int generated always as identity primary key, rider_id uuid);
create table public.returns (id int generated always as identity primary key, rider_id uuid);
insert into public.products values (1, 'Other app product');
do $$ declare t text; begin
  foreach t in array array['profiles','user_roles','app_settings','areas','products','stores','push_subscriptions','orders','returns'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "signed in" on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;
-- Like the other app's order function: runs with full rights and checks only that somebody is signed in.
create function public.submit_order() returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into public.orders (rider_id) values (auth.uid());
end $$;
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name) values (new.id, new.raw_user_meta_data->>'full_name');
  insert into public.user_roles (user_id, role) values (new.id, 'rider');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
