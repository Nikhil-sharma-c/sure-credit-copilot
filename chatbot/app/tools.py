"""LangChain tools that expose the deterministic credit engine to the LLM.

Every figure the model can talk about comes from one of these tools.
Each tool also appends a trace record, which the graph uses to build a safe CTA.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from langchain_core.tools import tool

from .engine import (
    allocate_paydown_plan,
    allocate_to_cards,
    build_paydown_steps,
    calculate_score,
    card_utilization,
    evaluate_goal,
    find_paydown_for_target,
    find_plan_for_target,
    simulate_persona,
)
from .formatting import inr, js_round, short_date
from .guard import evaluate_card_guard
from .knowledge import check_loan_readiness as build_readiness, lookup_knowledge
from .report_audit import detect_anomalies, parse_report, points_at_stake

@dataclass
class ChatContext:
    profile: dict
    today: date
    first_name: str = ""
    trace: list[dict] = field(default_factory=list)
    agent_calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0

    def record(self, name: str, args: dict, result: dict) -> None:
        self.trace.append({"name": name, "args": args, "result": result})


def _json(payload: Any) -> str:
    return json.dumps(payload, ensure_ascii=False)


def _accounts(profile: dict) -> list[dict]:
    return profile.get("accounts") or []


def _goal(profile: dict) -> dict:
    return profile.get("goal") or {}


def _offer_brief(evaluation: dict) -> dict:
    return {
        "label": evaluation["offer"]["label"] if evaluation.get("offer") else None,
        "apr": evaluation["offerApr"],
        "currentApr": evaluation["currentApr"],
        "emi": evaluation["offerEmi"],
        "currentEmi": evaluation["currentEmi"],
        "monthlySavings": evaluation["monthlySavings"],
        "lifetimeSavings": evaluation["lifetimeSavings"],
        "tenureMonths": evaluation["tenureMonths"],
    }


def _card_rows(accounts: list[dict]) -> list[dict]:
    return [
        {
            "id": a["id"],
            "card": f"{a['lender']} {a['product']}",
            "last4": a.get("last4", ""),
            "type": a.get("type"),
            "status": a.get("status"),
            "sanctioned": a.get("sanctioned", 0),
            "balance": a.get("balance", 0),
            "apr": a.get("apr", 0),
            "dpd": a.get("dpd", 0),
            "overdue": a.get("overdue", 0),
            "utilizationPct": round(card_utilization(a), 1) if a.get("type") == "credit_card" else None,
        }
        for a in accounts
        if a.get("status") == "open"
    ]


def _steps_brief(steps: list[dict]) -> list[dict]:
    return [
        {
            "priority": s["priority"],
            "account": s["accountName"],
            "amount": s["amount"],
            "amountText": inr(s["amount"]),
            "title": s["title"],
            "reason": s["reason"],
            "complete": s["complete"],
        }
        for s in steps
    ]


def _snapshot(profile: dict, today: date) -> dict:
    accounts = _accounts(profile)
    inquiries = profile.get("inquiries", 0)
    goal = _goal(profile)
    current = calculate_score(accounts, inquiries)
    goal_today = evaluate_goal(goal, accounts, current["score"])
    guards = evaluate_card_guard(accounts, today)
    report = parse_report(profile.get("reportText", "") or "")
    issues = detect_anomalies(report)

    return {
        "profile": profile.get("name", ""),
        "asOf": today.isoformat(),
        "score": current["score"],
        "scoreNote": "Educational estimate on a 300-900 scale, not an official CIBIL score.",
        "utilizationPct": round(current["utilizationPct"], 1),
        "highestCardUtilizationPct": round(current["highestCardUtilizationPct"], 1),
        "totalCardBalance": current["totalCardBalance"],
        "totalCardLimit": current["totalCardLimit"],
        "factors": [
            {
                "label": f["label"],
                "weightPct": js_round(f["weight"] * 100),
                "pointsEarned": round(f["points"], 1),
                "pointsMax": js_round(f["maxPoints"]),
                "detail": f["detail"],
            }
            for f in current["factors"]
        ],
        "targetScore": goal.get("targetScore"),
        "targetWhy": profile.get("targetWhy", ""),
        "refinanceGoal": {
            "label": goal.get("label", ""),
            "outstanding": goal_today["principal"],
            "currentApr": goal_today["currentApr"],
            "tenureMonths": goal_today["tenureMonths"],
            "currentEmi": goal_today["currentEmi"],
            "targetPromise": goal.get("targetPromise", ""),
            "feeNote": goal.get("feeNote", ""),
        },
        "offerToday": _offer_brief(goal_today),
        "nextTier": goal_today.get("nextTier"),
        "pointsToNextTier": goal_today["pointsToNextTier"],
        "statementGuard": [
            {
                "card": f"{g['account']['lender']} {g['account']['product']}",
                "statementDate": short_date(g["statementDate"]),
                "daysToStatement": g["daysToStatement"],
                "utilizationPct": js_round(g["utilizationPct"]),
                "payToReach30Pct": g["amountTo30"],
                "payToReach25Pct": g["amountTo25"],
                "isUrgent": g["isUrgent"],
            }
            for g in guards
        ],
        "reportIssues": [
            {"title": i["title"], "category": i["category"], "points": i["points"]} for i in issues
        ],
        "reportPointsAtStake": points_at_stake(issues),
        "accounts": _card_rows(accounts),
    }


def build_tools(ctx: ChatContext) -> list:
    """Create one set of tools bound to this request's profile and date."""
    profile = ctx.profile
    accounts = _accounts(profile)
    inquiries = profile.get("inquiries", 0)
    goal = _goal(profile)
    today = ctx.today

    @tool
    def get_profile_snapshot() -> str:
        """Return today's full snapshot: score, score factors, cards, refinance offer, statement guard and report issues. Call this first for general questions such as 'tell me about my profile'."""
        payload = _snapshot(profile, today)
        ctx.record("get_profile_snapshot", {}, {"score": payload["score"]})
        return _json(payload)

    @tool
    def simulate_what_if(extra_card_paydown_inr: int = 0, hard_inquiry: bool = False) -> str:
        """Run the What-if Studio model. It pays down credit cards (highest utilisation first) and can add one hard enquiry for a new loan application.

        Args:
            extra_card_paydown_inr: One-time rupees paid toward credit cards. Use 0 for no paydown. Use the amount the user mentions.
            hard_inquiry: True to simulate applying for a new loan or card today.
        """
        requested = max(0, js_round(extra_card_paydown_inr))
        target_max = js_round(calculate_score(accounts, inquiries)["totalCardBalance"])
        applied = min(requested, target_max)
        sim = simulate_persona(accounts, inquiries, goal, applied, hard_inquiry)
        cards_paid = []
        for before in accounts:
            if before.get("type") != "credit_card" or before.get("status") != "open":
                continue
            after = next((a for a in sim["accountsAfter"] if a["id"] == before["id"]), None)
            if not after:
                continue
            paid = before["balance"] - after["balance"]
            if paid > 0:
                cards_paid.append(
                    {
                        "card": f"{before['lender']} {before['product']}",
                        "paid": paid,
                        "utilizationBeforePct": js_round(card_utilization(before)),
                        "utilizationAfterPct": js_round(card_utilization(after)),
                    }
                )
        today_offer = sim["beforeGoal"]
        projected_offer = sim["goal"]
        payload = {
            "requestedAmount": requested,
            "amountApplied": applied,
            "clampedToCardBalance": requested > target_max,
            "unallocated": sim["allocation"]["unallocated"],
            "hardInquiry": hard_inquiry,
            "currentScore": sim["current"]["score"],
            "projectedScore": sim["projected"]["score"],
            "scoreChange": sim["scoreGain"],
            "targetScore": goal.get("targetScore"),
            "targetReached": sim["targetReached"],
            "pointsToTarget": sim["targetGap"],
            "cardsPaid": cards_paid,
            "offerToday": _offer_brief(today_offer),
            "projectedOffer": _offer_brief(projected_offer),
            "extraLifetimeSavingVsToday": max(0, projected_offer["lifetimeSavings"] - today_offer["lifetimeSavings"]),
            "note": "Score is a transparent estimate. EMI and interest use the reducing-balance formula over the remaining tenure.",
        }
        if hard_inquiry:
            without = simulate_persona(accounts, inquiries, goal, applied, False)
            payload["inquiryCostPoints"] = without["projected"]["score"] - sim["projected"]["score"]
        ctx.record("simulate_what_if", {"extra_card_paydown_inr": applied, "hard_inquiry": hard_inquiry}, payload)
        return _json(payload)

    @tool
    def plan_paydown(budget_inr: int = 25000) -> str:
        """Build the Smart Paydown Plan for a cash budget. Order: clear overdue amounts on 1-29 DPD accounts, bring cards above 30% down to 30%, then send any remainder to the highest-APR balance.

        Args:
            budget_inr: Cash available for the plan in rupees. Defaults to 25000 when the user gives no amount.
        """
        budget = max(0, js_round(budget_inr))
        allocation = allocate_paydown_plan(accounts, budget)
        steps = build_paydown_steps(accounts, allocation["accounts"], budget)
        current = calculate_score(accounts, inquiries)
        projected = calculate_score(allocation["accounts"], inquiries)
        before_goal = evaluate_goal(goal, accounts, current["score"])
        after_goal = evaluate_goal(goal, allocation["accounts"], projected["score"])
        payload = {
            "budget": budget,
            "allocated": allocation["allocated"],
            "unallocated": allocation["unallocated"],
            "currentScore": current["score"],
            "projectedScore": projected["score"],
            "scoreChange": projected["score"] - current["score"],
            "targetScore": goal.get("targetScore"),
            "targetReached": projected["score"] >= goal.get("targetScore", 0),
            "steps": _steps_brief(steps),
            "offerToday": _offer_brief(before_goal),
            "offerAfter": _offer_brief(after_goal),
            "noActionNeeded": len(steps) == 0,
        }
        ctx.record("plan_paydown", {"budget_inr": budget}, payload)
        return _json(payload)

    @tool
    def find_target_plan(card_only: bool = False) -> str:
        """Find the smallest paydown that reaches the profile's target score. Use plan mode (card_only=False) for 'how do I reach my target', and card_only=True only if the user asks about paying cards only.

        Args:
            card_only: Limit the search to credit-card paydowns only.
        """
        target_score = goal.get("targetScore", 0)
        if card_only:
            found = find_paydown_for_target(accounts, inquiries, target_score)
            allocation = allocate_to_cards(accounts, found["amount"]) if found else None
        else:
            found = find_plan_for_target(accounts, inquiries, target_score)
            allocation = allocate_paydown_plan(accounts, found["amount"]) if found else None

        if not found or not allocation:
            if not accounts:
                message = "This profile is new to credit with no credit accounts yet. The score shows 0 and there is no card or loan to pay down. Tell the user to start with one small card, keep use under 30% and pay every bill on time."
            elif card_only:
                message = "Paying down cards alone does not reach the target in this model. Clear overdue amounts first or use the full plan."
            else:
                message = "No paydown within card balances and overdue amounts reaches the target in this model. Suggest keeping statements on time and re-checking after the next billing cycle."
            payload = {
                "reachable": False,
                "targetScore": target_score,
                "message": message,
            }
            ctx.record("find_target_plan", {"card_only": card_only}, payload)
            return _json(payload)

        steps = build_paydown_steps(accounts, allocation["accounts"], found["amount"])
        current = calculate_score(accounts, inquiries)
        after_goal = evaluate_goal(goal, allocation["accounts"], found["score"])
        before_goal = evaluate_goal(goal, accounts, current["score"])
        payload = {
            "reachable": True,
            "targetScore": target_score,
            "amount": found["amount"],
            "amountText": inr(found["amount"]),
            "currentScore": current["score"],
            "projectedScore": found["score"],
            "scoreChange": found["score"] - current["score"],
            "cardOnly": card_only,
            "steps": _steps_brief(steps),
            "offerToday": _offer_brief(before_goal),
            "offerAtTarget": _offer_brief(after_goal),
            "targetPromise": goal.get("targetPromise", ""),
        }
        ctx.record("find_target_plan", {"card_only": card_only}, payload)
        return _json(payload)

    @tool
    def statement_guard() -> str:
        """Check every credit card's statement date, utilisation and the exact paydown needed to bring it to 30% (or 25%) before the statement is generated. Use for 'when should I pay', 'due date', 'statement' or 'utilisation' questions."""
        guards = evaluate_card_guard(accounts, today)
        payload = {
            "today": today.isoformat(),
            "note": "Bureaus typically record the balance shown on the statement date, not the payment due date. Paying 2-3 days before the statement date helps the payment settle in time.",
            "cards": [
                {
                    "card": f"{g['account']['lender']} {g['account']['product']}",
                    "last4": g["account"].get("last4", ""),
                    "statementDate": short_date(g["statementDate"]),
                    "statementDateIso": g["statementDate"].isoformat(),
                    "dueDate": short_date(g["dueDate"]),
                    "daysToStatement": g["daysToStatement"],
                    "balance": g["account"]["balance"],
                    "sanctioned": g["account"]["sanctioned"],
                    "utilizationPct": js_round(g["utilizationPct"]),
                    "amountTo30": g["amountTo30"],
                    "amountTo30Text": inr(g["amountTo30"]),
                    "amountTo25": g["amountTo25"],
                    "isUrgent": g["isUrgent"],
                    "status": "urgent" if g["isUrgent"] else ("under 30%" if g["utilizationPct"] <= 30 else "watch"),
                }
                for g in guards
            ],
            "urgentCount": len([g for g in guards if g["isUrgent"]]),
        }
        ctx.record("statement_guard", {}, {"urgentCount": payload["urgentCount"]})
        return _json(payload)

    @tool
    def report_issues() -> str:
        """List the errors found in the profile's sample bureau report (ghost loans, wrong late marks, duplicates, wrong Settled tags, over-limit balances) with evidence, remedy and indicative points. Use for any report, error, dispute or audit question."""
        report = parse_report(profile.get("reportText", "") or "")
        issues = detect_anomalies(report)
        payload = {
            "bureau": report["bureau"],
            "reportDate": report["reportDate"],
            "reportedScore": report["score"],
            "issueCount": len(issues),
            "totalPoints": points_at_stake(issues),
            "issues": [
                {
                    "title": i["title"],
                    "category": i["category"],
                    "severity": i["severity"],
                    "points": i["points"],
                    "reported": i["reported"],
                    "correct": i["correct"],
                    "why": i["why"],
                    "remedy": i["remedy"],
                }
                for i in issues
            ],
            "disputeNote": "The Report Audit tab drafts the dispute letter. The lender has 21 days to verify the entry, and the bureau must resolve the dispute within 30 calendar days in total. After 30 days the borrower is entitled to ₹100 per day as compensation and can escalate through the RBI Complaint Management System (CMS).",
        }
        ctx.record("report_issues", {}, {"issueCount": len(issues), "totalPoints": points_at_stake(issues)})
        return _json(payload)

    @tool
    def explain_score_model() -> str:
        """Explain how the score estimate is built: weights, the profile's points per factor, and why it differs from an official CIBIL score. Use for 'why is my score different', 'how is the score calculated' or 'weight' questions."""
        current = calculate_score(accounts, inquiries)
        before_goal = evaluate_goal(goal, accounts, current["score"])
        payload = {
            "score": current["score"],
            "scale": "300-900",
            "weights": {
                "paymentHistory": "35%",
                "utilization": "30%",
                "creditAge": "15%",
                "creditMix": "10%",
                "inquiries": "10%",
            },
            "factors": [
                {
                    "label": f["label"],
                    "weightPct": js_round(f["weight"] * 100),
                    "pointsEarned": round(f["points"], 1),
                    "pointsMax": js_round(f["maxPoints"]),
                    "detail": f["detail"],
                }
                for f in current["factors"]
            ],
            "note": "This is a transparent educational estimate, not an official CIBIL score. No Indian bureau publishes its exact formula or weights; the weights shown are transparent industry approximations used by this app. Rupee numbers are exact for the inputs shown because they use the standard reducing-balance EMI formula.",
            "offerToday": _offer_brief(before_goal),
        }
        ctx.record("explain_score_model", {}, {"score": current["score"]})
        return _json(payload)

    @tool
    def finance_knowledge(question: str = "") -> str:
        """Look up Indian credit bureau rules, score bands, score factors, business credit (CCR and CMR), underwriting (income, FOIR, savings, ITR, GST), common myths and dispute timelines. Use for general finance or 'why' questions that are not about this profile's accounts.

        Args:
            question: The user's question or topic keywords, for example 'bureaus', 'minimum due', 'GST red flags' or 'CMR'.
        """
        payload = lookup_knowledge(question)
        ctx.record("finance_knowledge", {"question": question}, {"topic": payload.get("topic")})
        return _json(payload)

    @tool
    def check_loan_readiness(loan_amount_inr: int = 0) -> str:
        """Run the two-track readiness check for this profile: Track A bureau health (score band) and Track B underwriting health (income, existing EMIs, FOIR). Use for 'will I get a loan', 'am I eligible', 'how much can I borrow' or FOIR questions.

        Args:
            loan_amount_inr: Rupees for a new loan when the user names an amount. Use 0 for the refinance goal on file or for first-loan readiness without an amount.
        """
        payload = build_readiness(profile, loan_amount_inr)
        ctx.record("check_loan_readiness", {"loan_amount_inr": loan_amount_inr}, {"foirPct": payload.get("foirPct")})
        return _json(payload)

    return [
        get_profile_snapshot,
        simulate_what_if,
        plan_paydown,
        find_target_plan,
        statement_guard,
        report_issues,
        explain_score_model,
        finance_knowledge,
        check_loan_readiness,
    ]
