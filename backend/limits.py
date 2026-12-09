from collections import deque
from math import ceil
from time import monotonic

from fastapi import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

MAX_API_BODY_BYTES = 1024 * 1024


class RequestBodyLimit:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if (scope["type"] != "http" or not scope["path"].startswith("/api/") or
                scope["method"] not in ("POST", "PUT", "PATCH")):
            await self.app(scope, receive, send)
            return

        chunks = []
        size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            size += len(chunk)
            if size > MAX_API_BODY_BYTES:
                response = JSONResponse({"detail": "The request body exceeds 1 MiB."}, status_code=413)
                await response(scope, receive, send)
                return
            if chunk:
                chunks.append(chunk)
            if not message.get("more_body", False):
                break

        async def replay():
            if chunks:
                body = b"".join(chunks)
                chunks.clear()
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        if not chunks:
            chunks.append(b"")
        await self.app(scope, replay, send)


class ProviderLimit:
    def __init__(self, capacity: int, label: str):
        self.capacity = capacity
        self.label = label
        self.calls: deque[float] = deque()

    def take(self):
        now = monotonic()
        while self.calls and self.calls[0] <= now - 60:
            self.calls.popleft()
        if len(self.calls) >= self.capacity:
            retry = str(max(1, ceil(60 - (now - self.calls[0]))))
            raise HTTPException(429, f"The {self.label} request limit has been reached. Try again shortly.",
                                headers={"Retry-After": retry})
        self.calls.append(now)
