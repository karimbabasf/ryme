-- A phone that was tampered with can come back as a new one as often as it likes, and limits for each phone say nothing to it. So a day has an end for
-- everybody together, for each of the three things a phone asks the agent's relay for, and the phones that came today share a quarter of it: whoever makes
-- them up by the hundred leaves the rest of the day to the others. No time is kept for it. Today's rows go when the day is over, as before.
alter table ryme.agent_days add column receipts integer not null default 0, add column is_new boolean not null default false;

-- The code of a registration is used up by itself, before Apple is asked about the phone. Otherwise one good attestation played back would ask Apple again
-- and again.
create function public.code_use(p_code text, p_until timestamptz) returns void language sql set search_path = '' as $$ select ryme.use_code(p_code, p_until) $$;

drop function public.phone_add(text, text, text, text, timestamptz);
create function public.phone_add(p_id text, p_public_key text, p_place text) returns void
language plpgsql set search_path = '' as $$
begin
  -- The name is a hash of the key, so the same name is the same key, and the second time it isn't new.
  insert into ryme.phones (id, public_key, place) values (p_id, p_public_key, p_place) on conflict (id) do nothing;
  if found then insert into ryme.agent_days (phone, day, is_new) values (p_id, ryme.today(), true); end if;
end $$;

-- Whether there is something left today, for everybody and for this phone's kind. `p_kind` is calls, proofs or receipts.
drop function public.agent_open(integer);
create function public.agent_open(p_phone text, p_kind text, p_most integer) returns boolean
language sql stable set search_path = '' as $$
  with today as (
    select phone, is_new, case p_kind when 'calls' then calls when 'proofs' then proofs when 'receipts' then receipts end as used from ryme.agent_days where day = ryme.today()
  )
  select coalesce(sum(used), 0) < p_most
    and (coalesce(sum(used) filter (where is_new), 0) < p_most / 4 or not exists (select from today where phone = p_phone and is_new)) from today
$$;

-- Counts a proof or a receipt, and says no once the phone has had its share of the day.
drop function public.agent_proof(text, integer);
create function public.agent_fetch(p_phone text, p_kind text, p_most integer) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_most < 1 then return false; end if;
  insert into ryme.agent_days as today (phone, day, proofs, receipts) values (p_phone, ryme.today(), (p_kind = 'proofs')::integer, (p_kind = 'receipts')::integer)
  on conflict (phone, day) do update set proofs = today.proofs + excluded.proofs, receipts = today.receipts + excluded.receipts
    where case p_kind when 'proofs' then today.proofs else today.receipts end < p_most;
  return found;
end $$;

revoke execute on function public.agent_open, public.agent_fetch, public.phone_add, public.code_use from public;
grant execute on function public.agent_open, public.agent_fetch, public.phone_add, public.code_use to service_role;
