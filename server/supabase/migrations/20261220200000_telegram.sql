-- The Telegram app comes in beside the iPhone's. A Telegram account is a "phone" with the same limits, and has no key: Telegram's own signature says who it is
-- (_shared/telegram.ts). Its name is made with the server's secret, so nobody can read a Telegram number out of this database.
alter table ryme.phones drop constraint phones_place_check, alter column public_key drop not null;
alter table ryme.phones add constraint phones_place_check check (place in ('production', 'development', 'simulator', 'telegram')),
  add constraint phones_key_check check ((place = 'telegram') = (public_key is null));

-- Where a wallet began to count. It stays, also when the same seed phrase is opened in the other app later.
alter table ryme.wallets add column place text not null default 'iphone' check (place in ('iphone', 'telegram'));
-- How many of the day's openings and messages were the Telegram app's. Still without a name.
alter table ryme.opens add column telegram integer not null default 0 check (telegram between 0 and phones);
alter table ryme.messages add column telegram bigint not null default 0 check (telegram between 0 and messages);
grant update (telegram) on ryme.opens to service_role;
-- Lookups of the Telegram app at public services, which pass through `look`.
alter table ryme.agent_days add column looks integer not null default 0, add column look_bytes bigint not null default 0;

-- The functions that were there before call these without the new field, and that stays right, so no moment of going online breaks a phone.
drop function public.open_add(integer);
create function public.open_add(p_most integer, p_place text default 'iphone') returns void language plpgsql set search_path = '' as $$
declare room numeric := p_most * (extract(hour from now() at time zone 'utc') + 1); mine integer := (p_place = 'telegram')::integer;
begin
  if (select phones from ryme.opens where day = ryme.today()) >= room then raise sqlstate 'PT429' using message = 'busy'; end if;
  insert into ryme.opens as o (day, phones, telegram) values (ryme.today(), 1, mine) on conflict (day) do update set phones = o.phones + 1, telegram = o.telegram + mine where o.phones < room;
  if not found then raise sqlstate 'PT429' using message = 'busy'; end if;
end $$;

create or replace function ryme.forget_yesterday() returns void language sql set search_path = '' as $$
  with over as (delete from ryme.agent_days where day < ryme.today() returning phone, day, messages)
  insert into ryme.messages as m (day, messages, telegram)
    select o.day, sum(o.messages), coalesce(sum(o.messages) filter (where p.place = 'telegram'), 0) from over o join ryme.phones p on p.id = o.phone group by o.day having sum(o.messages) > 0
  on conflict (day) do update set messages = m.messages + excluded.messages, telegram = m.telegram + excluded.telegram;
  update ryme.wallets set asked_on = null, asked = 0 where asked_on < ryme.today();
$$;

-- Each app has a day of its own: Telegram accounts cost a phone number, iPhones an iPhone, so however many accounts somebody makes, the iPhone app's day stays.
create or replace function public.agent_open(p_phone text, p_kind text, p_most integer) returns boolean
language sql stable set search_path = '' as $$
  with mine as (select coalesce((select place = 'telegram' from ryme.phones where id = p_phone), false) as is_telegram),
  today as (
    select a.phone, a.is_new, case p_kind when 'calls' then a.calls when 'proofs' then a.proofs when 'receipts' then a.receipts when 'looks' then a.looks end as used
    from ryme.agent_days a join ryme.phones p on p.id = a.phone where a.day = ryme.today() and (p.place = 'telegram') = (select is_telegram from mine)
  )
  select coalesce(sum(used), 0) < p_most
    and (coalesce(sum(used) filter (where is_new), 0) < p_most / 4 or not exists (select from today where phone = p_phone and is_new)) from today
$$;

create or replace function public.agent_fetch(p_phone text, p_kind text, p_most integer) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_most < 1 then return false; end if;
  insert into ryme.agent_days as today (phone, day, proofs, receipts, looks)
    values (p_phone, ryme.today(), (p_kind = 'proofs')::integer, (p_kind = 'receipts')::integer, (p_kind = 'looks')::integer)
  on conflict (phone, day) do update set proofs = today.proofs + excluded.proofs, receipts = today.receipts + excluded.receipts, looks = today.looks + excluded.looks
    where case p_kind when 'proofs' then today.proofs when 'looks' then today.looks else today.receipts end < p_most;
  return found;
end $$;

-- What one account's lookups brought back today, in bytes. True while there is room left. Counted after the answer, so one answer can go past the end.
create function public.look_spend(p_phone text, p_bytes bigint, p_most bigint) returns boolean
language plpgsql set search_path = '' as $$
begin
  insert into ryme.agent_days as today (phone, day, look_bytes) values (p_phone, ryme.today(), p_bytes)
  on conflict (phone, day) do update set look_bytes = today.look_bytes + p_bytes where today.look_bytes < p_most;
  return found;
end $$;

