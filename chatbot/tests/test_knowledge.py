"""Tests for the Indian finance knowledge base and the two-track readiness check."""

import json
import pathlib
from datetime import date

from app.knowledge import check_loan_readiness, lookup_knowledge, score_band
from app.tools import ChatContext, build_tools

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "profiles.json"
PROFILES = {p["slug"]: p for p in json.loads(FIXTURE.read_text(encoding="utf-8"))}
TODAY = date(2026, 12, 24)


def facts_for(question: str) -> str:
    payload = lookup_knowledge(question)
    assert payload["topic"] is not None
    return " ".join(fact for topic in payload["topics"] for fact in topic["facts"])


def test_bureau_and_rbi_rules_lookup():
    bureaus = facts_for("how many credit bureaus are in India")
    for name in ("TransUnion CIBIL", "Experian", "Equifax", "CRIF High Mark"):
        assert name in bureaus
    assert "15 days" in bureaus

    rbi = facts_for("RBI dispute 30 days 100 per day penalty")
    assert "21 days" in rbi
    assert "30 calendar days" in rbi
    assert "₹100 per day" in rbi
    assert "Complaint Management System" in rbi
    assert "free full credit report" in rbi


def test_myths_and_gst_and_business_lookup():
    minimum = facts_for("Is paying minimum amount due good for my card")
    assert "Minimum Amount Due" in minimum

    settled = facts_for("I settled my old loan is it closed")
    assert "Settled" in settled and "Closed" in settled

    guarantor = facts_for("I am a guarantor for a friend's loan")
    assert "guarantor" in guarantor.lower()

    bnpl = facts_for("does bnpl affect cibil")
    assert "unsecured" in bnpl

    business = facts_for("CMR business credit for LLP")
    assert "CMR-1" in business and "CMR-10" in business
    assert "₹50 crore" in business

    gst = facts_for("GST red flags and loan processing fee GST")
    assert "GSTR-1 vs GSTR-3B" in gst
    assert "18%" in gst
    assert "No fixed multiplier" in facts_for("GST turnover underwriting multiplier")


def test_lookup_without_match_returns_topics_only():
    payload = lookup_knowledge("what is the weather today")
    assert payload["topic"] is None
    assert any(t["topic"] == "bureaus" for t in payload["topics"])


def test_score_band_mapping():
    assert score_band(0)["band"] == "New to credit"
    assert score_band(800)["band"] == "Excellent"
    assert score_band(719)["band"] == "Good"
    assert score_band(670)["band"] == "Fair"
    assert score_band(500)["band"] == "Risky"


def test_readiness_splits_bureau_and_underwriting_tracks():
    arjun = check_loan_readiness(PROFILES["arjun"])
    assert arjun["score"] == 719
    assert arjun["scoreBand"]["band"] == "Good"
    assert arjun["monthlyIncome"] == 180000
    assert arjun["existingEmi"] == 8660
    assert arjun["proposedEmi"] > 30000
    assert arjun["foirPct"] is not None and 20 < arjun["foirPct"] < 40
    assert arjun["foirWithinTypicalCap"] is True
    assert arjun["trackA"] and arjun["trackB"]
    assert any("Savings buffer ₹6,50,000" in line for line in arjun["trackB"])
    assert any("ITR: filed" in line for line in arjun["trackB"])
    assert any("GST: not registered" in line for line in arjun["trackB"])
    assert any("GST filings" in item for item in arjun["notOnFile"])
    assert not any("Savings" in item for item in arjun["notOnFile"])
    assert "Refinancing" in arjun["basis"]

    vikram = check_loan_readiness(PROFILES["vikram"])
    assert vikram["gstRegistered"] is True and vikram["gstAnnualTurnoverInr"] == 36000000
    assert any("GST: registered, annual turnover ₹3,60,00,000" in line for line in vikram["trackB"])
    assert any("ITR: filed, declared annual income ₹42,00,000" in line for line in vikram["trackB"])

    farhan = check_loan_readiness(PROFILES["farhan"], 100000)
    assert farhan["score"] == 345
    assert farhan["scoreBand"]["band"] == "Risky"
    assert farhan["proposedEmi"] > 0
    assert "New loan of" in farhan["basis"]
    assert any("risky band" in line for line in farhan["trackA"])

    ananya = check_loan_readiness(PROFILES["ananya"])
    assert ananya["score"] == 0
    assert ananya["scoreBand"]["band"] == "New to credit"
    assert ananya["proposedEmi"] == 0
    assert "loan amount" in ananya["basis"]
    assert any("New-to-credit" in line for line in ananya["trackA"])


def test_new_tools_are_bound_and_answer_general_questions():
    ctx = ChatContext(profile=PROFILES["ananya"], today=TODAY)
    tools = {t.name: t for t in build_tools(ctx)}
    assert {"finance_knowledge", "check_loan_readiness"} <= set(tools)

    kb = json.loads(tools["finance_knowledge"].invoke({"question": "Does checking my own score reduce it?"}))
    assert kb["topic"] is not None
    assert "soft enquiry" in " ".join(kb["topics"][0]["facts"]).lower()

    ready = json.loads(tools["check_loan_readiness"].invoke({}))
    assert ready["score"] == 0
    assert ready["scoreBand"]["band"] == "New to credit"
    assert ready["savingsInr"] == 80000 and ready["itrFiled"] is False
    assert any("ITR" in item for item in ready["notOnFile"])

    report = json.loads(tools["report_issues"].invoke({}))
    assert "21 days" in report["disputeNote"] and "₹100 per day" in report["disputeNote"]
    assert any(call["name"] == "finance_knowledge" for call in ctx.trace)
