-- Phones that Apple vouched for, the codes that were used, and how often each phone called the agent.
-- Nothing here can be reached with the public key. The functions are the only door, as service_role, and they get no more than they need.

create schema ryme;
grant usage on schema ryme to service_role;

-- New functions can be called by everybody unless that is taken away. Taken away for good, for every later one too. The right of
-- "public" can only be taken away everywhere at once, the others per schema.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;

-- A code is written down when it is used, so it can't be used again. Once it would be too old anyway, it goes.
create table ryme.used_codes (
  code text primary key,
  until timestamptz not null
);
create index on ryme.used_codes (until);

create table ryme.phones (
  -- The name of the key that Apple vouched for. It dies with the app, so a phone gets a new one with every install.
  id text primary key check (length(id) = 44),
  public_key text not null check (length(public_key) = 130),
  place text not null check (place in ('production', 'development', 'simulator')),
  -- The highest count its key was used at, and which of the 62 up to it came in.
  counter bigint not null default 0,
  recent bigint not null default 0,
  made_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);

create table ryme.agent_days (
  phone text not null references ryme.phones,
  day date not null,
  calls integer not null default 0,
  messages integer not null default 0,
  primary key (phone, day)
);
create index on ryme.agent_days (day);

alter table ryme.used_codes enable row level security;
alter table ryme.phones enable row level security;
alter table ryme.agent_days enable row level security;

create policy "only the functions" on ryme.used_codes to service_role using (true) with check (true);
create policy "only the functions" on ryme.phones to service_role using (true) with check (true);
create policy "only the functions" on ryme.agent_days to service_role using (true) with check (true);

grant select, insert, delete on ryme.used_codes to service_role;
-- Only to be allowed to lock a row while clearing it away.
grant update (until) on ryme.used_codes to service_role;
grant select, insert, update on ryme.phones, ryme.agent_days to service_role;

-- Uses a code up, or stops everything: an error here undoes whatever came before it in the same call.
create function ryme.use_code(p_code text, p_until timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  delete from ryme.used_codes where code in (
    select code from ryme.used_codes where until < clock_timestamp() - interval '1 minute' limit 20 for update skip locked
  );
  insert into ryme.used_codes values (p_code, p_until) on conflict do nothing;
  if not found then raise sqlstate 'PT401' using message = 'code'; end if;
end $$;

create function public.phone_add(p_id text, p_public_key text, p_place text, p_code text, p_until timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  perform ryme.use_code(p_code, p_until);
  -- The name is a hash of the key, so the same name is the same key.
  insert into ryme.phones (id, public_key, place) values (p_id, p_public_key, p_place) on conflict (id) do nothing;
end $$;

create function public.phone_key(p_id text) returns text
language sql stable set search_path = '' as $$
  select public_key from ryme.phones where id = p_id
$$;

-- Takes each count of a phone once. Requests can overtake each other on the way, so one from a little before is fine if it is new.
create function public.phone_use(p_id text, p_counter bigint) returns boolean
language plpgsql set search_path = '' as $$
begin
  update ryme.phones set
    recent = case
      when p_counter <= counter then recent | (1::bigint << (counter - p_counter)::integer)
      when p_counter - counter >= 62 then 1
      else ((recent << (p_counter - counter)::integer) & 4611686018427387903) | 1
    end,
    counter = greatest(counter, p_counter),
    seen_at = now()
  where id = p_id and p_counter > 0
    and (p_counter > counter or (counter - p_counter < 62 and recent & (1::bigint << (counter - p_counter)::integer) = 0));
  return found;
end $$;

-- Counts one call to the model, and says no once the phone has had its calls for the day (UTC).
create function public.agent_call(p_phone text, p_most integer, p_starts boolean default false) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_most < 1 then return false; end if;
  insert into ryme.agent_days as today (phone, day, calls, messages)
  values (p_phone, (now() at time zone 'utc')::date, 1, p_starts::integer)
  on conflict (phone, day) do update set calls = today.calls + 1, messages = today.messages + p_starts::integer where today.calls < p_most;
  return found;
end $$;

grant execute on function ryme.use_code, public.phone_add, public.phone_key, public.phone_use, public.agent_call to service_role;
