'use strict';

// ─── LABEL-BASED FIELD EXTRACTOR ────────────────────────────────────────────
// Reads every <span class="field-label"> / sibling <div> pair in the dispute
// summary list. No nth-child fragility — works regardless of row order.
// ─────────────────────────────────────────────────────────────────────────────
function extractDisputeFields() {
  const fields = {};
  document.querySelectorAll('.dispute-fields-wrapper .ant-list-item').forEach(item => {
    const labelEl = item.querySelector('span.field-label');
    if (!labelEl) return;
    const label = labelEl.innerText.trim();
    const valueContainer = labelEl.nextElementSibling;
    if (!valueContainer) return;
    // Clone and strip icons/buttons so we only get visible text
    const clone = valueContainer.cloneNode(true);
    clone.querySelectorAll('svg, button, .anticon, .field-icon').forEach(el => el.remove());
    const value = clone.innerText.replace(/\s+/g, ' ').trim();
    if (value) fields[label] = value;
  });
  return fields;
}

// Seller Review Status lives outside the main list
function extractSellerReviewStatus() {
  const el = document.querySelector('.review-status');
  if (!el) return null;
  const clone = el.cloneNode(true);
  return clone.innerText.replace(/\s+/g, ' ').trim() || null;
}

// ─── CASE TYPE SIGNAL ───────────────────────────────────────────────────────
function inferCaseTypeSignal(url, disputeType) {
  const u = url.toLowerCase();
  const d = (disputeType || '').toLowerCase();
  if (u.includes('paypal') || d.includes('paypal') || u.includes('webview')) return 'PAYPAL';
  if (u.includes('other-processes') || d.includes('processor') ||
      ['adyen','checkout','fiserv','opq','audsien'].some(k => u.includes(k) || d.includes(k))) return 'OPQ_AUDSIEN';
  return 'UNKNOWN';
}

// ─── MAIN EXTRACTION ────────────────────────────────────────────────────────
// Returns a clean 7-field payload — NO raw HTML.
// Sheet columns: Date | Dispute ID | Opening Scenario | Background |
//                Closing Scenario (blank) | Scenario (blank) | Seller Response
function extractCaseData() {
  const url    = window.location.href;
  const fields = extractDisputeFields();

  const disputeId     = fields['Dispute Id']     || null;  // B
  const scenario      = fields['Scenario']       || null;  // C → Opening Scenario
  const disputeReason = fields['Dispute Reason'] || null;  // D → Background
  const disputeDate   = fields['Dispute Date']   || null;  // A → Date
  const disputeType   = fields['Dispute Type']   || null;  // for case type signal
  const status        = fields['Status']         || null;
  const rawAmount     = fields['Dispute Amount'] || null;  // "USD 813.94"
  const seller        = fields['Seller(s)']      || null;
  const orderId       = fields['Order Id']       || null;
  const vendorId      = fields['Vendor Dispute Id'] || null;

  // Parse "USD 813.94" → currency + amount
  const [currency, amount] = (rawAmount || '').split(' ');

  // G → Seller Response = Seller Review Status block
  const sellerResponse = extractSellerReviewStatus();

  const missingFields = [];
  if (!disputeId)     missingFields.push('disputeId');
  if (!scenario)      missingFields.push('scenario');
  if (!disputeReason) missingFields.push('disputeReason');

  return {
    // The 7 sheet columns (A-G)
    sheetRow: {
      date:             disputeDate || new Date().toISOString().slice(0, 10),
      disputeId,
      openingScenario:  scenario,
      background:       disputeReason,
      closingScenario:  '',   // blank — agent fills
      scenarioId:       '',   // blank — agent fills
      sellerResponse:   sellerResponse || '',
    },
    // Extended context (not written to sheet, used for type signal + audit)
    caseUrl:        url,
    caseTypeSignal: inferCaseTypeSignal(url, disputeType),
    disputeType,
    status,
    amount:         amount  || null,
    currency:       currency || null,
    seller,
    orderId,
    vendorId,
    missingFields,
    extractedAt: new Date().toISOString(),
  };
}

// ─── SIDEBAR INJECTION ───────────────────────────────────────────────────────
let sidebarInjected = false;

function injectSidebar() {
  if (sidebarInjected) return;
  sidebarInjected = true;

  const triggerBtn = document.createElement('button');
  triggerBtn.id = 'ecom-sync-trigger';
  triggerBtn.setAttribute('aria-label', 'Open ECOM Sync panel');
  triggerBtn.innerText = '⚡ ECOM Sync';
  document.body.appendChild(triggerBtn);

  const sidebarFrame = document.createElement('iframe');
  sidebarFrame.id  = 'ecom-sync-sidebar';
  sidebarFrame.src = chrome.runtime.getURL('sidebar.html');
  sidebarFrame.allow = 'clipboard-write';  // required for Clipboard API inside iframe
  sidebarFrame.setAttribute('aria-label', 'ECOM Sync sidebar');
  sidebarFrame.style.cssText = `
    position:fixed;top:0;right:-420px;width:400px;height:100vh;
    border:none;z-index:2147483647;
    transition:right 0.3s cubic-bezier(0.4,0,0.2,1);
    box-shadow:-4px 0 24px rgba(0,0,0,0.35);`;
  document.body.appendChild(sidebarFrame);

  triggerBtn.addEventListener('click', () => {
    const isOpen = sidebarFrame.style.right === '0px';
    sidebarFrame.style.right = isOpen ? '-420px' : '0px';
    triggerBtn.classList.toggle('ecom-open', !isOpen);
  });
}

// ─── MESSAGE BUS ─────────────────────────────────────────────────────────────
window.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  const { type } = event.data;

  if (type === 'ECOM_REQUEST_EXTRACTION') {
    const caseData = extractCaseData();
    event.source.postMessage({ type: 'ECOM_EXTRACTION_RESULT', payload: caseData }, '*');
  }
  if (type === 'ECOM_CLOSE_SIDEBAR') {
    const frame = document.getElementById('ecom-sync-sidebar');
    if (frame) frame.style.right = '-420px';
    const btn = document.getElementById('ecom-sync-trigger');
    if (btn) btn.classList.remove('ecom-open');
  }
});

injectSidebar();
