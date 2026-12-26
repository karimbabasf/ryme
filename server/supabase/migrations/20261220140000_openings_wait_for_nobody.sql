-- Anybody can send an opening. The insert locks the day's row before it finds out that the day is full, so in a flood everybody stood in line for that one
-- row and held a connection meanwhile. Now a full day is seen first, and that takes no lock.
create or replace function public.open_add(p_most integer) returns void language plpgsql set search_path = '' as $$
declare room numeric := p_most * (extract(hour from now() at time zone 'utc') + 1);
begin
  if (select phones from ryme.opens where day = ryme.today()) >= room then raise sqlstate 'PT429' using message = 'busy'; end if;
  insert into ryme.opens as o values (ryme.today(), 1) on conflict (day) do update set phones = o.phones + 1 where o.phones < room;
  if not found then raise sqlstate 'PT429' using message = 'busy'; end if;
end $$;
