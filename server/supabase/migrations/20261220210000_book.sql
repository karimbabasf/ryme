-- The book of moves: what each device of a wallet wrote down about its moves, sealed on the device with a key that comes from the seed phrase, so that the
-- wallet's other devices see it too. Nothing here can be read, and nothing ties a book to a wallet. No time is kept: what a device has seen is a number of
-- the book's own, and how often a book was written to today goes with the day.
create table ryme.books (
  -- The Ed25519 key that signs every request for this book, in hex. Name and proof in one, so nobody can take a book before its owner does.
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  -- One more with every write, so that a device asks for what came after the last one it saw.
  version bigint not null default 0 check (version >= 0),
  -- What its records take together, at most what `book_put` is given: each one's letters and the 400 bytes its row and indexes take besides.
  bytes integer not null default 0 check (bytes >= 0)
);

create table ryme.records (
  book text not null references ryme.books on delete cascade,
  -- The move's own id, which the device made at random.
  id text not null check (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  -- The book's version when this record was written last.
  version bigint not null check (version > 0),
  -- Sealed on the device: a byte for the form, the nonce, and AES-256-GCM. In base64.
  blob text not null,
  size integer not null check (size between 1 and 16384),
  primary key (book, id)
);
create index on ryme.records (book, version);

-- How often each book was written to today, and whether it began today. Gone when the day is over.
create table ryme.book_days (
  book text not null references ryme.books on delete cascade,
  day date not null,
  writes integer not null default 0,
  is_new boolean not null default false,
  primary key (book, day)
);
create index on ryme.book_days (day);

alter table ryme.books enable row level security;
alter table ryme.records enable row level security;
alter table ryme.book_days enable row level security;
create policy "only the functions" on ryme.books to service_role using (true) with check (true);
create policy "only the functions" on ryme.records to service_role using (true) with check (true);
create policy "only the functions" on ryme.book_days to service_role using (true) with check (true);

grant select, insert on ryme.books, ryme.book_days to service_role;
grant select, insert, delete on ryme.records to service_role;
-- The update on a book is also what lets a write lock it.
grant update (version, bytes) on ryme.books to service_role;
grant update (version, blob, size) on ryme.records to service_role;
grant update (writes) on ryme.book_days to service_role;

-- Writes up to twenty records of one book, each over the one before it. `p_records` is [{id, blob}], checked at the door.
create function public.book_put(p_book text, p_code text, p_until timestamptz, p_records jsonb, p_most_new integer, p_most_writes integer, p_most_bytes integer)
returns void language plpgsql set search_path = '' as $$
declare before bigint;
begin
  perform ryme.use_code(p_code, p_until);
  insert into ryme.books (id) values (p_book) on conflict do nothing;
  if found then
    -- Anybody can begin a book, so all new ones together have a day's end. One at a time, or a hundred at once would each find room.
    perform pg_advisory_xact_lock(hashtext('ryme new books'));
    if (select count(*) from ryme.book_days where day = ryme.today() and is_new) >= p_most_new then raise sqlstate 'PT429' using message = 'busy'; end if;
    insert into ryme.book_days (book, day, is_new) values (p_book, ryme.today(), true);
  end if;
  -- One write of a book at a time, so that its versions are in the order they were kept.
  select version into before from ryme.books where id = p_book for update;
  insert into ryme.book_days as d (book, day, writes) values (p_book, ryme.today(), 1)
    on conflict (book, day) do update set writes = d.writes + 1 where d.writes < p_most_writes;
  if not found then raise sqlstate 'PT429' using message = 'writes'; end if;
  insert into ryme.records as r (book, id, version, blob, size)
    select p_book, g.id, before + 1, g.blob, length(g.blob) from jsonb_to_recordset(p_records) as g (id text, blob text)
  on conflict (book, id) do update set version = excluded.version, blob = excluded.blob, size = excluded.size;
  -- A full book makes room with what was written longest ago. Twenty records fit many times over, so what came now always stays. A record takes more than
  -- its letters: the smallest one is 379 bytes on disk with its two index entries (measured). Counted by letters alone, a book of those took nine times
  -- its megabyte, so each one counts 400 bytes more.
  delete from ryme.records where book = p_book and id in (
    select id from (select id, sum(size + 400) over (order by version desc, id desc) as kept from ryme.records where book = p_book) as newest where kept > p_most_bytes
  );
  update ryme.books set version = before + 1, bytes = (select coalesce(sum(size + 400), 0) from ryme.records where book = p_book) where id = p_book;
end $$;

-- What was written after `p_cursor`, in whole writes, up to `p_most` of them. One statement, so it all comes from one moment. A book nobody wrote to is empty,
-- and asking leaves no row behind.
create function public.book_since(p_book text, p_code text, p_until timestamptz, p_cursor bigint, p_most integer)
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform ryme.use_code(p_code, p_until);
  return (
    with book as (select version from ryme.books where id = p_book),
      -- A cursor from beyond the book's end is from a book that began again. Then all of it.
      start as (select case when p_cursor > coalesce((select version from book), 0) then 0 else p_cursor end as cursor),
      page as (select distinct version from ryme.records where book = p_book and version > (select cursor from start) order by version limit p_most),
      last as (select max(version) as version from page),
      later as (select exists (select from ryme.records where book = p_book and version > (select version from last)) as more)
    select jsonb_build_object(
      'records', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'blob', r.blob) order by r.version, r.id) from ryme.records r where r.book = p_book and r.version in (select version from page)), '[]'::jsonb),
      -- Past the end once nothing is left, also past writes whose records were written over since.
      'cursor', (case when (select more from later) then (select version from last) else coalesce((select version from book), 0) end)::text,
      'more', (select more from later))
  );
end $$;

-- As before, and today's counts of the books go with the day too.
create or replace function ryme.forget_yesterday() returns void language sql set search_path = '' as $$
  with over as (delete from ryme.agent_days where day < ryme.today() returning phone, day, messages)
  insert into ryme.messages as m (day, messages, telegram)
    select o.day, sum(o.messages), coalesce(sum(o.messages) filter (where p.place = 'telegram'), 0) from over o join ryme.phones p on p.id = o.phone group by o.day having sum(o.messages) > 0
  on conflict (day) do update set messages = m.messages + excluded.messages, telegram = m.telegram + excluded.telegram;
  update ryme.wallets set asked_on = null, asked = 0 where asked_on < ryme.today();
  delete from ryme.book_days where day < ryme.today();
$$;

revoke execute on function public.book_put, public.book_since, ryme.forget_yesterday from public;
grant execute on function public.book_put, public.book_since to service_role;
