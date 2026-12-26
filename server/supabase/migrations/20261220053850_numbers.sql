-- The private page: what the owner sees. Everything is counted from the rows at the moment it is asked, so no total can drift away from them.

-- Wallets that look farmed, and why. Nobody is punished for it. They are counted apart, so that the numbers about people are about people.
create view ryme.odd_wallets with (security_invoker = true) as
with
  crowds as (
    select distinct w.wallet from ryme.wallet_phones w
    join (select phone from ryme.wallet_phones group by phone having count(*) >= 5) as many using (phone)
  ),
  -- Three days of claims, and never a cent in it.
  drips as (
    select l.wallet from ryme.ledger l
    where not exists (select from ryme.moves m where m.wallet = l.wallet and m.state = 'success')
      and not exists (select from ryme.balances b where b.wallet = l.wallet and b.dollars >= 1)
    group by l.wallet having count(distinct (l.at at time zone 'utc')::date) >= 3
  ),
  -- Into a coin and straight back out of it, three times within an hour each.
  circles as (
    select wallet from (
      select wallet, from_coin = lag(to_coin) over swaps and to_coin = lag(from_coin) over swaps and quoted_at - lag(quoted_at) over swaps < interval '1 hour' as is_back
      from ryme.moves where kind = 'swap' and state = 'success'
      window swaps as (partition by wallet order by quoted_at)
    ) as steps where is_back group by wallet having count(*) >= 3
  )
select w.id as wallet, c.wallet is not null as crowd, d.wallet is not null as drips, b.wallet is not null as circles
from ryme.wallets w left join crowds c on c.wallet = w.id left join drips d on d.wallet = w.id left join circles b on b.wallet = w.id
where c.wallet is not null or d.wallet is not null or b.wallet is not null;

grant select on ryme.odd_wallets to service_role;

-- `p_days` is the range on screen. The days before it come along, as many again, so the page can say "compared to what".
create function public.numbers(p_days integer) returns jsonb language plpgsql stable set search_path = '' as $$
declare today date := ryme.today(); first_day date := ryme.today() - least(greatest(p_days, 1), 365) + 1; before date := ryme.today() - 2 * least(greatest(p_days, 1), 365) + 1;
begin
  return (
    with
      odd as materialized (select * from ryme.odd_wallets),
      people as materialized (select w.id, (w.made_at at time zone 'utc')::date as day from ryme.wallets w where w.id not in (select wallet from odd)),
      opened as materialized (select d.wallet, d.day from ryme.days d join people p on p.id = d.wallet),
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
      -- How many wallets were open in the last 7 and 30 days, for every day. Each opening counts from its day until its time is over or the wallet
      -- opens again, so a wallet is in once. Counting each day by itself would read everything again for every day.
      openings as (select day, lead(day) over (partition by wallet order by day) as next from opened where day > before - 30),
      steps as (
        select day, 1 as week, 1 as month from openings
        union all select least(day + 7, next), -1, 0 from openings
        union all select least(day + 30, next), 0, -1 from openings
        union all select day, 0, 0 from calendar
      ),
      windows as (select day, sum(sum(week)) over (order by day) as week, sum(sum(month)) over (order by day) as month from steps group by day),
      series as (
        select c.day, coalesce(a.created, 0) as created, coalesce(b.funded, 0) as funded, coalesce(f.first_swaps, 0) as first_swaps, coalesce(o.active, 0) as active, w.week, w.month,
          coalesce(s.swaps, 0) as swaps, coalesce(s.volume, 0) as volume, coalesce(s.fees, 0) as fees, coalesce(x.failed, 0) as failed, coalesce(y.finished, 0) as finished, coalesce(m.messages, 0) as messages
        from calendar c join windows w using (day)
          left join (select day, count(*) as created from people group by day) a using (day)
          left join (select day, count(*) as funded from funded group by day) b using (day)
          left join (select day, count(*) as first_swaps from first_swaps group by day) f using (day)
          left join (select day, count(*) as active from opened group by day) o using (day)
          left join (select day, count(*) as swaps, round(sum(dollars), 2) as volume, round(sum(fee), 4) as fees from swaps group by day) s using (day)
          left join (select day, count(*) as failed from failed group by day) x using (day)
          left join (select day, count(*) as finished from finished group by day) y using (day)
          left join (select day, sum(messages) as messages from ryme.agent_days group by day) m using (day)
      ),
      weeks as (select id, date_trunc('week', day::timestamp)::date as week from people where day > today - 7 * 12),
      came_back as (
        select w.week, (date_trunc('week', o.day::timestamp)::date - w.week) / 7 as after, count(distinct w.id) as wallets from weeks w join opened o on o.wallet = w.id group by 1, 2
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
          'opened', (select coalesce(jsonb_object_agg(after, wallets), '{}') from came_back b where b.week = c.week),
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

revoke execute on function public.numbers from public;
grant execute on function public.numbers to service_role;

-- Every hour the server looks at who still holds $25 today (supabase/functions/daily). The address and the key come from the Vault, where the
-- owner puts them once. Until then there is nothing to call and this does nothing.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('holders', '7 * * * *', $job$
  select net.http_post(url := place.secret || '/functions/v1/daily', headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', key.secret), body := '{}', timeout_milliseconds := 140000)
  from (select decrypted_secret as secret from vault.decrypted_secrets where name = 'project_url') as place, (select decrypted_secret as secret from vault.decrypted_secrets where name = 'secret_key') as key
$job$);
