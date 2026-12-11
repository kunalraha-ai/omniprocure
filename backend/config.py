import os
from dataclasses import dataclass, field
from pathlib import Path

import httpx
from dotenv import dotenv_values
from fastapi import Request

LOCAL_ENV_FILE = Path(__file__).resolve().parents[1] / ".env.local"


@dataclass(frozen=True)
class Settings:
    origin: str
    database_path: Path
    oem_key: str = field(default="", repr=False)
    anthropic_key: str = field(default="", repr=False)
    chat_model: str = "claude-sonnet-5-5"
    bom_model: str = "claude-haiku-4-5-20251001"
    oem_requests_per_minute: int = 240
    anthropic_requests_per_minute: int = 40
    supabase_database_url: str = field(default="", repr=False)

    @classmethod
    def from_env(cls):
        local = dotenv_values(LOCAL_ENV_FILE, interpolate=False)

        def value(name: str, default: str = "") -> str:
            return os.getenv(name, local.get(name) or default)

        def api_key(name: str) -> str:
            key = value(name).strip()
            return "" if key == f"replace_with_{name.lower()}" else key

        def positive_int(name: str, default: int) -> int:
            number = int(value(name, str(default)))
            if number < 1:
                raise ValueError(f"{name} must be a positive integer.")
            return number

        on_vercel = os.getenv("VERCEL") == "1"
        vercel_env = os.getenv("VERCEL_ENV")
        vercel_host = os.getenv("VERCEL_URL")
        if vercel_env == "production":
            vercel_host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL") or vercel_host
        default_origin = f"https://{vercel_host}" if on_vercel and vercel_host else "http://localhost:3000"
        default_path = "/tmp/omniprocure/workspaces.sqlite3" if on_vercel else ".omniprocure/workspaces.sqlite3"
        database_url = api_key("SUPABASE_DATABASE_URL")
        if on_vercel and vercel_env == "production" and not database_url:
            raise RuntimeError("SUPABASE_DATABASE_URL is required for persistent Vercel production storage.")

        return cls(
            origin=value("APP_ORIGIN", default_origin).rstrip("/"),
            database_path=Path(value("OMNIPROCURE_DB_PATH", default_path)).expanduser(),
            oem_key=api_key("OEM_SECRETS_API_KEY"),
            anthropic_key=api_key("ANTHROPIC_API_KEY"),
            chat_model=value("ANTHROPIC_CHAT_MODEL", "claude-sonnet-5-5"),
            bom_model=value("ANTHROPIC_BOM_MODEL", "claude-haiku-4-5-20251001"),
            oem_requests_per_minute=positive_int("OEM_SECRETS_REQUESTS_PER_MINUTE", 240),
            anthropic_requests_per_minute=positive_int("ANTHROPIC_REQUESTS_PER_MINUTE", 40),
            supabase_database_url=database_url,
        )


def settings(request: Request) -> Settings:
    return request.app.state.settings


def client(request: Request) -> httpx.AsyncClient:
    return request.app.state.http
