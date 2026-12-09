import os
from dataclasses import dataclass
from pathlib import Path

import httpx
from dotenv import dotenv_values
from fastapi import Request

LOCAL_ENV_FILE = Path(__file__).resolve().parents[1] / ".env.local"


@dataclass(frozen=True)
class Settings:
    origin: str
    database_path: Path
    oem_key: str = ""
    anthropic_key: str = ""
    chat_model: str = "claude-sonnet-4-5-20250929"
    bom_model: str = "claude-haiku-4-5-20251001"

    @classmethod
    def from_env(cls):
        local = dotenv_values(LOCAL_ENV_FILE, interpolate=False)

        def value(name: str, default: str = "") -> str:
            return os.getenv(name, local.get(name) or default)

        def api_key(name: str) -> str:
            key = value(name).strip()
            return "" if key == f"replace_with_{name.lower()}" else key

        return cls(
            origin=value("APP_ORIGIN", "http://localhost:3000").rstrip("/"),
            database_path=Path(value("OMNIPROCURE_DB_PATH", ".omniprocure/workspaces.sqlite3")).expanduser(),
            oem_key=api_key("OEM_SECRETS_API_KEY"),
            anthropic_key=api_key("ANTHROPIC_API_KEY"),
            chat_model=value("ANTHROPIC_CHAT_MODEL", "claude-sonnet-4-5-20250929"),
            bom_model=value("ANTHROPIC_BOM_MODEL", "claude-haiku-4-5-20251001"),
        )


def settings(request: Request) -> Settings:
    return request.app.state.settings


def client(request: Request) -> httpx.AsyncClient:
    return request.app.state.http
