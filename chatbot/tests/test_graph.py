"""LangGraph wiring tests with a scripted chat model (no Gemini key needed)."""

import json
import pathlib
from datetime import date
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field

import pytest
from app.errors import ChatError
from app.graph import build_cta, is_usable_reply, normalize_reply, run_chat
from app.tools import ChatContext, build_tools

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "profiles.json"
PROFILES = {p["slug"]: p for p in json.loads(FIXTURE.read_text(encoding="utf-8"))}
TODAY = date(2026, 12, 23)


def usage(inp=100, out=20):
    return {"input_tokens": inp, "output_tokens": out, "total_tokens": inp + out}


def tool_call(name: str, args: dict, call_id: str = "call_1") -> AIMessage:
    return AIMessage(
        content="",
        tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}],
        usage_metadata=usage(80, 12),
    )


UNBOUND_REPLY = "I reached the tool limit. Please ask a more specific question."


class ScriptedChatModel(BaseChatModel):
    """Replays scripted AI messages when tools are bound; answers plainly when unbound."""

    script: list[AIMessage]
    index: int = 0
    bound: bool = False
    bound_tool_names: list[str] = Field(default_factory=list)

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools: list[Any], **kwargs: Any) -> "ScriptedChatModel":
        return self.model_copy(
            update={"bound": True, "bound_tool_names": [getattr(t, "name", str(t)) for t in tools], "index": 0}
        )

    def _generate(self, messages: list[Any], stop: Any = None, run_manager: Any = None, **kwargs: Any) -> ChatResult:
        if not self.bound:
            last = self.script[-1] if self.script else None
            message = last if last is not None and not last.tool_calls else AIMessage(content=UNBOUND_REPLY, usage_metadata=usage(30, 8))
            return ChatResult(generations=[ChatGeneration(message=message)])
        message = self.script[min(self.index, len(self.script) - 1)]
        self.index += 1
        return ChatResult(generations=[ChatGeneration(message=message)])


def test_tools_are_bound_and_grounded_in_the_engine():
    ctx = ChatContext(profile=PROFILES["arjun"], today=TODAY)
    tools = {t.name: t for t in build_tools(ctx)}
    assert {
        "get_profile_snapshot",
        "simulate_what_if",
        "plan_paydown",
        "find_target_plan",
        "statement_guard",
        "report_issues",
        "explain_score_model",
    } <= set(tools)

    snapshot = json.loads(tools["get_profile_snapshot"].invoke({}))
    assert snapshot["score"] == 719
    assert snapshot["offerToday"]["apr"] == 9.15
    assert snapshot["statementGuard"][0]["card"] == "ICICI Bank Amazon Pay Card"
    assert snapshot["statementGuard"][0]["payToReach30Pct"] == 11000

    target = json.loads(tools["find_target_plan"].invoke({}))
    assert target["reachable"] is True
    assert target["amount"] == 32000
    assert target["projectedScore"] == 750
    assert target["offerAtTarget"]["label"] == "Sure Prime"
    assert target["offerAtTarget"]["apr"] == 8.55
    assert target["offerAtTarget"]["lifetimeSavings"] == 409904
    assert [s["priority"] for s in target["steps"]] == [2]

    what_if = json.loads(tools["simulate_what_if"].invoke({"extra_card_paydown_inr": 32000, "hard_inquiry": True}))
    assert what_if["projectedScore"] == 741
    assert what_if["inquiryCostPoints"] == 9
    assert what_if["offerToday"]["label"] == "Sure Start"

    guard = json.loads(tools["statement_guard"].invoke({}))
    assert guard["urgentCount"] == 1
    assert guard["cards"][0]["amountTo30"] == 11000

    report = json.loads(tools["report_issues"].invoke({}))
    assert report["issueCount"] == 3
    assert report["totalPoints"] == 34

    riya_ctx = ChatContext(profile=PROFILES["riya"], today=TODAY)
    riya_tools = {t.name: t for t in build_tools(riya_ctx)}
    plan = json.loads(riya_tools["plan_paydown"].invoke({"budget_inr": 15000}))
    assert plan["steps"][0]["account"] == "IDFC First Bank Personal Loan"
    assert plan["steps"][0]["amount"] == 7750
    assert plan["steps"][1]["amount"] == 7250


