-- SUMAF AI: searchable project context, file relationship index and scoped MCP registry.
create table if not exists sumaf_ai.project_file_chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  file_id uuid not null references sumaf_ai.project_files(id) on delete cascade,
  path text not null,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null,
  content_hash text not null,
  search_vector tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at timestamptz not null default now(),
  unique (file_id, chunk_index)
);
create index if not exists project_file_chunks_search_idx on sumaf_ai.project_file_chunks using gin(search_vector);
create index if not exists project_file_chunks_scope_idx on sumaf_ai.project_file_chunks(workspace_id, project_id, path);
create table if not exists sumaf_ai.project_file_index (
  file_id uuid primary key references sumaf_ai.project_files(id) on delete cascade,
  workspace_id uuid not null,
  project_id uuid not null,
  path text not null,
  language text not null,
  content_hash text not null,
  imports text[] not null default '{}',
  symbols text[] not null default '{}',
  indexed_at timestamptz not null default now()
);
create index if not exists project_file_index_scope_idx on sumaf_ai.project_file_index(workspace_id, project_id, path);
create or replace function sumaf_ai.index_project_file() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_offset integer := 1;
  v_chunk integer := 0;
  v_size integer := 2400;
  v_step integer := 2160;
  v_content text;
  v_imports text[] := '{}';
  v_symbols text[] := '{}';
  v_hash text;
begin
  if tg_op = 'DELETE' then
    delete from sumaf_ai.project_file_chunks where file_id = old.id;
    delete from sumaf_ai.project_file_index where file_id = old.id;
    return old;
  end if;
  v_hash := md5(new.content);
  select coalesce(array_agg(distinct m[1]), '{}') into v_imports
    from regexp_matches(new.content, '(?:from\s*|import\s*)[''"]([^''"]+)[''"]', 'g') as m;
  select coalesce(array_agg(distinct m[1]), '{}') into v_symbols
    from regexp_matches(new.content, '\m(?:export\s+)?(?:default\s+)?(?:function|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)', 'g') as m;
  insert into sumaf_ai.project_file_index(file_id,workspace_id,project_id,path,language,content_hash,imports,symbols,indexed_at)
  values(new.id,new.workspace_id,new.project_id,new.path,new.language,v_hash,v_imports,v_symbols,now())
  on conflict(file_id) do update set workspace_id=excluded.workspace_id,project_id=excluded.project_id,path=excluded.path,
    language=excluded.language,content_hash=excluded.content_hash,imports=excluded.imports,symbols=excluded.symbols,indexed_at=now();
  delete from sumaf_ai.project_file_chunks where file_id = new.id;
  while v_offset <= length(new.content) loop
    v_content := substring(new.content from v_offset for v_size);
    insert into sumaf_ai.project_file_chunks(workspace_id,project_id,file_id,path,chunk_index,content,content_hash)
    values(new.workspace_id,new.project_id,new.id,new.path,v_chunk,v_content,md5(v_content));
    v_offset := v_offset + v_step;
    v_chunk := v_chunk + 1;
  end loop;
  if length(new.content)=0 then
    insert into sumaf_ai.project_file_chunks(workspace_id,project_id,file_id,path,chunk_index,content,content_hash)
    values(new.workspace_id,new.project_id,new.id,new.path,0,'',md5(''));
  end if;
  return new;
end;
$$;
drop trigger if exists project_files_index_after_write on sumaf_ai.project_files;
create trigger project_files_index_after_write
after insert or update of content,path,language,workspace_id,project_id or delete on sumaf_ai.project_files
for each row execute function sumaf_ai.index_project_file();
insert into sumaf_ai.project_file_index(file_id,workspace_id,project_id,path,language,content_hash,imports,symbols,indexed_at)
select pf.id,pf.workspace_id,pf.project_id,pf.path,pf.language,md5(pf.content),
  coalesce((select array_agg(distinct m[1]) from regexp_matches(pf.content, '(?:from\s*|import\s*)[''"]([^''"]+)[''"]', 'g') as m), '{}'),
  coalesce((select array_agg(distinct m[1]) from regexp_matches(pf.content, '\m(?:export\s+)?(?:default\s+)?(?:function|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)', 'g') as m), '{}'),
  now()
from sumaf_ai.project_files pf
on conflict(file_id) do update set content_hash=excluded.content_hash,imports=excluded.imports,symbols=excluded.symbols,indexed_at=now();
insert into sumaf_ai.project_file_chunks(workspace_id,project_id,file_id,path,chunk_index,content,content_hash)
select pf.workspace_id,pf.project_id,pf.id,pf.path,gs.n,
  substring(pf.content from ((gs.n-1)*2160+1) for 2400),
  md5(substring(pf.content from ((gs.n-1)*2160+1) for 2400))
from sumaf_ai.project_files pf
cross join lateral generate_series(1,greatest(1,ceil(greatest(length(pf.content),1)::numeric/2160)::integer)) gs(n)
on conflict(file_id,chunk_index) do update set content=excluded.content,content_hash=excluded.content_hash,path=excluded.path,workspace_id=excluded.workspace_id,project_id=excluded.project_id;

-- Remote MCP servers are restricted to known providers; tool grants are per-server and read/write scoped.
create table if not exists sumaf_ai.mcp_servers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  user_id uuid not null,
  provider text not null check (provider in ('github','supabase','vercel','cloudflare','notion','linear','gitlab','bitbucket')),
  endpoint_url text not null,
  status text not null default 'active' check (status in ('active','disabled','error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(workspace_id,user_id,provider)
);
create table if not exists sumaf_ai.mcp_tool_permissions (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references sumaf_ai.mcp_servers(id) on delete cascade,
  tool_name text not null,
  access_mode text not null check (access_mode in ('read','write')),
  enabled boolean not null default false,
  granted_by uuid,
  created_at timestamptz not null default now(),
  unique(server_id,tool_name)
);
alter table sumaf_ai.project_file_chunks enable row level security;
alter table sumaf_ai.project_file_index enable row level security;
alter table sumaf_ai.mcp_servers enable row level security;
alter table sumaf_ai.mcp_tool_permissions enable row level security;
revoke all on sumaf_ai.project_file_chunks,sumaf_ai.project_file_index,sumaf_ai.mcp_servers,sumaf_ai.mcp_tool_permissions from public,anon,authenticated;
grant all on sumaf_ai.project_file_chunks,sumaf_ai.project_file_index,sumaf_ai.mcp_servers,sumaf_ai.mcp_tool_permissions to service_role;
revoke all on function sumaf_ai.index_project_file() from public,anon,authenticated;
alter table sumaf_ai.tool_invocations drop constraint if exists tool_invocations_tool_name_check;
alter table sumaf_ai.tool_invocations add constraint tool_invocations_tool_name_check check (tool_name = any(array[
  'web_search','map_lookup','queue_task','list_projects','runtime_status','list_integrations','search_project_context',
  'mcp_list_tools','mcp_call_tool'
]::text[]));
