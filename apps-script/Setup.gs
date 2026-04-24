/**
 * ECOM Sync — Sheet Setup & Conditional Formatting
 * File: Setup.gs
 *
 * Run setupEcomTracker() once manually from the Apps Script editor
 * to initialize the Google Sheet with columns, headers, checkbox column,
 * and all conditional formatting rules.
 *
 * PLACEHOLDER — replace before running:
 *   SPREADSHEET_ID  →  your actual Spreadsheet ID
 *
 * Conditional formatting priority (highest → lowest):
 *   1. Follow-up Required + RA = dark amber
 *   2. Follow-up Required      = yellow
 *   3. OPQ/Audsien + RA        = dark scarlet-orange
 *   4. OPQ/Audsien             = light scarlet-orange
 *   5. PayPal + RA             = dark cornflower blue
 *   6. PayPal                  = cornflower blue
 *
 * NOTE: Apps Script applies conditional format rules in list order.
 *       More specific (compound) rules are inserted first so they
 *       take visual precedence.
 */

"use strict";

// ─────────────────────────────────────────────────────────────────────────────
// COLUMN DEFINITIONS
// Order here MUST match buildTrackerRow() in Code.gs
// ─────────────────────────────────────────────────────────────────────────────
const TRACKER_COLUMNS = [
  "Case URL", // A  col 1
  "Case ID", // B  col 2
  "Case Type", // C  col 3
  "Opening Scenario", // D  col 4
  "Suggested Closing Scenario", // E  col 5  (non-binding, system suggested)
  "Agent Final Closing Scenario", // F  col 6  (human only)
  "Background / Dispute Reason", // G  col 7
  "Case Notes", // H  col 8  (human only)
  "Claim Criteria / Program", // I  col 9
  "Scenario ID", // J  col 10
  "Defense Scenario", // K  col 11
  "Defense Description", // L  col 12
  "Compelling Evidence", // M  col 13
  "Additional Notes", // N  col 14
  "Follow-up Required", // O  col 15
  "RA", // P  col 16  (checkbox)
  "Confidence", // Q  col 17
  "Evidence Logic", // R  col 18
  "Last Synced", // S  col 19
];

// Column letter helpers
const COL_CASE_TYPE = "C"; // col 3
const COL_FOLLOW_UP = "O"; // col 15
const COL_RA = "P"; // col 16

// ─────────────────────────────────────────────────────────────────────────────
// AUDIT LOG COLUMNS
// ─────────────────────────────────────────────────────────────────────────────
const AUDIT_COLUMNS = [
  "Timestamp",
  "Case ID",
  "Case URL",
  "Case Type",
  "Action",
  "Confidence",
  "Follow-up Required",
  "Field Presence (JSON)",
  "Evidence Logic",
  "LLM Used",
];

// ─────────────────────────────────────────────────────────────────────────────
// COLORS  (hex)
// ─────────────────────────────────────────────────────────────────────────────
const COLORS = {
  // Follow-up
  followUpYellow: "#fff176", // light yellow
  followUpDarkAmber: "#f9a825", // dark amber

  // OPQ / Audsien
  opqLightOrange: "#ffab76", // light scarlet-orange
  opqDarkOrange: "#bf4b1e", // dark scarlet-orange

  // PayPal
  paypalCornflower: "#8ab4f8", // cornflower blue
  paypalDarkCornflower: "#1a56db", // dark cornflower blue

  // Header
  headerBg: "#1f2538",
  headerText: "#e8eaf2",
};

// ─────────────────────────────────────────────────────────────────────────────
// BETA TEST SHEET SETUP
// Run this once to write the 7 column headers to your GID=980293009 sheet.
// Does NOT touch any other sheets in the spreadsheet.
// ─────────────────────────────────────────────────────────────────────────────

const TEST_SHEET_GID = 980293009;

const TEST_COLUMNS = [
  'Date',             // A
  'Dispute ID',       // B
  'Opening Scenario', // C
  'Background',       // D
  'Closing Scenario', // E  — agent fills
  'Scenario',         // F  — agent fills
  'Seller Response',  // G
];

