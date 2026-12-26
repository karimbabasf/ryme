-- Opening the app leaves no trace of a wallet or a phone. What is left of it is one number a day. A wallet's days are the ones on which it claimed,
-- checked a task or moved money, and no table keeps a time at which somebody only looked.

-- How often Ryme was opened that day, each phone once. The phone remembers by itself that it has said so, because here nobody could.
create table ryme.opens (
  day date primary key,
  phones integer not null check (phones > 0)
);

-- The days on which somebody checked a task. The days of claims and of moves are in their own tables.
create table ryme.checks (
  wallet text not null references ryme.wallets,
  day date not null,
  primary key (wallet, day)
);
create index on ryme.checks (day);

-- Messages to the agent of the days that are over, without the phones they came from.
create table ryme.messages (
  day date primary key,
  messages bigint not null
);

do $$
declare name text;
begin
  foreach name in array array['opens', 'checks', 'messages'] loop
    execute format('alter table ryme.%I enable row level security', name);
    execute format('create policy "only the functions" on ryme.%I to service_role using (true) with check (true)', name);
    execute format('grant select on ryme.%I to service_role', name);
  end loop;
end $$;
grant insert on ryme.opens, ryme.checks to service_role;
grant update (phones) on ryme.opens to service_role;

-- The days each wallet was open, and every time that only said when somebody came by.
drop table ryme.days;
alter table ryme.phones drop column seen_at, drop column made_at;
alter table ryme.wallet_phones drop column since;
alter table ryme.done drop column at;
-- A move that ended while the app was closed is told at the next opening.
alter table ryme.moves drop column added_at;

-- The drip used to begin with the first look at the points page. Now it begins with the wallet, so nobody has to write down when that look was.
update ryme.wallets set drip_from = made_at where drip_from is null;
alter table ryme.wallets alter column drip_from set default now(), alter column drip_from set not null;

-- A used code has the time in it at which it was made. Its hash is enough to know it again, and the last day it could be used on is enough to forget it.
alter table ryme.used_codes add column day date;
update ryme.used_codes set code = encode(sha256(convert_to(code, 'utf8')), 'hex'), day = (until at time zone 'utc')::date;
alter table ryme.used_codes alter column day set not null, drop column until;
create index on ryme.used_codes (day);
-- Only to be allowed to lock a row while clearing it away.
grant update (day) on ryme.used_codes to service_role;

