"""Statement-date utilisation guard, ported from the TypeScript client."""

from datetime import date

from .formatting import add_days


def _amount_to_target(balance: float, limit: float, target_pct: float) -> int:
    import math

    return max(0, math.ceil(balance - limit * (target_pct / 100)))


def evaluate_card_guard(
    accounts: list[dict], today: date, paid_by_card: dict[str, float] | None = None
) -> list[dict]:
    paid_by_card = paid_by_card or {}
    guards: list[dict] = []
    for account in accounts:
        if account.get("status") != "open" or account.get("type") != "credit_card":
            continue
        statement_in_days = account.get("statementInDays", 10)
        statement_date = add_days(today, statement_in_days)
        due_date = add_days(statement_date, 18)
        paid_this_cycle = min(account.get("balance", 0), max(0, paid_by_card.get(account["id"], 0)))
        effective_balance = max(0, account.get("balance", 0) - paid_this_cycle)
        sanctioned = account.get("sanctioned", 0)
        utilization_pct = (effective_balance / sanctioned) * 100 if sanctioned > 0 else 0.0
        amount_to30 = _amount_to_target(effective_balance, sanctioned, 30)
        amount_to25 = _amount_to_target(effective_balance, sanctioned, 25)
        buffer_total = _amount_to_target(account.get("balance", 0), sanctioned, 25)
        is_urgent = statement_in_days <= 5 and utilization_pct > 30
        is_protected = paid_this_cycle > 0 and utilization_pct <= 30
        if utilization_pct <= 30 and not is_urgent:
            tone = "safe"
        elif is_urgent:
            tone = "danger"
        else:
            tone = "watch"

        guards.append(
            {
                "account": account,
                "statementDate": statement_date,
                "dueDate": due_date,
                "daysToStatement": statement_in_days,
                "effectiveBalance": effective_balance,
                "paidThisCycle": paid_this_cycle,
                "utilizationPct": utilization_pct,
                "amountTo30": amount_to30,
                "amountTo25": amount_to25,
                "bufferTotal": buffer_total,
                "isUrgent": is_urgent,
                "isProtected": is_protected,
                "tone": tone,
            }
        )

    guards.sort(key=lambda g: (-int(g["isUrgent"]), g["daysToStatement"]))
    return guards
