"""FastAPI entry point for the Sure chatbot microservice."""

from __future__ import annotations

import hmac
from datetime import date
from typing import Any, Literal

from fastapi import FastAPI, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .config import get_settings
from .errors import ChatError, classify_provider_error
from .graph import run_chat

app = FastAPI(title="Sure Credit Chatbot", version="1.0.0")


class HistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class UserInfo(BaseModel):
    firstName: str = Field(default="", max_length=80)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=20)
    profile: dict
    user: UserInfo = Field(default_factory=UserInfo)
    today: str | None = None


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


def _internal_key_ok(provided: str | None) -> bool:
    expected = get_settings().internal_key
    if not expected or not provided:
        return False
    return hmac.compare_digest(provided, expected)


@app.get("/health")
def health() -> dict:
    settings = get_settings()
    return {
        "status": "ok",
        "service": "sure-credit-chatbot",
        "engine": "langchain+langgraph",
        "model": settings.gemini_model,
        "keyConfigured": bool(settings.gemini_api_key),
    }


@app.post("/chat")
def chat(payload: ChatRequest, x_internal_key: str | None = Header(default=None)) -> Any:
    if not _internal_key_ok(x_internal_key):
        return _error(401, "UNAUTHORIZED", "Invalid internal key.")

    settings = get_settings()
    if not settings.gemini_api_key:
        return _error(503, "GEMINI_KEY_INVALID", "GEMINI_API_KEY is not configured for the chatbot service.")

    try:
        today = date.fromisoformat(payload.today) if payload.today else date.today()
    except ValueError:
        return _error(422, "INVALID_REQUEST", "today must be YYYY-MM-DD.")

    profile = payload.profile or {}
    if not isinstance(profile.get("accounts"), list) or not isinstance(profile.get("goal"), dict):
        return _error(422, "INVALID_REQUEST", "Profile with accounts and goal is required.")

    try:
        result = run_chat(
            profile=profile,
            message=payload.message,
            history=[item.model_dump() for item in payload.history],
            today=today,
            first_name=payload.user.firstName or profile.get("firstName", ""),
        )
    except ChatError as exc:
        return _error(exc.status, exc.code, exc.message)
    except Exception as exc:  # provider and transport failures
        mapped = classify_provider_error(exc)
        return _error(mapped.status, mapped.code, mapped.message)

    return {
        "reply": result["reply"],
        "cta": result["cta"],
        "toolCalls": result["toolCalls"],
        "provider": "gemini",
        "model": settings.gemini_model,
        "usage": result["usage"],
    }
