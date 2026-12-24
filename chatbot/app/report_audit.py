"""Bureau report parser and anomaly rules, ported from the TypeScript client."""

import re

from .formatting import inr


def _to_number(value: str | None) -> float:
    if not value:
        return 0
    cleaned = re.sub(r"[^0-9.]", "", value)
    try:
        return float(cleaned) if cleaned else 0.0
    except ValueError:
        return 0.0


def _clean_last4(value: str) -> str:
    digits = re.sub(r"\D", "", value)
    return digits[-4:] if digits else "----"


def parse_report(text: str) -> dict:
    normalized = text.replace("\r", " ").replace("\u00a0", " ")
    header = re.sub(r"\s+", " ", re.split(r"ACCOUNT\s*:", normalized, maxsplit=1, flags=re.I)[0] or "")

    def first(label: str) -> str:
        match = re.search(
            rf"{label}\s*:\s*(.*?)(?=\s+(?:BUREAU|REPORT DATE|NAME|SCORE)\s*:|$)",
            header,
            flags=re.I,
        )
        return match.group(1).strip() if match else ""

    bureau = first("BUREAU") or "CIBIL"
    report_date = first("REPORT DATE") or "—"
    name = first("NAME") or "Account holder"
    score = _to_number(first("SCORE"))

    blocks = re.split(r"ACCOUNT\s*:", normalized, flags=re.I)[1:]
    accounts = []
    for index, block in enumerate(blocks):
        flat = re.sub(r"\s+", " ", block).strip()
        parts = [p.strip() for p in flat.split("|")]
        lender = parts[0] if len(parts) > 0 else ""
        product = parts[1] if len(parts) > 1 else "Credit account"
        last4 = _clean_last4(parts[2] if len(parts) > 2 else "")
        kind = parts[3] if len(parts) > 3 else ""
        status_raw = (parts[4] if len(parts) > 4 else "OPEN").upper()
        remainder = " | ".join(parts[5:])

        sanctioned_match = re.search(r"SANCTIONED\s+([\d,]+)", remainder, flags=re.I)
        balance_match = re.search(r"CURRENT BALANCE\s+([\d,]+)", remainder, flags=re.I)
        dpd_match = re.search(r"\bDPD\s+(\d+)", remainder, flags=re.I)
        opened_match = re.search(r"OPENED\s+(\d{2}/\d{4})", remainder, flags=re.I)
        closed_match = re.search(r"CLOSED(?!\s*\|)\s+(\d{2}/\d{4})", remainder, flags=re.I)
        remarks_match = re.search(r"REMARKS\s*:\s*(.*)$", remainder, flags=re.I)

        closed_date = closed_match.group(1) if closed_match else None
        closed_by_status = status_raw.startswith("CLOSED") or status_raw == "SETTLED"
        status = "CLOSED" if (closed_by_status or closed_date) else "OPEN"
        if not closed_date:
            in_status = re.search(r"CLOSED\s+(\d{2}/\d{4})", status_raw, flags=re.I)
            closed_date = in_status.group(1) if in_status else None

        accounts.append(
            {
                "id": f"acct-{index + 1}",
                "lender": lender,
                "product": product,
                "last4": last4,
                "kind": kind,
                "status": status,
                "sanctioned": _to_number(sanctioned_match.group(1) if sanctioned_match else None),
                "balance": _to_number(balance_match.group(1) if balance_match else None),
                "dpd": _to_number(dpd_match.group(1) if dpd_match else None),
                "opened": opened_match.group(1) if opened_match else "—",
                "closed": closed_date,
                "remarks": remarks_match.group(1).strip() if remarks_match else "",
                "raw": flat,
            }
        )

    return {"bureau": bureau, "reportDate": report_date, "name": name, "score": score, "accounts": accounts}


def _account_label(account: dict) -> str:
    return f"{account['lender']} {account['product']} ({account['last4']})"


def _has_paid_on_time_remark(remarks: str) -> bool:
    return bool(
        re.search(
            r"PAID\s+(?:\d{2}/\d{2}/\d{4}\s+)?(BEFORE|ON)\s+(THE\s+)?DUE|PAID\s+ON\s+TIME|PAID\s+BEFORE\s+DUE",
            remarks,
            flags=re.I,
        )
    )


