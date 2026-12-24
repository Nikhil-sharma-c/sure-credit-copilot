"""Parity tests: the Python engine must match the TypeScript client exactly."""

import json
import pathlib
from datetime import date

import pytest

from app.engine import (
    allocate_paydown_plan,
    build_paydown_steps,
    calculate_score,
    emi,
    evaluate_goal,
    find_paydown_for_target,
    find_plan_for_target,
    simulate_persona,
    total_interest,
)
from app.formatting import inr, inr_compact
from app.guard import evaluate_card_guard
from app.report_audit import detect_anomalies, parse_report, points_at_stake

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "profiles.json"
PROFILES = {p["slug"]: p for p in json.loads(FIXTURE.read_text(encoding="utf-8"))}


def sim(slug, extra, inquiry=False):
    p = PROFILES[slug]
    return simulate_persona(p["accounts"], p["inquiries"], p["goal"], extra, inquiry)


def test_money_helpers_use_indian_grouping():
    assert inr(409904) == "₹4,09,904"
    assert inr(32000) == "₹32,000"
    assert inr_compact(409904) == "₹4.1L"
    assert inr_compact(32000) == "₹32k"


def test_reducing_balance_emi():
    payment = emi(1_000_000, 9, 120)
    assert 12_600 < payment < 12_700
    assert total_interest(1_000_000, 9, 120) > 500_000


def test_arjun_numbers_match_the_client():
    arjun = PROFILES["arjun"]
    assert calculate_score(arjun["accounts"], arjun["inquiries"])["score"] == 719

    target = sim("arjun", 32000)
    assert target["projected"]["score"] == 750
    assert target["goal"]["offer"]["label"] == "Sure Prime"
    assert target["goal"]["offerApr"] == 8.55
    assert target["goal"]["lifetimeSavings"] == 409_904
    assert target["goal"]["monthlySavings"] == 2_157
    assert target["goal"]["offerEmi"] == 40_509
    assert target["targetReached"] is True
    assert find_plan_for_target(arjun["accounts"], arjun["inquiries"], 750) == {"amount": 32000, "score": 750}

    with_inquiry = sim("arjun", 32000, inquiry=True)
    assert with_inquiry["projected"]["score"] == 741
    assert sim("arjun", 32000)["projected"]["score"] - with_inquiry["projected"]["score"] == 9


def test_riya_overdue_first_and_target_plan():
    riya = PROFILES["riya"]
    assert calculate_score(riya["accounts"], riya["inquiries"])["score"] == 642
    assert find_plan_for_target(riya["accounts"], riya["inquiries"], 700) == {"amount": 16000, "score": 703}

    allocation = allocate_paydown_plan(riya["accounts"], 25000)
    steps = build_paydown_steps(riya["accounts"], allocation["accounts"], 25000)
    assert steps[0]["priority"] == 1
    assert steps[0]["accountId"] == "idfc-pl"
    assert steps[0]["amount"] == 7750
    assert steps[1]["accountId"] == "axis-card"
    assert calculate_score(allocation["accounts"], riya["inquiries"])["score"] >= 700


def test_vikram_numbers_match_the_client():
    vikram = PROFILES["vikram"]
    assert calculate_score(vikram["accounts"], vikram["inquiries"])["score"] == 758
    assert find_plan_for_target(vikram["accounts"], vikram["inquiries"], 780) == {"amount": 63000, "score": 780}
    assert sim("vikram", 25000)["projected"]["score"] == 766

    today_offer = evaluate_goal(vikram["goal"], vikram["accounts"], 758)
    assert today_offer["offerApr"] == 9.45
    assert today_offer["offer"]["label"] == "Sure Start"
    target_offer = sim("vikram", 63000)["goal"]
    assert target_offer["offerApr"] == 8.85
    assert target_offer["lifetimeSavings"] == 729_030
    assert target_offer["monthlySavings"] == 3574


def test_allocation_never_exceeds_cash_and_card_only_target():
    riya = PROFILES["riya"]
    allocation = allocate_paydown_plan(riya["accounts"], 15000)
    assert allocation["allocated"] + allocation["unallocated"] == 15000
    assert allocation["allocated"] <= 15000
    assert find_paydown_for_target(riya["accounts"], riya["inquiries"], 700) == {"amount": 15000, "score": 703}


def test_statement_guard_matches_the_client():
    arjun = PROFILES["arjun"]
    guards = evaluate_card_guard(arjun["accounts"], date(2026, 12, 23))
    urgent = [g for g in guards if g["isUrgent"]]
    assert len(urgent) == 1
    assert urgent[0]["account"]["id"] == "icici-card"
    assert urgent[0]["amountTo30"] == 11000
    assert urgent[0]["amountTo25"] == 18500

    after = evaluate_card_guard(arjun["accounts"], date(2026, 12, 23), {"icici-card": 11000})
    paid = next(g for g in after if g["account"]["id"] == "icici-card")
    assert paid["utilizationPct"] == pytest.approx(30, abs=1e-6)
    assert paid["isUrgent"] is False
    assert paid["isProtected"] is True


def test_report_audit_finds_the_planted_issues():
    expected = {"arjun": 34, "riya": 12, "vikram": 26}
    for slug, points in expected.items():
        report = parse_report(PROFILES[slug]["reportText"])
        assert len(report["accounts"]) >= 5
        issues = detect_anomalies(report)
        assert len(issues) >= 2
        assert points_at_stake(issues) == points

    arjun_issues = detect_anomalies(parse_report(PROFILES["arjun"]["reportText"]))
    assert sorted(i["category"] for i in arjun_issues) == ["duplicate", "ghost_loan", "late_mark"]
    ghost = next(i for i in arjun_issues if i["category"] == "ghost_loan")
    assert ghost["title"] == "Closed loan is still reported as active"
    assert "₹42,000" in ghost["reported"]


def test_low_score_profiles_and_new_to_credit():
    assert calculate_score(PROFILES["meera"]["accounts"], PROFILES["meera"]["inquiries"])["score"] == 450
    assert calculate_score(PROFILES["rohit"]["accounts"], PROFILES["rohit"]["inquiries"])["score"] == 500
    assert calculate_score(PROFILES["farhan"]["accounts"], PROFILES["farhan"]["inquiries"])["score"] == 345

    for slug in ("meera", "rohit", "farhan"):
        p = PROFILES[slug]
        plan = find_plan_for_target(p["accounts"], p["inquiries"], p["goal"]["targetScore"])
        assert plan is not None and plan["score"] >= p["goal"]["targetScore"]
        assert p["reportText"] == ""

    ananya = PROFILES["ananya"]
    assert ananya["accounts"] == []
    assert ananya["inquiries"] == 0
    empty = calculate_score(ananya["accounts"], ananya["inquiries"])
    assert empty["score"] == 0
    assert all(f["points"] == 0 and f["subscore"] == 0 for f in empty["factors"])
    assert sum(f["maxPoints"] for f in empty["factors"]) == pytest.approx(600)
    assert find_plan_for_target(ananya["accounts"], ananya["inquiries"], 650) is None
    assert find_paydown_for_target(ananya["accounts"], ananya["inquiries"], 650) is None

    goal = evaluate_goal(ananya["goal"], ananya["accounts"], 0)
    assert goal["offer"] is None
    assert goal["nextTier"]["label"] == "Sure Base"
    sim = simulate_persona(ananya["accounts"], ananya["inquiries"], ananya["goal"], 25000, False)
    assert sim["projected"]["score"] == 0
    assert sim["targetReached"] is False
    assert evaluate_card_guard(ananya["accounts"], date(2026, 12, 24)) == []
