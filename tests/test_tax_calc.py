from ca_assistant.tax_calc import TaxInput, compare_regimes, compute_tax

L = 100_000


def tax(regime, **kw):
    return compute_tax(TaxInput(**kw), regime)


def test_new_regime_full_rebate_at_12_lakh():
    r = tax("new", salary=12.75 * L)
    assert r["total_income"] == 12 * L
    assert r["total_tax"] == 0


def test_new_regime_marginal_relief_above_12_lakh():
    r = tax("new", salary=13 * L)  # total income 12.25 lakh
    assert r["slab_tax"] == 63_750
    assert r["marginal_relief_rebate"] == 38_750
    assert r["total_tax"] == 26_000  # 25,000 + 4% cess


def test_new_regime_20_lakh():
    assert tax("new", salary=20.75 * L)["total_tax"] == 208_000


def test_old_regime_with_deductions():
    r = tax("old", salary=10.5 * L, deductions_old=1.5 * L)
    assert r["total_income"] == 8.5 * L
    assert r["total_tax"] == 85_800


def test_old_regime_rebate_at_5_lakh():
    assert tax("old", salary=5.5 * L)["total_tax"] == 0


def test_senior_citizen_old_regime_threshold():
    young = tax("old", other_income=6 * L, age=40)["slab_tax"]
    senior = tax("old", other_income=6 * L, age=65)["slab_tax"]
    assert young - senior == 2_500


def test_surcharge_10_percent():
    r = tax("new", other_income=60 * L)
    assert r["surcharge"] == 138_000
    assert r["total_tax"] == 1_578_720


def test_surcharge_marginal_relief_just_above_50_lakh():
    r = tax("new", other_income=50.1 * L)
    assert r["marginal_relief_surcharge"] == 101_300
    assert r["surcharge"] == 7_000


def test_new_regime_surcharge_capped_at_25_percent():
    assert tax("new", other_income=6 * 10**7)["surcharge"] / tax("new", other_income=6 * 10**7)["tax_before_surcharge"] <= 0.25 + 1e-9
    r_old = tax("old", other_income=6 * 10**7)
    assert round(r_old["surcharge"] / r_old["tax_before_surcharge"], 2) == 0.37


def test_equity_ltcg_exemption_and_rate():
    r = tax("new", salary=20.75 * L, ltcg_equity=2 * L)
    assert r["tax_ltcg_equity"] == 9_375


def test_unused_basic_exemption_against_gains():
    r = tax("new", stcg_equity=5 * L)  # resident, no other income: 4 lakh nil band absorbs most
    assert r["tax_stcg_equity"] == 20_000


def test_non_resident_gets_no_rebate():
    r = tax("new", salary=12.75 * L, resident=False)
    assert r["rebate"] == 0 and r["total_tax"] > 0


def test_compare_picks_cheaper():
    c = compare_regimes(TaxInput(salary=15 * L, deductions_old=0))
    assert c["better_regime"] == "new"
    c = compare_regimes(TaxInput(salary=15 * L, deductions_old=8 * L))
    assert c["better_regime"] == "old"
