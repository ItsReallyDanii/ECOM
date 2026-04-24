/**
 * ECOM Sync — Deterministic Policy Rules
 * File: PolicyRules.gs
 *
 * All deterministic logic runs BEFORE any LLM call.
 * LLM is only used when policy confidence is below threshold.
 *
 * applyPolicyRules() is called from Code.gs.
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// POLICY RULE ENGINE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply all deterministic policy rules to the payload.
 * Returns a partial ReasoningOutput — LLM fills in the rest if needed.
 *
 * @param {object} payload        Extracted case fields from contentScript
 * @param {string} caseType       Normalized case type from normalizeCaseType()
 * @returns {PolicyResult}
 */
function applyPolicyRules(payload, caseType) {
  const missingFields   = payload.missingFields || [];
  const rawStatus       = (payload.rawStatus    || '').toLowerCase();
  const openingText     = (payload.openingScenario || '').toLowerCase();
  const bgText          = (payload.backgroundOrDisputeReason || '').toLowerCase();
  const amount          = parseFloat(payload.amount) || 0;

  const evidenceLog     = [];
  let confidence        = 1.0;
  let followUpRequired  = false;

  // ── Rule: Missing critical fields → Follow-up ─────────────────
  const criticalFields = ['openingScenario', 'backgroundOrDisputeReason', 'rawStatus'];
  const missingCritical = criticalFields.filter(f => missingFields.includes(f));

  if (missingCritical.length > 0) {
    followUpRequired = true;
    confidence      -= 0.2 * missingCritical.length;
    evidenceLog.push(`MISSING_CRITICAL[${missingCritical.join(',')}]`);
  }

  // ── Rule: Waiting / review status → Follow-up ─────────────────
  const waitingStatuses = ['waiting', 'under review', 'pending', 'escalated', 'manual review'];
  if (waitingStatuses.some(s => rawStatus.includes(s))) {
    followUpRequired = true;
    confidence      -= 0.15;
    evidenceLog.push('STATUS_WAITING');
  }

  // ── Rule: Policy/manual-review keywords in text ────────────────
  const policyKeywords = ['policy review', 'manual review', 'webhook', 'verification required'];
  if (policyKeywords.some(k => openingText.includes(k) || bgText.includes(k))) {
    followUpRequired = true;
    confidence      -= 0.1;
    evidenceLog.push('POLICY_REVIEW_KEYWORD');
  }

  // ── Rule: High-value threshold → lower confidence ─────────────
  if (amount > 1000) {
    confidence -= 0.05;
    evidenceLog.push(`HIGH_VALUE[${amount}]`);
  }

  // ── Claim Criteria / Program (deterministic by case type) ──────
  const { claimCriteriaProgram, scenarioId } = deriveCriteriaByType(caseType, openingText, bgText, evidenceLog);

  // ── Floor confidence ────────────────────────────────────────────
  confidence = Math.max(0, Math.round(confidence * 100) / 100);

  return {
    claimCriteriaProgram,
    scenarioId,
    defenseScenario:            null,   // Filled by LLM or left blank
    defenseDescription:         null,
    compellingEvidence:         null,
    additionalNotes:            null,
    confidence,
    followUpRequired,
    deterministicEvidenceLogic: evidenceLog.join(' | '),
    missingFields,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// CRITERIA DERIVATION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Derive claim criteria program and scenario ID from case type and text signals.
 * @param {string} caseType
 * @param {string} openingText
 * @param {string} bgText
 * @param {string[]} evidenceLog  mutated in place
 * @returns {{ claimCriteriaProgram: string, scenarioId: string }}
 */
function deriveCriteriaByType(caseType, openingText, bgText, evidenceLog) {
  const allText = openingText + ' ' + bgText;

  switch (caseType) {
    case 'OPQ_AUDSIEN': {
      // Detect INR vs SNAD for OPQ
      if (allText.includes('not received') || allText.includes('inr') || allText.includes('item never arrived')) {
        evidenceLog.push('OPQ_INR');
        return { claimCriteriaProgram: 'OPQ — Item Not Received', scenarioId: 'OPQ-INR-001' };
      }
      if (allText.includes('not as described') || allText.includes('snad') || allText.includes('significantly not as described')) {
        evidenceLog.push('OPQ_SNAD');
        return { claimCriteriaProgram: 'OPQ — Significantly Not as Described', scenarioId: 'OPQ-SNAD-001' };
      }
      if (allText.includes('unauthorized') || allText.includes('fraud') || allText.includes('not authorized')) {
        evidenceLog.push('OPQ_UNAUTH');
        return { claimCriteriaProgram: 'OPQ — Unauthorized Transaction', scenarioId: 'OPQ-UNAUTH-001' };
      }
      evidenceLog.push('OPQ_GENERIC');
      return { claimCriteriaProgram: 'OPQ / Audsien — General', scenarioId: 'OPQ-GEN-001' };
    }

    case 'PAYPAL': {
      if (allText.includes('not received') || allText.includes('inr')) {
        evidenceLog.push('PP_INR');
        return { claimCriteriaProgram: 'PayPal — Item Not Received', scenarioId: 'PP-INR-001' };
      }
      if (allText.includes('not as described') || allText.includes('snad')) {
        evidenceLog.push('PP_SNAD');
        return { claimCriteriaProgram: 'PayPal — Significantly Not as Described', scenarioId: 'PP-SNAD-001' };
      }
      if (allText.includes('unauthorized') || allText.includes('chargeback')) {
        evidenceLog.push('PP_CHARGEBACK');
        return { claimCriteriaProgram: 'PayPal — Chargeback / Unauthorized', scenarioId: 'PP-CB-001' };
      }
      evidenceLog.push('PP_GENERIC');
      return { claimCriteriaProgram: 'PayPal — General', scenarioId: 'PP-GEN-001' };
    }

    case 'FOLLOW_UP': {
      evidenceLog.push('FOLLOW_UP_REQUIRED');
      return { claimCriteriaProgram: 'Follow-up Required', scenarioId: 'FU-001' };
    }

    default: {
      evidenceLog.push('UNKNOWN_TYPE');
      return { claimCriteriaProgram: 'Unknown — Manual Review Required', scenarioId: 'UNK-001' };
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// TYPE DEFINITION (JSDoc for IDE support in Apps Script)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @typedef {object} PolicyResult
 * @property {string}   claimCriteriaProgram
 * @property {string}   scenarioId
 * @property {string|null} defenseScenario
 * @property {string|null} defenseDescription
 * @property {string|null} compellingEvidence
 * @property {string|null} additionalNotes
 * @property {number}   confidence            0.0–1.0
 * @property {boolean}  followUpRequired
 * @property {string}   deterministicEvidenceLogic
 * @property {string[]} missingFields
 */
