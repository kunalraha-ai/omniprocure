create table if not exists tracked_parts (
    id integer primary key autoincrement,
    workspace_id text not null,
    mpn text not null,
    part_name text not null,
    quantity integer not null default 1 check (quantity > 0),
    created_at text not null,
    unique (workspace_id, mpn)
);

create table if not exists alerts (
    id integer primary key autoincrement,
    workspace_id text not null,
    mpn text not null,
    urgency text not null check (urgency in ('low', 'medium', 'high')),
    summary text not null,
    recommendation text,
    flagged_by text,
    is_read integer not null default 0 check (is_read in (0, 1)),
    created_at text not null
);

create table if not exists chat_sessions (
    id integer primary key autoincrement,
    workspace_id text not null,
    session_id text not null,
    role text not null check (role in ('user', 'assistant')),
    content text not null,
    created_at text not null
);

create table if not exists bom_uploads (
    id integer primary key autoincrement,
    workspace_id text not null,
    upload_key text not null,
    filename text not null,
    line_items text not null,
    item_count integer not null,
    created_at text not null,
    unique (workspace_id, upload_key)
);

create table if not exists api_call_log (
    id integer primary key autoincrement,
    workspace_id text not null,
    mpn text not null,
    source text not null,
    created_at text not null
);

create table if not exists audit_trail (
    id integer primary key autoincrement,
    workspace_id text not null,
    action text not null,
    mpn text,
    details text,
    created_at text not null
);

create index if not exists parts_workspace_date on tracked_parts (workspace_id, created_at, id);
create index if not exists alerts_workspace_date on alerts (workspace_id, created_at, id);
create index if not exists chat_workspace_date on chat_sessions (workspace_id, created_at, id);
create index if not exists chat_workspace_session on chat_sessions (workspace_id, session_id, created_at, id);
create index if not exists calls_workspace_date on api_call_log (workspace_id, created_at);
create index if not exists audit_workspace_date on audit_trail (workspace_id, created_at, id);
