"""Tax-breaks catalogue (534 entries, TY 2026-27) and the FAST-DS 2026 guide."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

KNOWLEDGE_DIR = Path(__file__).resolve().parent.parent / "knowledge"
CATALOGUE_FILE = KNOWLEDGE_DIR / "breaks-complete.json"
FAST_DS_FILE = KNOWLEDGE_DIR / "fast-ds-2026.md"

_SEARCH_FIELDS = {  # field -> weight
    "title": 5,
    "id": 3,
    "section": 4,
    "legacy": 4,
    "summary": 2,
    "eligibility": 1,
    "action": 1,
    "amount": 1,
    "label": 1,
    "category": 1,
}


@lru_cache(maxsize=1)
def catalogue() -> dict:
    return json.loads(CATALOGUE_FILE.read_text(encoding="utf-8"))


def breaks() -> list[dict]:
    return catalogue()["breaks"]


@lru_cache(maxsize=1)
def fast_ds_guide() -> str:
    return FAST_DS_FILE.read_text(encoding="utf-8")


def catalogue_index() -> str:
    """One line per entry, for the system prompt: id | title | regime | section | legacy."""
    lines = []
    for b in breaks():
        legacy = f" (old {b['legacy']})" if b.get("legacy") else ""
        lines.append(f"{b['id']} | {b['title']} | {b['regime']} | {b['section']}{legacy}")
    return "\n".join(lines)


def _tokens(text: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9()]+", text.lower()) if t]


def search(query: str, regime: str | None = None, category: str | None = None, limit: int = 8) -> list[dict]:
    q_tokens = _tokens(query)
    q_phrase = query.lower().strip()
    results = []
    for b in breaks():
        if regime and regime != "any" and b.get("regime") not in (regime, "both"):
            continue
        if category and category != "all" and b.get("category") != category:
            continue
        score = 0.0
        for field, weight in _SEARCH_FIELDS.items():
            value = str(b.get(field) or "").lower()
            if not value:
                continue
            if q_phrase and q_phrase in value:
                score += 3 * weight
            field_tokens = set(_tokens(value))
            score += weight * sum(1 for t in q_tokens if t in field_tokens)
        situations = " ".join(b.get("situations") or [])
        score += sum(1 for t in q_tokens if t in situations)
        if score > 0:
            results.append((score, b))
    results.sort(key=lambda r: -r[0])
    return [_brief(b) for _, b in results[: max(1, min(limit, 25))]]


def _brief(b: dict) -> dict:
    return {
        "id": b["id"],
        "title": b["title"],
        "regime": b.get("regime"),
        "section": b.get("section"),
        "legacy_section": b.get("legacy"),
        "amount": b.get("amount"),
        "summary": b.get("summary"),
    }


def get(break_id: str) -> dict | None:
    for b in breaks():
        if b["id"] == break_id:
            return b
    return None
