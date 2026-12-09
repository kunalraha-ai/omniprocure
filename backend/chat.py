import asyncio
import json
import logging
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, ValidationError

from .sourcing import BomInput, BomResult, PartInput, bom_events, bom_reply, claude, normalize_mpn, save_bom, suppliers
from .config import settings
from .workspace import Workspace, WorkspaceDB

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/chat")
SESSION_PATTERN = r"^[A-Za-z0-9_-]{1,100}$"


class ChatInput(BaseModel):
    message: str = Field(min_length=1, max_length=16000)
    sessionId: str | None = Field(default=None, pattern=SESSION_PATTERN)


class CreateAlert(BaseModel):
    mpn: str
    urgency: Literal["low", "medium", "high"]
    summary: str = Field(min_length=1, max_length=1000)
    recommendation: Literal["buy_now", "watch", "hold"] = "watch"


def tool(name, description, properties=None, required=()):
    return {"name": name, "description": description, "input_schema": {
        "type": "object", "properties": properties or {}, "required": list(required),
    }}


string = {"type": "string"}
TOOLS = [
    tool("query_stock", "Look up live distributor offers for one exact part number.",
         {"mpn": string, "quantity": {"type": "integer", "minimum": 1, "maximum": 100_000_000}}, ("mpn",)),
    tool("get_watchlist", "List the user's saved parts."),
    tool("add_to_watchlist", "Save a part to the user's watchlist.",
         {"mpn": string, "label": string}, ("mpn",)),
    tool("get_alerts", "Read the user's in-app alerts.", {"urgency": {"type": "string", "enum": ["low", "medium", "high"]}}),
    tool("mark_alert_read", "Mark an alert as read.", {"alert_id": {"type": "integer"}}, ("alert_id",)),
    tool("create_alert", "Record a verified sourcing issue in the user's alerts inbox.",
         {"mpn": string, "urgency": {"type": "string", "enum": ["low", "medium", "high"]}, "summary": string,
          "recommendation": {"type": "string", "enum": ["buy_now", "watch", "hold"]}}, ("mpn", "urgency", "summary")),
    tool("parse_bom", "Source and save a BOM the user pasted into chat.",
         {"raw": string, "filename": string}, ("raw",)),
]


async def execute_tool(request: Request, db: Workspace, name: str, args: dict) -> str:
    try:
        match name:
            case "query_stock":
                part = PartInput(mpn=args["mpn"], qty=args.get("quantity", 1))
                offers = await suppliers(request, part.mpn, part.qty)
                await db.insert("api_call_log", {"mpn": part.mpn, "source": "chat"})
                return json.dumps({
                    "mpn": part.mpn,
                    "requestedQuantity": part.qty,
                    "supplierCount": sum(offer["stock"] > 0 for offer in offers),
                    "totalStock": sum(offer["stock"] for offer in offers),
                    "offers": offers[:8],
                })
            case "get_watchlist":
                rows = await db.rows("tracked_parts", limit=100,
                                     select="mpn,part_name,quantity")
                return json.dumps(rows)
            case "add_to_watchlist":
                part = PartInput(mpn=args["mpn"], description=args.get("label", ""))
                await db.insert("tracked_parts", {"mpn": part.mpn, "part_name": part.description or part.mpn},
                                skip_duplicate_part=True)
                return f"{part.mpn} is saved in the watchlist."
            case "get_alerts":
                urgency = args.get("urgency")
                filters = {"urgency": urgency} if urgency in ("low", "medium", "high") else {}
                return json.dumps(await db.rows("alerts", limit=20, **filters))
            case "mark_alert_read":
                await db.update_alert(True, id=int(args["alert_id"]))
                return "Alert marked read if found in this inbox."
            case "create_alert":
                alert = CreateAlert.model_validate(args)
                await db.insert("alerts", {**alert.model_dump(), "mpn": normalize_mpn(alert.mpn), "flagged_by": "chat"})
                return "Alert saved to the inbox."
            case "parse_bom":
                upload = BomInput(raw=args["raw"], filename=args.get("filename", "BOM.txt"), save=True)
                async for event in bom_events(request, upload.raw):
                    if isinstance(event, BomResult):
                        await save_bom(db, upload, event)
                        return bom_reply(event.summary)
            case _:
                return "Unknown tool."
    except HTTPException as exc:
        return str(exc.detail)
    except (ValidationError, ValueError, TypeError, KeyError):
        return "Invalid tool arguments."


@router.get("")
async def get_chat(db: WorkspaceDB, sessionId: str | None = Query(default=None, pattern=SESSION_PATTERN)):
    if sessionId:
        rows = await db.rows("chat_sessions", session_id=sessionId,
                             oldest_first=True, select="role,content,created_at")
        return {"messages": rows}
    rows = await db.rows("chat_sessions", role="user",
                         select="session_id,content,created_at", limit=200)
    by_session = {}
    for row in rows:
        by_session.setdefault(row["session_id"], row)
    return {"sessions": list(by_session.values())[:20]}


@router.post("")
async def chat(payload: ChatInput, request: Request, db: WorkspaceDB):
    text = payload.message.strip()
    if not text:
        raise HTTPException(422, "Enter a message.")
    sid = payload.sessionId or f"session-{uuid4()}"
    history = await db.rows("chat_sessions", session_id=sid,
                            select="role,content", limit=40)
    messages = [*reversed(history), {"role": "user", "content": text}]
    reply = "I couldn't complete that request. Try asking for one part or action at a time."

    try:
        async with asyncio.timeout(120):
            for _ in range(5):
                data = await claude(
                    request, model=settings(request).chat_model, max_tokens=2048,
                    system="You are an electronics procurement assistant. Use query_stock for live prices and "
                           "stock. Use the available tools for the user's saved parts and in-app alerts. "
                           "When a stock lookup establishes a clear risk, record it with create_alert. "
                           "Quote prices in USD for the requested quantity. If a user supplies a quantity, pass it to query_stock. "
                           "Distinguish missing offers or a lookup error from a verified stockout. "
                           "Use concise plain text or Markdown with short bullets.",
                    messages=messages, tools=TOOLS,
                )
                blocks = data.get("content", [])
                actions = [block for block in blocks if block["type"] == "tool_use"]
                if not actions:
                    reply = "\n".join(block["text"] for block in blocks if block["type"] == "text").strip() or reply
                    break
                results = [
                    {"type": "tool_result", "tool_use_id": block["id"],
                     "content": await execute_tool(request, db, block["name"], block["input"])}
                    for block in actions
                ]
                messages.extend([{"role": "assistant", "content": blocks}, {"role": "user", "content": results}])
    except TimeoutError:
        raise HTTPException(504, "Chat timed out. Try asking for one part or action at a time.") from None

    await db.insert("chat_sessions", [
        {"session_id": sid, "role": "user", "content": text},
        {"session_id": sid, "role": "assistant", "content": reply},
    ])
    try:
        await db.insert("audit_trail", {"action": "chat_message", "details": json.dumps({"sessionId": sid})})
    except HTTPException:
        logger.warning("Unable to record the chat event in the audit trail")
    return {"sessionId": sid, "reply": reply}
