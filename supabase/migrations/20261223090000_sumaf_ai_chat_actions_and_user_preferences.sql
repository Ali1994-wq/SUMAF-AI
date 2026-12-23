-- SUMAF AI chat management and persisted user preferences.
alter table sumaf_ai.conversations
  add column if not exists is_pinned boolean not null default false,
  add column if not exists is_locked boolean not null default false,
  add column if not exists project_id uuid null references sumaf_ai.projects(id) on delete set null,
  add column if not exists locked_at timestamptz null;

create index if not exists conversations_user_pinned_updated_idx
  on sumaf_ai.conversations (user_id, is_pinned desc, updated_at desc);

create table if not exists sumaf_ai.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint user_preferences_object check (jsonb_typeof(preferences) = 'object')
);

alter table sumaf_ai.user_preferences enable row level security;

drop policy if exists "sumaf user preferences owner access" on sumaf_ai.user_preferences;
create policy "sumaf user preferences owner access"
  on sumaf_ai.user_preferences
  for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from sumaf_ai.memberships m
      where m.user_id = (select auth.uid()) and m.status = 'active'
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from sumaf_ai.memberships m
      where m.user_id = (select auth.uid()) and m.status = 'active'
    )
  );

grant select, insert, update, delete on sumaf_ai.user_preferences to authenticated;
