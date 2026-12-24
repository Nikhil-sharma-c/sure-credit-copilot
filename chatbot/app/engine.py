"""Deterministic credit engine, ported 1:1 from the TypeScript client.

Weights: 35% payment history, 30% utilisation, 15% credit age, 10% credit mix,
10% new enquiries. The score is an educational estimate, not an official CIBIL score.
"""

from copy import deepcopy
from math import floor

from .formatting import js_round

SCORE_WEIGHTS = {
    "paymentHistory": 0.35,
    "utilization": 0.30,
    "creditAge": 0.15,
    "creditMix": 0.10,
    "inquiries": 0.10,
}

UTIL_CURVE = [(0, 1.0), (10, 0.96), (30, 0.84), (50, 0.55), (70, 0.24), (90, 0.05), (100, 0.0)]
INQUIRY_SCORES = [1.0, 0.86, 0.68, 0.46, 0.26, 0.12]


def emi(principal: float, annual_rate_pct: float, months: int) -> float:
    """Standard reducing-balance EMI."""
    if principal <= 0 or months <= 0:
        return 0.0
    if annual_rate_pct <= 0:
        return principal / months
    r = annual_rate_pct / 1200
    growth = (1 + r) ** months
    return (principal * r * growth) / (growth - 1)


def total_interest(principal: float, annual_rate_pct: float, months: int) -> float:
    payment = emi(principal, annual_rate_pct, months)
    return max(0.0, payment * months - principal)


def utilization_curve(utilization_pct: float) -> float:
    u = min(100.0, max(0.0, utilization_pct))
    for i in range(1, len(UTIL_CURVE)):
        x0, y0 = UTIL_CURVE[i - 1]
        x1, y1 = UTIL_CURVE[i]
        if u <= x1:
            t = (u - x0) / (x1 - x0)
            return y0 + (y1 - y0) * t
    return 0.0


def inquiry_curve(inquiries: float) -> float:
    count = max(0, js_round(inquiries))
    if count >= len(INQUIRY_SCORES):
        return 0.06
    return INQUIRY_SCORES[count]


def card_utilization(account: dict) -> float:
    if account.get("sanctioned", 0) <= 0:
        return 0.0
    return max(0.0, (account.get("balance", 0) / account["sanctioned"]) * 100)


def _payment_subscore(accounts: list[dict]) -> tuple[float, str, int]:
    open_accounts = [a for a in accounts if a.get("status") == "open"]
    if not open_accounts:
        return 0.0, "No active credit accounts", 0
    worst_dpd = max(a.get("dpd", 0) for a in open_accounts)
    base = 1.0
    if worst_dpd >= 90:
        base = 0.08
    elif worst_dpd >= 60:
        base = 0.25
    elif worst_dpd >= 30:
        base = 0.5
    elif worst_dpd >= 1:
        base = 0.85
    late_count = len([a for a in open_accounts if a.get("dpd", 0) > 0])
    value = max(0.05, base - 0.07 * max(0, late_count - 1))
    if worst_dpd == 0:
        detail = f"No late payments across {len(open_accounts)} open account{'s' if len(open_accounts) > 1 else ''}"
    else:
        detail = f"{worst_dpd} DPD on {late_count} account{'s' if late_count > 1 else ''}"
    return value, detail, worst_dpd


def _mix_subscore(open_accounts: list[dict]) -> tuple[float, str]:
    types = {a.get("type") for a in open_accounts}
    if len(types) >= 4:
        value = 1.0
    elif len(types) == 3:
        value = 0.9
    elif len(types) == 2:
        value = 0.72
    elif len(types) == 1:
        value = 0.45
    else:
        value = 0.0

    has_secured = any(a.get("isSecured") for a in open_accounts)
    has_revolving = "credit_card" in types
    has_installment = bool(types & {"personal_loan", "home_loan", "business_loan", "bnpl"})
    if has_secured:
        value += 0.05
    if has_revolving and has_installment:
        value += 0.05
    value = min(1.0, value)

    parts = [f"{len(types)} product type{'s' if len(types) > 1 else ''}"]
    if has_secured:
        parts.append("secured loan")
    if has_revolving and has_installment:
        parts.append("revolving + instalment")
    return value, " · ".join(parts)