create or replace function ryme.use_code(p_code text, p_until timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  delete from ryme.used_codes where code in (
    select code from ryme.used_codes where day < ((clock_timestamp() - interval '1 minute') at time zone 'utc')::date limit 20 for update skip locked
  );
  insert into ryme.used_codes (code, day) values (encode(sha256(convert_to(p_code, 'utf8')), 'hex'), (p_until at time zone 'utc')::date) on conflict do nothing;
  if not found then raise sqlstate 'PT401' using message = 'code'; end if;
end $$;

-- One more. Anybody can send this, so it is a hint and no proof. The day may have `p_most` for each hour of it so far: that brakes a flood, and no
-- hour has to be written down for it.
create function public.open_add(p_most integer) returns void language plpgsql set search_path = '' as $$
begin
  insert into ryme.opens as o values (ryme.today(), 1) on conflict (day) do update set phones = o.phones + 1
    where o.phones < p_most * (extract(hour from now() at time zone 'utc') + 1);
  if not found then raise sqlstate 'PT429' using message = 'busy'; end if;
end $$;

create or replace function public.phone_use(p_id text, p_counter bigint) returns boolean
language plpgsql set search_path = '' as $$
begin
  update ryme.phones set
    recent = case
      when p_counter <= counter then recent | (1::bigint << (counter - p_counter)::integer)
      when p_counter - counter >= 62 then 1
      else ((recent << (p_counter - counter)::integer) & 4611686018427387903) | 1
    end,
    counter = greatest(counter, p_counter)
  where id = p_id and p_counter > 0
    and (p_counter > counter or (counter - p_counter < 62 and recent & (1::bigint << (counter - p_counter)::integer) = 0));
  return found;
end $$;

-- As before, and no day is noted.
create or replace function public.points_enter(p_wallet text, p_key text, p_linked boolean, p_phone text, p_code text, p_until timestamptz, p_addresses jsonb, p_looks boolean)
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
  if p_phone is not null then insert into ryme.wallet_phones (wallet, phone) values (p_wallet, p_phone) on conflict do nothing; end if;

  select coalesce(jsonb_agg(a.address), '[]') into known from jsonb_to_recordset(p_addresses) as a (address text, memo text)
    where exists (select from ryme.moves m where m.address = a.address and m.memo = a.memo);
  -- With nothing to look up nothing is written, so somebody who only looks at his points leaves no day behind.
  if jsonb_array_length(known) = jsonb_array_length(p_addresses) and not p_looks then return jsonb_build_object('ask', '[]'::jsonb, 'known', known, 'look', false); end if;
  select 200 - case when asked_on = ryme.today() then asked else 0 end into room from ryme.wallets where id = p_wallet for update;
  p_looks := p_looks and room > 0;
  select coalesce(jsonb_agg(jsonb_build_object('address', address, 'memo', memo)), '[]') into unknown from (
    select distinct a.address, a.memo from jsonb_to_recordset(p_addresses) as a (address text, memo text)
    where not exists (select from ryme.moves m where m.address = a.address and m.memo = a.memo) limit greatest(0, room - p_looks::integer)
  ) as left_over;
  update ryme.wallets set asked_on = ryme.today(), asked = 200 - room + jsonb_array_length(unknown) + p_looks::integer where id = p_wallet;
  return jsonb_build_object('ask', unknown, 'known', known, 'look', p_looks);
end $$;

-- Looking is `points_state` and leaves nothing.
drop function public.points_visit(text);

-- Somebody asks for a task to be counted again, which is something he did that day.
create function public.points_check(p_wallet text) returns jsonb language plpgsql set search_path = '' as $$
begin
  insert into ryme.checks values (p_wallet, ryme.today()) on conflict do nothing;
  return public.points_state(p_wallet);
end $$;

-- Two limits need to know today who asked how often: lookups for a wallet, calls to the agent for a phone. When the day is over, so is the need.
create function ryme.forget_yesterday() returns void language sql set search_path = '' as $$
  with over as (delete from ryme.agent_days where day < ryme.today() returning day, messages)
  insert into ryme.messages as m select day, sum(messages) from over group by day having sum(messages) > 0
  on conflict (day) do update set messages = m.messages + excluded.messages;
  update ryme.wallets set asked_on = null, asked = 0 where asked_on < ryme.today();
$$;
select cron.schedule('forget', '1 * * * *', 'select ryme.forget_yesterday()');

-- The same page. Wallets are active on the days they did something, and the openings stand beside them without a name.
create or replace function public.numbers(p_days integer) returns jsonb language plpgsql stable set search_path = '' as $$
declare today date := ryme.today(); first_day date := ryme.today() - least(greatest(p_days, 1), 365) + 1; before date := ryme.today() - 2 * least(greatest(p_days, 1), 365) + 1;
begin
  return (
    with
      odd as materialized (select * from ryme.odd_wallets),
      people as materialized (select w.id, (w.made_at at time zone 'utc')::date as day from ryme.wallets w where w.id not in (select wallet from odd)),
      -- Claimed, checked a task, or moved money. A wallet may bring along moves from before it counted here.
      busy as materialized (
        select distinct did.wallet, did.day from (
          select wallet, (at at time zone 'utc')::date as day from ryme.ledger
          union all select wallet, day from ryme.checks
          union all select wallet, (ended_at at time zone 'utc')::date from ryme.moves where counts
        ) as did join people p on p.id = did.wallet where did.day >= p.day
      ),
      funded as materialized (
        select came.wallet, min(came.day) as day from (
          select wallet, (ended_at at time zone 'utc')::date as day from ryme.moves where kind = 'deposit' and counts and dollars >= 1
          union all select wallet, day from ryme.balances where dollars >= 1
        ) as came join people p on p.id = came.wallet group by came.wallet
      ),
      swaps as materialized (
        select wallet, (ended_at at time zone 'utc')::date as day, dollars, coalesce(dollars_in, dollars) * share / 10000 as fee, from_coin, to_coin, share
        from ryme.moves where kind = 'swap' and counts
      ),
      first_swaps as (select s.wallet, min(s.day) as day from swaps s join people p on p.id = s.wallet group by s.wallet),
      -- A move that failed is one that came back or got stuck. An address somebody only looked at is not here.
      failed as materialized (
        select (ended_at at time zone 'utc')::date as day, reason, coalesce(dollars_in, 0) as dollars from ryme.moves where kind in ('swap', 'send') and state <> 'success'
      ),
      finished as (select (ended_at at time zone 'utc')::date as day from ryme.moves where kind in ('swap', 'send') and state = 'success'),
      calendar as (select day::date from generate_series(before::timestamp, today::timestamp, interval '1 day') as day),
      -- How many wallets were active in the last 7 and 30 days, for every day. Each busy day counts from then until its time is over or the next one
      -- comes, so a wallet is in once. Counting each day by itself would read everything again for every day.
      spans as (select day, lead(day) over (partition by wallet order by day) as next from busy where day > before - 30),
      steps as (
        select day, 1 as week, 1 as month from spans
        union all select least(day + 7, next), -1, 0 from spans
        union all select least(day + 30, next), 0, -1 from spans
        union all select day, 0, 0 from calendar
      ),
      windows as (select day, sum(sum(week)) over (order by day) as week, sum(sum(month)) over (order by day) as month from steps group by day),
      series as (
        select c.day, coalesce(a.created, 0) as created, coalesce(b.funded, 0) as funded, coalesce(f.first_swaps, 0) as first_swaps, coalesce(n.phones, 0) as opens,
          coalesce(o.active, 0) as active, w.week, w.month,
          coalesce(s.swaps, 0) as swaps, coalesce(s.volume, 0) as volume, coalesce(s.fees, 0) as fees, coalesce(x.failed, 0) as failed, coalesce(y.finished, 0) as finished, coalesce(m.messages, 0) as messages
        from calendar c join windows w using (day)
          left join ryme.opens n using (day)
          left join (select day, count(*) as created from people group by day) a using (day)
          left join (select day, count(*) as funded from funded group by day) b using (day)
          left join (select day, count(*) as first_swaps from first_swaps group by day) f using (day)
          left join (select day, count(*) as active from busy group by day) o using (day)
          left join (select day, count(*) as swaps, round(sum(dollars), 2) as volume, round(sum(fee), 4) as fees from swaps group by day) s using (day)
          left join (select day, count(*) as failed from failed group by day) x using (day)
          left join (select day, count(*) as finished from finished group by day) y using (day)
          left join (select day, sum(messages) as messages from (select day, messages from ryme.messages union all select day, messages from ryme.agent_days) as told group by day) m using (day)
      ),
      weeks as (select id, date_trunc('week', day::timestamp)::date as week from people where day > today - 7 * 12),
      came_back as (
        select w.week, (date_trunc('week', o.day::timestamp)::date - w.week) / 7 as after, count(distinct w.id) as wallets from weeks w join busy o on o.wallet = w.id group by 1, 2
      ),
      swapped_again as (
        select w.week, (date_trunc('week', s.day::timestamp)::date - w.week) / 7 as after, count(distinct w.id) as wallets from weeks w join swaps s on s.wallet = w.id group by 1, 2
      )
    select jsonb_build_object(
      'now', floor(extract(epoch from now()))::bigint, 'first_day', first_day, 'today', today,
      'days', (select jsonb_agg(to_jsonb(s) order by s.day) from series s),
      'all', jsonb_build_object(
        'created', (select count(*) from people), 'funded', (select count(*) from funded), 'swapped', (select count(*) from first_swaps),
        'swaps', (select count(*) from swaps), 'volume', (select coalesce(round(sum(dollars), 2), 0) from swaps), 'fees', (select coalesce(round(sum(fee), 4), 0) from swaps),
        'before_fee', (select coalesce(round(sum(dollars), 2), 0) from swaps where share = 0),
        'points', (select coalesce(round(sum(units) / 1296000.0, 2), 0) from ryme.ledger)
      ),
      'reasons', (select coalesce(jsonb_agg(r order by r.times desc, r.reason), '[]') from (
        select reason, count(*) as times, round(sum(dollars), 2) as dollars from failed where day >= first_day group by reason order by count(*) desc limit 8) as r),
      'coins', (select coalesce(jsonb_agg(c order by c.dollars desc, c.coin), '[]') from (
        select coin, count(*) as swaps, round(sum(dollars), 2) as dollars from (
          select from_coin as coin, dollars from swaps where day >= first_day union all select to_coin, dollars from swaps where day >= first_day
        ) as sides group by coin order by sum(dollars) desc limit 8) as c),
      'retention', (select coalesce(jsonb_agg(jsonb_build_object('week', c.week, 'size', c.size, 'weeks', (today - c.week) / 7 + 1,
          'active', (select coalesce(jsonb_object_agg(after, wallets), '{}') from came_back b where b.week = c.week),
          'swapped', (select coalesce(jsonb_object_agg(after, wallets), '{}') from swapped_again b where b.week = c.week)) order by c.week), '[]')
        from (select week, count(*) as size from weeks group by week) as c),
      'phones', (select coalesce(jsonb_agg(p order by p.wallets), '[]') from (
        select least(wallets, 5) as wallets, count(*) as phones from (select count(*) as wallets from ryme.wallet_phones group by phone) as each group by 1) as p),
      'unproven', (select count(*) from people p where not exists (select from ryme.wallet_phones w where w.wallet = p.id)),
      'odd', (select jsonb_build_object(
          'wallets', count(*), 'crowd', count(*) filter (where crowd), 'drips', count(*) filter (where drips), 'circles', count(*) filter (where circles),
          'points', (select coalesce(round(sum(l.units) / 1296000.0, 2), 0) from ryme.ledger l where l.wallet in (select wallet from odd)),
          'volume', (select coalesce(round(sum(s.dollars), 2), 0) from swaps s where s.wallet in (select wallet from odd)))
        from odd)
    )
  );
end $$;

-- The last one is for the job alone, which runs as the owner.
revoke execute on function public.open_add, public.points_check, ryme.forget_yesterday from public;
grant execute on function public.open_add, public.points_check to service_role;
