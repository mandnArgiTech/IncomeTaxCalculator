"""Deterministic income-tax calculator for individuals, tax year 2026-27.

Rates follow the Income-tax Act, 2025 and the First Schedule of the Finance
Act, 2026 as summarised in knowledge/breaks-complete.json:

* New regime (s.202): nil up to Rs 4 lakh, then 5/10/15/20/25/30% in Rs 4 lakh
  bands; standard deduction Rs 75,000; rebate (s.156) up to Rs 60,000 for
  residents with total income up to Rs 12 lakh, with marginal relief above it.
* Old regime: nil up to Rs 2.5 lakh (Rs 3 lakh at 60-79, Rs 5 lakh at 80+),
  5% to Rs 5 lakh, 20% to Rs 10 lakh, 30% above; standard deduction Rs 50,000;
  rebate up to Rs 12,500 for residents with total income up to Rs 5 lakh.
* Special rates: listed-equity STCG 20%, listed-equity LTCG 12.5% above
  Rs 1.25 lakh, other LTCG 12.5%.
* Surcharge 10% above Rs 50 lakh, 15% above Rs 1 crore, 25% above Rs 2 crore,
  37% above Rs 5 crore (old regime only; the new regime stops at 25%).
  Surcharge on dividends and equity capital gains is capped at 15%.
  Marginal relief applies at each threshold. Health and education cess 4%.

This is an estimator for planning. It does not model every rule (for example
agricultural income, losses carried forward, AMT, or the full rebate rules for
special-rate income). Always check the final figures against the return
utility or a qualified CA.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

LAKH = 100_000
CRORE = 100 * LAKH

NEW_SLABS = [  # (upper limit, rate)
    (4 * LAKH, 0.0),
    (8 * LAKH, 0.05),
    (12 * LAKH, 0.10),
    (16 * LAKH, 0.15),
    (20 * LAKH, 0.20),
    (24 * LAKH, 0.25),
    (float("inf"), 0.30),
]

NEW_STANDARD_DEDUCTION = 75_000
OLD_STANDARD_DEDUCTION = 50_000
NEW_REBATE_LIMIT, NEW_REBATE_MAX = 12 * LAKH, 60_000
OLD_REBATE_LIMIT, OLD_REBATE_MAX = 5 * LAKH, 12_500
STCG_EQUITY_RATE = 0.20
LTCG_RATE = 0.125
LTCG_EQUITY_EXEMPT = 125_000
CESS_RATE = 0.04
SURCHARGE_BANDS = [  # (threshold, rate) — rate applies above threshold
    (5 * CRORE, 0.37),
    (2 * CRORE, 0.25),
    (1 * CRORE, 0.15),
    (50 * LAKH, 0.10),
]
CAPPED_SURCHARGE = 0.15  # on dividends and equity capital gains


def old_slabs(age: int) -> list[tuple[float, float]]:
    if age >= 80:
        nil = 5 * LAKH
    elif age >= 60:
        nil = 3 * LAKH
    else:
        nil = 2.5 * LAKH
    slabs = [(nil, 0.0)]
    if nil < 5 * LAKH:
        slabs.append((5 * LAKH, 0.05))
    slabs += [(10 * LAKH, 0.20), (float("inf"), 0.30)]
    return slabs


@dataclass
class TaxInput:
    """All amounts in rupees for the tax year."""

    salary: float = 0.0  # taxable salary before standard deduction (after exempt allowances)
    other_income: float = 0.0  # interest, net rent, other slab-rate income
    dividends: float = 0.0  # Indian and foreign dividends (slab rate, surcharge capped)
    stcg_equity: float = 0.0  # listed equity / equity MF STCG taxed at 20%
    ltcg_equity: float = 0.0  # listed equity / equity MF LTCG (12.5% above Rs 1.25 lakh)
    ltcg_other: float = 0.0  # other LTCG at 12.5% (e.g. foreign shares/RSUs held > 24 months)
    deductions_old: float = 0.0  # old-regime deductions: 80C-type, 80D-type, HRA, home-loan interest...
    deductions_new: float = 0.0  # new-regime deductions: employer NPS contribution, etc.
    age: int = 30
    resident: bool = True


def _slab_tax(income: float, slabs: list[tuple[float, float]]) -> float:
    tax, lower = 0.0, 0.0
    for upper, rate in slabs:
        if income <= lower:
            break
        tax += (min(income, upper) - lower) * rate
        lower = upper
    return tax


def _base_tax(inp: TaxInput, regime: str, scale_to: float | None = None) -> dict:
    """Tax before surcharge and cess. If scale_to is given, total income is
    reduced to that figure (normal income first) for marginal-relief tests."""
    new = regime == "new"
    slabs = NEW_SLABS if new else old_slabs(inp.age)
    std = min(inp.salary, NEW_STANDARD_DEDUCTION if new else OLD_STANDARD_DEDUCTION)
    deductions = inp.deductions_new if new else inp.deductions_old

    normal = max(0.0, inp.salary - std) + inp.other_income + inp.dividends
    deductions_used = min(max(0.0, deductions), normal)
    normal -= deductions_used
    stcg, ltcg_eq, ltcg_oth = (max(0.0, inp.stcg_equity), max(0.0, inp.ltcg_equity), max(0.0, inp.ltcg_other))

    if scale_to is not None:
        excess = normal + stcg + ltcg_eq + ltcg_oth - scale_to
        parts = [normal, ltcg_oth, ltcg_eq, stcg]
        for i, val in enumerate(parts):
            cut = min(val, max(0.0, excess))
            parts[i] -= cut
            excess -= cut
        normal, ltcg_oth, ltcg_eq, stcg = parts

    total_income = normal + stcg + ltcg_eq + ltcg_oth
    ltcg_eq_taxable = max(0.0, ltcg_eq - LTCG_EQUITY_EXEMPT)

    # Residents may use any unused basic exemption against special-rate gains,
    # highest rate first.
    nil_band = slabs[0][0]
    unused = max(0.0, nil_band - normal) if inp.resident else 0.0
    stcg_t = max(0.0, stcg - unused)
    unused = max(0.0, unused - stcg)
    ltcg_eq_t = max(0.0, ltcg_eq_taxable - unused)
    unused = max(0.0, unused - ltcg_eq_taxable)
    ltcg_oth_t = max(0.0, ltcg_oth - unused)

    slab_tax = _slab_tax(normal, slabs)
    tax_stcg = stcg_t * STCG_EQUITY_RATE
    tax_ltcg_eq = ltcg_eq_t * LTCG_RATE
    tax_ltcg_oth = ltcg_oth_t * LTCG_RATE

    rebate = 0.0
    marginal_rebate_relief = 0.0
    if inp.resident:
        if new:
            if total_income <= NEW_REBATE_LIMIT:
                rebate = min(slab_tax, NEW_REBATE_MAX)
            elif slab_tax > total_income - NEW_REBATE_LIMIT:
                marginal_rebate_relief = slab_tax - (total_income - NEW_REBATE_LIMIT)
        elif total_income <= OLD_REBATE_LIMIT:
            rebate = min(slab_tax + tax_stcg + tax_ltcg_oth, OLD_REBATE_MAX)

    tax = slab_tax + tax_stcg + tax_ltcg_eq + tax_ltcg_oth - rebate - marginal_rebate_relief
    dividend_share = slab_tax * (inp.dividends / normal) if normal > 0 and inp.dividends > 0 else 0.0
    capped_portion = min(tax, dividend_share + tax_stcg + tax_ltcg_eq)
    return {
        "standard_deduction": std,
        "deductions_used": deductions_used,
        "normal_income": normal,
        "total_income": total_income,
        "slab_tax": slab_tax,
        "tax_stcg_equity": tax_stcg,
        "tax_ltcg_equity": tax_ltcg_eq,
        "tax_ltcg_other": tax_ltcg_oth,
        "rebate": rebate,
        "marginal_relief_rebate": marginal_rebate_relief,
        "tax_before_surcharge": max(0.0, tax),
        "capped_portion": max(0.0, capped_portion),
    }


def _surcharge_rate(total_income: float, regime: str) -> float:
    for threshold, rate in SURCHARGE_BANDS:
        if total_income > threshold:
            return min(rate, 0.25) if regime == "new" else rate
    return 0.0


def _surcharge(base: dict, regime: str) -> float:
    rate = _surcharge_rate(base["total_income"], regime)
    capped = base["capped_portion"]
    rest = base["tax_before_surcharge"] - capped
    return rest * rate + capped * min(rate, CAPPED_SURCHARGE)


def compute_tax(inp: TaxInput, regime: str) -> dict:
    if regime not in ("new", "old"):
        raise ValueError("regime must be 'new' or 'old'")
    base = _base_tax(inp, regime)
    surcharge = _surcharge(base, regime)
    total_income = base["total_income"]

    # Marginal relief: tax + surcharge above a threshold may not exceed the
    # tax + surcharge at the threshold plus the income above it.
    surcharge_relief = 0.0
    for threshold, _ in SURCHARGE_BANDS:
        if total_income > threshold:
            at = _base_tax(inp, regime, scale_to=threshold)
            cap = at["tax_before_surcharge"] + _surcharge(at, regime) + (total_income - threshold)
            actual = base["tax_before_surcharge"] + surcharge
            if actual > cap:
                surcharge_relief = min(surcharge, actual - cap)
            break
    surcharge -= surcharge_relief

    cess = (base["tax_before_surcharge"] + surcharge) * CESS_RATE
    total = base["tax_before_surcharge"] + surcharge + cess
    out = {k: round(v) for k, v in base.items() if k != "capped_portion"}
    out.update(
        regime=regime,
        surcharge=round(surcharge),
        marginal_relief_surcharge=round(surcharge_relief),
        cess=round(cess),
        total_tax=int(round(total / 10.0) * 10),  # s.288B-style rounding to nearest Rs 10
    )
    return out


def compare_regimes(inp: TaxInput) -> dict:
    new = compute_tax(inp, "new")
    old = compute_tax(inp, "old")
    better = "new" if new["total_tax"] <= old["total_tax"] else "old"
    return {
        "input": asdict(inp),
        "new_regime": new,
        "old_regime": old,
        "better_regime": better,
        "saving": abs(new["total_tax"] - old["total_tax"]),
        "notes": [
            "Estimate for tax year 2026-27 (assessment year 2027-28). Verify against the return utility.",
            "Not modelled: losses brought forward, agricultural income, AMT, foreign tax credit, and some rebate limits on special-rate income.",
        ],
    }
