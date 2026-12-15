# Personal CA Assistant

A local web app that works like a personal chartered accountant's assistant for Indian income tax, powered by Claude through your own Claude Platform (Anthropic API) account.

> **Not a substitute for a qualified CA.** The assistant can be wrong. Check every figure and confirm any filing, payment, disclosure or regime decision with a Chartered Accountant before you act.

## What it does

- **Tax Q&A for tax year 2026-27** under the Income-tax Act, 2025, grounded in a catalogue of 534 tax breaks (deductions, exemptions, rebates, special rates, filing provisions), each with its section, old 1961-Act section, limits, eligibility and sources.
- **Old vs new regime comparison** with a deterministic calculator (slabs, standard deduction, rebate and marginal relief, capital-gains rates, surcharge with marginal relief, cess). Claude calls it for every figure, and there's also a calculator panel that works without the API.
- **Reads your documents**: ITR PDFs and ITR JSON, Form 16, 26AS/AIS, Schwab and Fidelity statements, RSU vest histories, Form 1042-S, bank statements (PDF, JSON, CSV, TXT or images).
- **FAST-DS 2026 review**: checks foreign assets and foreign income year by year against Schedule FA / FSI / TR and tells you which FAST-DS category each gap falls in and roughly what the scheme would cost. The scheme's last date is **31 December 2026**.

## Setup

Needs Python 3.10 or newer.

```bash
git clone https://github.com/mandnArgiTech/IncomeTaxCalculator.git
cd IncomeTaxCalculator
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Give it your API credentials, either way works:

```bash
ant auth login                       # browser sign-in to your Claude Console account, no key to copy
# or
export ANTHROPIC_API_KEY=sk-ant-...  # a key from https://platform.claude.com/settings/keys
```

You can also put `ANTHROPIC_API_KEY=...` in a `.env` file in this folder (it's git-ignored). Never commit a key.

If you use Claude Code and it warns that its own `/login` is expiring or has ended, run `/login` there first, so Claude Code doesn't switch to this Console sign-in and bill your API account for its own conversations.

## Run

```bash
python -m ca_assistant
```

Then open http://127.0.0.1:8000. The server listens only on your own computer.

Optional settings (environment variables or `.env`):

| Variable | Default | Meaning |
|---|---|---|
| `CA_MODEL` | `claude-opus-5-5` | Claude model |
| `CA_EFFORT` | `high` | Thinking effort: `low`, `medium`, `high`, `xhigh`, `max` |
| `CA_DATA_DIR` | `~/.ca-assistant` | Where uploads and your profile are kept |
| `CA_PORT` | `8000` | Port |

### Tell it about yourself (optional)

Copy `profile.example.md` to `~/.ca-assistant/profile.md` and fill it in (residency, employer, brokers, which returns you filed). The assistant reads it at start-up so you don't have to repeat it. It stays outside the repo.

## Using it for a FAST-DS check

1. Upload each year's ITR (the acknowledgement PDF plus the full return PDF or JSON) and, for the same years, the Schwab and Fidelity year-end statements, the RSU award / vest history, Form 1042-S, and the dividend and sale reports.
2. Tick the files and send: *"Check my ITRs and broker statements for FAST-DS gaps, year by year."*
3. You get a table per year of what the statements show against what the return reports, each gap, its FAST-DS category (1: 60% of value, or 2: Rs 1 lakh flat fee), and an estimate. Take that to your CA before filing Form 1.

## Privacy

- Your documents are saved in `~/.ca-assistant/uploads` with owner-only permissions and are never written inside this repository. `.gitignore` also blocks PDFs, `.env` and `profile.md`.
- A document is sent to the Anthropic API only with the message you attach it to, and is then part of that conversation until you click **New chat**. Delete a file from the list to remove it from disk.
- The conversation is kept in memory only, and is lost when you stop the server.
- The app uses the Messages API directly (not a hosted agent), so nothing is stored as a session on Anthropic's side. Anthropic's normal API data-retention terms apply.

## How it works

- `ca_assistant/assistant.py`: the Claude conversation. It streams responses with adaptive thinking, uses prompt caching for the large system prompt (the FAST-DS guide and the catalogue index), and runs three local tools: `search_tax_breaks`, `get_tax_break` and `compute_income_tax`. It opts in to server-side refusal fallbacks (`fallbacks: "default"`), so a request that the main model declines is retried on Anthropic's recommended fallback model.
- `ca_assistant/tax_calc.py`: the tax calculator.
- `ca_assistant/knowledge.py`: loads `knowledge/breaks-complete.json` (534 entries) and `knowledge/fast-ds-2026.md`.
- `ca_assistant/app.py`: FastAPI server and API; `ca_assistant/static/index.html`: the web page.

### Limits of the calculator

It doesn't model losses brought forward, agricultural income, AMT, foreign tax credit, or every limit on rebates for special-rate income. Its rates for 2026-27 are as summarised in the catalogue (Finance Act 2026, First Schedule); 16 catalogue entries rest on the Finance Bill memorandum and should be checked against the enacted Finance Act.

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```

## Updating the knowledge base

Replace `knowledge/breaks-complete.json` and `knowledge/fast-ds-2026.md` with newer editions (same format) and restart the server.
