"""Conversation with Claude: tools, documents and the streaming tool loop."""

from __future__ import annotations

import base64
import json
import mimetypes
import os
from pathlib import Path
from typing import AsyncIterator

import anthropic
import jsonschema

from . import knowledge, prompts
from .tax_calc import TaxInput, compare_regimes, compute_tax

MODEL = os.environ.get("CA_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("CA_EFFORT", "high")
MAX_TOKENS = 64000
MAX_TOOL_ROUNDS = 12
FALLBACK_BETA = "server-side-fallback-2026-07-01"

TEXT_TYPES = {".json", ".csv", ".txt", ".md", ".xml", ".tsv"}
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}
SUPPORTED_SUFFIXES = TEXT_TYPES | set(IMAGE_TYPES) | {".pdf"}

_money = {"type": "number", "minimum": 0}
TOOLS = [
    {
        "name": "search_tax_breaks",
        "description": (
            "Keyword search over the 534-entry catalogue of tax breaks for tax year 2026-27 "
            "(deductions, exemptions, rebates, special rates, filing provisions, FAST-DS). "
            "Returns brief matches; call get_tax_break for the full entry."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Words to search, e.g. 'house rent', '80C', 'foreign tax credit', 'section 156'."},
                "regime": {"type": "string", "enum": ["any", "old", "new", "both", "special", "check"]},
                "category": {"type": "string", "description": "Optional category id, e.g. salary, investing, abroad, equity, home, health."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 25},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
        "eager_input_streaming": True,
    },
    {
        "name": "get_tax_break",
        "description": "Full catalogue entry for one tax break: eligibility, limits, action, timing, sources and verification status.",
        "input_schema": {
            "type": "object",
            "properties": {"id": {"type": "string", "description": "Entry id from the index or a search result."}},
            "required": ["id"],
            "additionalProperties": False,
        },
        "eager_input_streaming": True,
    },
    {
        "name": "compute_income_tax",
        "description": (
            "Deterministic tax computation for an individual for tax year 2026-27 under the old and/or new regime: "
            "slabs, standard deduction, rebate and marginal relief, special rates on capital gains, surcharge with "
            "marginal relief, and 4% cess. All amounts in rupees for the year. Use regime 'compare' to get both and the cheaper one. "
            "Does not model losses brought forward, agricultural income, AMT or foreign tax credit; account for those separately."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "regime": {"type": "string", "enum": ["compare", "new", "old"]},
                "salary": {**_money, "description": "Taxable salary before standard deduction (after exempt allowances), including RSU/ESPP perquisites."},
                "other_income": {**_money, "description": "Interest, net rental income and other slab-rate income (excluding dividends)."},
                "dividends": {**_money, "description": "Indian and foreign dividends, gross, in rupees."},
                "stcg_equity": {**_money, "description": "Short-term gains on listed Indian equity / equity funds taxed at 20%."},
                "ltcg_equity": {**_money, "description": "Long-term gains on listed Indian equity / equity funds (12.5% above Rs 1.25 lakh)."},
                "ltcg_other": {**_money, "description": "Other long-term gains at 12.5%, e.g. foreign shares or RSUs held over 24 months."},
                "deductions_old": {**_money, "description": "Total old-regime deductions and exemptions not already removed from salary (80C-type, 80D-type, HRA, home-loan interest, etc.)."},
                "deductions_new": {**_money, "description": "Deductions allowed in the new regime, e.g. employer NPS contribution."},
                "age": {"type": "integer", "minimum": 0, "maximum": 120},
                "resident": {"type": "boolean"},
            },
            "required": ["regime"],
            "additionalProperties": False,
        },
        "eager_input_streaming": True,
    },
]
_SCHEMAS = {t["name"]: t["input_schema"] for t in TOOLS}


def run_tool(name: str, args: dict) -> str:
    """Execute one tool. Raises ValueError for bad input."""
    schema = _SCHEMAS.get(name)
    if schema is None:
        raise ValueError(f"Unknown tool {name}")
    try:
        jsonschema.validate(args, schema)
    except jsonschema.ValidationError as exc:
        raise ValueError(f"Invalid input: {exc.message}") from exc

    if name == "search_tax_breaks":
        hits = knowledge.search(args["query"], args.get("regime"), args.get("category"), args.get("limit", 8))
        return json.dumps(hits, ensure_ascii=False) if hits else "No matching entries. Try other words or the legacy section number."
    if name == "get_tax_break":
        entry = knowledge.get(args["id"])
        if entry is None:
            raise ValueError(f"No entry with id {args['id']!r}")
        return json.dumps(entry, ensure_ascii=False)
    # compute_income_tax
    fields = {k: v for k, v in args.items() if k != "regime"}
    inp = TaxInput(**fields)
    result = compare_regimes(inp) if args["regime"] == "compare" else compute_tax(inp, args["regime"])
    return json.dumps(result)


