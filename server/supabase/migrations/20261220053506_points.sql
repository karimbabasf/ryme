-- Points. One point is 1,296,000 units, so every rule comes out whole: the drip is 5 units a second and a full day of it a third of a point,
-- a dollar swapped is 129,600. The phone brings addresses and nothing else, and only the clock of this database counts.

create table ryme.wallets (
  -- The NEAR Intents account, which is the wallet key's public half.
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  -- The points key it was linked to the first time. It never changes: the same 12 words always give the same one.
  key text not null unique check (key ~ '^[0-9a-f]{64}$'),
  made_at timestamptz not null default now(),
  -- Since when the drip fills. Nothing until the first visit.
  drip_from timestamptz,
  -- How many addresses the server looked up for it on that day.
  asked_on date,
  asked integer not null default 0
);
create index on ryme.wallets (made_at);

-- The days a wallet was open, by this clock and in UTC.
create table ryme.days (
  wallet text not null references ryme.wallets,
  day date not null,
  primary key (wallet, day)
);
create index on ryme.days (day);

create table ryme.wallet_phones (
  wallet text not null references ryme.wallets,
  phone text not null references ryme.phones,
  since timestamptz not null default now(),
  primary key (wallet, phone)
);
create index on ryme.wallet_phones (phone);

-- Everything that is over, as 1Click told it. One row for an address, for ever, so a move counts once and for one wallet.
create table ryme.moves (
  address text not null check (length(address) between 8 and 200),
  memo text not null default '',
  wallet text not null references ryme.wallets,
  kind text not null check (kind in ('swap', 'deposit', 'send')),
  state text not null check (state in ('success', 'refunded', 'failed')),
  quoted_at timestamptz not null,
  ended_at timestamptz not null,
  from_coin text not null,
  to_coin text not null,
  dollars_in numeric check (dollars_in >= 0),
  dollars_out numeric check (dollars_out >= 0),
  -- The smaller side, so a coin with a made-up price earns nothing extra. With one price missing, the other side.
  dollars numeric not null generated always as (coalesce(least(dollars_in, dollars_out), 0)) stored,
  -- What our own account got of it, in hundredths of a percent.
  share numeric not null default 0 check (share between 0 and 10000),
  counts boolean not null,
  flag text check (flag in ('before_fee', 'no_fee', 'too_old')),
  reason text,
  added_at timestamptz not null default now(),
  primary key (address, memo)
);
create index on ryme.moves (wallet, kind);
create index on ryme.moves (ended_at);

-- What was claimed. Rows are only ever added.
create table ryme.ledger (
  id bigint generated always as identity primary key,
  wallet text not null references ryme.wallets,
  kind text not null check (kind in ('drip', 'swap', 'task')),
  -- What it was for: the moment the drip began, the address of the swap, the name of the task.
  ref text not null,
  units bigint not null check (units > 0),
  at timestamptz not null default clock_timestamp(),
  -- The lock on the wallet's row lets one claim in at a time. This would stop a second one without it.
  unique (wallet, kind, ref)
);
create unique index on ryme.ledger (ref) where kind = 'swap';
create index on ryme.ledger (at);

create function ryme.never() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'the ledger is only ever added to'; end $$;
create trigger never before update or delete on ryme.ledger for each row execute function ryme.never();
create trigger never_at_once before truncate on ryme.ledger for each statement execute function ryme.never();

create table ryme.tasks (
  id text primary key,
  place integer not null unique,
  units bigint not null,
  goal numeric not null,
  measure text not null check (measure in ('dollars', 'coins', 'weeks', 'days'))
);
insert into ryme.tasks values
  ('receive', 1, 648000, 5, 'dollars'),
  ('swap', 2, 1296000, 5, 'dollars'),
  ('send', 3, 648000, 10, 'dollars'),
  ('coins', 4, 2592000, 3, 'coins'),
  ('claims', 5, 648000, 7, 'days'),
  ('weeks', 6, 3888000, 4, 'weeks'),
  ('hold', 7, 2592000, 30, 'days'),
  ('volume', 8, 3888000, 500, 'dollars');

-- Reached once is reached for good, also when the days move on or the money leaves.
create table ryme.done (
  wallet text not null references ryme.wallets,
  task text not null references ryme.tasks,
  at timestamptz not null default now(),
  primary key (wallet, task)
);

