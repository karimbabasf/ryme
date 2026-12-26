-- A phone whose owner took it apart proves itself like any other and can make wallets on a computer beside it, so a phone gets a limit too: five new
-- wallets in 24 hours. Only new ones are turned away, and only here: the wallet on the phone needs nothing from this server.
create or replace function public.points_enter(p_wallet text, p_key text, p_linked boolean, p_phone text, p_code text, p_until timestamptz, p_addresses jsonb, p_looks boolean)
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
