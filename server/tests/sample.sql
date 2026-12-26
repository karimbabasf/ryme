-- A made-up Ryme of 110 days, to look at the numbers page with. The same every time. Only ever for a database on somebody's Mac.
select setseed(0.42);

insert into ryme.wallets (id, key, made_at)
select md5('w' || i) || md5('w2' || i), md5('k' || i) || md5('k2' || i), now() - (110 * power(random(), 0.62)) * interval '1 day' * 0.995
from generate_series(1, 1240) i;

insert into ryme.phones (id, public_key, place) select lpad(i::text, 43, 'P') || '=', repeat('04', 65), 'production' from generate_series(1, 1240) i;

-- A third of them began in Telegram, in the last seven weeks.
update ryme.wallets set place = 'telegram' where made_at > now() - interval '49 days' and random() < 0.5;

create temp table person as
select id, made_at, row_number() over (order by made_at) as place, random() as loyal, random() as rich, random() < 0.62 as is_funded, random() as swaps
from ryme.wallets;

-- One phone each for most, a few with two or three, and one drawer full of phones with six to nine.
insert into ryme.wallet_phones (wallet, phone)
select id, lpad((case when place % 29 = 0 then greatest(1, place - 1) when place between 1101 and 1128 then 1100 + place % 4 when place > 1120 then place - 1100 else place end)::text, 43, 'P') || '='
from person where place % 17 <> 0;

-- The days somebody had Ryme open. The database keeps only how many there were, with the phones of those who never said yes to points.
create temp table days as
select distinct p.id as wallet, (p.made_at at time zone 'utc')::date + d as day from person p, generate_series(0, 110) d
where (p.made_at at time zone 'utc')::date + d <= ryme.today() and (d = 0 or random() < (0.10 + 0.55 * p.loyal) * exp(-d / (6 + 70 * p.loyal * p.loyal)));

insert into ryme.opens (day, phones, telegram) select day, round(count(*) * 1.3), count(*) filter (where place = 'telegram') from days join ryme.wallets on id = wallet group by day;
insert into ryme.checks (wallet, day) select wallet, day from days where random() < 0.12;

insert into ryme.moves (address, wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts)
select 'sample-deposit-' || place, id, 'deposit', 'success', at, at + interval '3 minutes', coin, coin, dollars, dollars, 0, true
from (select place, id, least(now() - interval '1 hour', made_at + random() * interval '30 hours') as at, (array['USDC', 'USDC', 'NEAR', 'ETH', 'SOL', 'BTC'])[1 + floor(random() * 6)::int] as coin, round((8 + 900 * power(rich, 4))::numeric, 2) as dollars
  from person where is_funded) as came;

insert into ryme.moves (address, wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts, flag, reason)
select 'sample-swap-' || row_number() over (), wallet, kind, state, at, at + interval '20 seconds', from_coin, case when to_coin = from_coin then 'ETH' else to_coin end, dollars, case when state = 'success' then round(dollars * 0.9952, 6) end,
  case when at > now() - interval '74 days' and kind = 'swap' and state = 'success' then 25 else 0 end, state = 'success', case when at <= now() - interval '74 days' and kind = 'swap' then 'before_fee' end, reason
from (
  select d.wallet, d.day + (random() * interval '20 hours') as at, case when random() < 0.16 then 'send' else 'swap' end as kind,
    case when chance < 0.955 then 'success' when chance < 0.99 then 'refunded' else 'failed' end as state,
    case when chance < 0.955 then null when chance < 0.974 then 'QUOTE_EXPIRED' when chance < 0.986 then 'NO_LIQUIDITY' when chance < 0.99 then 'PARTIAL_DEPOSIT' else 'OTHER' end as reason,
    (array['USDC', 'USDC', 'USDC', 'NEAR', 'ETH', 'SOL', 'USDT'])[1 + floor(random() * 7)::int] as from_coin, (array['BTC', 'ETH', 'ETH', 'SOL', 'ZEC', 'NEAR', 'USDT', 'DOGE'])[1 + floor(random() * 8)::int] as to_coin,
    round((4 + 480 * power(p.rich, 3) * (0.3 + random()))::numeric, 2) as dollars
  from (select days.*, random() as chance from days) d join person p on p.id = d.wallet where p.is_funded and p.swaps < 0.72 and random() < 0.34
) as made where at < now();

insert into ryme.ledger (wallet, kind, ref, units, at)
select d.wallet, 'drip', 'sample' || d.day, 432000, d.day + interval '12 hours' from days d where random() < 0.55 and d.day < ryme.today();
insert into ryme.ledger (wallet, kind, ref, units, at) select wallet, 'swap', address || '|', ryme.for_dollars(dollars), ended_at from ryme.moves where kind = 'swap' and counts and ryme.for_dollars(dollars) > 0;

-- Two who go round in circles.
insert into ryme.moves (address, wallet, kind, state, quoted_at, ended_at, from_coin, to_coin, dollars_in, dollars_out, share, counts)
select 'circle' || place || '-' || step, id, 'swap', 'success', now() - interval '9 days' + step * interval '4 minutes', now() - interval '9 days' + step * interval '4 minutes', case when step % 2 = 0 then 'USDC' else 'USDT' end,
  case when step % 2 = 0 then 'USDT' else 'USDC' end, 50, 49.7, 25, true from person, generate_series(1, 14) step where place in (300, 301);

insert into ryme.agent_days (phone, day, calls, messages)
select phone, day, messages * 2 + 1, messages from (
  select w.phone, d.day, sum(1 + floor(random() * 11))::int as messages from days d join ryme.wallet_phones w on w.wallet = d.wallet where d.day > ryme.today() - 24 and random() < 0.36 group by 1, 2) as asked;
select ryme.forget_yesterday();
