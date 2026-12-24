"""Indian credit bureau and lender underwriting knowledge base for Ask Sure.

Two tracks that users often confuse:
- Track A, bureau health: what the credit score reflects (300-900 personal, CMR-1 to CMR-10 for business).
- Track B, underwriting health: what a lender checks for approval (income, FOIR, savings, ITR, GST).

Bureau scoring formulas are proprietary. Facts here are educational guidance, not financial advice.
"""

from __future__ import annotations

from .engine import calculate_score, emi, evaluate_goal
from .formatting import inr, js_round

KNOWLEDGE: dict[str, dict] = {
    "bureaus": {
        "title": "Credit bureaus and RBI rules",
        "facts": [
            "India has four RBI-licensed Credit Information Companies: TransUnion CIBIL, Experian, Equifax and CRIF High Mark.",
            "Each bureau uses its own statistical model and may get updates on different days, so scores can differ across bureaus.",
            "Lenders must report payments, balances, closures and defaults to bureaus every 15 days (fortnightly).",
            "Every citizen gets one free full credit report per calendar year from each of the four bureaus.",
            "Soft enquiry (checking your own score or a pre-approved offer): zero score impact. Hard enquiry (formal loan or card application): small temporary dip, and it stays on the report.",
            "To dispute an error, raise it on the bureau portal with proof. The lender has 21 days to verify it and the bureau must resolve it within 30 calendar days in total.",
            "After 30 days, a delayed dispute earns ₹100 per day as compensation. Escalate through the RBI Complaint Management System (CMS).",
            "Common disputable errors: closed loan shown active, wrong DPD or late marks, duplicate accounts, unknown loans, wrong Settled status, over-limit balance.",
        ],
    },
    "score_bands": {
        "title": "Personal score bands (300-900)",
        "facts": [
            "Personal credit scores run from 300 to 900 and are linked mainly to PAN.",
            "750-900 Excellent: highest approval odds, lowest interest rates and best card offers.",
            "700-749 Good: usually approved on standard terms.",
            "650-699 Fair: approval possible, often at higher rates or stricter limits.",
            "Below 650 Risky: high rejection chance; usually limited to secured credit (collateral or FD-backed).",
            "No accounts or less than 6 months of history gives NH (No History) or -1: unscored, not bad. This app shows a new-to-credit file as 0.",
            "No Indian bureau publishes its exact formula or weights. Any percentages are industry approximations.",
        ],
    },
    "score_factors": {
        "title": "How personal scores are built",
        "facts": [
            "Industry estimates for the five pillars: payment history ~30-35%, credit utilisation ~25-30%, credit age ~15%, credit mix ~10-15%, new credit and enquiries ~10%.",
            "Payment history: bureaus track Days Past Due (DPD) on every EMI and card bill. Even one 30-day late mark can drop the score a lot.",
            "Closed vs Settled: paying in full marks the loan Closed (positive). A negotiated partial payoff marks it Settled or Written-Off, which damages credit for years even when the balance is zero.",
            "Credit Utilisation Ratio (CUR) = total credit card balances / total credit limits x 100. Stay below 30%, ideally 10-20%.",
            "Paying only the Minimum Amount Due avoids a late mark, but the balance keeps revolving at 36-48% a year and utilisation stays high.",
            "Credit age: age of the oldest active account and average age of all accounts. Closing an old zero-fee card can shorten history and raise CUR.",
            "Credit mix: a balance of secured credit (home, auto, gold loan, FD-backed card) and unsecured credit (personal loan, card, BNPL). A file with only small unsecured loans can look riskier.",
            "New credit and enquiry velocity: several applications in a short window looks credit-hungry and temporarily lowers the score.",
            "Most Indian BNPL and Pay Later products report to bureaus as unsecured consumer or personal loans, so they affect credit mix and enquiries.",
            "Guarantor: a default by the main borrower lands on the guarantor's credit report and damages the score. Lenders also count it as a contingent liability.",
        ],
    },
    "business": {
        "title": "Business credit (CCR and CMR)",
        "facts": [
            "Businesses get a Company Credit Report (CCR). TransUnion CIBIL ranks commercial credit on the CIBIL MSME Rank, CMR-1 to CMR-10. Lower is better; CMR-1 is strongest. It covers exposure up to ₹50 crore.",
            "Personal report uses PAN and KYC. CCR uses entity PAN, CIN or registration number and GSTIN, and tracks term loans, cash credit (CC), overdraft (OD), bank guarantees (BG) and letters of credit (LC).",
            "CMR drivers: repayment record (DPD), credit line utilisation (maxed CC/OD signals liquidity stress), business vintage and legal structure, outstanding debt vs sanctioned limits, and enquiry velocity.",
            "Sole proprietorship: owner and business are the same legal entity. Lenders check both the personal score (300-900) and the commercial CCR/CMR. A personal card default can block a business loan.",
            "Private limited and LLP: separate legal entity with its own PAN and CCR. Banks still usually pull directors' and promoters' personal scores, especially when they sign as personal guarantors.",
        ],
    },
    "underwriting": {
        "title": "Income, savings, ITR and FOIR (lender underwriting)",
        "facts": [
            "Bureau scores measure willingness and discipline to repay. Income, savings, tax and GST do not change the bureau score; they drive loan approval, loan size and interest rate.",
            "Income controls FOIR (Fixed Obligation-to-Income Ratio) and maximum loan size. Higher income also gets higher card limits, which lowers CUR indirectly.",
            "FOIR: lenders usually cap total monthly EMIs (existing plus new) at 40-55% of net monthly income. An 820 score can still be rejected if FOIR is too high.",
            "Bureaus do not see bank balances, FDs, UPI, mutual funds or debit cards. Savings prevent missed EMIs, fund FD-backed cards for beginners, and show liquidity through the Account Aggregator framework.",
            "ITR proves income. For self-employed people, banks use net profit declared in 2-3 years of ITR. Heavy tax saving that suppresses declared profit lowers loan eligibility despite a 780 score.",
            "Salaried tax saving: assessed on net take-home salary in payslips and Form 16, so 80C or 80D investments usually do not hurt eligibility.",
            "GST data (GSTR-1 outward sales, GSTR-3B summary) is a main MSME underwriting input through the RBI Account Aggregator framework and OCEN / SIDBI GST Sahay, with OTP consent.",
            "No fixed multiplier: no RBI or GST rule guarantees a loan of 10-20% of turnover. Limits combine GST turnover, bank cash flow, existing debt and personal or commercial scores.",
            "FD-backed card for thin files: pledge an FD for a secured card, keep use under 30%, pay in full, and build a score over 6-9 months.",
        ],
    },
    "gst": {
        "title": "GST and MSME loan underwriting",
        "facts": [
            "Five GST red flags for loan rejection: 1) late or missed filings; 2) GSTR-1 vs GSTR-3B mismatch; 3) GST turnover not matching bank credits; 4) wrong Input Tax Credit claims (GSTR-2B mismatch); 5) e-Way Bill non-compliance.",
            "Legitimate Input Tax Credit preserves cash flow. Off-the-books cash sales to avoid GST destroy verifiable turnover and loan eligibility.",
            "GST on loans: interest on term and business loans is generally exempt. Credit card interest is taxable at 18%. Loan processing fees and service charges attract 18% GST.",
        ],
    },
}

