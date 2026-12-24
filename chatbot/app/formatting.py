"""Formatting helpers that mirror the TypeScript client exactly."""

import math
from datetime import date, timedelta

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def js_round(value: float) -> int:
    """JavaScript Math.round for positive numbers (half rounds up)."""
    return math.floor(value + 0.5)


def _group_indian(digits: str) -> str:
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    parts: list[str] = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    if head:
        parts.insert(0, head)
    return ",".join(parts + [tail])


def inr(value: float, decimals: bool = False) -> str:
    rounded = js_round(value)
    sign = "-" if rounded < 0 else ""
    if decimals:
        whole = abs(rounded)
        return f"{sign}₹{_group_indian(str(whole))}.00"
    return f"{sign}₹{_group_indian(str(abs(rounded)))}"


def _trim(value: float, max_decimals: int) -> str:
    fixed = f"{value:.{max_decimals}f}"
    if "." in fixed:
        fixed = fixed.rstrip("0").rstrip(".")
    return fixed


def inr_compact(value: float) -> str:
    absolute = abs(value)
    sign = "−" if value < 0 else ""
    if absolute >= 1_00_00_000:
        return f"{sign}₹{_trim(absolute / 1_00_00_000, 2)}Cr"
    if absolute >= 1_00_000:
        return f"{sign}₹{_trim(absolute / 1_00_000, 2)}L"
    if absolute >= 1_000:
        return f"{sign}₹{_trim(absolute / 1_000, 0 if absolute >= 10_000 else 1)}k"
    return f"{sign}₹{js_round(absolute)}"


def pct(value: float, decimals: int = 0) -> str:
    return f"{value:.{decimals}f}%"


def add_days(day: date, days: int) -> date:
    return day + timedelta(days=days)


def short_date(day: date) -> str:
    return f"{day.day} {MONTHS[day.month - 1]}"


def days_label(days: int) -> str:
    if days == 0:
        return "today"
    if days == 1:
        return "tomorrow"
    return f"in {days} days"
