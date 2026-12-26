-- What the agent's relay counts beside the calls themselves. A proof of the model's machine is half a megabyte, so a phone gets only so many a day.
alter table ryme.agent_days add column proofs integer not null default 0;

create function public.agent_proof(p_phone text, p_most integer) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_most < 1 then return false; end if;
  insert into ryme.agent_days as today (phone, day, proofs) values (p_phone, (now() at time zone 'utc')::date, 1)
  on conflict (phone, day) do update set proofs = today.proofs + 1 where today.proofs < p_most;
  return found;
end $$;

-- Whether the server still has calls left today, over all phones. A phone can be wiped and come back as a new one as often as its owner likes, so a limit
-- for each phone alone doesn't bound what a day can cost.
create function public.agent_open(p_most integer) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(sum(calls), 0) < p_most from ryme.agent_days where day = (now() at time zone 'utc')::date
$$;

revoke execute on function public.agent_proof, public.agent_open from public;
grant execute on function public.agent_proof, public.agent_open to service_role;