def detect_anomalies(report: dict) -> list[dict]:
    issues: list[dict] = []
    accounts = report["accounts"]

    # 1. Ghost active loan / stale balance on a closed account.
    for a in accounts:
        remarks_active = bool(re.search(r"\bACTIVE\b", a["remarks"], flags=re.I)) and not re.search(
            r"INACTIVE", a["remarks"], flags=re.I
        )
        closed = a["status"] == "CLOSED"
        open_but_says_closed = a["status"] == "OPEN" and bool(re.search(r"\bCLOSED\b", a["remarks"], flags=re.I))
        ghost = (closed and (a["balance"] > 0 or remarks_active)) or open_but_says_closed
        if not ghost:
            continue

        bits = []
        if closed:
            bits.append(f'status is "Closed{f" {a["closed"]}" if a["closed"] else ""}"')
        else:
            bits.append('status is "Open" while remarks say "Closed"')
        if a["balance"] > 0:
            bits.append(f"{inr(a['balance'])} is still shown as outstanding")
        if remarks_active:
            bits.append('remarks still say "Active"')

        issues.append(
            {
                "id": f"ghost-{a['id']}",
                "accountId": a["id"],
                "category": "ghost_loan",
                "severity": "high",
                "title": "Loan is repaid, but reported as open"
                if open_but_says_closed
                else "Closed loan is still reported as active",
                "reported": f"{_account_label(a)}: {'; '.join(bits)}.",
                "correct": (
                    f'The loan was closed{f" in {a["closed"]}" if a["closed"] else ""}. Status should be "Closed" and outstanding should be ₹0.'
                    if a["balance"] > 0
                    else 'The loan is closed. Status should be "Closed" with no active remarks.'
                ),
                "why": "An active balance on a repaid loan inflates your reported debt. It can hold your score down and block a future loan.",
                "remedy": 'Remove the active status, set the outstanding amount to ₹0, and mark the account "Closed".',
                "points": 18 if a["balance"] > 0 else 10,
                "confidence": 0.94,
            }
        )

    # 2. Late mark contradicted by payment remarks (or reported on a closed account).
    for a in accounts:
        if a["dpd"] <= 0:
            continue
        contradicted = _has_paid_on_time_remark(a["remarks"])
        on_closed = a["status"] == "CLOSED" and not re.search(
            r"\bPAID\s+LATE|NACH\s+RETURN|BUREAU\s+CONFIRMED", a["remarks"], flags=re.I
        )
        if not contradicted and not on_closed:
            continue

        issues.append(
            {
                "id": f"late-{a['id']}",
                "accountId": a["id"],
                "category": "late_mark",
                "severity": "high" if a["dpd"] >= 30 else "medium",
                "title": "Late payment mark does not match the payment record",
                "reported": f"{_account_label(a)} shows {int(a['dpd'])} DPD{' on a closed account' if a['status'] == 'CLOSED' else ''}.",
                "correct": (
                    f'Your remark says "{a["remarks"]}". The payment was made on time, so this period should show 0 DPD.'
                    if contradicted
                    else f'The account is closed{f" ({a["closed"]})" if a["closed"] else ""}. No overdue mark should remain on it.'
                ),
                "why": "Payment history carries 35% weight in the score model. A wrong late mark can cost more than a card paydown.",
                "remedy": f"Ask the lender to correct DPD to 0 for the affected month{'s' if a['dpd'] >= 30 else ''}, and attach the payment proof.",
                "points": 12 if a["dpd"] >= 30 else 8,
                "confidence": 0.91 if contradicted else 0.8,
            }
        )

    # 3. Duplicate trade lines.
    seen: dict[str, dict] = {}
    for a in accounts:
        key = f"{a['lender'].lower()}|{a['last4']}|{a['product'].lower()}"
        original = seen.get(key)
        if not original:
            seen[key] = a
            continue
        if original["status"] != a["status"]:
            continue
        issues.append(
            {
                "id": f"duplicate-{a['id']}",
                "accountId": a["id"],
                "category": "duplicate",
                "severity": "low",
                "title": "Same account appears twice in the report",
                "reported": f"{_account_label(a)} appears twice with identical status, limit and balance ({inr(a['balance'])}).",
                "correct": "This is one account. It should appear as a single trade line.",
                "why": "A duplicate can double-count debt and make your profile look more leveraged than it is.",
                "remedy": "Merge the duplicate entries and keep one active trade line for this account.",
                "points": 4,
                "confidence": 0.96,
            }
        )

    # 4. "Settled" tag on a fully repaid and closed loan.
    for a in accounts:
        if a["status"] != "CLOSED":
            continue
        if not re.search(r"\bSETTLED\b", a["remarks"], flags=re.I):
            continue
        if a["balance"] > 0:
            continue
        if re.search(r"\bACTIVE\b", a["remarks"], flags=re.I):
            continue
        issues.append(
            {
                "id": f"settled-{a['id']}",
                "accountId": a["id"],
                "category": "settled",
                "severity": "medium",
                "title": 'Fully repaid loan is tagged "Settled"',
                "reported": f'{_account_label(a)} is marked "Settled" even though the balance is ₹0 and the account is closed.',
                "correct": 'If you repaid the full amount without a waiver, the status should read "Closed – paid in full".',
                "why": '"Settled" can suggest that you paid less than you owed. Lenders view it less favourably than "Closed".',
                "remedy": 'Ask for the remark to be changed from "Settled" to "Closed – paid in full" if no amount was waived.',
                "points": 8,
                "confidence": 0.84,
            }
        )

    # 5. Balance above the sanctioned limit on an open card.
    for a in accounts:
        if a["status"] != "OPEN" or not re.search(r"CARD", a["kind"], flags=re.I):
            continue
        if a["sanctioned"] <= 0 or a["balance"] <= a["sanctioned"]:
            continue
        issues.append(
            {
                "id": f"limit-{a['id']}",
                "accountId": a["id"],
                "category": "limit_breach",
                "severity": "medium",
                "title": "Card balance is above the sanctioned limit",
                "reported": f"{_account_label(a)} shows {inr(a['balance'])} outstanding against a {inr(a['sanctioned'])} limit.",
                "correct": "Check whether over-limit fees, penal interest or a limit change explain the gap. The reported balance should not exceed the limit unless the bank enabled over-limit use.",
                "why": "A balance above the limit signals over-use and keeps utilisation above 100%, which is the worst band for this factor.",
                "remedy": "Dispute the balance if it is wrong. Otherwise pay down the excess first and ask the lender to review the limit.",
                "points": 6,
                "confidence": 0.78,
            }
        )

    issues.sort(key=lambda i: (-i["points"], i["id"]))
    return issues


def points_at_stake(issues: list[dict]) -> int:
    return sum(issue["points"] for issue in issues)