-- What a wallet held on intents.near that day, in dollars: the lowest reading.
create table ryme.balances (
  wallet text not null references ryme.wallets,
  day date not null,
  dollars numeric not null check (dollars >= 0),
  -- The hourly job was here too. It reads everybody at about the same time, so one $25 can't be shown around.
  by_job boolean not null default false,
  primary key (wallet, day)
);
create index on ryme.balances (day);

do $$
declare name text;
begin
  foreach name in array array['wallets', 'days', 'wallet_phones', 'moves', 'ledger', 'tasks', 'done', 'balances'] loop
    execute format('alter table ryme.%I enable row level security', name);
    execute format('create policy "only the functions" on ryme.%I to service_role using (true) with check (true)', name);
    execute format('grant select on ryme.%I to service_role', name);
  end loop;
end $$;
grant insert on ryme.wallets, ryme.days, ryme.wallet_phones, ryme.moves, ryme.ledger, ryme.done, ryme.balances to service_role;
-- Not the key and not the name: nobody can swap a linked key for another.
grant update (drip_from, asked_on, asked) on ryme.wallets to service_role;
grant update (dollars, by_job) on ryme.balances to service_role;

create function ryme.today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'utc')::date $$;

-- Full after a day, then it waits.
create function ryme.dripped(p_from timestamptz, p_at timestamptz) returns bigint language sql immutable set search_path = '' as $$
  select coalesce(least(86400, greatest(0, floor(extract(epoch from p_at - p_from))))::bigint * 5, 0)
$$;

create function ryme.for_dollars(p_dollars numeric) returns bigint language sql immutable set search_path = '' as $$ select floor(p_dollars * 129600)::bigint $$;

-- How far a wallet is with each task. A dollar goal is reached at 97 of 100, because $5 swapped brings $4.98.
create function ryme.reached(p_wallet text) returns table (task text, reached numeric, is_there boolean)
language sql stable set search_path = '' as $$
  with swaps as (select * from ryme.moves where wallet = p_wallet and kind = 'swap' and counts),
    real_ones as (select * from swaps where dollars >= 5 * 0.97),
    held as (select * from ryme.balances where wallet = p_wallet),
    found (task, reached) as (
      -- Plain NEAR brought in never passes 1Click, and money that is there must have come in.
      select 'receive', greatest(
        (select coalesce(sum(dollars), 0) from ryme.moves where wallet = p_wallet and kind = 'deposit' and counts), (select coalesce(max(dollars), 0) from held))
      union all select 'swap', coalesce(sum(dollars), 0) from swaps
      union all select 'volume', coalesce(sum(dollars), 0) from swaps
      union all select 'send', coalesce(sum(dollars_in), 0) from ryme.moves where wallet = p_wallet and kind = 'send' and counts
      union all select 'coins', count(distinct to_coin) from real_ones
      union all select 'weeks', count(distinct date_trunc('week', quoted_at at time zone 'utc')) from real_ones
      union all select 'claims', count(distinct (at at time zone 'utc')::date) from ryme.ledger
        where wallet = p_wallet and at > now() - interval '15 days' and (at at time zone 'utc')::date > ryme.today() - 14
      -- A day nobody looked is no break. A day with too little is.
      union all select 'hold', count(*) from held where dollars >= 25 * 0.97
        and day > coalesce((select max(day) from held where dollars < 25 * 0.97), '-infinity')
    )
  select t.id, least(f.reached, t.goal), f.reached >= t.goal * case t.measure when 'dollars' then 0.97 else 1 end
  from found f join ryme.tasks t on t.id = f.task
$$;

create function ryme.note_done(p_wallet text) returns void language sql set search_path = '' as $$
  insert into ryme.done (wallet, task) select p_wallet, task from ryme.reached(p_wallet) where is_there on conflict do nothing
$$;

create function ryme.unpaid_swaps(p_wallet text) returns table (ref text, units bigint) language sql stable set search_path = '' as $$
  select m.address || '|' || m.memo, ryme.for_dollars(m.dollars) from ryme.moves m
  where m.wallet = p_wallet and m.kind = 'swap' and m.counts and ryme.for_dollars(m.dollars) > 0
    and not exists (select from ryme.ledger l where l.kind = 'swap' and l.ref = m.address || '|' || m.memo)
