create extension if not exists pgcrypto with schema extensions;

alter table public.conflict_cases
  add column if not exists last_activity_at timestamptz not null default now();

grant select (last_activity_at) on public.conflict_cases to authenticated;

create table if not exists public.participant_pins (
  case_id uuid not null references public.conflict_cases(id) on delete cascade,
  participant_name text not null,
  pin_hash text not null,
  created_at timestamptz not null default now(),
  primary key (case_id, participant_name)
);

alter table public.participant_pins enable row level security;
revoke all on public.participant_pins from public, anon, authenticated;

-- Allow security-definer RPCs (propose_agreement, announce_pause) to insert system/agreement
-- rows with sender_id = null; direct client inserts remain restricted by RLS to message_type = 'chat'.
create or replace function public.set_chat_message_sender_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_msg_time timestamptz;
begin
  new.message := btrim(new.message);
  if new.message = '' then
    raise exception 'Správa nemôže byť prázdna.';
  end if;

  if new.agreement_id is not null and not exists (
    select 1 from public.case_agreements
    where id = new.agreement_id and case_id = new.case_id
  ) then
    raise exception 'Agreement does not belong to this case';
  end if;

  if new.is_mediator then
    if new.message_type = 'chat' then
      new.message_type := 'mediator';
    end if;
    return new;
  end if;
  if new.sender_id is null
    and new.message_type in ('mediator', 'agreement', 'system') then
    return new;
  end if;

  select participant_name into new.sender_name
  from public.case_members
  where case_id = new.case_id and user_id = auth.uid();

  if new.sender_name is null or new.sender_id is distinct from auth.uid() then
    raise exception 'Case membership is required to send messages';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(auth.uid()::text, 0)
  );
  select message.created_at into last_msg_time
  from public.chat_messages as message
  where message.sender_id = auth.uid() and not message.is_mediator
  order by message.created_at desc
  limit 1;

  if last_msg_time is not null and pg_catalog.clock_timestamp() - last_msg_time < interval '1 second' then
    raise exception 'Posielaš správy príliš rýchlo. Počkaj chvíľu.';
  end if;
  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

-- Update case activity timestamp when chat messages are inserted.
create or replace function public.touch_case_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conflict_cases
  set last_activity_at = now(),
      phase = case when phase = 'intake' and not new.is_mediator then 'exploration' else phase end
  where id = new.case_id;
  return new;
end;
$$;

drop trigger if exists touch_case_activity_after_message on public.chat_messages;
create trigger touch_case_activity_after_message
  after insert on public.chat_messages
  for each row execute procedure public.touch_case_activity();

