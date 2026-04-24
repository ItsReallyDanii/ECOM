/**
 * ECOM Sync — Sidebar Script
 *
 * Runs inside the sidebar iframe.
 * Communicates with contentScript.js via window.postMessage.
 * Sends structured (not raw HTML) JSON to Apps Script Web App.
 *
 * PLACEHOLDER — replace before deployment:
 *   APPS_SCRIPT_WEB_APP_URL  →  your deployed Web App URL
 *   SHARED_SECRET            →  must match Apps Script PropertiesService value
 */

"use strict";

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION  (replace before deployment)
// ─────────────────────────────────────────────────────────────────────────────
const CONFIG = {
  // ⚠ REPLACE THIS with the URL from: Apps Script editor → Deploy → Web App → Copy URL
  // It looks like: https://script.google.com/macros/s/XXXXXXXXXXXXXX/exec
  // DO NOT put the eBay URL here — this points to Google, not eBay.
  APPS_SCRIPT_WEB_APP_URL:
    "https://script.google.com/a/macros/ebay.com/s/AKfycbyUSgVTPIODnnjTJGbwUvRSajVsxT4ydSTalbKt_i8DCAX58jE3rny9gb-pFnHbvbjm/exec", // TODO: replace
  SHARED_SECRET: "ecom-sync-k9f2m-xQpR7-2026", // TODO: replace
};

// ─────────────────────────────────────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────────────────────────────────────
let currentCaseData = null;

// ─────────────────────────────────────────────────────────────────────────────
// DOM REFS
// ─────────────────────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

const sections = {
  extract: $("section-extract"),
  preview: $("section-preview"),
  result: $("section-result"),
};

// ─────────────────────────────────────────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────────────────────────────────────────

function show(el) {
  el.classList.remove("hidden");
}
function hide(el) {
  el.classList.add("hidden");
}

function showSection(name) {
  Object.values(sections).forEach(hide);
  show(sections[name]);
}

function setStatus(msg, type = "info") {
  const el = $("extract-status");
  el.textContent = msg;
  el.className = `status-msg status-${type}`;
  show(el);
}

// ─────────────────────────────────────────────────────────────────────────────
// CASE TYPE → BADGE
// ─────────────────────────────────────────────────────────────────────────────

const BADGE_CONFIG = {
  OPQ_AUDSIEN: { label: "OPQ / Audsien", cls: "badge-opq" },
  PAYPAL: { label: "PayPal", cls: "badge-paypal" },
  UNKNOWN: { label: "Unknown", cls: "badge-unknown" },
};