$$;

create function ryme.unpaid_tasks(p_wallet text) returns table (ref text, units bigint) language sql stable set search_path = '' as $$
  select t.id, t.units from ryme.done d join ryme.tasks t on t.id = d.task
  where d.wallet = p_wallet and not exists (select from ryme.ledger l where l.wallet = p_wallet and l.kind = 'task' and l.ref = t.id)
$$;

-- Everything the points page shows. Units and dollars go as text, so nobody on the way can round them.
create function public.points_state(p_wallet text) returns jsonb language plpgsql set search_path = '' as $$
declare wallet ryme.wallets;
begin
  perform ryme.note_done(p_wallet);
  select * into strict wallet from ryme.wallets where id = p_wallet;
  return jsonb_build_object(
    'now', floor(extract(epoch from clock_timestamp()))::bigint,
    'drip_from', floor(extract(epoch from wallet.drip_from))::bigint,
    'balance', (select coalesce(sum(units), 0)::text from ryme.ledger where ledger.wallet = p_wallet),
    'swaps', (select coalesce(sum(units), 0)::text from ryme.unpaid_swaps(p_wallet)),
    'tasks_ready', (select coalesce(sum(units), 0)::text from ryme.unpaid_tasks(p_wallet)),
    'swapped', (select coalesce(sum(dollars), 0)::text from ryme.moves where moves.wallet = p_wallet and kind = 'swap' and counts),
    'tasks', (select jsonb_agg(jsonb_build_object('id', t.id, 'units', t.units::text, 'goal', t.goal::text, 'measure', t.measure,
      'reached', case when d.task is null then r.reached else t.goal end::text, 'done', d.task is not null) order by t.place)
      from ryme.tasks t join ryme.reached(p_wallet) r on r.task = t.id left join ryme.done d on d.wallet = p_wallet and d.task = t.id)
  );
end $$;

