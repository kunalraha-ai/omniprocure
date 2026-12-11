import asyncio
import hashlib
import json
import logging
import re
import secrets
import sqlite3
from contextlib import asynccontextmanager, closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from psycopg import Error as PostgresError
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import Settings, settings

WORKSPACE_COOKIE = "op-workspace"
TOKEN_FORMAT = re.compile(r"[A-Za-z0-9_-]{43}")
logger = logging.getLogger(__name__)


def initialize_database(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with closing(sqlite3.connect(path)) as connection:
        connection.execute("pragma journal_mode = wal")
        connection.executescript(Path(__file__).with_name("workspace.sql").read_text())


def configure_postgres(connection):
    connection.execute("set search_path to omniprocure_workspace, pg_catalog")
    connection.commit()


def initialize_postgres(pool: ConnectionPool):
    pool.wait(timeout=10)
    with pool.connection() as connection:
        privileges = connection.execute(
            "select has_database_privilege(current_user, current_database(), 'CREATE') as can_create"
        ).fetchone()
        if not privileges["can_create"]:
            required = {"tracked_parts", "alerts", "chat_sessions", "bom_uploads", "api_call_log", "audit_trail"}
            visible = {row["table_name"] for row in connection.execute(
                "select table_name from information_schema.tables where table_schema = 'omniprocure_workspace'"
            )}
            if not required <= visible:
                raise RuntimeError("The Postgres workspace schema must be initialized by an administrator.")
            return
        connection.execute("select pg_advisory_xact_lock(hashtext('omniprocure_workspace'))")
        connection.execute(Path(__file__).with_name("workspace_postgres.sql").read_text())


@asynccontextmanager
async def workspace_database(config: Settings):
    if not config.supabase_database_url:
        await asyncio.to_thread(initialize_database, config.database_path)
        yield None
        return

    try:
        options = conninfo_to_dict(config.supabase_database_url)
        options.setdefault("sslmode", "require")
        options.update(connect_timeout=5, row_factory=dict_row)
        pool = ConnectionPool(kwargs=options, configure=configure_postgres, open=False,
                              min_size=1, max_size=4, timeout=10, name="workspaces")
    except (PostgresError, ValueError):
        raise RuntimeError("SUPABASE_DATABASE_URL must be a valid Postgres connection string.") from None
    try:
        try:
            pool.open()
            await asyncio.to_thread(initialize_postgres, pool)
        except PostgresError:
            raise RuntimeError("Could not open Supabase workspace storage. Check the database connection and schema permissions.") from None
        yield pool
    finally:
        await asyncio.to_thread(pool.close)


def timestamp():
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


class Workspace:
    def __init__(self, path: Path, token: str, pool: ConnectionPool | None = None):
        self.path = path
        self.id = hashlib.sha256(token.encode()).hexdigest()
        self.pool = pool

    def _run(self, operation):
        if self.pool is not None:
            with self.pool.connection() as connection:
                return operation(lambda query, params: connection.execute(query.replace("?", "%s"), params))
        with closing(sqlite3.connect(self.path, timeout=10)) as connection, connection:
            connection.row_factory = sqlite3.Row
            return operation(connection.execute)

    async def _query(self, operation):
        try:
            return await asyncio.to_thread(self._run, operation)
        except (sqlite3.Error, PostgresError) as exc:
            logger.warning("Unable to complete workspace storage operation (%s)", type(exc).__name__)
            raise HTTPException(503, "The workspace database could not complete the request.") from None

    def _where(self, filters, *, since=None, mpn_contains=None):
        conditions = ["workspace_id = ?"]
        values = [self.id]
        for key, value in filters.items():
            conditions.append(f"{key} = ?")
            values.append(value)
        if since is not None:
            conditions.append("created_at >= ?")
            values.append(since)
        if mpn_contains:
            conditions.append("lower(mpn) like lower(?) escape '!'")
            term = mpn_contains.replace("!", "!!").replace("%", "!%").replace("_", "!_")
            values.append(f"%{term}%")
        return " and ".join(conditions), values

    async def rows(self, table, *, select="*", oldest_first=False, limit=1000, offset=0,
                   mpn_contains=None, **filters):
        where, values = self._where(filters, mpn_contains=mpn_contains)
        direction = "asc" if oldest_first else "desc"

        def select_rows(execute):
            rows = execute(
                f"select {select} from {table} where {where} "
                f"order by created_at {direction}, id {direction} limit ? offset ?",
                (*values, limit, offset),
            )
            results = [dict(row) for row in rows]
            for result in results:
                result.pop("workspace_id", None)
                if "is_read" in result:
                    result["is_read"] = bool(result["is_read"])
            return results

        return await self._query(select_rows)

    async def count(self, table, *, since=None, mpn_contains=None, **filters):
        where, values = self._where(filters, since=since, mpn_contains=mpn_contains)
        return await self._query(lambda execute: execute(
            f"select count(*) as total from {table} where {where}", values,
        ).fetchone()["total"])

    def _insert(self, execute, table, data, conflict=""):
        record = {**data, "workspace_id": self.id, "created_at": timestamp()}
        columns = ", ".join(record)
        placeholders = ", ".join("?" for _ in record)
        return execute(
            f"insert into {table} ({columns}) values ({placeholders}) {conflict}", tuple(record.values()),
        )

    async def insert(self, table, data, *, skip_duplicate_part=False):
        records = data if isinstance(data, list) else [data]
        conflict = "on conflict (workspace_id, mpn) do nothing" if skip_duplicate_part else ""

        def insert_records(execute):
            for record in records:
                self._insert(execute, table, record, conflict)

        await self._query(insert_records)

    async def update_alert(self, is_read: bool, **filters):
        where, values = self._where(filters)
        await self._query(lambda execute: execute(
            f"update alerts set is_read = ? where {where}", (is_read, *values),
        ))

    async def delete(self, table, **filters):
        where, values = self._where(filters)
        await self._query(lambda execute: execute(f"delete from {table} where {where}", values))

    async def save_bom(self, upload_key, filename, items, *, session_id=None, reply=None):
        def save(execute):
            archive = self._insert(execute, "bom_uploads", {
                "upload_key": upload_key, "filename": filename,
                "line_items": json.dumps(items), "item_count": len(items),
            }, "on conflict (workspace_id, upload_key) do nothing")
            if not archive.rowcount:
                return

            for item in items:
                self._insert(execute, "tracked_parts", {
                    "mpn": item["mpn"], "part_name": item["part_name"] or item["mpn"], "quantity": item["qty"],
                }, """
                    on conflict (workspace_id, mpn) do update set
                    part_name = case when excluded.part_name = excluded.mpn
                                then tracked_parts.part_name else excluded.part_name end,
                    quantity = excluded.quantity
                """)
                if item["status"] not in ("failed", "unchecked"):
                    self._insert(execute, "api_call_log", {"mpn": item["mpn"], "source": "bom"})

            self._insert(execute, "audit_trail", {
                "action": "bom_upload", "details": json.dumps({"filename": filename, "itemCount": len(items)}),
            })
            if session_id:
                self._insert(execute, "chat_sessions", {
                    "session_id": session_id, "role": "user", "content": f"Uploaded {filename}",
                })
                self._insert(execute, "chat_sessions", {
                    "session_id": session_id, "role": "assistant", "content": reply,
                })

        await self._query(save)


async def get_workspace(request: Request) -> Workspace:
    token = request.cookies.get(WORKSPACE_COOKIE)
    if not token or not TOKEN_FORMAT.fullmatch(token):
        token = secrets.token_urlsafe(32)
        request.state.new_workspace_token = token
    return Workspace(settings(request).database_path, token, request.app.state.workspace_pool)


WorkspaceDB = Annotated[Workspace, Depends(get_workspace)]