def document_block(path: Path, display_name: str) -> dict:
    """Turn an uploaded file into a Messages API content block."""
    suffix = path.suffix.lower()
    data = path.read_bytes()
    if suffix == ".pdf":
        return {
            "type": "document",
            "title": display_name,
            "source": {"type": "base64", "media_type": "application/pdf", "data": base64.standard_b64encode(data).decode()},
        }
    if suffix in IMAGE_TYPES:
        return {
            "type": "image",
            "source": {"type": "base64", "media_type": IMAGE_TYPES[suffix], "data": base64.standard_b64encode(data).decode()},
        }
    if suffix in TEXT_TYPES:
        return {
            "type": "document",
            "title": display_name,
            "source": {"type": "text", "media_type": "text/plain", "data": data.decode("utf-8", errors="replace")},
        }
    guessed = mimetypes.guess_type(display_name)[0]
    raise ValueError(f"Unsupported file type {suffix or guessed}. Use PDF, JSON, CSV, TXT or an image.")


class Conversation:
    """One running conversation. History is append-only so thinking blocks and the cache stay valid."""

    def __init__(self, client: anthropic.AsyncAnthropic, profile_text: str = ""):
        self.client = client
        static = prompts.build_system_prompt()
        self.system: list[dict] = [{"type": "text", "text": static, "cache_control": {"type": "ephemeral", "ttl": "1h"}}]
        if profile_text.strip():
            self.system.append({"type": "text", "text": prompts.profile_block(profile_text)})
        self.messages: list = []

    def reset(self) -> None:
        self.messages = []

    async def send(self, text: str, attachments: list[tuple[Path, str]]) -> AsyncIterator[dict]:
        """Add a user turn and stream events: text, thinking, tool, tool_result, notice, error, done."""
        async for event in self._turn(text, attachments):
            yield event
        yield {"type": "done"}

    async def _turn(self, text: str, attachments: list[tuple[Path, str]]) -> AsyncIterator[dict]:
        content: list[dict] = []
        for path, name in attachments:
            content.append({"type": "text", "text": f"Uploaded document: {name}"})
            content.append(document_block(path, name))
        content.append({"type": "text", "text": text})

        start = len(self.messages)
        self.messages.append({"role": "user", "content": content})

        try:
            for _ in range(MAX_TOOL_ROUNDS):
                async with self.client.beta.messages.stream(
                    model=MODEL,
                    max_tokens=MAX_TOKENS,
                    system=self.system,
                    messages=self.messages,
                    tools=TOOLS,
                    thinking={"type": "adaptive", "display": "summarized"},
                    output_config={"effort": EFFORT},
                    cache_control={"type": "ephemeral"},
                    betas=[FALLBACK_BETA],
                    fallbacks="default",
                ) as stream:
                    async for event in stream:
                        if event.type == "content_block_delta":
                            if event.delta.type == "text_delta":
                                yield {"type": "text", "text": event.delta.text}
                            elif event.delta.type == "thinking_delta":
                                yield {"type": "thinking", "text": event.delta.thinking}
                    message = await stream.get_final_message()

                if message.stop_reason == "refusal":
                    del self.messages[start:]
                    yield {"type": "error", "text": "Claude declined this request. Try rephrasing it."}
                    return

                self.messages.append({"role": "assistant", "content": message.content})

                if message.stop_reason == "max_tokens":
                    yield {"type": "notice", "text": "The answer hit the length limit and was cut off. Ask it to continue."}
                    return
                if message.stop_reason == "pause_turn":
                    continue
                if message.stop_reason != "tool_use":
                    return

                results = []
                for block in message.content:
                    if block.type != "tool_use":
                        continue
                    args = block.input if isinstance(block.input, dict) else {}
                    yield {"type": "tool", "name": block.name, "input": args}
                    try:
                        output = run_tool(block.name, args)
                        results.append({"type": "tool_result", "tool_use_id": block.id, "content": output})
                        yield {"type": "tool_result", "name": block.name, "ok": True}
                    except Exception as exc:  # report tool errors back to Claude
                        results.append({"type": "tool_result", "tool_use_id": block.id, "content": str(exc), "is_error": True})
                        yield {"type": "tool_result", "name": block.name, "ok": False, "error": str(exc)}
                self.messages.append({"role": "user", "content": results})
            yield {"type": "notice", "text": "Stopped after too many tool calls in one answer."}
        except anthropic.AuthenticationError:
            del self.messages[start:]
            yield {"type": "error", "text": "The API key was rejected. Check ANTHROPIC_API_KEY (or run `ant auth login`)."}
        except anthropic.RateLimitError:
            del self.messages[start:]
            yield {"type": "error", "text": "Rate limited by the API. Wait a minute and try again."}
        except anthropic.APIStatusError as exc:
            del self.messages[start:]
            yield {"type": "error", "text": f"API error {exc.status_code}: {exc.message}"}
        except anthropic.APIConnectionError:
            del self.messages[start:]
            yield {"type": "error", "text": "Could not reach the Claude API. Check your internet connection."}
