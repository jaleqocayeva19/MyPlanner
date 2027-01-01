create extension if not exists pgcrypto;

create table if not exists public.user_settings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    monthly_budget_azn numeric(10, 2) not null default 10.00 check (monthly_budget_azn >= 0),
    morning_brief_time time not null default '05:30',
    evening_brief_time time not null default '20:30',
    telegram_chat_id text,
    telegram_briefings_enabled boolean not null default false,
    streak_days integer not null default 0 check (streak_days >= 0),
    planner_state jsonb not null default '{}'::jsonb check (jsonb_typeof(planner_state) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.pillars (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null check (length(trim(name)) > 0),
    description text not null default '',
    weight numeric(6, 2) not null default 0 check (weight between 0 and 100),
    color text not null default '#64748b',
    icon text not null default 'Target',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, user_id)
);

create table if not exists public.tasks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null check (length(trim(title)) > 0),
    description text not null default '',
    pillar_id uuid,
    quarter smallint check (quarter is null or quarter between 1 and 4),
    month smallint check (month is null or month between 1 and 12),
    week smallint check (week is null or week between 1 and 52),
    due_date date,
    weight numeric(8, 2) not null default 0 check (weight >= 0),
    status text not null default 'todo' check (status in ('todo', 'in_progress', 'done')),
    progress smallint not null default 0 check (progress between 0 and 100),
    period_weights jsonb not null default '{}'::jsonb check (jsonb_typeof(period_weights) = 'object'),
    metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (pillar_id, user_id)
        references public.pillars(id, user_id)
        on delete restrict
);

alter table public.pillars
    add column if not exists description text not null default '';
alter table public.user_settings
    add column if not exists telegram_briefings_enabled boolean not null default false;
alter table public.user_settings
    add column if not exists streak_days integer not null default 0;
alter table public.user_settings
    add column if not exists planner_state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(planner_state) = 'object');
alter table public.tasks
    add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.tasks
    add column if not exists due_date date;

create table if not exists public.conversations (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    title text not null default 'Yeni söhbət',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, user_id)
);

create table if not exists public.messages (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    conversation_id uuid not null,
    role text not null check (role in ('user', 'assistant', 'system', 'tool')),
    content text not null,
    metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz not null default now(),
    foreign key (conversation_id, user_id)
        references public.conversations(id, user_id)
        on delete cascade
);