-- Allow optional personal PIN during case creation and join.
drop function if exists public.create_conflict_case(text, text, text[], text);
create or replace function public.create_conflict_case(
  p_title text,
  p_password text,
  p_participants text[],
  p_creator_name text,
  p_creator_pin text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.conflict_cases%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_password is null or p_password = '' or octet_length(p_password) > 72 then
    raise exception 'Password must be between 1 and 72 bytes';
  end if;
  if p_creator_pin is not null and p_creator_pin <> '' then
    if char_length(p_creator_pin) not between 4 and 12 or octet_length(p_creator_pin) > 72 then
      raise exception 'PIN must be between 4 and 12 characters';
    end if;
  end if;
  if p_participants is null or array_ndims(p_participants) is distinct from 1
    or cardinality(p_participants) not between 2 and 8
    or exists (
      select 1 from unnest(p_participants) as name
      where name is null or name = '' or name <> btrim(name)
    )
    or (select count(distinct name) from unnest(p_participants) as name) <> cardinality(p_participants)
    or p_creator_name is null or not (p_creator_name = any(p_participants)) then
    raise exception 'Participants must have distinct, non-empty names and include the creator';
  end if;

  loop
    insert into public.conflict_cases (title, password_hash, participants)
    values (btrim(p_title), extensions.crypt(p_password, extensions.gen_salt('bf')), p_participants)
    on conflict (case_code) do nothing
    returning * into v_case;
    exit when found;
  end loop;

  insert into public.case_members (case_id, user_id, participant_name)
  values (v_case.id, auth.uid(), p_creator_name);

  if p_creator_pin is not null and p_creator_pin <> '' then
    insert into public.participant_pins (case_id, participant_name, pin_hash)
    values (v_case.id, p_creator_name, extensions.crypt(p_creator_pin, extensions.gen_salt('bf')));
  end if;

  return jsonb_build_object(
    'id', v_case.id, 'case_code', v_case.case_code, 'title', v_case.title,
    'participants', v_case.participants, 'phase', v_case.phase,
    'temperature_score', v_case.temperature_score, 'pace_status', v_case.pace_status
  );
end;
$$;

drop function if exists public.join_conflict_case(text, text, text);
create or replace function public.join_conflict_case(
  p_case_code text,
  p_password text,
  p_participant_name text default null,
  p_participant_pin text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.conflict_cases%rowtype;
  v_pin_hash text;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_password is null or p_password = '' or octet_length(p_password) > 72 then
    raise exception 'Invalid case code or password';
  end if;
  select * into v_case from public.conflict_cases
  where case_code = upper(btrim(p_case_code))
  for update;
  if not found or extensions.crypt(p_password, v_case.password_hash) <> v_case.password_hash then
    raise exception 'Invalid case code or password';
  end if;

  v_result := jsonb_build_object(
    'id', v_case.id, 'case_code', v_case.case_code, 'title', v_case.title,
    'participants', v_case.participants, 'phase', v_case.phase,
    'temperature_score', v_case.temperature_score, 'pace_status', v_case.pace_status
  );
  if p_participant_name is null then
    return v_result || jsonb_build_object(
      'occupied_names', coalesce(
        (select jsonb_agg(participant_name order by participant_name)
         from public.case_members where case_id = v_case.id), '[]'::jsonb
      ),
      'protected_names', coalesce(
        (select jsonb_agg(participant_name order by participant_name)
         from public.participant_pins where case_id = v_case.id), '[]'::jsonb
      )
    );
  end if;
  if not (p_participant_name = any(v_case.participants)) then
    raise exception 'Participant name is not listed in this case';
  end if;

  select pin_hash into v_pin_hash
  from public.participant_pins
  where case_id = v_case.id and participant_name = p_participant_name;

  if found then
    if p_participant_pin is null or p_participant_pin = ''
      or octet_length(p_participant_pin) > 72
      or extensions.crypt(p_participant_pin, v_pin_hash) <> v_pin_hash then
      raise exception 'Invalid personal PIN';
    end if;
  elsif p_participant_pin is not null and p_participant_pin <> '' then
    if char_length(p_participant_pin) not between 4 and 12 or octet_length(p_participant_pin) > 72 then
      raise exception 'PIN must be between 4 and 12 characters';
    end if;
    insert into public.participant_pins (case_id, participant_name, pin_hash)
    values (v_case.id, p_participant_name, extensions.crypt(p_participant_pin, extensions.gen_salt('bf')));
  end if;

  delete from public.case_members
  where case_id = v_case.id and user_id = auth.uid()
    and participant_name <> p_participant_name;

  insert into public.case_members (case_id, user_id, participant_name)
  values (v_case.id, auth.uid(), p_participant_name)
  on conflict (case_id, participant_name)
  do update set user_id = excluded.user_id, joined_at = now();

  update public.conflict_cases set last_activity_at = now() where id = v_case.id;

  return v_result;
end;
$$;

-- Allow any member to propose a custom agreement directly into the conversation.
create or replace function public.propose_agreement(
  p_case_id uuid,
  p_proposal_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_trimmed text;
  v_agreement public.case_agreements%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  v_trimmed := btrim(coalesce(p_proposal_text, ''));
  if char_length(v_trimmed) not between 5 and 4000 then
    raise exception 'Agreement proposal must be between 5 and 4000 characters';
  end if;
  select participant_name into v_name
  from public.case_members
  where case_id = p_case_id and user_id = auth.uid();
  if not found then
    raise exception 'Case membership is required';
  end if;

  insert into public.case_agreements (case_id, proposal_text, accepted_by)
  values (p_case_id, v_trimmed, array[v_name])
  returning * into v_agreement;

  insert into public.chat_messages (
    case_id, sender_id, sender_name, message, is_mediator,
    message_type, agreement_id
  ) values (
    p_case_id, null, v_name,
    v_name || ' navrhuje dohodu na spoločné posúdenie.',
    false, 'agreement', v_agreement.id
  );

  update public.conflict_cases
  set phase = case when phase <> 'resolved' then 'compromise' else phase end,
      last_activity_at = now()
  where id = p_case_id;

  return jsonb_build_object(
    'id', v_agreement.id, 'case_id', v_agreement.case_id,
    'proposal_text', v_agreement.proposal_text,
    'accepted_by', v_agreement.accepted_by, 'status', v_agreement.status,
    'created_at', v_agreement.created_at
  );
end;
$$;

-- Allow members to post a calm system notice (e.g. announcing a brief pause).
create or replace function public.announce_pause(
  p_case_id uuid,
  p_minutes int
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_mins int := greatest(1, least(coalesce(p_minutes, 1), 15));
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  select participant_name into v_name
  from public.case_members
  where case_id = p_case_id and user_id = auth.uid();
  if not found then
    raise exception 'Case membership is required';
  end if;

  insert into public.chat_messages (
    case_id, sender_id, sender_name, message, is_mediator, message_type
  ) values (
    p_case_id, null, 'Systém',
    v_name || ' si dáva krátku prestávku (' || v_mins || ' min), aby si utriedil(a) myšlienky.',
    false, 'system'
  );
end;
$$;

-- Allow any current case member to permanently delete the case.
create or replace function public.delete_conflict_case(p_case_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_case_member(p_case_id) then
    raise exception 'Case membership is required';
  end if;
  delete from public.conflict_cases where id = p_case_id;
  return found;
end;
$$;

-- Automatically advance case phase and persist needs when publishing mediator results.
create or replace function public.publish_mediator_result(
  p_case_id uuid, p_user_id uuid, p_request_id uuid, p_result jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agreement_id uuid;
  v_summary text := p_result ->> 'summary';
  v_proposal text := p_result ->> 'agreement_proposal';
  v_needs jsonb;
begin
  perform 1 from public.mediator_case_limits
  where case_id = p_case_id and request_id = p_request_id for update;
  if not found then
    raise exception 'Mediator request is no longer current';
  end if;
  perform 1 from public.case_members
  where case_id = p_case_id and user_id = p_user_id for key share;
  if not found then
    raise exception 'Case membership is required';
  end if;
  if v_summary is null or char_length(btrim(v_summary)) not between 1 and 2000
    or jsonb_typeof(p_result -> 'updated_memory') is distinct from 'object'
    or coalesce(p_result ->> 'pace_status', '') not in ('calm', 'active', 'slow_down')
    or jsonb_typeof(p_result -> 'safety_alert') is distinct from 'boolean'
    or ((p_result ->> 'safety_alert')::boolean and
      (p_result ->> 'pace_status' <> 'slow_down' or v_proposal is not null))
    or (v_proposal is not null and char_length(btrim(v_proposal)) not between 1 and 4000) then
    raise exception 'Invalid mediator result';
  end if;

  select coalesce(jsonb_object_agg(item->>'name', item->>'underlying_need'), '{}'::jsonb)
  into v_needs
  from jsonb_array_elements(coalesce(p_result -> 'participant_perspectives', '[]'::jsonb)) as item
  where jsonb_typeof(item) = 'object'
    and nullif(item->>'name', '') is not null
    and nullif(item->>'underlying_need', '') is not null;

  update public.conflict_cases
  set pace_status = p_result ->> 'pace_status',
      last_activity_at = now(),
      phase = case
        when phase = 'resolved' then 'resolved'
        when v_proposal is not null then 'compromise'
        when jsonb_typeof(v_needs) = 'object' and v_needs <> '{}'::jsonb then 'needs'
        when phase = 'intake' then 'exploration'
        else phase
      end,
      case_memory = case_memory
        || (p_result -> 'updated_memory')
        || jsonb_build_object('needs', coalesce(case_memory -> 'needs', '{}'::jsonb) || v_needs)
  where id = p_case_id;
  if not found then
    raise exception 'Case not found';
  end if;

  if v_proposal is not null then
    insert into public.case_agreements (case_id, proposal_text)
    values (p_case_id, v_proposal)
    returning id into v_agreement_id;
  end if;
  insert into public.chat_messages (
    case_id, sender_id, sender_name, message, is_mediator,
    message_type, agreement_id, structured_data
  ) values (
    p_case_id, null, 'Mediátor', v_summary, true,
    case when v_agreement_id is null then 'mediator' else 'agreement' end,
    v_agreement_id, p_result
  );
  update public.mediator_case_limits
  set request_id = gen_random_uuid()
  where case_id = p_case_id;

  return v_agreement_id;
end;
$$;

-- 30-day inactivity retention cleanup (callable by scheduled job / pg_cron).
create or replace function public.cleanup_inactive_cases()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted int;
begin
  delete from public.conflict_cases
  where last_activity_at < now() - interval '30 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.create_conflict_case(text, text, text[], text, text) from public, anon;
revoke all on function public.join_conflict_case(text, text, text, text) from public, anon;
revoke all on function public.propose_agreement(uuid, text) from public, anon;
revoke all on function public.announce_pause(uuid, int) from public, anon;
revoke all on function public.delete_conflict_case(uuid) from public, anon;
revoke all on function public.cleanup_inactive_cases() from public, anon, authenticated;

grant execute on function public.create_conflict_case(text, text, text[], text, text) to authenticated;
grant execute on function public.join_conflict_case(text, text, text, text) to authenticated;
grant execute on function public.propose_agreement(uuid, text) to authenticated;
grant execute on function public.announce_pause(uuid, int) to authenticated;
grant execute on function public.delete_conflict_case(uuid) to authenticated;
grant execute on function public.cleanup_inactive_cases() to service_role;