function renderCaseTypeBadge(caseTypeSignal) {
  const badge = $("preview-case-type-badge");
  const cfg = BADGE_CONFIG[caseTypeSignal] || BADGE_CONFIG.UNKNOWN;
  badge.textContent = cfg.label;
  badge.className = `badge ${cfg.cls}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// PREVIEW TABLE
// ─────────────────────────────────────────────────────────────────────────────

// Sheet columns A-G previewed in order
const PREVIEW_FIELDS = [
  { key: 'date',            label: 'A — Date' },
  { key: 'disputeId',      label: 'B — Dispute ID' },
  { key: 'openingScenario',label: 'C — Opening Scenario', truncate: 120 },
  { key: 'background',     label: 'D — Background',       truncate: 120 },
  { key: 'closingScenario',label: 'E — Closing Scenario (blank)' },
  { key: 'scenarioId',     label: 'F — Scenario (blank)' },
  { key: 'sellerResponse', label: 'G — Seller Response',  truncate: 100 },
];

function trunc(str, n) {
  if (!str) return "—";
  return str.length > n ? str.slice(0, n) + "…" : str;
}

function renderPreviewTable(data) {
  const row   = data.sheetRow || {};
  const tbody = document.querySelector('#preview-table tbody');
  tbody.innerHTML = '';

  PREVIEW_FIELDS.forEach(({ key, label, truncate }) => {
    const val = row[key];
    const isEmpty    = val === '' || val === null || val === undefined;
    const displayVal = truncate ? trunc(val, truncate) : (isEmpty ? '—' : val);
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="preview-field-label">${label}</td>
      <td class="preview-field-value ${isEmpty ? 'value-missing' : ''}" title="${val || ''}">${displayVal || '—'}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderMissingFields(missingFields) {
  const banner = $("missing-fields-banner");
  if (missingFields && missingFields.length > 0) {
    $("missing-fields-text").textContent =
      `Missing fields: ${missingFields.join(", ")} — Follow-up may be required.`;
    show(banner);
  } else {
    hide(banner);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// REASONING OUTPUT
// ─────────────────────────────────────────────────────────────────────────────

const REASONING_FIELDS = [
  { key: "claimCriteriaProgram", label: "Claim Criteria / Program" },
  { key: "scenarioId", label: "Scenario ID" },
  { key: "defenseScenario", label: "Defense Scenario" },
  { key: "defenseDescription", label: "Defense Description" },
  { key: "compellingEvidence", label: "Compelling Evidence" },
  { key: "additionalNotes", label: "Additional Notes" },
  { key: "confidence", label: "Confidence" },
  { key: "followUpRequired", label: "Follow-up Required" },
  { key: "deterministicEvidenceLogic", label: "Evidence Logic" },
];

function renderReasoningOutput(reasoning) {
  if (!reasoning) return;
  const container = $("reasoning-fields");
  container.innerHTML = "";

  REASONING_FIELDS.forEach(({ key, label }) => {
    const val = reasoning[key];
    if (val === undefined || val === null) return;
    const div = document.createElement("div");
    div.className = "reasoning-row";
    div.innerHTML = `<span class="reasoning-label">${label}:</span>
                     <span class="reasoning-value">${val}</span>`;
    container.appendChild(div);
  });

  show($("reasoning-output"));
}

// ─────────────────────────────────────────────────────────────────────────────
// EXTRACTION
// ─────────────────────────────────────────────────────────────────────────────

function requestExtraction() {
  setStatus("Extracting…", "info");
  // Send message to parent (the case page content script)
  window.parent.postMessage({ type: "ECOM_REQUEST_EXTRACTION" }, "*");
}

window.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "ECOM_EXTRACTION_RESULT") return;

  currentCaseData = event.data.payload;

  if (!currentCaseData) {
    setStatus(
      "Extraction returned no data. Check page and selectors.",
      "error",
    );
    return;
  }

  // Populate preview
  renderCaseTypeBadge(currentCaseData.caseTypeSignal);
  renderMissingFields(currentCaseData.missingFields);
  renderPreviewTable(currentCaseData);

  showSection("preview");
});

// ─────────────────────────────────────────────────────────────────────────────
// SEND TO APPS SCRIPT
// ─────────────────────────────────────────────────────────────────────────────

async function sendToAppsScript() {
  if (!currentCaseData) return;

  const sendBtn = $("btn-send");
  sendBtn.disabled = true;
  sendBtn.textContent = "Sending…";

  // Build payload — strip _meta / internal-only fields
  const payload = { ...currentCaseData };
  delete payload._meta;

  try {
    // Route through background service worker to avoid CORS restrictions.
    // background.js makes the actual fetch — extension service workers
    // are not subject to CORS preflight blocks.
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type:    'ECOM_FETCH_APPS_SCRIPT',
          url:     CONFIG.APPS_SCRIPT_WEB_APP_URL,
          secret:  CONFIG.SHARED_SECRET,
          payload,
        },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (!response || !response.ok) {
            reject(new Error(response?.error || 'Unknown error from background worker'));
          } else {
            resolve(response.data);
          }
        }
      );
    });

    if (result.status === "error") {
      throw new Error(result.message || "Apps Script returned error");
    }

    // Success
    showSection("result");
    show($("result-success"));
    hide($("result-error"));
    $("result-case-id").textContent =
      `Dispute ID: ${currentCaseData.sheetRow?.disputeId || "N/A"}`;

    if (result.reasoning) {
      renderReasoningOutput(result.reasoning);
    }
  } catch (err) {
    showSection("result");
    hide($("result-success"));
    show($("result-error"));
    $("result-error-msg").textContent = err.message;
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = "📤 Send to Sheets";
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CLIPBOARD COPY  (7 tab-separated fields → paste directly into Sheets row)
// ─────────────────────────────────────────────────────────────────────────────

async function copyRowToClipboard() {
  if (!currentCaseData || !currentCaseData.sheetRow) return;
  const r = currentCaseData.sheetRow;
  // Columns A-G in order — blanks preserved as empty strings
  const tsv = [
    r.date, r.disputeId, r.openingScenario,
    r.background, r.closingScenario, r.scenarioId, r.sellerResponse
  ].join('\t');

  try {
    await navigator.clipboard.writeText(tsv);
    const btn = $('btn-copy');
    const orig = btn.textContent;
    btn.textContent = '✅ Copied!';
    setTimeout(() => { btn.textContent = orig; }, 1800);
  } catch (e) {
    alert('Clipboard copy failed: ' + e.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// EVENT BINDINGS
// ─────────────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  $("btn-close").addEventListener("click", () => {
    window.parent.postMessage({ type: "ECOM_CLOSE_SIDEBAR" }, "*");
  });

  $("btn-extract").addEventListener("click", requestExtraction);

  $("btn-re-extract").addEventListener("click", () => {
    showSection("extract");
    requestExtraction();
  });

  $("btn-send").addEventListener("click", sendToAppsScript);
  $("btn-copy").addEventListener("click", copyRowToClipboard);

  $("btn-reset").addEventListener("click", () => {
    currentCaseData = null;
    hide($("reasoning-output"));
    hide($("result-success"));
    hide($("result-error"));
    showSection("extract");
  });
});