function setupTestSheet() {
  const ss    = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ss.getSheets().find(s => s.getSheetId() === TEST_SHEET_GID);
  if (!sheet) {
    Logger.log('ERROR: Sheet GID ' + TEST_SHEET_GID + ' not found. Did you create it?');
    return;
  }

  // Write headers in row 1 only if row 1 is empty
  const firstCell = sheet.getRange(1, 1).getValue();
  if (firstCell === '') {
    const hdr = sheet.getRange(1, 1, 1, TEST_COLUMNS.length);
    hdr.setValues([TEST_COLUMNS]);
    hdr.setBackground('#1f2538')
       .setFontColor('#e8eaf2')
       .setFontWeight('bold')
       .setFontSize(11);
    sheet.setFrozenRows(1);
    // Set column widths
    [180, 120, 220, 220, 220, 120, 260].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    Logger.log('✅ Test sheet headers written.');
  } else {
    Logger.log('ℹ️ Row 1 already has data — skipping header write.');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN SETUP FUNCTION
// Run once from Apps Script editor: Run → setupEcomTracker
// ─────────────────────────────────────────────────────────────────────────────

function setupEcomTracker() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  setupTrackerSheet(ss);
  setupAuditSheet(ss);

  SpreadsheetApp.flush();
  Logger.log("✅ ECOM Tracker setup complete.");
}

// ─────────────────────────────────────────────────────────────────────────────
// TRACKER SHEET
// ─────────────────────────────────────────────────────────────────────────────

function setupTrackerSheet(ss) {
  let sheet = ss.getSheetByName(TRACKER_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(TRACKER_SHEET_NAME);
    Logger.log("Created sheet: " + TRACKER_SHEET_NAME);
  }

  // ── Headers ─────────────────────────────────────────────────────
  const headerRange = sheet.getRange(1, 1, 1, TRACKER_COLUMNS.length);
  headerRange.setValues([TRACKER_COLUMNS]);
  styleHeaderRow(headerRange);

  // ── Column widths ────────────────────────────────────────────────
  const widths = [
    260, 140, 120, 200, 200, 200, 200, 200, 180, 100, 180, 200, 200, 200, 60,
    50, 80, 200, 160,
  ];
  widths.forEach((w, i) => sheet.setColumnWidth(i + 1, w));

  // ── Freeze header row ────────────────────────────────────────────
  sheet.setFrozenRows(1);

  // ── RA checkbox column ───────────────────────────────────────────
  const raColIdx = TRACKER_COLUMNS.indexOf("RA") + 1; // 1-indexed
  applyRaCheckbox(sheet, raColIdx);

  // ── Conditional formatting ───────────────────────────────────────
  clearConditionalFormats(sheet);
  applyConditionalFormatting(sheet);

  Logger.log("Tracker sheet configured.");
}

// ─────────────────────────────────────────────────────────────────────────────
// AUDIT SHEET
// ─────────────────────────────────────────────────────────────────────────────

function setupAuditSheet(ss) {
  let sheet = ss.getSheetByName(AUDIT_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(AUDIT_SHEET_NAME);
  }

  const headerRange = sheet.getRange(1, 1, 1, AUDIT_COLUMNS.length);
  headerRange.setValues([AUDIT_COLUMNS]);
  styleHeaderRow(headerRange);
  sheet.setFrozenRows(1);

  const auditWidths = [180, 140, 260, 120, 80, 90, 120, 300, 300, 80];
  auditWidths.forEach((w, i) => sheet.setColumnWidth(i + 1, w));

  Logger.log("Audit log sheet configured.");
}

// ─────────────────────────────────────────────────────────────────────────────
// HEADER STYLE
// ─────────────────────────────────────────────────────────────────────────────

function styleHeaderRow(range) {
  range
    .setBackground(COLORS.headerBg)
    .setFontColor(COLORS.headerText)
    .setFontWeight("bold")
    .setFontSize(11)
    .setWrap(false);
}

// ─────────────────────────────────────────────────────────────────────────────
// RA CHECKBOX
// ─────────────────────────────────────────────────────────────────────────────

function applyRaCheckbox(sheet, colIdx) {
  // Apply checkbox validation to rows 2 onward
  const checkRange = sheet.getRange(2, colIdx, sheet.getMaxRows() - 1, 1);
  const rule = SpreadsheetApp.newDataValidation().requireCheckbox().build();
  checkRange.setDataValidation(rule);
}

// ─────────────────────────────────────────────────────────────────────────────
// CONDITIONAL FORMATTING
//
// Rules are applied in REVERSE priority order (last applied = lowest priority)
// because Apps Script CF rules are stacked with first-added = lowest priority.
//
// Actual priority (highest applied last so it wins):
//   LOW  → PayPal plain
//   LOW  → PayPal + RA
//   LOW  → OPQ plain
//   LOW  → OPQ + RA
//   HIGH → Follow-up plain
//   HIGH → Follow-up + RA (highest priority — applied last)
// ─────────────────────────────────────────────────────────────────────────────

function clearConditionalFormats(sheet) {
  sheet.clearConditionalFormatRules();
}

function applyConditionalFormatting(sheet) {
  const lastRow = Math.max(sheet.getMaxRows(), 1000);
  const dataRange = sheet.getRange(2, 1, lastRow - 1, TRACKER_COLUMNS.length);

  const rules = [];

  // ── 6 (lowest): PayPal plain ────────────────────────────────────
  rules.push(
    buildColorRule(
      dataRange,
      `=$${COL_CASE_TYPE}2="PAYPAL"`,
      COLORS.paypalCornflower,
    ),
  );

  // ── 5: PayPal + RA ───────────────────────────────────────────────
  rules.push(
    buildColorRule(
      dataRange,
      `=AND($${COL_CASE_TYPE}2="PAYPAL",$${COL_RA}2=TRUE)`,
      COLORS.paypalDarkCornflower,
    ),
  );

  // ── 4: OPQ/Audsien plain ─────────────────────────────────────────
  rules.push(
    buildColorRule(
      dataRange,
      `=$${COL_CASE_TYPE}2="OPQ_AUDSIEN"`,
      COLORS.opqLightOrange,
    ),
  );

  // ── 3: OPQ/Audsien + RA ──────────────────────────────────────────
  rules.push(
    buildColorRule(
      dataRange,
      `=AND($${COL_CASE_TYPE}2="OPQ_AUDSIEN",$${COL_RA}2=TRUE)`,
      COLORS.opqDarkOrange,
    ),
  );

  // ── 2: Follow-up Required plain ──────────────────────────────────
  rules.push(
    buildColorRule(
      dataRange,
      `=$${COL_FOLLOW_UP}2="Yes"`,
      COLORS.followUpYellow,
    ),
  );

  // ── 1 (highest): Follow-up Required + RA ─────────────────────────
  rules.push(
    buildColorRule(
      dataRange,
      `=AND($${COL_FOLLOW_UP}2="Yes",$${COL_RA}2=TRUE)`,
      COLORS.followUpDarkAmber,
    ),
  );

  sheet.setConditionalFormatRules(rules);
  Logger.log("Conditional formatting applied (" + rules.length + " rules).");
}

/**
 * Build a single conditional format rule coloring the background.
 * @param {GoogleAppsScript.Spreadsheet.Range} range
 * @param {string} formula  Must use column letters, e.g. =$C2="PAYPAL"
 * @param {string} bgColor  Hex color
 */
function buildColorRule(range, formula, bgColor) {
  return SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied(formula)
    .setBackground(bgColor)
    .setRanges([range])
    .build();
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITY: Reset all formatting and re-run setup (useful during development)
// ─────────────────────────────────────────────────────────────────────────────

function resetAndRerunSetup() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  const trackerSheet = ss.getSheetByName(TRACKER_SHEET_NAME);
  if (trackerSheet) {
    trackerSheet.clearConditionalFormatRules();
    Logger.log("Cleared tracker conditional formats.");
  }

  setupEcomTracker();
}
