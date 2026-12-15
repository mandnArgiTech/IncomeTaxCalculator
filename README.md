# CA Assistant

A desktop app that works as your personal chartered accountant for Indian income tax. It's powered by Claude through your own Claude Platform account, and everything is done in the app: no terminal, no command line.

- **Indian shares & funds**: import your broker's tax P&L or tradebook (Zerodha, Groww, Upstox, ICICI Direct and similar, as .xlsx or .csv) and CAMS/KFintech capital gains statements. The app matches sales first-in-first-out, handles splits and bonus shares, applies the 31 Jan 2018 grandfathering, the 20% / 12.5% rates and the ₹1.25 lakh exemption, sets off and carries forward losses (8 years; 4 for speculative), treats intraday as speculative and F&O as business income with turnover and audit checks, records dividends and TDS, and sends it all to the return: Schedule CG, 112A share by share, trading income (ITR-3), dividends and AIS checks. PDF statements go through the assistant.
- **Tax calendar**: every 2026-27 due date (advance tax, FAST-DS, return, belated, revised and updated returns) with sources, reminders on the Home page and sidebar a week ahead, per-date reminder switches, and *Add to my calendar* (an .ics file with alerts a week and a day before).
- **Ask your CA**: answers for tax year 2026-27 under the Income-tax Act, 2025, grounded in a built-in catalogue of 569 tax breaks (sections, old 1961-Act numbers, limits, eligibility, sources, plus what each is worth, its deadline, steps, documents needed and watch-outs), the tax calendar, the FAST-DS 2026 guide and a rules guide for Indian shares, mutual funds and F&O checked against the Act and the Finance Act 2026. 68 entries have guidance written from official text; the other 501 are marked *General guidance* in the app because their steps were assembled from the entry's own text.
- **Prepare my return**: collects Form 16, AIS/26AS and your Schwab and Fidelity statements, fills every schedule (salary with RSU perquisites, capital gains on foreign shares, Schedule FA, FSI, TR and Form 67, deductions, taxes paid), reconciles against AIS, checks the draft, suggests the ITR form, and computes tax under both regimes. You review and edit every figure, then print a filing sheet for the e-filing portal.
- **FAST-DS check**: compares broker statements with your past returns, year by year, and tells you which gaps fall in Category 1 or 2 and what the scheme would cost. The scheme closes on **31 December 2026**.
- **Regime planner** and **Deductions finder**.
- **Fetch documents**: save your income tax portal, Schwab and Fidelity logins once. The app opens the site in a private browser window and fills in your login; you type the OTP or captcha and download, and every file lands in the app, encrypted.

## Install (no command line)

1. Open the repository's **Actions** tab, choose **Build installers**, and click **Run workflow**. Or download an installer from the **Releases** page once one is published.
2. When the build finishes, download the artifact for your computer: `.exe` (Windows), `.dmg` (Mac) or `.AppImage` (Linux), and open it.
3. The installers are not yet code-signed, so the first launch shows a warning. On Windows choose *More info > Run anyway*; on a Mac, right-click the app, choose *Open*, then *Open*.
4. Create a passcode, then open **Settings** and paste your Claude API key (from [platform.claude.com](https://platform.claude.com/settings/keys)). The app checks the key before saving it.

Fetching documents uses Google Chrome or Microsoft Edge already on your computer, in a separate private window.

## Security and privacy

Your tax data is sensitive, so the app is built around these rules. Details and remaining risks are in [SECURITY.md](SECURITY.md).

- **Encrypted at rest.** Documents, return drafts, your "About me" notes, saved logins and the API key are encrypted with AES-256-GCM. The key is protected by your passcode (scrypt), so nothing is readable on disk without it. The app locks after 15 minutes idle.
- **Only two kinds of connection.** Your questions and the documents you attach go to the Claude API to get an answer. Your saved logins are typed only into the matching website over HTTPS when you press *Fetch documents*. There's no analytics or telemetry, and no other servers.
- **Locked-down app.** The local server listens on 127.0.0.1 only and needs a fresh random token on every call. The window is sandboxed, can't navigate away, and grants no permissions. The installer is built with Electron's hardening fuses on.
- **Pinned dependencies.** Exact versions and a lockfile; every build runs the tests and `npm audit`.

## Limits

- The income tax department publishes each year's JSON upload format around April. Until the AY 2027-28 format is out, the app gives you a complete filing sheet to enter on the portal; JSON export will follow.
- Old Excel files (.xls) can't be imported; save them as .xlsx. Rules marked *[Practice]* in `knowledge/indian-stocks-2026.md` (such as the ICAI F&O turnover method) come from accepted practice, not the Act. The order in which short-term losses are set off against gains follows the usual order (highest-taxed gains first); you can adjust the figures on the return.
- Some catalogue entries still cite the Finance Bill 2026 memorandum; the Indian-shares rules were checked against the enacted Finance Act 2026, the rest should be confirmed against it.
- The tax calculator doesn't model agricultural income, AMT or the full foreign-tax-credit computation; the assistant handles those in its explanation.
- For FAST-DS declarations, updated or revised returns and replies to notices, the assistant gives a recommendation and suggests a professional review before you submit.

## For developers

```bash
npm install
npm run dev:server   # API on 127.0.0.1:8787
npm run dev:web      # UI on http://localhost:5173
npm test             # CA_TEST_BROWSER=1 also runs the real-browser fetch test
npm run app          # build and open the desktop app
npm run dist         # build an installer for this OS into release/
```

Code: `server/src` (Express API, Claude conversation and tools, tax calculator, return engine, vault, document fetching), `web/src` (React UI), `electron/main.ts` (desktop shell), `knowledge/` (tax-breaks catalogue, tax calendar, FAST-DS guide and Indian shares rules guide).
