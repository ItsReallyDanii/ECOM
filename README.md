# ECOM Sync v0.1 — eBay Case Tracker Automation

A hybrid **Chrome Extension (Manifest V3) + Google Apps Script** system that automates extraction of eBay/OPQ/PayPal case data from an authenticated browser session and writes structured results into a Google Sheets tracker.

> **Human verification is required** for all Suggested Closing Scenarios.  
> The system writes to the tracker only — it never auto-submits any case action.

---

## Architecture Overview

```
┌─────────────────────────────────────────────┐
│           Browser (Chrome Extension)        │
│                                             │
│  Authenticated case page (live DOM)         │
│       │                                     │
│  contentScript.js  ──────────────────────── │─── CASE_SELECTORS (centralized)
│       │  window.postMessage                 │
│  sidebar iframe                             │
│    sidebar.html / sidebar.js                │
│       │  fetch() POST                       │
└───────┼─────────────────────────────────────┘
        │  Structured JSON (no raw HTML)
        │  X-ECOM-Secret header
        ▼
┌─────────────────────────────────────────────┐
│         Google Apps Script Web App          │
│                                             │
│  Code.gs        — doPost(), validation,     │
│                   normalization, LLM call   │
│  PolicyRules.gs — deterministic rules first │
│  Setup.gs       — sheet init + CF rules     │
│       │                                     │
│  PropertiesService (SHARED_SECRET,          │
│                     LLM_API_KEY)            │
└───────┼─────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────┐
│              Google Sheets                  │
│                                             │
│  Cases sheet    — tracker rows              │
│  Audit_Log      — timestamp, confidence,    │
│                   field presence, LLM used  │
└─────────────────────────────────────────────┘
```

---

## File Structure

```
ECOM/
├── extension/
│   ├── manifest.json       Chrome Extension Manifest V3
│   ├── contentScript.js    DOM extraction + sidebar injection
│   ├── sidebar.html        3-step UI: Extract → Preview → Send
│   ├── sidebar.js          Extraction request, preview, fetch to Apps Script
│   └── styles.css          Dark premium UI (trigger button + sidebar)
│
├── apps-script/
│   ├── Code.gs             doPost, validation, normalization, LLM, sheet write
│   ├── Setup.gs            One-time sheet setup + conditional formatting
│   ├── PolicyRules.gs      Deterministic policy engine (pre-LLM)
│   └── README.md           Apps Script deployment guide
│
└── README.md               ← you are here
```

---

## Quick Start

### Prerequisites

- Chrome browser (for the extension)
- Google account with access to Google Sheets and Apps Script
- (Optional) OpenAI or Gemini API key for LLM-assisted reasoning

### Step 1 — Configure Placeholders

Before loading anything, replace these constants:

| Placeholder | Location | Replace with |
|-------------|----------|-------------|
| `CASE_PAGE_MATCH_PATTERN` | `extension/manifest.json` | URL pattern of your case pages, e.g. `https://payops.muse.vip.ebay.com/*` |
| `APPS_SCRIPT_WEB_APP_URL` | `extension/sidebar.js` | Deployed Apps Script Web App URL |
| `SHARED_SECRET` | `extension/sidebar.js` + Apps Script Script Properties | Any long random string |
| `SPREADSHEET_ID` | `apps-script/Code.gs` + `apps-script/Setup.gs` | Google Sheets ID from the URL |

### Step 2 — Install Chrome Extension (unpacked)

1. Open `chrome://extensions/`
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** → select the `extension/` folder.
4. The extension icon appears in your toolbar.

### Step 3 — Deploy Apps Script

See full instructions in [`apps-script/README.md`](apps-script/README.md).

Summary:
1. Create an Apps Script project linked to your Google Sheet.
2. Copy `Code.gs`, `Setup.gs`, `PolicyRules.gs` into the project.
3. Set `SHARED_SECRET` (and optionally `LLM_API_KEY`) in **Script Properties**.
4. Run `setupEcomTracker()` once to initialize the sheet.
5. Deploy as a **Web App** → copy the URL into `sidebar.js`.

### Step 4 — Audit Case-Page Selectors

> ⚠ This is a required step — selectors are placeholders.

Open `extension/contentScript.js` and update every field in `CASE_SELECTORS`:

```js
const CASE_SELECTORS = {
  caseId:                  '[data-testid="case-id"]',         // TODO
  caseTypeHeader:          '[data-testid="case-type-header"]', // TODO
  openingScenario:         '[data-testid="opening-scenario"]', // TODO
  // ...
};
```

To find real selectors: open a live case page → F12 DevTools → Inspect the relevant elements → right-click → Copy selector.

---

## Google Sheet Columns

| # | Column | Written by |
|---|--------|-----------|
| A | Case URL | System |
| B | Case ID | System |
| C | Case Type | System |
| D | Opening Scenario | System |
| E | Suggested Closing Scenario | System (non-binding) |
| F | **Agent Final Closing Scenario** | **Human only** |
| G | Background / Dispute Reason | System |
| H | **Case Notes** | **Human only** |
| I | Claim Criteria / Program | System |
| J | Scenario ID | System |
| K | Defense Scenario | System |
| L | Defense Description | System |
| M | Compelling Evidence | System |
| N | Additional Notes | System |
| O | Follow-up Required | System |
| P | RA | Checkbox (human toggles) |
| Q | Confidence | System |
| R | Evidence Logic | System |
| S | Last Synced | System |

---

## Conditional Formatting Rules

Priority order (highest → lowest visual precedence):

| Condition | Color |
|-----------|-------|
| Follow-up Required **AND** RA checked | 🟡 Dark amber `#f9a825` |
| Follow-up Required | 🟡 Yellow `#fff176` |
| OPQ/Audsien **AND** RA checked | 🔴 Dark scarlet-orange `#bf4b1e` |
| OPQ/Audsien | 🟠 Light scarlet-orange `#ffab76` |
| PayPal **AND** RA checked | 🔵 Dark cornflower blue `#1a56db` |
| PayPal | 🔵 Cornflower blue `#8ab4f8` |

Follow-up Required is always the **highest visual priority**.

---

## Reasoning Output Contract

Every processed case produces:

```json
{
  "claimCriteriaProgram": "OPQ — Item Not Received",
  "scenarioId": "OPQ-INR-001",
  "defenseScenario": "...",
  "defenseDescription": "...",
  "compellingEvidence": "...",
  "additionalNotes": "...",
  "confidence": 0.9,
  "followUpRequired": false,
  "deterministicEvidenceLogic": "OPQ_INR",
  "missingFields": []
}
```

---

## Security & Data Minimization

- ❌ No OAuth tokens transmitted or stored.
- ❌ No full page HTML transmitted.
- ❌ No PII sent to LLM (email, phone, address stripped before prompt).
- ❌ No case actions auto-submitted — tracker write only.
- ✅ Shared secret validated server-side on every request.
- ✅ LLM API key stored exclusively in `PropertiesService` — never in extension code.
- ✅ Human verification required for Suggested Closing Scenario.
- ✅ Agent Final Closing Scenario column is human-only (never overwritten by sync).

---

## Audit Log

Every sync writes to `Audit_Log` sheet:

| Column | Value |
|--------|-------|
| Timestamp | ISO 8601 |
| Case ID | Extracted value |
| Case URL | Extracted value |
| Case Type | Normalized type |
| Action | `SYNC` |
| Confidence | 0.0–1.0 |
| Follow-up Required | Yes / No |
| Field Presence (JSON) | `{"caseId":true,"openingScenario":false,...}` |
| Evidence Logic | Deterministic rule chain |
| LLM Used | Yes / No |

---

## Known Limitations & TODOs

1. **CSS Selectors** — all `CASE_SELECTORS` in `contentScript.js` are placeholders. Audit against live page DOM before deployment.
2. **LLM endpoint** — `Code.gs` defaults to OpenAI. Swap endpoint/model for Gemini or other providers as needed.
3. **Extension icons** — `icons/` directory is referenced in `manifest.json` but not included. Add 16×16, 48×48, and 128×128 PNG icons.
4. **CSP** — If the case page has a strict Content Security Policy that blocks iframes, the sidebar injection may need to use a Chrome side panel instead (Manifest V3 `side_panel` API).
5. **Multi-tab** — Each extension instance targets the currently active tab. Parallel case extraction is not supported in v0.1.

---

## License

Internal tool — eBay affiliate use only. Not for redistribution.