-- The way in for every signed request: the code is used up, the key is the wallet's, the day is noted. Returns which of the addresses are to be
-- looked up and which are written down already. One over the day's limit is in neither, and the phone brings it again tomorrow. `p_looks` asks to
-- read the balance as well, which counts towards the same limit: whatever a wallet does, the services behind this server hear from it 200 times a day.
create function public.points_enter(p_wallet text, p_key text, p_linked boolean, p_phone text, p_code text, p_until timestamptz, p_addresses jsonb, p_looks boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare linked text; unknown jsonb; known jsonb; room integer;
begin
  perform ryme.use_code(p_code, p_until);
  select key into linked from ryme.wallets where id = p_wallet;
  if linked is null then
    if not p_linked then raise sqlstate 'PT401' using message = 'link'; end if;
    -- A script can make wallets all day, and a phone can't. Whatever comes without a phone's proof is braked, all of it together.
    if p_phone is null and (
      select count(*) from ryme.wallets w where w.made_at > now() - interval '1 hour' and not exists (select from ryme.wallet_phones p where p.wallet = w.id)
    ) >= 200 then raise sqlstate 'PT429' using message = 'busy'; end if;
    insert into ryme.wallets (id, key) values (p_wallet, p_key) on conflict do nothing;
    select key into linked from ryme.wallets where id = p_wallet;
  end if;
  -- Another key for this wallet, or a key that speaks for another wallet.
  if linked is distinct from p_key then raise sqlstate 'PT409' using message = 'linked'; end if;
  insert into ryme.days values (p_wallet, ryme.today()) on conflict do nothing;
  if p_phone is not null then insert into ryme.wallet_phones (wallet, phone) values (p_wallet, p_phone) on conflict do nothing; end if;

  if jsonb_array_length(p_addresses) = 0 and not p_looks then return '{"ask": [], "known": [], "look": false}'; end if;
  select coalesce(jsonb_agg(a.address), '[]') into known from jsonb_to_recordset(p_addresses) as a (address text, memo text)
    where exists (select from ryme.moves m where m.address = a.address and m.memo = a.memo);
  select 200 - case when asked_on = ryme.today() then asked else 0 end into room from ryme.wallets where id = p_wallet for update;
  p_looks := p_looks and room > 0;
  select coalesce(jsonb_agg(jsonb_build_object('address', address, 'memo', memo)), '[]') into unknown from (
    select distinct a.address, a.memo from jsonb_to_recordset(p_addresses) as a (address text, memo text)
    where not exists (select from ryme.moves m where m.address = a.address and m.memo = a.memo) limit greatest(0, room - p_looks::integer)
  ) as left_over;
  update ryme.wallets set asked_on = ryme.today(), asked = 200 - room + jsonb_array_length(unknown) + p_looks::integer where id = p_wallet;
  return jsonb_build_object('ask', unknown, 'known', known, 'look', p_looks);
end $$;

-- Writes down what is over. An address that is there already stays as it is, whoever brings it.
create function public.points_add(p_wallet text, p_moves jsonb) returns void language sql set search_path = '' as $$
  insert into ryme.moves (address, memo, wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts, flag, reason)
  select address, memo, p_wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts, flag, reason
  from jsonb_to_recordset(p_moves) as m (address text, memo text, kind text, state text, quoted_at timestamptz, ended_at timestamptz, from_coin text, to_coin text,
    dollars_in numeric, dollars_out numeric, share numeric, counts boolean, flag text, reason text)
  on conflict do nothing
$$;

create function public.points_hold(p_wallet text, p_dollars numeric, p_by_job boolean default false) returns void language sql set search_path = '' as $$
  insert into ryme.balances as b values (p_wallet, ryme.today(), p_dollars, p_by_job)
  on conflict (wallet, day) do update set dollars = least(b.dollars, excluded.dollars), by_job = b.by_job or excluded.by_job
$$;

-- The first look at the points page starts the drip. No later one changes it.
create function public.points_visit(p_wallet text) returns jsonb language plpgsql set search_path = '' as $$
begin
  update ryme.wallets set drip_from = clock_timestamp() where id = p_wallet and drip_from is null;
  return public.points_state(p_wallet);
end $$;

-- Everything that is ready, in one go. One claim of a wallet at a time, and the clock is read after the wait for it.
create function public.points_claim(p_wallet text) returns jsonb language plpgsql set search_path = '' as $$
declare wallet ryme.wallets; moment timestamptz; before bigint; total bigint;
begin
  select * into strict wallet from ryme.wallets where id = p_wallet for update;
  moment := clock_timestamp();
  select coalesce(max(id), 0) into before from ryme.ledger where ledger.wallet = p_wallet;
  insert into ryme.ledger (wallet, kind, ref, units, at)
    select p_wallet, 'drip', (extract(epoch from wallet.drip_from) * 1000000)::bigint::text, units, moment
    from ryme.dripped(wallet.drip_from, moment) as units where units > 0;
  insert into ryme.ledger (wallet, kind, ref, units, at) select p_wallet, 'swap', ref, units, moment from ryme.unpaid_swaps(p_wallet);
  -- After the rows above, because this claim can be the seventh day.
  perform ryme.note_done(p_wallet);
  insert into ryme.ledger (wallet, kind, ref, units, at) select p_wallet, 'task', ref, units, moment from ryme.unpaid_tasks(p_wallet);
  select coalesce(sum(units), 0) into total from ryme.ledger where ledger.wallet = p_wallet and id > before;
  -- Less than a hundredth of a point would show as nothing. This undoes the rows as well.
  if total < 12960 then raise sqlstate 'PT409' using message = 'nothing'; end if;
  update ryme.wallets set drip_from = moment where id = p_wallet;
  return public.points_state(p_wallet) || jsonb_build_object('claimed', total::text);
end $$;

-- Who holds enough and has to be looked at today, the longest waiting first.
create function public.points_holders(p_most integer) returns setof text language sql stable set search_path = '' as $$
  select wallet from (
    select distinct on (wallet) wallet, day, dollars, by_job from ryme.balances where day > ryme.today() - 4 order by wallet, day desc
  ) as last
  where dollars >= 25 * 0.97 and not (day = ryme.today() and by_job) and not exists (select from ryme.done d where d.wallet = last.wallet and d.task = 'hold')
  order by day limit p_most
$$;

do $$
declare one regprocedure;
begin
  for one in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'ryme' or p.proname like 'points\_%' loop
    execute format('revoke execute on function %s from public', one);
    execute format('grant execute on function %s to service_role', one);
  end loop;
end $$;
