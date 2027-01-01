alter table public.user_settings
    add column if not exists planner_state jsonb not null default '{}'::jsonb;

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conname = 'user_settings_planner_state_object'
          and conrelid = 'public.user_settings'::regclass
    ) then
        alter table public.user_settings
            add constraint user_settings_planner_state_object
            check (jsonb_typeof(planner_state) = 'object');
    end if;
end
$$;
