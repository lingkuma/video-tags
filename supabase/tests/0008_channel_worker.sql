begin;
insert into video_tags_private.worker_tickets(ticket)
values ('ff44cec5-eec7-4a1b-b489-a120b862a794');
set local role authenticated;
do $$
begin
  begin
    perform public.take_channel_ticket('ff44cec5-eec7-4a1b-b489-a120b862a794');
    raise exception 'Ordinary user claimed a worker ticket';
  exception when insufficient_privilege then null;
  end;
end $$;
set local role service_role;
do $$
begin
  if public.take_channel_ticket(gen_random_uuid()) is not null
    or public.take_channel_ticket('ff44cec5-eec7-4a1b-b489-a120b862a794') is distinct from '"idle"'::jsonb
    or public.take_channel_ticket('ff44cec5-eec7-4a1b-b489-a120b862a794') is not null
  then raise exception 'Invalid, missing or reused ticket accepted'; end if;
end $$;
reset role;
select '1..1';
select 'ok 1 - worker authentication is single use';
rollback;