def test_graph_runs_tools_then_answers_and_builds_cta():
    model = ScriptedChatModel(
        script=[
            tool_call("find_target_plan", {}),
            AIMessage(
                content="**Quick answer**\n- Put ₹32,000 to work to reach 750.\n- You save ₹4,09,904.",
                usage_metadata=usage(200, 40),
            ),
        ]
    )
    result = run_chat(
        profile=PROFILES["arjun"],
        message="How do I reach 750?",
        history=[{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello"}],
        today=TODAY,
        first_name="Arjun",
        llm=model,
    )
    assert result["toolCalls"] == ["find_target_plan"]
    assert result["cta"] == {"label": "Simulate ₹32k paydown", "tab": "simulator", "extraPaydown": 32000}
    assert "**" not in result["reply"]
    assert "• Put ₹32,000" in result["reply"]
    assert result["usage"] == {"promptTokens": 280, "completionTokens": 52}


def test_graph_plan_question_returns_paydown_cta():
    model = ScriptedChatModel(script=[tool_call("plan_paydown", {"budget_inr": 15000}), AIMessage(content="Clear the IDFC overdue first.", usage_metadata=usage())])
    result = run_chat(profile=PROFILES["riya"], message="Where should I put ₹15,000?", today=TODAY, llm=model)
    assert result["cta"] == {"label": "Open Paydown Plan", "tab": "paydown", "cash": 15000}
    assert result["toolCalls"] == ["plan_paydown"]


def test_graph_report_and_guard_ctas():
    report_model = ScriptedChatModel(script=[tool_call("report_issues", {}), AIMessage(content="Three issues found.", usage_metadata=usage())])
    report = run_chat(profile=PROFILES["arjun"], message="What errors are in my report?", today=TODAY, llm=report_model)
    assert report["cta"] == {"label": "Open Report Audit", "tab": "audit"}

    guard_model = ScriptedChatModel(script=[tool_call("statement_guard", {}), AIMessage(content="Pay ICICI before the statement date.", usage_metadata=usage())])
    guard = run_chat(profile=PROFILES["arjun"], message="When should I pay my cards?", today=TODAY, llm=guard_model)
    assert guard["cta"] == {"label": "Open Statement Guard", "tab": "guard"}


def test_graph_without_tool_calls_has_no_cta():
    model = ScriptedChatModel(script=[AIMessage(content="I can only help with credit questions on this profile.", usage_metadata=usage(50, 10))])
    result = run_chat(profile=PROFILES["vikram"], message="What is the weather?", today=TODAY, llm=model)
    assert result["reply"].startswith("I can only help")
    assert result["cta"] is None
    assert result["toolCalls"] == []


def test_graph_stops_runaway_tool_loops():
    script = [tool_call("get_profile_snapshot", {}, f"call_{i}") for i in range(10)]
    model = ScriptedChatModel(script=script)
    result = run_chat(profile=PROFILES["arjun"], message="Loop test", today=TODAY, llm=model)
    assert result["reply"] == UNBOUND_REPLY
    assert len(result["toolCalls"]) == 6


def test_normalize_reply_and_cta_helpers():
    assert normalize_reply("## Title\n- one\n* two\n**bold** `code`") == "Title\n• one\n• two\nbold code"
    assert normalize_reply("_\nHere are your three report errors.") == "Here are your three report errors."
    assert is_usable_reply("_stat_*") is False
    assert is_usable_reply("Sure.") is False
    assert is_usable_reply("Pay ₹11,000 before the statement date.") is True
    assert build_cta([{"name": "simulate_what_if", "args": {"extra_card_paydown_inr": 25000, "hard_inquiry": True}, "result": {}}]) == {
        "label": "Simulate ₹25k paydown",
        "tab": "simulator",
        "extraPaydown": 25000,
    }
    assert build_cta([{"name": "get_profile_snapshot", "args": {}, "result": {}}]) is None


def test_new_to_credit_profile_reports_zero_and_no_target_plan():
    ctx = ChatContext(profile=PROFILES["ananya"], today=TODAY)
    tools = {t.name: t for t in build_tools(ctx)}
    snapshot = json.loads(tools["get_profile_snapshot"].invoke({}))
    assert snapshot["score"] == 0
    assert snapshot["accounts"] == []
    assert snapshot["statementGuard"] == []
    assert all(f["pointsEarned"] == 0 for f in snapshot["factors"])
    target = json.loads(tools["find_target_plan"].invoke({}))
    assert target["reachable"] is False
    assert "new to credit" in target["message"]

    model = ScriptedChatModel(
        script=[
            tool_call("get_profile_snapshot", {}),
            AIMessage(
                content="Your score shows 0 because you are new to credit. Start with one small card and pay every bill on time.",
                usage_metadata=usage(),
            ),
        ]
    )
    result = run_chat(profile=PROFILES["ananya"], message="Why is my score 0?", today=TODAY, llm=model)
    assert result["toolCalls"] == ["get_profile_snapshot"]
    assert result["cta"] is None


def test_graph_rejects_degenerate_model_output():
    model = ScriptedChatModel(script=[AIMessage(content="_stat_*", usage_metadata=usage(120, 6))])
    with pytest.raises(ChatError) as caught:
        run_chat(profile=PROFILES["arjun"], message="What errors are in my report?", today=TODAY, llm=model)
    assert caught.value.code == "GEMINI_UNAVAILABLE"
    assert caught.value.status == 502
