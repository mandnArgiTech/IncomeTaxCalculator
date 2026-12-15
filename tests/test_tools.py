import json

import pytest

from ca_assistant import knowledge, prompts
from ca_assistant.assistant import run_tool


def test_catalogue_loads():
    assert len(knowledge.breaks()) == 534


def test_search_finds_standard_deduction():
    hits = json.loads(run_tool("search_tax_breaks", {"query": "standard deduction"}))
    assert hits[0]["id"] == "standard-deduction"


def test_search_by_legacy_section():
    hits = knowledge.search("80C")
    assert hits, "expected matches for 80C"


def test_get_tax_break_and_unknown_id():
    entry = json.loads(run_tool("get_tax_break", {"id": "standard-deduction"}))
    assert entry["section"] == "Section 19(1)"
    with pytest.raises(ValueError):
        run_tool("get_tax_break", {"id": "nope"})


def test_compute_tool_validates_input():
    out = json.loads(run_tool("compute_income_tax", {"regime": "compare", "salary": 1500000}))
    assert out["better_regime"] in ("new", "old")
    with pytest.raises(ValueError):
        run_tool("compute_income_tax", {"regime": "compare", "salary": -5})
    with pytest.raises(ValueError):
        run_tool("compute_income_tax", {"regime": "compare", "bogus": 1})


def test_system_prompt_is_stable_and_has_fast_ds():
    a, b = prompts.build_system_prompt(), prompts.build_system_prompt()
    assert a == b
    assert "FAST-DS" in a and "31 December 2026" in a
