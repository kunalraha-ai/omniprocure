import asyncio
import hashlib
import json
import logging
import re
import secrets
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

from fastapi import Depends, HTTPException, Request

from .config import settings

WORKSPACE_COOKIE = "op-workspace"
TOKEN_FORMAT = re.compile(r"[A-Za-z0-9_-]{43}")
logger = logging.getLogger(__name__)


def initialize_database(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with closing(sqlite3.connect(path)) as connection:
        connection.execute("pragma journal_mode = wal")
        connection.executescript(Path(__file__).with_name("workspace.sql").read_text())


def timestamp():
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


class Workspace:
    def __init__(self, path: Path, token: str):
        self.path = path
        self.id = hashlib.sha256(token.encode()).hexdigest()

    def _run(self, operation):
        with closing(sqlite3.connect(self.path, timeout=10)) as connection, connection:
            connection.row_factory = sqlite3.Row
            return operation(connection)

    async def _query(self, operation):
        try:
            return await asyncio.to_thread(self._run, operation)
        except sqlite3.Error as exc:
            logger.exception("Unable to complete workspace storage operation")
            raise HTTPException(503, "The workspace database could not complete the request.") from exc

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
            conditions.append("instr(lower(mpn), lower(?)) > 0")
            values.append(mpn_contains)
        return " and ".join(conditions), values

    async def rows(self, table, *, select="*", oldest_first=False, limit=1000, offset=0,
                   mpn_contains=None, **filters):
        where, values = self._where(filters, mpn_contains=mpn_contains)
        direction = "asc" if oldest_first else "desc"

        def select_rows(connection):
            rows = connection.execute(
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
        return await self._query(lambda connection: connection.execute(
            f"select count(*) from {table} where {where}", values,
        ).fetchone()[0])

    def _insert(self, connection, table, data, conflict=""):
        record = {**data, "workspace_id": self.id, "created_at": timestamp()}
        columns = ", ".join(record)
        placeholders = ", ".join("?" for _ in record)
        return connection.execute(
            f"insert into {table} ({columns}) values ({placeholders}) {conflict}", tuple(record.values()),
        )

    async def insert(self, table, data, *, skip_duplicate_part=False):
        records = data if isinstance(data, list) else [data]
        conflict = "on conflict (workspace_id, mpn) do nothing" if skip_duplicate_part else ""

        def insert_records(connection):
            for record in records:
                self._insert(connection, table, record, conflict)

        await self._query(insert_records)

    async def update_alert(self, is_read: bool, **filters):
        where, values = self._where(filters)
        await self._query(lambda connection: connection.execute(
            f"update alerts set is_read = ? where {where}", (is_read, *values),
        ))

    async def delete(self, table, **filters):
        where, values = self._where(filters)
        await self._query(lambda connection: connection.execute(f"delete from {table} where {where}", values))

    async def save_bom(self, upload_key, filename, items, *, session_id=None, reply=None):
        def save(connection):
            archive = self._insert(connection, "bom_uploads", {
                "upload_key": upload_key, "filename": filename,
                "line_items": json.dumps(items), "item_count": len(items),
            }, "on conflict (workspace_id, upload_key) do nothing")
            if not archive.rowcount:
                return

            for item in items:
                self._insert(connection, "tracked_parts", {
                    "mpn": item["mpn"], "part_name": item["part_name"] or item["mpn"], "quantity": item["qty"],
                }, """
                    on conflict (workspace_id, mpn) do update set
                    part_name = case when excluded.part_name = excluded.mpn
                                then tracked_parts.part_name else excluded.part_name end,
                    quantity = excluded.quantity
                """)
                if item["status"] not in ("failed", "unchecked"):
                    self._insert(connection, "api_call_log", {"mpn": item["mpn"], "source": "bom"})

            self._insert(connection, "audit_trail", {
                "action": "bom_upload", "details": json.dumps({"filename": filename, "itemCount": len(items)}),
            })
            if session_id:
                self._insert(connection, "chat_sessions", {
                    "session_id": session_id, "role": "user", "content": f"Uploaded {filename}",
                })
                self._insert(connection, "chat_sessions", {
                    "session_id": session_id, "role": "assistant", "content": reply,
                })

        await self._query(save)


async def get_workspace(request: Request) -> Workspace:
    token = request.cookies.get(WORKSPACE_COOKIE)
    if not token or not TOKEN_FORMAT.fullmatch(token):
        token = secrets.token_urlsafe(32)
        request.state.new_workspace_token = token
    return Workspace(settings(request).database_path, token)


WorkspaceDB = Annotated[Workspace, Depends(get_workspace)]