def calculate_score(accounts: list[dict], inquiries: float) -> dict:
    if len(accounts) == 0:
        # New-to-credit file: no bureau history yet, so the score shows 0.
        empty_rows = [
            ("paymentHistory", "Payment history", "No credit accounts yet"),
            ("utilization", "Credit utilisation", "No credit cards yet"),
            ("creditAge", "Credit age", "No credit history yet"),
            ("creditMix", "Credit mix", "No loans or cards yet"),
            ("inquiries", "New enquiries", "No credit history yet"),
        ]
        return {
            "score": 0,
            "factors": [
                {
                    "key": key,
                    "label": label,
                    "weight": SCORE_WEIGHTS[key],
                    "subscore": 0.0,
                    "points": 0.0,
                    "maxPoints": SCORE_WEIGHTS[key] * 600,
                    "detail": detail,
                }
                for key, label, detail in empty_rows
            ],
            "utilizationPct": 0.0,
            "highestCardUtilizationPct": 0.0,
            "totalCardBalance": 0.0,
            "totalCardLimit": 0.0,
            "worstDpd": 0,
        }

    open_accounts = [a for a in accounts if a.get("status") == "open"]
    cards = [a for a in open_accounts if a.get("type") == "credit_card"]

    total_card_limit = sum(c.get("sanctioned", 0) for c in cards)
    total_card_balance = sum(c.get("balance", 0) for c in cards)
    utilization_pct = (total_card_balance / total_card_limit) * 100 if total_card_limit > 0 else 0.0
    highest_card_utilization_pct = max((card_utilization(c) for c in cards), default=0.0)

    if cards:
        util_value = 0.55 * utilization_curve(utilization_pct) + 0.45 * utilization_curve(highest_card_utilization_pct)
    else:
        util_value = 0.92

    payment_value, payment_detail, worst_dpd = _payment_subscore(open_accounts)
    avg_age_months = (
        sum(a.get("openedMonths", 0) for a in open_accounts) / len(open_accounts) if open_accounts else 0.0
    )
    age_value = min(1.0, avg_age_months / 96)
    mix_value, mix_detail = _mix_subscore(open_accounts)
    inquiry_value = inquiry_curve(inquiries)

    rows = [
        ("paymentHistory", "Payment history", payment_value, payment_detail),
        (
            "utilization",
            "Credit utilisation",
            util_value,
            f"Overall {js_round(utilization_pct)}% · highest card {js_round(highest_card_utilization_pct)}%"
            if cards
            else "No credit cards linked",
        ),
        (
            "creditAge",
            "Credit age",
            age_value,
            f"Average age {js_round(avg_age_months)} months" if open_accounts else "No active accounts",
        ),
        ("creditMix", "Credit mix", mix_value, mix_detail),
        (
            "inquiries",
            "New enquiries",
            inquiry_value,
            f"{max(0, js_round(inquiries))} hard {'enquiry' if js_round(inquiries) == 1 else 'enquiries'} in 12 months",
        ),
    ]

    factors = []
    for key, label, value, detail in rows:
        weight = SCORE_WEIGHTS[key]
        factors.append(
            {
                "key": key,
                "label": label,
                "weight": weight,
                "subscore": value,
                "points": weight * value * 600,
                "maxPoints": weight * 600,
                "detail": detail,
            }
        )

    raw_score = 300 + sum(f["points"] for f in factors)
    score = js_round(min(900.0, max(300.0, raw_score)))

    return {
        "score": score,
        "factors": factors,
        "utilizationPct": utilization_pct,
        "highestCardUtilizationPct": highest_card_utilization_pct,
        "totalCardBalance": total_card_balance,
        "totalCardLimit": total_card_limit,
        "worstDpd": worst_dpd,
    }


def goal_account(goal: dict, accounts: list[dict]) -> dict | None:
    return next((a for a in accounts if a.get("id") == goal.get("accountId")), None)


def evaluate_goal(goal: dict, accounts: list[dict], score: int) -> dict:
    account = goal_account(goal, accounts)
    principal = account.get("balance", 0) if account else 0
    tenure_months = account.get("remainingMonths", 0) if account else 0
    current_apr = account.get("apr", 0) if account else 0

    tiers = goal.get("tiers", [])
    offer = next((t for t in sorted(tiers, key=lambda t: -t["minScore"]) if score >= t["minScore"]), None)
    next_tier = next((t for t in sorted(tiers, key=lambda t: t["minScore"]) if score < t["minScore"]), None)

    offer_apr = offer["apr"] if offer else current_apr
    current_emi = emi(principal, current_apr, tenure_months)
    offer_emi = emi(principal, offer_apr, tenure_months)
    current_interest = total_interest(principal, current_apr, tenure_months)
    offer_interest = total_interest(principal, offer_apr, tenure_months)

    return {
        "principal": principal,
        "tenureMonths": tenure_months,
        "currentApr": current_apr,
        "offerApr": offer_apr,
        "offer": offer,
        "currentEmi": js_round(current_emi),
        "offerEmi": js_round(offer_emi),
        "monthlySavings": max(0, js_round(current_emi - offer_emi)),
        "currentInterest": js_round(current_interest),
        "offerInterest": js_round(offer_interest),
        "lifetimeSavings": max(0, js_round(current_interest - offer_interest)),
        "nextTier": next_tier,
        "pointsToNextTier": max(0, next_tier["minScore"] - score) if next_tier else 0,
    }