create table if not exists public.memories (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    category text not null check (category in ('goals', 'projects', 'decisions', 'ideas', 'preferences')),
    content text not null check (length(trim(content)) > 0),
    source text not null default 'user',
    status text not null default 'active' check (status in ('active', 'archived')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.token_usage (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    model_name text not null,
    input_tokens integer not null default 0 check (input_tokens >= 0),
    output_tokens integer not null default 0 check (output_tokens >= 0),
    cost_azn numeric(12, 8) not null default 0 check (cost_azn >= 0),
    created_at timestamptz not null default now()
);

create table if not exists public.agent_actions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    action_type text not null,
    payload jsonb not null check (jsonb_typeof(payload) = 'object'),
    approval_status text not null default 'pending'
        check (approval_status in ('auto', 'pending', 'approved', 'rejected')),
    result jsonb,
    created_at timestamptz not null default now(),
    resolved_at timestamptz
);

create index if not exists tasks_user_period_idx
    on public.tasks (user_id, quarter, month, week);
create index if not exists conversations_user_updated_idx
    on public.conversations (user_id, updated_at desc);
create index if not exists messages_user_conversation_created_idx
    on public.messages (user_id, conversation_id, created_at);
create index if not exists memories_user_status_created_idx
    on public.memories (user_id, status, created_at desc);
create index if not exists token_usage_user_created_idx
    on public.token_usage (user_id, created_at desc);
create index if not exists agent_actions_user_status_created_idx
    on public.agent_actions (user_id, approval_status, created_at desc);

alter table public.user_settings enable row level security;
alter table public.pillars enable row level security;
alter table public.tasks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.memories enable row level security;
alter table public.token_usage enable row level security;
alter table public.agent_actions enable row level security;

drop policy if exists user_settings_owner_all on public.user_settings;
create policy user_settings_owner_all on public.user_settings
    for all to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists pillars_owner_all on public.pillars;
create policy pillars_owner_all on public.pillars
    for all to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists tasks_owner_all on public.tasks;
create policy tasks_owner_all on public.tasks
    for all to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists conversations_owner_all on public.conversations;
create policy conversations_owner_all on public.conversations
    for all to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists messages_owner_all on public.messages;
drop policy if exists messages_owner_select on public.messages;
create policy messages_owner_select on public.messages
    for select to authenticated
    using (auth.uid() = user_id);
drop policy if exists messages_owner_insert on public.messages;
create policy messages_owner_insert on public.messages
    for insert to authenticated
    with check (auth.uid() = user_id);

drop policy if exists memories_owner_all on public.memories;
create policy memories_owner_all on public.memories
    for all to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists token_usage_owner_all on public.token_usage;
drop policy if exists token_usage_owner_select on public.token_usage;
create policy token_usage_owner_select on public.token_usage
    for select to authenticated
    using (auth.uid() = user_id);

drop policy if exists agent_actions_owner_all on public.agent_actions;
drop policy if exists agent_actions_owner_select on public.agent_actions;
create policy agent_actions_owner_select on public.agent_actions
    for select to authenticated
    using (auth.uid() = user_id);

create or replace function public.resolve_agent_action(
    p_action_id uuid,
    p_user_id uuid,
    p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
    action_row public.agent_actions%rowtype;
    action_result jsonb;
    action_payload jsonb;
    new_task public.tasks%rowtype;
    new_memory public.memories%rowtype;
begin
    if coalesce(auth.role(), '') <> 'service_role' and auth.uid() is distinct from p_user_id then
        raise exception 'Not authorized' using errcode = '42501';
    end if;

    if p_decision is null or p_decision not in ('approved', 'rejected') then
        return jsonb_build_object('error', 'invalid_decision');
    end if;

    select * into action_row
    from public.agent_actions
    where id = p_action_id and user_id = p_user_id
    for update;

    if not found then
        return jsonb_build_object('error', 'not_found');
    end if;
    if action_row.approval_status <> 'pending' then
        return jsonb_build_object('error', 'not_pending');
    end if;

    action_payload := action_row.payload;

    if p_decision = 'approved' then
        case action_row.action_type
            when 'create_task' then
                insert into public.tasks (
                    user_id, title, description, pillar_id, quarter, month, week,
                    weight, status, progress, period_weights, metadata
                )
                values (
                    p_user_id,
                    action_payload->>'title',
                    coalesce(action_payload->>'description', ''),
                    nullif(action_payload->>'pillar_id', '')::uuid,
                    nullif(action_payload->>'quarter', '')::smallint,
                    nullif(action_payload->>'month', '')::smallint,
                    nullif(action_payload->>'week', '')::smallint,
                    coalesce((action_payload->>'weight')::numeric, 0),
                    coalesce(action_payload->>'status', 'todo'),
                    coalesce((action_payload->>'progress')::smallint, 0),
                    coalesce(action_payload->'period_weights', '{}'::jsonb),
                    jsonb_build_object('kind', 'daily_task')
                )
                returning * into new_task;
                action_result := to_jsonb(new_task);
            when 'update_task' then
                update public.tasks
                set title = coalesce(action_payload->>'title', title),
                    description = coalesce(action_payload->>'description', description),
                    pillar_id = case when action_payload ? 'pillar_id'
                        then nullif(action_payload->>'pillar_id', '')::uuid else pillar_id end,
                    quarter = case when action_payload ? 'quarter'
                        then nullif(action_payload->>'quarter', '')::smallint else quarter end,
                    month = case when action_payload ? 'month'
                        then nullif(action_payload->>'month', '')::smallint else month end,
                    week = case when action_payload ? 'week'
                        then nullif(action_payload->>'week', '')::smallint else week end,
                    weight = case when action_payload ? 'weight'
                        then (action_payload->>'weight')::numeric else weight end,
                    status = coalesce(action_payload->>'status', status),
                    progress = case when action_payload ? 'progress'
                        then (action_payload->>'progress')::smallint else progress end,
                    period_weights = case when action_payload ? 'period_weights'
                        then action_payload->'period_weights' else period_weights end,
                    updated_at = now()
                where id = (action_payload->>'task_id')::uuid and user_id = p_user_id
                returning to_jsonb(tasks) into action_result;
                if not found then
                    return jsonb_build_object('error', 'task_not_found');
                end if;
            when 'propose_memory' then
                insert into public.memories (user_id, category, content, source)
                values (
                    p_user_id,
                    action_payload->>'category',
                    action_payload->>'content',
                    'assistant'
                )
                returning * into new_memory;
                action_result := to_jsonb(new_memory);
            when 'gmail_reply_draft' then
                action_result := jsonb_build_object(
                    'draftApproved', true,
                    'sent', false,
                    'notice', 'Qaralama təsdiqləndi, lakin Gmail yalnız oxuma rejimindədir və məktub göndərilmədi.'
                );
            else
                return jsonb_build_object('error', 'unsupported_action');
        end case;
    end if;

    update public.agent_actions
    set approval_status = p_decision,
        result = action_result,
        resolved_at = now()
    where id = p_action_id and user_id = p_user_id;

    return jsonb_build_object(
        'actionId', p_action_id,
        'approvalStatus', p_decision,
        'result', action_result
    );
end;
$$;

revoke all on function public.resolve_agent_action(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.resolve_agent_action(uuid, uuid, text) to service_role;
