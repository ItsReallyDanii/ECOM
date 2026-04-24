# ECOM Sync — Apps Script Module

Google Apps Script backend for the ECOM Sync Chrome Extension.

## Files

| File | Purpose |
|------|---------|
| `Code.gs` | Web App entry point (`doPost`), validation, LLM call, sheet write |
| `Setup.gs` | One-time sheet initialization + conditional formatting |
| `PolicyRules.gs` | Deterministic policy rule engine (runs before LLM) |

---

## Deployment Steps

### 1. Create / Open the Apps Script Project

1. Open your target Google Sheet.
2. Go to **Extensions → Apps Script**.
3. Create three script files: `Code.gs`, `Setup.gs`, `PolicyRules.gs`.
4. Paste the contents of each `.gs` file from this repo.

### 2. Set Script Properties (do NOT hard-code secrets)

In the Apps Script editor: **Project Settings → Script Properties**

| Key | Value |
|-----|-------|
| `SHARED_SECRET` | A long random string — must match `CONFIG.SHARED_SECRET` in `sidebar.js` |
| `LLM_API_KEY` | (Optional) Your OpenAI / Gemini API key. Leave blank to disable LLM. |

### 3. Update the Spreadsheet ID

In `Code.gs` and `Setup.gs`, replace:
```
const SPREADSHEET_ID = 'SPREADSHEET_ID';
```
with your actual Google Sheets ID (the long string in the Sheets URL).

### 4. Run Sheet Setup

In the Apps Script editor:
- Select `setupEcomTracker` from the function dropdown.
- Click **Run** (grant permissions when prompted).
- This creates the `Cases` and `Audit_Log` sheets with headers, checkbox column, and conditional formatting.

### 5. Deploy as Web App

1. Click **Deploy → New deployment**.
2. Select type: **Web App**.
3. Set:
   - **Execute as**: Me (your Google account)
   - **Who has access**: Anyone (or restrict to your domain)
4. Click **Deploy**.
5. Copy the **Web App URL**.

### 6. Update the Extension

In `extension/sidebar.js`, replace:
```js
APPS_SCRIPT_WEB_APP_URL: 'APPS_SCRIPT_WEB_APP_URL',
SHARED_SECRET:           'SHARED_SECRET',
```
with your actual values.

---

## Web App Contract

**Request (POST)**
```json
{
  "caseUrl": "https://...",
  "caseId": "CASE-12345",
  "caseTypeSignal": "OPQ_AUDSIEN",
  "pageHeaders": ["..."],
  "openingScenario": "...",
  "backgroundOrDisputeReason": "...",
  "sellerCorrespondence": "...",
  "rawStatus": "Under Review",
  "amount": "49.99",
  "currency": "USD",
  "processorSource": "Adyen",
  "missingFields": [],
  "extractedAt": "2026-01-01T00:00:00.000Z"
}
```

**Headers required:**
```
X-ECOM-Secret: <SHARED_SECRET>
Content-Type: application/json
```

**Response (success)**
```json
{
  "status": "ok",
  "caseId": "CASE-12345",
  "caseType": "OPQ_AUDSIEN",
  "reasoning": {
    "claimCriteriaProgram": "OPQ — Item Not Received",
    "scenarioId": "OPQ-INR-001",
    "defenseScenario": "...",
    "defenseDescription": "...",
    "compellingEvidence": "...",
    "additionalNotes": "...",
    "confidence": 0.85,
    "followUpRequired": false,
    "deterministicEvidenceLogic": "OPQ_INR"
  }
}
```

---

## LLM Usage Policy

- LLM is **optional** and **server-side only** via `UrlFetchApp`.
- LLM is only called when deterministic confidence `< 0.85`.
- Only **extracted, redacted fields** are sent — never raw HTML.
- PII (email, phone, address) is stripped before the prompt.
- LLM output is **non-binding** — agent must verify before use.
- Deterministic fields (`followUpRequired`, `confidence`, `deterministicEvidenceLogic`) always win over LLM suggestions.