def _paydown_remainder_targets(accounts: list[dict]) -> list[dict]:
    targets = [
        a
        for a in accounts
        if a.get("status") == "open"
        and a.get("balance", 0) > 0
        and a.get("type") in {"credit_card", "bnpl", "personal_loan"}
    ]
    targets.sort(key=lambda a: (-a.get("apr", 0), -card_utilization(a)))
    return targets


def _clone_accounts(accounts: list[dict]) -> list[dict]:
    return [deepcopy(a) for a in accounts]


def allocate_to_cards(accounts: list[dict], amount: float) -> dict:
    """Put money against credit cards, highest utilisation first (What-if Studio)."""
    nxt = _clone_accounts(accounts)
    cash = max(0, js_round(amount))
    allocated = 0

    cards = [a for a in nxt if a.get("status") == "open" and a.get("type") == "credit_card" and a.get("balance", 0) > 0]
    cards.sort(key=lambda a: (-card_utilization(a), -a.get("apr", 0)))

    for card in cards:
        if cash <= 0:
            break
        pay = min(cash, card["balance"])
        card["balance"] -= pay
        cash -= pay
        allocated += pay

    return {"accounts": nxt, "allocated": allocated, "unallocated": cash, "cardPaydown": allocated}


def allocate_paydown_plan(accounts: list[dict], amount: float) -> dict:
    """Greedy paydown engine: overdue first, then cards to 30%, then highest APR."""
    nxt = _clone_accounts(accounts)
    cash = max(0, js_round(amount))
    allocated = 0
    card_paydown = 0

    # Step 1: cure overdue amounts on 1-29 DPD accounts.
    overdue_accounts = [a for a in nxt if a.get("status") == "open" and a.get("overdue", 0) > 0]
    overdue_accounts.sort(key=lambda a: (-a.get("dpd", 0), -a.get("apr", 0)))
    for account in overdue_accounts:
        if cash <= 0:
            break
        pay = min(cash, account["overdue"])
        if pay <= 0:
            continue
        account["overdue"] -= pay
        account["balance"] = max(0, account["balance"] - pay)
        if account["overdue"] <= 0:
            account["overdue"] = 0
            account["dpd"] = 0
        cash -= pay
        allocated += pay

    # Step 2: bring cards above 30% down to 30%, worst first.
    high_cards = [
        a for a in nxt if a.get("status") == "open" and a.get("type") == "credit_card" and card_utilization(a) > 30
    ]
    high_cards.sort(key=lambda a: -card_utilization(a))
    for card in high_cards:
        if cash <= 0:
            break
        target = floor(card["sanctioned"] * 0.3)
        need = max(0, card["balance"] - target)
        if need <= 0:
            continue
        pay = min(cash, need)
        card["balance"] -= pay
        cash -= pay
        allocated += pay
        card_paydown += pay

    # Step 3: remainder to highest-APR revolving balance, then unsecured loans.
    if cash > 0:
        for account in _paydown_remainder_targets(nxt):
            if cash <= 0:
                break
            pay = min(cash, account["balance"])
            if pay <= 0:
                continue
            account["balance"] -= pay
            if account.get("type") == "credit_card":
                card_paydown += pay
            cash -= pay
            allocated += pay

    return {"accounts": nxt, "allocated": allocated, "unallocated": cash, "cardPaydown": card_paydown}