TOPIC_KEYWORDS: dict[str, tuple[str, ...]] = {
    "bureaus": ("bureau", "cibil", "experian", "equifax", "crif", "rbi", "dispute", "fortnight", "free report", "soft enquir", "soft inquir", "hard enquir", "hard inquir", "own score", "100 per day", "penalty", "cms"),
    "score_bands": ("band", "750", "700", "650", "900", " nh ", "-1", "unscored", "no history", "excellent", "fair", "risky", "good score"),
    "score_factors": ("factor", "weight", "payment history", "dpd", "days past due", "utilisation", "utilization", " cur ", "credit age", "credit mix", "enquir", "settled", "minimum", "closed", "bnpl", "pay later", "guarantor", "how is score", "how score", "formula"),
    "business": ("business", "commercial", "ccr", "cmr", "msme", "company", "pvt", "private limited", "llp", "proprietor", "partnership", "working capital", "overdraft", "cash credit"),
    "underwriting": ("income", "salary", "savings", "fixed deposit", " fd", "mutual fund", "itr", "tax", "foir", "eligib", "approval", "approve", "underwriting", "80c", "80d", "form 16", "net profit", "loan amount", "thin file"),
    "gst": ("gst", "gstr", "itc", "input tax credit", "e-way", "eway", "turnover", "ocen", "processing fee"),
}


