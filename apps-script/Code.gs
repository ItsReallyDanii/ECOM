/**
 * ECOM Sync — Google Apps Script Web App
 * File: Code.gs
 *
 * Entry point: doPost(e)
 * Validates shared secret, parses payload, routes through PolicyRules.gs,
 * optionally calls LLM (server-side only), and writes to Google Sheets.
 *
 * PLACEHOLDER CONSTANTS — replace before deployment:
 *   SPREADSHEET_ID   →  Google Sheets spreadsheet ID
 *   SHARED_SECRET    →  store in PropertiesService (never hard-code)
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

/** @const {string} Google Sheets Spreadsheet ID */
const SPREADSHEET_ID = '1m-GUenuOe96apJBfzV9J3MVskWOjsyYTpcmsYnKn8ds';

/** @const {number} GID of the target test sheet */
const TARGET_SHEET_GID = 980293009;

/** Main tracker sheet name */
const TRACKER_SHEET_NAME = 'Cases';

/** Audit log sheet name */
const AUDIT_SHEET_NAME = 'Audit_Log';

// ─────────────────────────────────────────────────────────────────────────────
// MAIN ENTRY POINT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * HTTP POST handler — exposed as the Apps Script Web App endpoint.
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  try {
    // ── 1. Validate shared secret ───────────────────────────────
    const secret = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET');
    const incomingSecret = (e.parameter && e.parameter['X-ECOM-Secret'])
      || (e.headers && e.headers['X-ECOM-Secret'])
      || '';

    if (!secret || incomingSecret !== secret) {
      return jsonResponse({ status: 'error', message: 'Unauthorized' }, 401);
    }

    // ── 2. Parse payload ────────────────────────────────────────
    if (!e.postData || !e.postData.contents) {
      return jsonResponse({ status: 'error', message: 'Empty request body' }, 400);
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (_) {
      return jsonResponse({ status: 'error', message: 'Invalid JSON payload' }, 400);
    }

    // ── 3. Validate minimum fields ──────────────────────────────
    const validationResult = validatePayload(payload);
    if (!validationResult.valid) {
      return jsonResponse({ status: 'error', message: validationResult.reason }, 400);
    }

    // ── 4. Normalize & policy rules (deterministic first) ───────
    const caseType   = normalizeCaseType(payload);
    const policyResult = applyPolicyRules(payload, caseType);

    // ── 5. Optional LLM call (server-side only) ─────────────────
    let llmReasoning = null;
    const llmApiKey  = PropertiesService.getScriptProperties().getProperty('LLM_API_KEY');
    if (llmApiKey && policyResult.confidence < 0.85) {
      llmReasoning = callLlmForReasoning(payload, caseType, policyResult, llmApiKey);
    }

    // Merge LLM result into policy result (policy always wins on deterministic fields)
    const reasoning = mergeReasoning(policyResult, llmReasoning);

    // ── 6. Write / update tracker row ───────────────────────────
    const ss      = SpreadsheetApp.openById(SPREADSHEET_ID);
    const tracker = getSheetByGid(ss, TARGET_SHEET_GID);
    const audit   = getOrCreateSheet(ss, AUDIT_SHEET_NAME);

    const rowData = buildTrackerRow(payload, caseType, reasoning);
    const lookupKey = payload.sheetRow ? payload.sheetRow.disputeId : (payload.caseId || payload.caseUrl);
    upsertTrackerRow(tracker, lookupKey, rowData);

    // ── 7. Write audit log ───────────────────────────────────────
    writeAuditLog(audit, payload, caseType, reasoning);

    return jsonResponse({
      status:    'ok',
      caseId:    payload.caseId,
      caseType,
      reasoning: sanitizeReasoningForResponse(reasoning),
    });

  } catch (err) {
    console.error('doPost error:', err);
    return jsonResponse({ status: 'error', message: err.message }, 500);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PAYLOAD VALIDATION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validate that the payload has at least a caseUrl or caseId.
 * @param {object} payload
 * @returns {{ valid: boolean, reason?: string }}
 */
function validatePayload(payload) {
  if (!payload.caseUrl && !payload.caseId) {
    return { valid: false, reason: 'Payload must include caseUrl or caseId' };
  }
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, reason: 'Payload must be a JSON object' };
  }
  return { valid: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// CASE TYPE NORMALIZATION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Derive canonical case type from payload signals.
 * @param {object} payload
 * @returns {'OPQ_AUDSIEN'|'PAYPAL'|'FOLLOW_UP'|'UNKNOWN'}
 */
function normalizeCaseType(payload) {
  const caseTypeSignal   = (payload.caseTypeSignal   || '').toUpperCase();
  const caseUrl          = (payload.caseUrl          || '').toLowerCase();
  const processorSource  = (payload.processorSource  || '').toLowerCase();
  const headerText       = (payload.pageHeaders      || []).join(' ').toLowerCase();
  const openingText      = (payload.openingScenario  || '').toLowerCase();
  const bgText           = (payload.backgroundOrDisputeReason || '').toLowerCase();
  const statusText       = (payload.rawStatus        || '').toLowerCase();

  const opqKeywords    = ['adyen', 'checkout', 'fiserv', 'opq', 'audsien'];
  const paypalKeywords = ['paypal', 'webview', 'web view'];

  const allText = [caseUrl, processorSource, headerText, openingText, bgText].join(' ');

  if (caseTypeSignal === 'OPQ_AUDSIEN' || opqKeywords.some(k => allText.includes(k))) {
    return 'OPQ_AUDSIEN';
  }
  if (caseTypeSignal === 'PAYPAL' || paypalKeywords.some(k => allText.includes(k))) {
    return 'PAYPAL';
  }

  // Follow-up conditions
  const missingFields    = payload.missingFields || [];
  const waitingStatuses  = ['waiting', 'under review', 'pending', 'escalated', 'manual review'];
  const isWaiting        = waitingStatuses.some(s => statusText.includes(s));

  if (missingFields.length > 0 || isWaiting) {
    return 'FOLLOW_UP';
  }

  return 'UNKNOWN';
}

// ─────────────────────────────────────────────────────────────────────────────
// REASONING MERGE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Merge deterministic policy result with optional LLM result.
 * Policy always wins on deterministic fields.
 * @param {object} policyResult
 * @param {object|null} llmResult
 * @returns {object}
 */
function mergeReasoning(policyResult, llmResult) {
  if (!llmResult) return policyResult;

  return {
    claimCriteriaProgram:       policyResult.claimCriteriaProgram      || llmResult.claimCriteriaProgram,
    scenarioId:                 policyResult.scenarioId                || llmResult.scenarioId,
    defenseScenario:            policyResult.defenseScenario           || llmResult.defenseScenario,
    defenseDescription:         policyResult.defenseDescription        || llmResult.defenseDescription,
    compellingEvidence:         policyResult.compellingEvidence        || llmResult.compellingEvidence,
    additionalNotes:            llmResult.additionalNotes              || policyResult.additionalNotes,
    confidence:                 policyResult.confidence,   // deterministic wins
    followUpRequired:           policyResult.followUpRequired,         // deterministic wins
    deterministicEvidenceLogic: policyResult.deterministicEvidenceLogic,
    missingFields:              policyResult.missingFields,
    llmUsed:                    true,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// LLM CALL — SERVER-SIDE ONLY
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Call LLM via UrlFetchApp (server-side only).
 * API key stored in PropertiesService — never sent from browser.
 * IMPORTANT: Only sends extracted/redacted fields, NOT raw HTML.
 *
 * @param {object} payload
 * @param {string} caseType
 * @param {object} policyResult
 * @param {string} apiKey
 * @returns {object|null}
 */
function callLlmForReasoning(payload, caseType, policyResult, apiKey) {
  try {
    // Build a minimal, redacted prompt — NO raw HTML, NO full correspondence
    const prompt = buildLlmPrompt(payload, caseType, policyResult);

    // TODO: Replace with actual LLM endpoint (e.g. OpenAI, Gemini)
    const LLM_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
    const LLM_MODEL    = 'gpt-4o-mini';

    const reqBody = JSON.stringify({
      model:       LLM_MODEL,
      temperature: 0,
      messages:    [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
    });

    const resp = UrlFetchApp.fetch(LLM_ENDPOINT, {
      method:  'post',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      payload:          reqBody,
      muteHttpExceptions: true,
    });

    if (resp.getResponseCode() !== 200) {
      console.warn('LLM call failed:', resp.getContentText());
      return null;
    }

    const raw = JSON.parse(resp.getContentText());
    const content = raw?.choices?.[0]?.message?.content;
    if (!content) return null;

    return JSON.parse(content);

  } catch (err) {
    console.error('callLlmForReasoning error:', err);
    return null;
  }
}

/**
 * Build a redacted, minimal prompt for the LLM.
 * NEVER include raw HTML or full page content.
 * @param {object} payload
 * @param {string} caseType
 * @param {object} policyResult
 * @returns {string}
 */
function buildLlmPrompt(payload, caseType, policyResult) {
  // Redact obvious PII patterns (email, phone, addresses) before sending
  const redact = (str) => {
    if (!str) return '';
    return str
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
      .replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, '[PHONE]')
      .replace(/\b\d{1,5}\s+[A-Za-z\s]+(?:Street|St|Avenue|Ave|Road|Rd|Blvd|Drive|Dr|Way)\b/gi, '[ADDRESS]');
  };

  const safeFields = {
    caseType,
    rawStatus:               payload.rawStatus || '',
    openingScenario:         redact(payload.openingScenario),
    backgroundOrDisputeReason: redact(payload.backgroundOrDisputeReason),
    amount:                  payload.amount   || '',
    currency:                payload.currency || '',
    processorSource:         payload.processorSource || '',
    missingFields:           policyResult.missingFields || [],
    deterministicResult:     {
      followUpRequired:           policyResult.followUpRequired,
      claimCriteriaProgram:       policyResult.claimCriteriaProgram,
      deterministicEvidenceLogic: policyResult.deterministicEvidenceLogic,
    },
  };

  return `You are a case analysis assistant for an eBay payment dispute team.
Given the following extracted (non-HTML) case fields, suggest a closing scenario.
Your response MUST be valid JSON with these exact keys:
  defenseScenario, defenseDescription, compellingEvidence, additionalNotes, scenarioId

Do NOT override followUpRequired, confidence, or deterministicEvidenceLogic — those are set by policy rules.
Do NOT include PII, internal system identifiers, or any fields not listed above.
This output is for agent review only — it is non-binding.

Case fields:
${JSON.stringify(safeFields, null, 2)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// SHEET ROW BUILDER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build 7-column row: Date | Dispute ID | Opening Scenario | Background |
 *                     Closing Scenario (blank) | Scenario (blank) | Seller Response
 * Columns E and F are always blank — agent fills them in.
 */
function buildTrackerRow(payload, caseType, reasoning) {
  const row = payload.sheetRow || {};
  return [
    row.date             || new Date().toISOString().slice(0, 10), // A
    row.disputeId        || '',                                     // B
    row.openingScenario  || '',                                     // C
    row.background       || '',                                     // D
    '',                                                             // E — Closing Scenario (agent)
    '',                                                             // F — Scenario (agent)
    row.sellerResponse   || '',                                     // G
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// SHEET UPSERT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find an existing row by Case ID or URL and update it, or append a new row.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {string} lookupKey  caseId or caseUrl
 * @param {Array}  rowData
 */
function upsertTrackerRow(sheet, lookupKey, rowData) {
  if (!lookupKey) {
    sheet.appendRow(rowData);
    return;
  }

  const data      = sheet.getDataRange().getValues();
  const headerRow = data[0] || [];
  const idColIdx  = headerRow.indexOf('Case ID');
  const urlColIdx = headerRow.indexOf('Case URL');

  for (let i = 1; i < data.length; i++) {
    if (
      (idColIdx  >= 0 && data[i][idColIdx]  === lookupKey) ||
      (urlColIdx >= 0 && data[i][urlColIdx] === lookupKey)
    ) {
      // Update existing row (preserve Agent Final Closing Scenario and Case Notes columns)
      const range = sheet.getRange(i + 1, 1, 1, rowData.length);
      const existingRow = range.getValues()[0];
      // Columns 5 (Agent Final) and 7 (Case Notes) are human-only — preserve them
      rowData[5] = existingRow[5]; // Agent Final Closing Scenario
      rowData[7] = existingRow[7]; // Case Notes
      range.setValues([rowData]);
      return;
    }
  }

  // Not found — append
  sheet.appendRow(rowData);
}

// ─────────────────────────────────────────────────────────────────────────────
// AUDIT LOG
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Append a row to the Audit_Log sheet.
 */
function writeAuditLog(auditSheet, payload, caseType, reasoning) {
  const fieldPresence = [
    'caseId', 'openingScenario', 'backgroundOrDisputeReason',
    'rawStatus', 'amount', 'processorSource',
  ].reduce((acc, k) => {
    acc[k] = !!payload[k];
    return acc;
  }, {});

  auditSheet.appendRow([
    new Date().toISOString(),
    payload.caseId    || '',
    payload.caseUrl   || '',
    caseType,
    'SYNC',
    reasoning.confidence                  || '',
    reasoning.followUpRequired ? 'Yes' : 'No',
    JSON.stringify(fieldPresence),
    reasoning.deterministicEvidenceLogic  || '',
    reasoning.llmUsed ? 'Yes' : 'No',
  ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Get or create a named sheet in the spreadsheet.
 */
function getOrCreateSheet(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

/**
 * Get a sheet by its numeric GID. Throws if not found.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {number} gid
 */
function getSheetByGid(ss, gid) {
  const sheet = ss.getSheets().find(s => s.getSheetId() === gid);
  if (!sheet) throw new Error('Sheet with GID ' + gid + ' not found in spreadsheet.');
  return sheet;
}

/**
 * Build a JSON ContentService response.
 * @param {object} data
 * @param {number} [_statusCode]  — Apps Script doesn't support custom HTTP codes in doPost,
 *                                   but we include it for documentation.
 */
function jsonResponse(data, _statusCode) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Strip internal-only fields before sending reasoning back to extension.
 */
function sanitizeReasoningForResponse(reasoning) {
  const safe = { ...reasoning };
  delete safe.llmUsed;
  return safe;
}