-- As before, and a new wallet says where it began.
drop function public.points_enter(text, text, boolean, text, text, timestamptz, jsonb, boolean);
create function public.points_enter(p_wallet text, p_key text, p_linked boolean, p_phone text, p_code text, p_until timestamptz, p_addresses jsonb, p_looks boolean, p_place text default 'iphone')
returns jsonb language plpgsql set search_path = '' as $$
declare linked text; unknown jsonb; known jsonb; room integer;
begin
  perform ryme.use_code(p_code, p_until);
  select key into linked from ryme.wallets where id = p_wallet;
  if linked is null then
    if not p_linked then raise sqlstate 'PT401' using message = 'link'; end if;
    -- A script can make wallets all day. Whatever comes without a phone's proof is braked, all of it together.
    if p_phone is null and (
      select count(*) from ryme.wallets w where w.made_at > now() - interval '1 hour' and not exists (select from ryme.wallet_phones p where p.wallet = w.id)
    ) >= 200 then raise sqlstate 'PT429' using message = 'busy'; end if;
    if p_phone is not null then
      -- One at a time, or a hundred at once would each find room.
      perform from ryme.phones where id = p_phone for update;
      if (select count(*) from ryme.wallet_phones p join ryme.wallets w on w.id = p.wallet where p.phone = p_phone and w.made_at > now() - interval '1 day') >= 5
        then raise sqlstate 'PT429' using message = 'wallets'; end if;
    end if;
    insert into ryme.wallets (id, key, place) values (p_wallet, p_key, p_place) on conflict do nothing;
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

-- The same numbers, for one of the two apps or for both.
drop function public.numbers(integer);
create function public.numbers(p_days integer, p_place text default null) returns jsonb language plpgsql stable set search_path = '' as $$
declare today date := ryme.today(); first_day date := ryme.today() - least(greatest(p_days, 1), 365) + 1; before date := ryme.today() - 2 * least(greatest(p_days, 1), 365) + 1;
begin
  return (
    with
      -- Everybody, or only the wallets that began in one of the two apps. What a wallet does counts where it began, also when the same seed phrase is used in both.
      here as materialized (select id, made_at, place from ryme.wallets where p_place is null or place = p_place),
      odd as materialized (select o.* from ryme.odd_wallets o join here h on h.id = o.wallet),
      people as materialized (select w.id, (w.made_at at time zone 'utc')::date as day from here w where w.id not in (select wallet from odd)),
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
        from ryme.moves m join here h on h.id = m.wallet where m.kind = 'swap' and m.counts
      ),
      first_swaps as (select s.wallet, min(s.day) as day from swaps s join people p on p.id = s.wallet group by s.wallet),
      -- A move that failed is one that came back or got stuck. An address somebody only looked at is not here.
      failed as materialized (
        select (ended_at at time zone 'utc')::date as day, reason, coalesce(dollars_in, 0) as dollars from ryme.moves m join here h on h.id = m.wallet where kind in ('swap', 'send') and state <> 'success'
      ),
      finished as (select (ended_at at time zone 'utc')::date as day from ryme.moves m join here h on h.id = m.wallet where kind in ('swap', 'send') and state = 'success'),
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
        select c.day, coalesce(a.created, 0) as created, coalesce(b.funded, 0) as funded, coalesce(f.first_swaps, 0) as first_swaps, coalesce(case p_place when 'telegram' then n.telegram when 'iphone' then n.phones - n.telegram else n.phones end, 0) as opens,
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
          left join (select day, sum(messages) as messages from (
            select day, case p_place when 'telegram' then telegram when 'iphone' then messages - telegram else messages end as messages from ryme.messages
            union all select a.day, a.messages from ryme.agent_days a join ryme.phones p on p.id = a.phone where p_place is null or (p.place = 'telegram') = (p_place = 'telegram')) as told group by day) m using (day)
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
        'points', (select coalesce(round(sum(units) / 1296000.0, 2), 0) from ryme.ledger l join here h on h.id = l.wallet)
      ),
      -- Both apps, whichever is on screen.
      'places', (select jsonb_build_object('iphone', count(*) filter (where place = 'iphone'), 'telegram', count(*) filter (where place = 'telegram'),
        'new_iphone', count(*) filter (where place = 'iphone' and day >= first_day), 'new_telegram', count(*) filter (where place = 'telegram' and day >= first_day))
        from (select place, (made_at at time zone 'utc')::date as day from ryme.wallets where id not in (select wallet from ryme.odd_wallets)) as w),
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
        select least(wallets, 5) as wallets, count(*) as phones from (select count(*) as wallets from ryme.wallet_phones w join here h on h.id = w.wallet group by phone) as each group by 1) as p),
      'unproven', (select count(*) from people p where not exists (select from ryme.wallet_phones w where w.wallet = p.id)),
      'odd', (select jsonb_build_object(
          'wallets', count(*), 'crowd', count(*) filter (where crowd), 'drips', count(*) filter (where drips), 'circles', count(*) filter (where circles),
          'points', (select coalesce(round(sum(l.units) / 1296000.0, 2), 0) from ryme.ledger l where l.wallet in (select wallet from odd)),
          'volume', (select coalesce(round(sum(s.dollars), 2), 0) from swaps s where s.wallet in (select wallet from odd)))
        from odd)
    )
  );
end $$;


revoke execute on function public.open_add, public.points_enter, public.numbers, public.look_spend from public;
grant execute on function public.open_add, public.points_enter, public.numbers, public.look_spend to service_role;
