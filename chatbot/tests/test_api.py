"""API contract tests. The LLM call is stubbed; no network or Gemini key is needed."""

import json
import pathlib

import pytest
from fastapi.testclient import TestClient

from app import main as main_module
from app.errors import ChatError

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "profiles.json"
PROFILES = {p["slug"]: p for p in json.loads(FIXTURE.read_text(encoding="utf-8"))}
HEADERS = {"x-internal-key": "test-internal-key"}


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("CHATBOT_INTERNAL_KEY", "test-internal-key")
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    return TestClient(main_module.app)


def body(slug="arjun", message="How do I reach 750?"):
    return {
        "message": message,
        "history": [],
        "profile": PROFILES[slug],
        "user": {"firstName": "Arjun"},
        "today": "2026-12-23",
    }


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["engine"] == "langchain+langgraph"
    assert data["keyConfigured"] is True


def test_chat_requires_internal_key(client):
    assert client.post("/chat", json=body()).status_code == 401
    assert client.post("/chat", json=body(), headers={"x-internal-key": "wrong"}).status_code == 401


def test_chat_returns_reply_cta_and_usage(client, monkeypatch):
    def fake_run_chat(**kwargs):
        assert kwargs["message"] == "How do I reach 750?"
        assert kwargs["profile"]["slug"] == "arjun"
        assert kwargs["today"].isoformat() == "2026-12-23"
        return {
            "reply": "Put ₹32,000 to work to reach 750.",
            "cta": {"label": "Simulate ₹32k paydown", "tab": "simulator", "extraPaydown": 32000},
            "toolCalls": ["find_target_plan"],
            "usage": {"promptTokens": 300, "completionTokens": 44},
        }

    monkeypatch.setattr(main_module, "run_chat", fake_run_chat)
    response = client.post("/chat", json=body(), headers=HEADERS)
    assert response.status_code == 200
    data = response.json()
    assert data["reply"] == "Put ₹32,000 to work to reach 750."
    assert data["cta"]["extraPaydown"] == 32000
    assert data["toolCalls"] == ["find_target_plan"]
    assert data["usage"] == {"promptTokens": 300, "completionTokens": 44}
    assert data["provider"] == "gemini"
    assert data["model"]


def test_chat_rejects_bad_profile(client):
    payload = body()
    payload["profile"] = {"name": "Empty"}
    response = client.post("/chat", json=payload, headers=HEADERS)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_chat_maps_invalid_gemini_key(client, monkeypatch):
    def fake_run_chat(**kwargs):
        raise RuntimeError("400 INVALID_ARGUMENT: API key not valid. Please pass a valid API key.")

    monkeypatch.setattr(main_module, "run_chat", fake_run_chat)
    response = client.post("/chat", json=body(), headers=HEADERS)
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "GEMINI_KEY_INVALID"


def test_chat_maps_rate_limit(client, monkeypatch):
    def fake_run_chat(**kwargs):
        raise ChatError("GEMINI_RATE_LIMITED", "Slow down.", 503)

    monkeypatch.setattr(main_module, "run_chat", fake_run_chat)
    response = client.post("/chat", json=body(), headers=HEADERS)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "GEMINI_RATE_LIMITED"