def lookup_knowledge(question: str = "") -> dict:
    """Return the knowledge topics that best match a free-text question."""
    text = f" {question.lower().strip()} "
    if not text.strip():
        return {
            "topic": None,
            "topics": [{"topic": key, "title": entry["title"]} for key, entry in KNOWLEDGE.items()],
            "note": "Pass the user's question or a topic keyword to get the facts.",
        }

    scored: list[tuple[int, str]] = []
    for topic, keywords in TOPIC_KEYWORDS.items():
        hits = sum(1 for keyword in keywords if keyword in text)
        if hits:
            scored.append((hits, topic))
    scored.sort(key=lambda item: (-item[0], list(KNOWLEDGE).index(item[1])))

    if not scored:
        return {
            "topic": None,
            "topics": [{"topic": key, "title": entry["title"]} for key, entry in KNOWLEDGE.items()],
            "note": "No exact topic matched. Answer only from facts returned by other tools, or say you cannot check this.",
        }

    matches = [topic for hits, topic in scored[:2] if hits >= scored[0][0] - 1]
    return {
        "topic": matches[0],
        "topics": [
            {"topic": topic, "title": KNOWLEDGE[topic]["title"], "facts": KNOWLEDGE[topic]["facts"]}
            for topic in matches
        ],
        "note": "Educational guidance based on Indian bureau and RBI rules. Not financial advice.",
    }


def score_band(score: int) -> dict:
    if score <= 0:
        return {"band": "New to credit", "outlook": "No credit history yet; lenders see an unscored file."}
    if score >= 750:
        return {"band": "Excellent", "outlook": "Highest approval odds; lowest rates and best card offers."}
    if score >= 700:
        return {"band": "Good", "outlook": "Usually approved on standard terms."}
    if score >= 650:
        return {"band": "Fair", "outlook": "Approval possible, often at higher rates or stricter limits."}
    return {"band": "Risky", "outlook": "High rejection chance; usually limited to secured credit."}