def build_paydown_steps(original: list[dict], planned: list[dict], amount: float) -> list[dict]:
    steps: list[dict] = []

    # Overdue first.
    for before in sorted(original, key=lambda a: (-a.get("dpd", 0), -a.get("apr", 0))):
        if before.get("overdue", 0) <= 0:
            continue
        after = next((a for a in planned if a["id"] == before["id"]), None)
        if not after:
            continue
        cleared = min(before["overdue"], before["overdue"] - after["overdue"])
        if cleared <= 0:
            continue
        steps.append(
            {
                "id": f"overdue-{before['id']}",
                "priority": 1,
                "accountId": before["id"],
                "accountName": f"{before['lender']} {before['product']}",
                "amount": cleared,
                "title": f"Clear {'part of the ' if cleared < before['overdue'] else 'the '}overdue",
                "reason": "Overdue amounts on a 1–29 DPD account can roll into a 30+ DPD mark. Cure this first.",
                "complete": after["overdue"] == 0,
            }
        )

    # Card utilisation rescue contributions.
    cards = [
        a for a in original if a.get("status") == "open" and a.get("type") == "credit_card" and card_utilization(a) > 30
    ]
    cards.sort(key=lambda a: -card_utilization(a))
    for before in cards:
        after = next((a for a in planned if a["id"] == before["id"]), None)
        if not after:
            continue
        paid = max(0, before["balance"] - after["balance"])
        if paid <= 0:
            continue
        target = floor(before["sanctioned"] * 0.3)
        need = max(0, before["balance"] - target)
        rescue_share = min(paid, need)
        if rescue_share <= 0:
            continue
        hit_target = card_utilization(after) <= 30
        steps.append(
            {
                "id": f"util-{before['id']}",
                "priority": 2,
                "accountId": before["id"],
                "accountName": f"{before['lender']} {before['product']}",
                "amount": rescue_share,
                "title": (
                    f"Bring {before['product']} under 30%"
                    if hit_target
                    else f"Pull {before['product']} down from {js_round(card_utilization(before))}%"
                ),
                "reason": (
                    f"A {js_round(card_utilization(before))}% balance costs score on both the overall and per-card ratio. "
                    f"{js_round(card_utilization(after))}% clears that penalty."
                    if hit_target
                    else f"This card is your highest-utilisation account at {js_round(card_utilization(before))}%. "
                    "Even a partial paydown improves both ratios."
                ),
                "complete": hit_target,
            }
        )

    # Remainder sweep.
    for after in planned:
        before = next((a for a in original if a["id"] == after["id"]), None)
        if not before:
            continue
        paid = max(0, before["balance"] - after["balance"])
        if paid <= 0:
            continue
        overdue_part = min(before.get("overdue", 0), paid)
        accounted = overdue_part
        if before.get("type") == "credit_card" and card_utilization(before) > 30:
            accounted += min(
                max(0, paid - overdue_part),
                max(0, before["balance"] - floor(before["sanctioned"] * 0.3)),
            )
        extra = paid - accounted
        if extra <= 0:
            continue
        steps.append(
            {
                "id": f"apr-{before['id']}",
                "priority": 3,
                "accountId": before["id"],
                "accountName": f"{before['lender']} {before['product']}",
                "amount": extra,
                "title": (
                    f"Push {before['product']} below 30%"
                    if before.get("type") == "credit_card"
                    else f"Prepay {before['lender']} {before['product']}"
                ),
                "reason": f"{before.get('apr', 0)}% APR is the most expensive remaining balance. Extra rupees here save the most interest.",
                "complete": after.get("balance", 0) == 0,
            }
        )

    steps.sort(key=lambda s: s["priority"])
    return steps


def simulate_persona(
    accounts: list[dict], inquiries: int, goal: dict, extra_paydown: float, hard_inquiry: bool
) -> dict:
    current = calculate_score(accounts, inquiries)
    allocation = allocate_to_cards(accounts, extra_paydown)
    inquiry_count = inquiries + (1 if hard_inquiry else 0)
    projected = calculate_score(allocation["accounts"], inquiry_count)
    before_goal = evaluate_goal(goal, accounts, current["score"])
    goal_after = evaluate_goal(goal, allocation["accounts"], projected["score"])

    return {
        "current": current,
        "projected": projected,
        "accountsAfter": allocation["accounts"],
        "allocation": {k: allocation[k] for k in ("allocated", "unallocated", "cardPaydown")},
        "scoreGain": projected["score"] - current["score"],
        "inquiryCount": inquiry_count,
        "goal": goal_after,
        "beforeGoal": before_goal,
        "targetGap": max(0, goal["targetScore"] - projected["score"]),
        "targetReached": projected["score"] >= goal["targetScore"],
        "targetReachedBefore": current["score"] >= goal["targetScore"],
    }


def find_paydown_for_target(accounts: list[dict], inquiries: int, target_score: int) -> dict | None:
    """Smallest card-only paydown (₹1,000 steps) that reaches the target score."""
    max_cards = sum(
        a.get("balance", 0) for a in accounts if a.get("status") == "open" and a.get("type") == "credit_card"
    )
    amount = 0
    while amount <= max_cards:
        result = allocate_to_cards(accounts, amount)
        score = calculate_score(result["accounts"], inquiries)["score"]
        if score >= target_score:
            return {"amount": amount, "score": score}
        amount += 1000
    return None


def find_plan_for_target(accounts: list[dict], inquiries: int, target_score: int) -> dict | None:
    """Smallest full-plan budget (₹1,000 steps) that reaches the target score."""
    max_budget = sum(
        a.get("balance", 0) for a in accounts if a.get("status") == "open" and a.get("type") == "credit_card"
    ) + sum(a.get("overdue", 0) for a in accounts if a.get("status") == "open")
    amount = 0
    while amount <= max_budget:
        result = allocate_paydown_plan(accounts, amount)
        score = calculate_score(result["accounts"], inquiries)["score"]
        if score >= target_score:
            return {"amount": amount, "score": score}
        amount += 1000
    return None