def check_loan_readiness(profile: dict, loan_amount_inr: float = 0) -> dict:
    """Two-track readiness view: bureau health (score) plus underwriting health (income and FOIR)."""
    accounts = profile.get("accounts") or []
    inquiries = profile.get("inquiries", 0)
    goal = profile.get("goal") or {}
    income = profile.get("monthlyIncome", 0) or 0
    savings = profile.get("savingsInr", 0) or 0
    itr_filed = bool(profile.get("itrFiled", False))
    declared_income = profile.get("declaredAnnualIncomeInr", 0) or 0
    gst_registered = bool(profile.get("gstRegistered", False))
    gst_turnover = profile.get("gstAnnualTurnoverInr", 0) or 0
    current = calculate_score(accounts, inquiries)
    score = current["score"]
    band = score_band(score)
    goal_today = evaluate_goal(goal, accounts, score)
    goal_account = next((a for a in accounts if a.get("id") == goal.get("accountId")), None)

    other_emis = 0
    for account in accounts:
        if account.get("status") != "open" or account.get("type") == "credit_card":
            continue
        if goal_account is not None and account.get("id") == goal_account.get("id"):
            continue
        if account.get("emi"):
            other_emis += account["emi"]

    tenure = goal_today["tenureMonths"] or 36
    requested = max(0, js_round(loan_amount_inr))
    tiers = sorted(goal.get("tiers", []), key=lambda tier: tier["minScore"])
    target_tier = next((tier for tier in tiers if tier["minScore"] == goal.get("targetScore")), None)

    if requested > 0:
        apr = goal_today["offer"]["apr"] if goal_today["offer"] else (target_tier["apr"] if target_tier else goal_today["currentApr"])
        proposed_emi = js_round(emi(requested, apr, tenure))
        existing_emi = other_emis + (goal_today["currentEmi"] if goal_account is not None else 0)
        basis = f"New loan of {inr(requested)} at an indicative {apr}% for {tenure} months."
    elif goal_account is not None:
        apr = goal_today["offerApr"]
        proposed_emi = js_round(emi(goal_today["principal"], apr, tenure))
        existing_emi = other_emis
        basis = f"Refinancing {goal.get('label', 'the loan')} of {inr(goal_today['principal'])} at {apr}% for {tenure} months."
    else:
        apr = target_tier["apr"] if target_tier else goal_today["currentApr"]
        proposed_emi = 0
        existing_emi = other_emis
        basis = "No loan amount given. Ask the user for the loan amount to estimate the EMI, or answer first-loan readiness without an EMI."

    total_emi = existing_emi + proposed_emi
    foir_pct = round((total_emi / income) * 100, 1) if income > 0 else None
    within_cap = foir_pct is not None and foir_pct <= 50

    track_a: list[str] = [f"Score {score}: {band['band']}. {band['outlook']}"]
    if score <= 0:
        track_a.append("New-to-credit file: there is no repayment history yet. One small card paid on time starts the score.")
    elif score < 650:
        track_a.append("Below 650 is the risky band. Clear overdue amounts and bring cards under 30% first; secured credit may be the only option now.")
    elif score < 700:
        track_a.append("Fair band: approval is possible, but expect a higher rate or a lower limit.")

    track_b: list[str] = []
    if income <= 0:
        track_b.append("Monthly income is not on file, so FOIR cannot be checked.")
    else:
        track_b.append(f"Monthly income {inr(income)}. Existing EMIs {inr(existing_emi)}. Proposed EMI {inr(proposed_emi)}. Total {inr(total_emi)} = {foir_pct}% of income.")
        if foir_pct is not None and foir_pct > 55:
            track_b.append("FOIR is above 55%, the stretched limit. A new EMI is likely to be rejected even with a good score.")
        elif foir_pct is not None and foir_pct > 50:
            track_b.append("FOIR is above the typical 50% cap. Approval is possible only with strong income proof or a smaller EMI.")
        else:
            track_b.append("FOIR is inside the typical 40-55% cap. Income proof and the score band become the main checks.")
    track_b.append(f"Savings buffer {inr(savings)}: EMI safety net, not seen by bureaus.")
    track_b.append(f"ITR: filed, declared annual income {inr(declared_income)}." if itr_filed else "ITR: not filed.")
    track_b.append(f"GST: registered, annual turnover {inr(gst_turnover)}." if gst_registered else "GST: not registered (applies to business income only).")

    not_on_file = [
        *(["Savings, FD and mutual fund balances"] if savings <= 0 else []),
        *(["ITR and declared net profit"] if not itr_filed else []),
        *(["GST filings and turnover"] if not gst_registered else []),
        "Bank statement cash flow (Account Aggregator consent)",
    ]

    return {
        "score": score,
        "scoreBand": band,
        "targetScore": goal.get("targetScore"),
        "monthlyIncome": income,
        "savingsInr": savings,
        "itrFiled": itr_filed,
        "declaredAnnualIncomeInr": declared_income,
        "gstRegistered": gst_registered,
        "gstAnnualTurnoverInr": gst_turnover,
        "existingEmi": existing_emi,
        "proposedEmi": proposed_emi,
        "totalEmi": total_emi,
        "foirPct": foir_pct,
        "foirGuide": {"comfortableUpToPct": 40, "typicalCapPct": 50, "stretchedUpToPct": 55},
        "foirWithinTypicalCap": within_cap if foir_pct is not None else None,
        "headroomEmiAt50Pct": max(0, js_round(income * 0.5 - existing_emi)) if income > 0 else None,
        "basis": basis,
        "trackA": track_a,
        "trackB": track_b,
        "notOnFile": not_on_file,
        "note": "Readiness view only, not an approval. Final decision and pricing belong to the lender. Income, savings, ITR and GST affect underwriting, not the bureau score itself. Not financial advice.",
    }
