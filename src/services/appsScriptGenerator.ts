import firebaseConfig from '../../firebase-applet-config.json';
import {
  SpreadsheetLinkConfig,
  extractSpreadsheetId,
  resolveEffectiveSourceUrl,
  sanitizeModelDocId,
} from './googleSheetsService';

export function generateYieldAppsScript(config: SpreadsheetLinkConfig): string {
  const firestoreBaseUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/yield_snapshots`;

  const serializedModels = config.mappings.map((m) => ({
    docId: sanitizeModelDocId(m.model),
    model: m.model,
    project: m.project,
    phase: m.stage,
    targetYield: m.targetYield,
    weeklyTrendSheet:
      typeof m.weeklyTrendSheet === 'string' && m.weeklyTrendSheet.trim()
        ? m.weeklyTrendSheet.trim()
        : m.model === '4CS4'
        ? 'Weekly Yield Report'
        : '',
    weeklyTrendSpreadsheetId:
      typeof m.weeklyTrendSpreadsheetUrl === 'string' && m.weeklyTrendSpreadsheetUrl.trim()
        ? extractSpreadsheetId(m.weeklyTrendSpreadsheetUrl) || ''
        : '',
    color: m.color,
    sources: m.sources
      .map((src) => ({
        id: src.id,
        sourceType: src.sourceType,
        label: src.label,
        spreadsheetId: extractSpreadsheetId(resolveEffectiveSourceUrl(m, src, config)) || '',
        sheetName: src.sheetName,
        fields: src.fields
          .filter((f) => f.cellRef.trim().length > 0)
          .map((f) => ({
            key: f.key,
            label: f.label,
            cellRef: f.cellRef.trim(),
            valueType: f.valueType,
          })),
      }))
      .filter((src) => src.spreadsheetId.length > 0 && src.fields.length > 0),
  }));

  const extraEmails = Array.from(
    new Set(
      ['duongnv2@fih-foxconn.com', ...(config.extraAllowedEmails || [])]
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  );

  return `/**
 * FIH Smart Factory - Auto-Generated Multi-Source Yield & WIP Sync Script
 * Runs on an independent time-driven trigger (separate from MIL & Line Down script).
 * Generated automatically from Admin Config (${new Date().toISOString()}).
 *
 * Required OAuth scopes in appsscript.json:
 *   "https://www.googleapis.com/auth/spreadsheets.readonly",
 *   "https://www.googleapis.com/auth/datastore",
 *   "https://www.googleapis.com/auth/script.external_request"
 */

var FIRESTORE_COLLECTION_URL = "${firestoreBaseUrl}";
var ACCESS_MODE = "${config.accessMode}"; // "sheet_viewers" | "factory_ops"
var EXTRA_ALLOWED_EMAILS = ${JSON.stringify(extraEmails)};

var MODEL_CONFIGS = ${JSON.stringify(serializedModels, null, 2)};

/**
 * Main entry point - bind this function to a 1-minute or 5-minute Apps Script trigger.
 */
function syncFactoryYieldToFirestore() {
  var workbookCache = {};
  var accessCache = {};
  var updatedCount = 0;

  for (var i = 0; i < MODEL_CONFIGS.length; i++) {
    var modelCfg = MODEL_CONFIGS[i];
    try {
      var payloadDoc = buildModelSnapshotDoc_(modelCfg, workbookCache, accessCache);
      var status = upsertFirestoreDoc_(modelCfg.docId, payloadDoc);
      if (status === 200) {
        updatedCount++;
      }
    } catch (err) {
      Logger.log("[YieldSync] Error model " + modelCfg.model + ": " + err);
    }
  }

  Logger.log("[YieldSync] Completed: " + updatedCount + "/" + MODEL_CONFIGS.length + " models pushed to Firestore.");
}

/**
 * Run this ONCE inside Apps Script Editor to create an independent 1-minute sync trigger
 * (will NOT overwrite or touch your MIL / Line Down triggers).
 */
function installIndependentYieldTrigger() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === "syncFactoryYieldToFirestore") {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger("syncFactoryYieldToFirestore")
    .timeBased()
    .everyMinutes(1)
    .create();
  Logger.log("[YieldSync] Independent 1-minute trigger installed for syncFactoryYieldToFirestore().");
}

function getSpreadsheetCached_(spreadsheetId, workbookCache) {
  if (!spreadsheetId) return null;
  if (workbookCache[spreadsheetId] !== undefined) {
    return workbookCache[spreadsheetId];
  }
  try {
    var ss = SpreadsheetApp.openById(spreadsheetId);
    workbookCache[spreadsheetId] = ss;
    return ss;
  } catch (err) {
    Logger.log("[YieldSync] Cannot open Spreadsheet ID " + spreadsheetId + ": " + err);
    workbookCache[spreadsheetId] = null;
    return null;
  }
}

function getSpreadsheetEmails_(ss, spreadsheetId, accessCache) {
  if (!ss) return [];
  if (accessCache[spreadsheetId]) return accessCache[spreadsheetId];

  var emailMap = {};
  try {
    var owner = ss.getOwner();
    if (owner && owner.getEmail()) emailMap[owner.getEmail().toLowerCase()] = true;
  } catch (e) {}

  try {
    var editors = ss.getEditors() || [];
    for (var i = 0; i < editors.length; i++) {
      var em = editors[i].getEmail();
      if (em) emailMap[em.toLowerCase()] = true;
    }
  } catch (e) {}

  try {
    var viewers = ss.getViewers() || [];
    for (var j = 0; j < viewers.length; j++) {
      var vm = viewers[j].getEmail();
      if (vm) emailMap[vm.toLowerCase()] = true;
    }
  } catch (e) {}

  var list = Object.keys(emailMap);
  accessCache[spreadsheetId] = list;
  return list;
}

function resolveSheetTab_(ss, requestedName) {
  if (!ss) return null;
  var exact = ss.getSheetByName(requestedName);
  if (exact) return exact;

  var sheets = ss.getSheets();
  var lowerReq = String(requestedName || "").toLowerCase();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getName().toLowerCase() === lowerReq) return sheets[i];
  }
  for (var j = 0; j < sheets.length; j++) {
    if (sheets[j].getName().toLowerCase().indexOf(lowerReq) !== -1) return sheets[j];
  }
  return sheets.length > 0 ? sheets[0] : null;
}

function findExactSheetTab_(ss, requestedName) {
  if (!ss || !requestedName) return null;
  var exact = ss.getSheetByName(requestedName);
  if (exact) return exact;
  var sheets = ss.getSheets();
  var lowerReq = String(requestedName).trim().toLowerCase();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getName().trim().toLowerCase() === lowerReq) return sheets[i];
  }
  return null;
}

function extractWeeklyTrendFromSheet_(sheet) {
  if (!sheet) return null;
  var maxRows = Math.min(sheet.getLastRow() || 0, 45);
  var maxCols = Math.min(sheet.getLastColumn() || 0, 120);
  if (maxRows < 5 || maxCols < 3) return null;

  var grid = sheet.getRange(1, 1, maxRows, maxCols).getDisplayValues();
  var hiddenMap = {};
  for (var c = 2; c < maxCols; c++) {
    try {
      if (sheet.isColumnHiddenByUser(c + 1)) {
        hiddenMap[c] = true;
      }
    } catch (e) {}
  }

  var blocks = [];
  var current = null;
  for (var r = 0; r < grid.length; r++) {
    var row = grid[r];
    var colA = String(row[0] || "").trim().toLowerCase();
    var colB = String(row[1] || "").trim().toLowerCase();
    var colC = String(row[2] || "").trim();
    var colD = String(row[3] || "").trim();
    var isHeader =
      colA.indexOf("cut time") !== -1 ||
      colB.indexOf("cut time") !== -1 ||
      (/^(pvt|mp)\\s*cum/i.test(colC) && (!colB || colB.indexOf("cut time") !== -1)) ||
      (/^(pvt|mp)\\s*cum/i.test(colC) && /^(pvt|mp)\\s*cum/i.test(colD));
    if (isHeader) {
      if (current) blocks.push(current);
      current = { headerRow: r, lineKey: null, inputRow: null, cosmeticRow: null, functionalRow: null, fpyRow: null, projectionRow: null };
      continue;
    }
    if (!current) continue;
    if (!current.lineKey) {
      if (/\\bfatp\\b/.test(colA) || /\\bfatp\\b/.test(colB)) current.lineKey = "fatp";
      else if (/\\bcg\\b/.test(colA) || /\\bcg\\b/.test(colB)) current.lineKey = "cg";
      else if (/\\bbg\\b/.test(colA) || /\\bbg\\b/.test(colB)) current.lineKey = "bg";
    }
    if (colB === "input" || colB.indexOf("input") === 0) current.inputRow = r;
    else if (colB.indexOf("cosmetic") !== -1) current.cosmeticRow = r;
    else if (colB.indexOf("functional") !== -1 || colB.indexOf("function") !== -1) current.functionalRow = r;
    else if (colB.indexOf("fpy") !== -1) current.fpyRow = r;
    else if (colB.indexOf("projection") !== -1 || colB.indexOf("target") !== -1) current.projectionRow = r;
  }
  if (current) blocks.push(current);

  var out = { sheetName: sheet.getName(), fatp: [], cg: [], bg: [] };
  for (var b = 0; b < blocks.length; b++) {
    var blk = blocks[b];
    var lineKey = blk.lineKey || (b === 0 ? "fatp" : b === 1 ? "cg" : "bg");
    var headerCells = grid[blk.headerRow] || [];
    var points = [];
    for (var col = 2; col < maxCols; col++) {
      if (hiddenMap[col]) continue;
      var label = String(headerCells[col] || "").trim();
      if (!label) continue;
      var inp = blk.inputRow !== null ? parseIntegerValue_(grid[blk.inputRow][col]) : null;
      var cos = blk.cosmeticRow !== null ? parsePercentValue_(grid[blk.cosmeticRow][col]) : null;
      var fn = blk.functionalRow !== null ? parsePercentValue_(grid[blk.functionalRow][col]) : null;
      var fpy = blk.fpyRow !== null ? parsePercentValue_(grid[blk.fpyRow][col]) : null;
      var proj = blk.projectionRow !== null ? parsePercentValue_(grid[blk.projectionRow][col]) : null;
      if (inp === null && cos === null && fn === null && fpy === null) continue;
      points.push({ label: label, input: inp, cosmetic: cos, functional: fn, fpy: fpy, projection: proj });
    }
    if (points.length > 0 && out[lineKey].length === 0) {
      out[lineKey] = points;
    }
  }
  if (out.fatp.length === 0 && out.cg.length === 0 && out.bg.length === 0) return null;
  return out;
}

function colLettersToIndex_(letters) {
  var num = 0;
  var upper = String(letters || "").toUpperCase();
  for (var i = 0; i < upper.length; i++) {
    num = num * 26 + (upper.charCodeAt(i) - 64);
  }
  return num;
}

function parseRangeColBounds_(cellRef) {
  var clean = String(cellRef || "").trim().toUpperCase().split("$").join("");
  var m = clean.match(/^([A-Z]+)\\d*(?::([A-Z]+)\\d*)?$/);
  if (!m) return null;
  var startCol = colLettersToIndex_(m[1]);
  var endCol = m[2] ? colLettersToIndex_(m[2]) : startCol;
  return { startCol: startCol, endCol: endCol };
}

function isThreeCellRange_(cellRef) {
  var clean = String(cellRef || "").trim().toUpperCase().split("$").join("").replace(/\\s+/g, "");
  var m = clean.match(/^([A-Z]+)(\\d+):([A-Z]+)(\\d+)$/);
  if (!m) return false;
  var col1 = colLettersToIndex_(m[1]);
  var row1 = parseInt(m[2], 10);
  var col2 = colLettersToIndex_(m[3]);
  var row2 = parseInt(m[4], 10);
  return (col1 === col2 && row2 - row1 === 2) || (row1 === row2 && col2 - col1 === 2);
}

function isLiteralNumberRef_(cellRef) {
  var clean = String(cellRef || "").trim();
  return /^\\d+(?:\\.\\d+)?%?$/.test(clean);
}

function readYieldTriplet_(sheet, cellRef) {
  if (!sheet || !cellRef || isLiteralNumberRef_(cellRef)) return null;
  try {
    var range = sheet.getRange(cellRef);
    var displayValues = range.getDisplayValues();
    if (!displayValues || displayValues.length === 0) return null;
    var rawParts = [];
    if (displayValues.length >= 3) {
      rawParts = [
        String(displayValues[0][0] || "").trim(),
        String(displayValues[1][0] || "").trim(),
        String(displayValues[2][0] || "").trim()
      ];
    } else if (displayValues[0].length >= 3) {
      rawParts = [
        String(displayValues[0][0] || "").trim(),
        String(displayValues[0][1] || "").trim(),
        String(displayValues[0][2] || "").trim()
      ];
    } else if (displayValues.length === 1 && displayValues[0].length === 1) {
      var single = String(displayValues[0][0] || "").trim();
      return {
        raw: single,
        triplet: { cosmetic: null, function: null, total: parsePercentValue_(single) }
      };
    } else {
      return null;
    }
    return {
      raw: rawParts.join("\\n"),
      triplet: {
        cosmetic: parsePercentValue_(rawParts[0]),
        function: parsePercentValue_(rawParts[1]),
        total: parsePercentValue_(rawParts[2])
      }
    };
  } catch (err) {
    Logger.log("[YieldSync] Triplet error (" + (sheet.getName ? sheet.getName() : "?") + "!" + cellRef + "): " + err);
    return null;
  }
}

var CHART_LABEL_KEY_SET_ = {
  chartlabels: true,
  chartlabel: true,
  trendlabels: true,
  trendlabel: true,
  xaxislabels: true,
  xaxislabel: true,
  labels: true
};

var CHART_METRIC_KEY_RE_ = /^(fatp|cg|bg)(?:chart)?(input|cosmetic|functional|function|fpy|projection)$/;
var CHART_METRIC_LABEL_RE_ = /^(fatp|cg|bg)\\s+(?:chart\\s+)?(input|cosmetic|functional|function|fpy|projection)$/i;

function isChartSeriesField_(key, label, valueType, cellRef) {
  if (valueType === "yield_group") return false;
  var kNorm = String(key || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  var lClean = String(label || "").trim().toLowerCase().replace(/\\s+/g, " ");
  if (CHART_LABEL_KEY_SET_[kNorm]) return true;
  if (/\\bchart\\s*labels?\\b/.test(lClean) || /^labels?$/.test(lClean)) return true;
  if (CHART_METRIC_KEY_RE_.test(kNorm) || CHART_METRIC_LABEL_RE_.test(lClean)) {
    var hasExplicitChartWord = /chart/.test(kNorm) || /\\bchart\\b/.test(lClean);
    if (hasExplicitChartWord) return true;
    var expr = String(cellRef || "").trim();
    if (!expr) return false;
    return expr.indexOf(",") !== -1 || (expr.indexOf(":") !== -1 && !isThreeCellRange_(expr));
  }
  return false;
}

function splitCommaTokens_(expr) {
  var s = String(expr || "");
  var tokens = [];
  var current = "";
  var quoteChar = null;
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (quoteChar) {
      if (ch === quoteChar) {
        if (s.charAt(i + 1) === quoteChar) {
          current += ch + ch;
          i++;
          continue;
        }
        quoteChar = null;
      }
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quoteChar = ch;
      current += ch;
    } else if (ch === ",") {
      var t = current.trim();
      if (t) tokens.push(t);
      current = "";
    } else {
      current += ch;
    }
  }
  var last = current.trim();
  if (last) tokens.push(last);
  return tokens;
}

var TOKEN_A1_RE_ = /^(?:(?:'((?:[^']|'')+)'|([A-Za-z0-9_.-]+))!)?(\\$?[A-Za-z]{1,3}\\$?\\d+(?::\\$?[A-Za-z]{1,3}\\$?\\d+)?)$/;

function parseChartToken_(tok) {
  if ((tok.charAt(0) === '"' && tok.charAt(tok.length - 1) === '"' && tok.length >= 2) ||
      (tok.charAt(0) === "'" && tok.charAt(tok.length - 1) === "'" && tok.length >= 2 && tok.indexOf("!") === -1)) {
    return { kind: "literal", text: tok.slice(1, -1).trim() };
  }
  if (/^[+-]?(?:\\d+\\.?\\d*|\\.\\d+)%?$/.test(tok)) {
    return { kind: "literal", text: tok };
  }
  var m = tok.match(TOKEN_A1_RE_);
  if (m) {
    var tabName = m[1] ? m[1].replace(/''/g, "'") : (m[2] || "");
    var a1 = m[3].split("$").join("").toUpperCase();
    return { kind: "a1", sheetName: tabName, a1Range: a1 };
  }
  return { kind: "literal", text: tok };
}

function shouldEvalMultiToken_(expr, key, label, valueType) {
  var trimmed = String(expr || "").trim();
  if (!trimmed) return false;
  if (trimmed.indexOf(",") !== -1) return true;
  if (valueType === "yield_group") return false;
  if (isChartSeriesField_(key, label, valueType, trimmed)) return true;
  var tokens = splitCommaTokens_(trimmed);
  if (tokens.length === 1) {
    return parseChartToken_(tokens[0]).kind === "literal";
  }
  return false;
}

function evalMultiTokenExpression_(sheet, ss, expr) {
  var rawTokens = splitCommaTokens_(expr);
  var out = [];
  for (var i = 0; i < rawTokens.length; i++) {
    var tok = parseChartToken_(rawTokens[i]);
    if (tok.kind === "literal") {
      out.push(tok.text);
      continue;
    }
    var targetSheet = tok.sheetName ? resolveSheetTab_(ss, tok.sheetName) : sheet;
    if (!targetSheet) continue;
    try {
      var vals = targetSheet.getRange(tok.a1Range).getDisplayValues();
      for (var r = 0; r < vals.length; r++) {
        for (var c = 0; c < vals[r].length; c++) {
          out.push(String(vals[r][c] || "").trim());
        }
      }
    } catch (err) {
      Logger.log("[YieldSync] Multi-token range error (" + tok.a1Range + "): " + err);
      out.push("");
    }
  }
  return out.join(" | ");
}

function isMultiRowMatrixRange_(cellRef) {
  var raw = String(cellRef || "").trim();
  if (!raw) return false;
  var bangIdx = raw.lastIndexOf("!");
  var clean = (bangIdx >= 0 ? raw.slice(bangIdx + 1) : raw).toUpperCase().split("$").join("").replace(/\\s+/g, "");
  var m = clean.match(/^([A-Z]+)(\\d+):([A-Z]+)(\\d+)$/);
  if (!m) return false;
  var rowSpan = Math.abs(parseInt(m[4], 10) - parseInt(m[2], 10)) + 1;
  var colSpan = Math.abs(colLettersToIndex_(m[3]) - colLettersToIndex_(m[1])) + 1;
  if (rowSpan >= 2 && colSpan >= 2) return true;
  if (colSpan >= 2 && rowSpan >= 1 && !isThreeCellRange_(cellRef)) return true;
  return false;
}

function isNpiYieldTableField_(key, label, cellRef) {
  var kNorm = String(key || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  var lClean = String(label || "").trim().toLowerCase().replace(/\\s+/g, " ");
  if (lClean.indexOf("chart") !== -1 || kNorm.indexOf("chart") !== -1) return false;
  if (/\\b(?:cg|bg)\\b/.test(lClean) || /^(?:cg|bg)/.test(kNorm)) return false;
  if (/\\b(?:target|input|projection|wip|pass|fail)\\b/.test(lClean) && lClean.indexOf("label") === -1) return false;
  if (
    kNorm === "yieldlabels" ||
    kNorm === "yieldlabel" ||
    kNorm === "npiyieldlabels" ||
    kNorm === "npiyieldlabel" ||
    kNorm === "npilabels" ||
    kNorm === "fatpyieldlabels" ||
    ((lClean.indexOf("yield") !== -1 || lClean.indexOf("npi") !== -1) && lClean.indexOf("label") !== -1)
  ) {
    return true;
  }
  if (
    kNorm === "npiyieldcum" ||
    kNorm === "npiyieldscum" ||
    kNorm === "npiyieldmp" ||
    kNorm === "npiyieldsmp" ||
    kNorm === "yieldmp" ||
    kNorm === "mpyield" ||
    kNorm === "fatpyieldmp" ||
    kNorm === "npiyielddaily" ||
    kNorm === "npiyieldsdaily" ||
    kNorm === "yielddaily"
  ) {
    return true;
  }
  var hasMatrix = isMultiRowMatrixRange_(cellRef) || String(cellRef || "").indexOf(",") !== -1;
  var noRef = !String(cellRef || "").trim();
  if (kNorm === "yieldcum" || (lClean.indexOf("yield") !== -1 && lClean.indexOf("cum") !== -1)) {
    return hasMatrix || noRef;
  }
  if (lClean.indexOf("mp") !== -1 && (lClean.indexOf("yield") !== -1 || lClean.indexOf("ers") !== -1 || lClean.indexOf("tcr") !== -1)) {
    return hasMatrix || noRef;
  }
  if (kNorm === "yielddaily" || (lClean.indexOf("yield") !== -1 && lClean.indexOf("daily") !== -1)) {
    return hasMatrix || noRef;
  }
  if ((lClean.indexOf("ers") !== -1 || lClean.indexOf("tcr") !== -1) && (hasMatrix || noRef)) {
    return true;
  }
  return false;
}

function resolvePrimaryDailyYieldKey_(fields) {
  for (var i = 0; i < fields.length; i++) {
    if (fields[i].key === "dailyYield") return "dailyYield";
  }
  for (var j = 0; j < fields.length; j++) {
    if (
      isChartSeriesField_(fields[j].key, fields[j].label) ||
      isNpiYieldTableField_(fields[j].key, fields[j].label, fields[j].cellRef) ||
      isMultiRowMatrixRange_(fields[j].cellRef) ||
      String(fields[j].cellRef || "").indexOf(",") !== -1
    ) {
      continue;
    }
    var k = String(fields[j].key || "").toLowerCase();
    var l = String(fields[j].label || "").toLowerCase();
    if (k.indexOf("cum") !== -1 || k.indexOf("cosmetic") !== -1 || k.indexOf("function") !== -1 || k.indexOf("target") !== -1 || k.indexOf("input") !== -1 || k.indexOf("projection") !== -1 || k.indexOf("label") !== -1 || k.indexOf("chart") !== -1 || l.indexOf("cum") !== -1 || l.indexOf("input") !== -1 || l.indexOf("projection") !== -1 || l.indexOf("label") !== -1 || l.indexOf("chart") !== -1) {
      continue;
    }
    if (k === "fatpyield" || k === "fatpdailyyield" || k === "dailyfpy" || /\\bfatp\\b/.test(l) || /\\bdaily\\b/.test(l)) {
      return fields[j].key;
    }
  }
  return null;
}

function isTopIssueField_(key, label) {
  var kNorm = String(key || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  var lClean = String(label || "").trim().toLowerCase().replace(/\\s+/g, " ");
  return (
    kNorm === "topissue" ||
    kNorm === "topissues" ||
    kNorm === "npitopissue" ||
    kNorm === "npitopissues" ||
    lClean.indexOf("top issue") !== -1 ||
    lClean.indexOf("topissue") !== -1 ||
    lClean.indexOf("top 5") !== -1
  );
}

function parseTopIssuesFromGrid_(displayValues, startCol, endCol) {
  // Branch 1: MP format B8:DF69 (B=2 Station, BW=75 Input, CA=79 Defect, CB=80 Yield, CC=81 F/R, CD=82 Retest, CE=83 NTF)
  if (endCol >= 81) {
    var stationIdx = 2 - startCol;
    var inputIdx = 75 - startCol;
    var defectIdx = 79 - startCol;
    var yieldIdx = 80 - startCol;
    var failRateIdx = 81 - startCol;
    var retestIdx = 82 - startCol;
    var ntfIdx = 83 - startCol;

    var skipRe = /^(?:FPY\\s*\\(|MAIN\\s*PROCESS\\s*LINE|CG\\s*PROCESS\\s*LINE|BG\\s*PROCESS\\s*LINE|STATION(?:\\s*NAME)?|INPUT\\s*Q|FIRST\\s*PASS|RETEST|OUTPUT\\s*Q|DEFECT\\s*Q|SKYWALKER|YIELD\\s*RATE|F\\/R|TOTAL|SUBTOTAL|CUM|WK\\d+)/i;
    var items = [];

    for (var r = 0; r < displayValues.length; r++) {
      var row = displayValues[r];
      var station = String(row[stationIdx] || "").trim();
      if (!station || /^\\d+$/.test(station) || skipRe.test(station)) continue;

      var failRate = parsePercentValue_(row[failRateIdx]);
      if (failRate === null || failRate <= 0) continue;

      items.push({
        station: station,
        failRate: failRate,
        yieldRate: row.length > yieldIdx ? parsePercentValue_(row[yieldIdx]) : null,
        defectQty: row.length > defectIdx ? parseIntegerValue_(row[defectIdx]) : null,
        inputQty: row.length > inputIdx ? parseIntegerValue_(row[inputIdx]) : null,
        retestPassRate: row.length > retestIdx ? parsePercentValue_(row[retestIdx]) : null,
        ntfRate: row.length > ntfIdx ? parsePercentValue_(row[ntfIdx]) : null
      });
    }

    items.sort(function (a, b) {
      if (b.failRate !== a.failRate) return b.failRate - a.failRate;
      return (b.defectQty || 0) - (a.defectQty || 0);
    });

    return JSON.stringify(items.slice(0, 5));
  }

  // Branch 2: NPI format B6:V66 (B=2 Station, C=3 Input, G=7 SCOF, H=8 COF, I=9 Final Fail, J=10 Retest Pass Rate, K=11 FPY (ERS), L=12 TCR)
  var nStationIdx = 2 - startCol;
  var nInputIdx = 3 - startCol;
  var nScofIdx = 7 - startCol;
  var nCofIdx = 8 - startCol;
  var nFinalFailIdx = 9 - startCol;
  var nRetestIdx = 10 - startCol;
  var nFpyIdx = 11 - startCol;
  var nTcrIdx = 12 - startCol;
  var nSkipRe = /^(?:FPY\\s*\\(|STATION(?:\\s*NAME)?|STAGE|CUM|INPUT|DEVICE\\s*TESTED|INITIAL\\s*PASS|RETEST|OUTPUT|DEFECT|SCOF|COF|FINAL\\s*FAIL|TCR|COSMETIC\\s*YIELD|FUNCTION(?:AL)?\\s*YIELD|ALL\\s*CUM\\s*X(?:O)?QC\\s*YIELD|TOTAL(?:\\s*YIELD)?|SUBTOTAL|WK\\d+)/i;
  var nItems = [];

  for (var nr = 0; nr < displayValues.length; nr++) {
    var nRow = displayValues[nr];
    var nStation = String(nRow[nStationIdx] || "").trim();
    if (!nStation || /^\\d+$/.test(nStation) || nSkipRe.test(nStation)) continue;

    var rawFpy = String(nRow[nFpyIdx] || "").trim();
    if (!rawFpy || /^[-–—]+$/.test(rawFpy)) continue;
    var fpy = parsePercentValue_(rawFpy);
    if (fpy === null || fpy >= 100) continue;

    var scof = (nRow.length > nScofIdx ? parseIntegerValue_(nRow[nScofIdx]) : 0) || 0;
    var cof = (nRow.length > nCofIdx ? parseIntegerValue_(nRow[nCofIdx]) : 0) || 0;
    var finalFail = (nRow.length > nFinalFailIdx ? parseIntegerValue_(nRow[nFinalFailIdx]) : 0) || 0;
    var totalDefects = scof + cof + finalFail;
    var inputQtyVal = nRow.length > nInputIdx ? parseIntegerValue_(nRow[nInputIdx]) : null;

    nItems.push({
      station: nStation,
      failRate: Number(Math.max(0, 100 - fpy).toFixed(2)),
      yieldRate: fpy,
      tcrRate: nRow.length > nTcrIdx ? parsePercentValue_(nRow[nTcrIdx]) : null,
      defectQty: totalDefects,
      inputQty: inputQtyVal,
      retestPassRate: nRow.length > nRetestIdx ? parsePercentValue_(nRow[nRetestIdx]) : null,
      ntfRate: null
    });
  }

  nItems.sort(function (a, b) {
    if (b.failRate !== a.failRate) return b.failRate - a.failRate;
    return (b.defectQty || 0) - (a.defectQty || 0);
  });

  return JSON.stringify(nItems.slice(0, 5));
}

function readCellOrRange_(sheet, cellRef, fieldKey, preserveBlankTable, fieldLabel) {
  if (!sheet || !cellRef) return "";
  if (isLiteralNumberRef_(cellRef)) {
    return String(cellRef).trim();
  }
  try {
    var range = sheet.getRange(cellRef);
    var displayValues = range.getDisplayValues();
    if (!displayValues || displayValues.length === 0) return "";
    if (displayValues.length === 1 && displayValues[0].length <= 1) {
      return String(displayValues[0][0] || "").trim();
    }

    var bounds = parseRangeColBounds_(cellRef);
    if (isTopIssueField_(fieldKey, fieldLabel) && bounds && bounds.startCol <= 2 && bounds.endCol >= 11) {
      return parseTopIssuesFromGrid_(displayValues, bounds.startCol, bounds.endCol);
    }

    if (preserveBlankTable) {
      var tRows = [];
      for (var tr = 0; tr < displayValues.length; tr++) {
        var tParts = [];
        for (var tc = 0; tc < displayValues[tr].length; tc++) {
          var tCell = String(displayValues[tr][tc] || "").trim();
          tParts.push(tCell || "-");
        }
        tRows.push(tParts.join(" | "));
      }
      return tRows.join("\\n");
    }

    var rows = [];
    for (var r = 0; r < displayValues.length; r++) {
      var rowParts = [];
      for (var c = 0; c < displayValues[r].length; c++) {
        var cellStr = String(displayValues[r][c] || "").trim();
        if (cellStr) rowParts.push(cellStr);
      }
      if (rowParts.length > 0) rows.push(rowParts.join(" | "));
    }
    return rows.join("\\n");
  } catch (err) {
    Logger.log("[YieldSync] Range error (" + (sheet.getName ? sheet.getName() : "?") + "!" + cellRef + "): " + err);
    return "";
  }
}

function parsePercentValue_(raw) {
  if (!raw) return null;
  var cleaned = String(raw).trim().replace(/,/g, "");
  if (!cleaned) return null;
  if (cleaned.slice(-1) === "%") {
    var p = parseFloat(cleaned.slice(0, -1));
    return isFinite(p) ? Number(p.toFixed(2)) : null;
  }
  var n = parseFloat(cleaned);
  if (!isFinite(n)) return null;
  if (n > 0 && n <= 1.05) return Number((n * 100).toFixed(2));
  return Number(n.toFixed(2));
}

function parseIntegerValue_(raw) {
  if (!raw) return null;
  var cleaned = String(raw).trim().replace(/,/g, "");
  if (!cleaned) return null;
  var n = parseFloat(cleaned);
  return isFinite(n) ? Math.round(n) : null;
}

function toFirestoreValue_(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "number") {
    if (!isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "boolean") return { booleanValue: val };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map(function (item) {
          return toFirestoreValue_(item);
        }),
      },
    };
  }
  if (typeof val === "object") {
    var mapFields = {};
    var keys = Object.keys(val);
    for (var i = 0; i < keys.length; i++) {
      mapFields[keys[i]] = toFirestoreValue_(val[keys[i]]);
    }
    return { mapValue: { fields: mapFields } };
  }
  return { stringValue: String(val) };
}

function buildModelSnapshotDoc_(modelCfg, workbookCache, accessCache) {
  var allowedSet = {};
  for (var e = 0; e < EXTRA_ALLOWED_EMAILS.length; e++) {
    allowedSet[EXTRA_ALLOWED_EMAILS[e]] = true;
  }

  var sourcesPayload = [];
  var summaryMetrics = {
    dailyYield: null,
    cosmeticYield: null,
    functionYield: null,
    yieldCUM: null,
    inputQty: null,
    plusUnits: null,
    minusUnits: null,
    wipUnits: null,
    topIssueText: ""
  };

  for (var s = 0; s < modelCfg.sources.length; s++) {
    var src = modelCfg.sources[s];
    var ss = getSpreadsheetCached_(src.spreadsheetId, workbookCache);
    if (!ss) continue;

    var sheetEmails = getSpreadsheetEmails_(ss, src.spreadsheetId, accessCache);
    for (var se = 0; se < sheetEmails.length; se++) {
      allowedSet[sheetEmails[se]] = true;
    }

    var sheet = resolveSheetTab_(ss, src.sheetName);
    var valuesMap = {};
    var rawCellsMap = {};

    var primaryDailyKey = src.sourceType === "fatp_yield" ? resolvePrimaryDailyYieldKey_(src.fields) : null;

    var hasChartSeriesConfigured = false;
    for (var hc = 0; hc < modelCfg.sources.length; hc++) {
      var hcFields = modelCfg.sources[hc].fields || [];
      for (var hf = 0; hf < hcFields.length; hf++) {
        if (isChartSeriesField_(hcFields[hf].key, hcFields[hf].label, hcFields[hf].valueType, hcFields[hf].cellRef)) {
          hasChartSeriesConfigured = true;
          break;
        }
      }
      if (hasChartSeriesConfigured) break;
    }

    for (var f = 0; f < src.fields.length; f++) {
      var field = src.fields[f];
      var isChartField = isChartSeriesField_(field.key, field.label, field.valueType, field.cellRef) || String(field.cellRef || "").indexOf(",") !== -1;
      var rawMapKey = (field.cellRef.indexOf(",") !== -1 || field.cellRef.indexOf(" ") !== -1 || field.cellRef.length > 40)
        ? field.key
        : field.cellRef.toUpperCase();

      if (shouldEvalMultiToken_(field.cellRef, field.key, field.label, field.valueType)) {
        var exprRaw = evalMultiTokenExpression_(sheet, ss, field.cellRef);
        rawCellsMap[rawMapKey] = exprRaw.slice(0, 1800);
        var exprVal = exprRaw.slice(0, 1800);
        if (!isChartField && field.cellRef.indexOf(",") === -1) {
          if (field.valueType === "percent") exprVal = parsePercentValue_(exprRaw);
          else if (field.valueType === "number") exprVal = parseIntegerValue_(exprRaw);
        }
        valuesMap[field.key] = exprVal;
        continue;
      }

      var isTopIssue = isTopIssueField_(field.key, field.label);
      var isNpiTableField =
        String(modelCfg.stage || "").toUpperCase() !== "MP" &&
        !isTopIssue &&
        !isChartField &&
        isNpiYieldTableField_(field.key, field.label, field.cellRef);

      var isTripletField =
        !isChartField &&
        !isTopIssue &&
        !isNpiTableField &&
        (field.valueType === "yield_group" ||
          ((field.valueType === "percent" || field.valueType === "range") &&
            isThreeCellRange_(field.cellRef)));

      if (isTripletField) {
        var triRes = readYieldTriplet_(sheet, field.cellRef);
        if (triRes) {
          rawCellsMap[rawMapKey] = triRes.raw.slice(0, 1800);
          valuesMap[field.key] = triRes.triplet;
          var fkTriLower = String(field.key || "").toLowerCase();
          if (src.sourceType === "fatp_yield" && field.key === primaryDailyKey) {
            if (triRes.triplet.total !== null) summaryMetrics.dailyYield = triRes.triplet.total;
            if (summaryMetrics.cosmeticYield === null && triRes.triplet.cosmetic !== null) {
              summaryMetrics.cosmeticYield = triRes.triplet.cosmetic;
            }
            if (summaryMetrics.functionYield === null && triRes.triplet.function !== null) {
              summaryMetrics.functionYield = triRes.triplet.function;
            }
          }
          if (
            src.sourceType === "fatp_yield" &&
            (fkTriLower === "fatpyieldcum" || fkTriLower === "fatpcum" || fkTriLower === "cumyield") &&
            triRes.triplet.total !== null
          ) {
            if (fkTriLower === "fatpyieldcum" || summaryMetrics.yieldCUM === null) {
              summaryMetrics.yieldCUM = triRes.triplet.total;
            }
          }
          continue;
        }
      }

      var raw = readCellOrRange_(sheet, field.cellRef, field.key, isNpiTableField, field.label);
      rawCellsMap[rawMapKey] = raw.slice(0, 1800);

      var parsedVal = raw;
      if (isChartField || isNpiTableField || isTopIssue) {
        parsedVal = raw.slice(0, 1800);
      } else if (field.valueType === "percent") {
        parsedVal = parsePercentValue_(raw);
      } else if (field.valueType === "number") {
        parsedVal = parseIntegerValue_(raw);
      } else {
        parsedVal = raw.slice(0, 1800);
      }
      valuesMap[field.key] = parsedVal;

      if (src.sourceType === "fatp_yield" && !isNpiTableField) {
        var fkLower = String(field.key || "").toLowerCase();
        if (field.key === primaryDailyKey && !isTopIssue) summaryMetrics.dailyYield = parsedVal;
        if (fkLower === "cosmeticyield") summaryMetrics.cosmeticYield = parsedVal;
        if (fkLower === "functionyield") summaryMetrics.functionYield = parsedVal;
        if (fkLower === "fatpyieldcum" || fkLower === "fatpcum" || fkLower === "cumyield" || fkLower === "yieldcum") {
          if (parsedVal !== null && typeof parsedVal === "number" && (fkLower === "fatpyieldcum" || summaryMetrics.yieldCUM === null)) {
            summaryMetrics.yieldCUM = parsedVal;
          }
        }
        if (field.key === "fatpYieldTarget" && typeof parsedVal === "number" && isFinite(parsedVal)) {
          summaryMetrics.targetOverride = parsedVal;
        }
        if (field.key === "inputQty") summaryMetrics.inputQty = parsedVal;
        if (field.key === "passQty") summaryMetrics.plusUnits = parsedVal;
        if (field.key === "failQty") summaryMetrics.minusUnits = parsedVal;
        if (isTopIssue && parsedVal) summaryMetrics.topIssueText = String(parsedVal).slice(0, 1800);
      }
      if (src.sourceType === "fatp_wip") {
        if (field.key === "wipTotal") summaryMetrics.wipUnits = parsedVal;
      }
    }

    sourcesPayload.push({
      sourceId: src.id,
      sourceType: src.sourceType,
      label: src.label,
      sheetName: sheet ? sheet.getName() : src.sheetName,
      spreadsheetId: src.spreadsheetId,
      values: valuesMap,
      rawCells: rawCellsMap
    });
  }

  var hasAnyChartSeriesCfg = false;
  for (var msi = 0; msi < modelCfg.sources.length; msi++) {
    var msFields = modelCfg.sources[msi].fields || [];
    for (var mfi = 0; mfi < msFields.length; mfi++) {
      if (isChartSeriesField_(msFields[mfi].key, msFields[mfi].label, msFields[mfi].valueType, msFields[mfi].cellRef)) {
        hasAnyChartSeriesCfg = true;
        break;
      }
    }
    if (hasAnyChartSeriesCfg) break;
  }

  if (modelCfg.weeklyTrendSheet && !hasAnyChartSeriesCfg) {
    var candidateIds = [];
    if (modelCfg.weeklyTrendSpreadsheetId) {
      candidateIds.push(modelCfg.weeklyTrendSpreadsheetId);
    }
    for (var ts = 0; ts < modelCfg.sources.length; ts++) {
      var sidItem = modelCfg.sources[ts].spreadsheetId;
      if (sidItem && candidateIds.indexOf(sidItem) === -1) {
        candidateIds.push(sidItem);
      }
    }
    var checkedNames = [];
    var foundTabAny = false;
    for (var ci = 0; ci < candidateIds.length; ci++) {
      var trendSs = getSpreadsheetCached_(candidateIds[ci], workbookCache);
      if (trendSs) {
        try { checkedNames.push(trendSs.getName()); } catch (e) { checkedNames.push(candidateIds[ci]); }
      }
      var trendTab = findExactSheetTab_(trendSs, modelCfg.weeklyTrendSheet);
      if (trendTab) {
        foundTabAny = true;
        var trendData = extractWeeklyTrendFromSheet_(trendTab);
        if (trendData) {
          Logger.log("[YieldSync] Weekly Trend (" + modelCfg.model + "): " + trendData.fatp.length + " FATP, " + trendData.cg.length + " CG, " + trendData.bg.length + " BG cols.");
          sourcesPayload.push({
            sourceId: "src_weekly_trend",
            sourceType: "custom",
            label: "Weekly Yield Report",
            sheetName: trendTab.getName(),
            spreadsheetId: candidateIds[ci],
            values: { weeklyTrendJson: JSON.stringify(trendData) },
            rawCells: {}
          });
        } else {
          Logger.log("[YieldSync] Weekly Trend tab found for " + modelCfg.model + " (" + trendTab.getName() + "), but no matching rows/visible columns extracted.");
          sourcesPayload.push({
            sourceId: "src_weekly_trend",
            sourceType: "custom",
            label: "Weekly Yield Report",
            sheetName: trendTab.getName(),
            spreadsheetId: candidateIds[ci],
            values: {
              weeklyTrendError: 'Found tab "' + trendTab.getName() + '" but could not match Cut time / FATP / CG / BG rows.'
            },
            rawCells: {}
          });
        }
        break;
      }
    }
    if (!foundTabAny && candidateIds.length > 0) {
      var notFoundMsg = 'Tab "' + modelCfg.weeklyTrendSheet + '" not found in: ' + (checkedNames.join(", ") || candidateIds.join(", ")) + '. Paste the spreadsheet URL containing "' + modelCfg.weeklyTrendSheet + '" into Admin > Trend Sheet URL and re-copy Apps Script.';
      Logger.log("[YieldSync] " + notFoundMsg);
      sourcesPayload.push({
        sourceId: "src_weekly_trend",
        sourceType: "custom",
        label: "Weekly Yield Report",
        sheetName: modelCfg.weeklyTrendSheet,
        spreadsheetId: candidateIds[0],
        values: { weeklyTrendError: notFoundMsg },
        rawCells: {}
      });
    }
  }

  var effectiveTarget = typeof summaryMetrics.targetOverride === "number" ? summaryMetrics.targetOverride : Number(modelCfg.targetYield);
  var allowedEmails = Object.keys(allowedSet).slice(0, 180);
  var statusLabel = "Optimal";
  if (summaryMetrics.dailyYield === null) {
    statusLabel = sourcesPayload.length > 0 ? "Warning" : "Locked";
  } else if (summaryMetrics.dailyYield < effectiveTarget - 1.0) {
    statusLabel = "Alert";
  } else if (summaryMetrics.dailyYield < effectiveTarget) {
    statusLabel = "Warning";
  }

  return {
    fields: {
      model: { stringValue: String(modelCfg.model) },
      project: { stringValue: String(modelCfg.project) },
      phase: { stringValue: String(modelCfg.phase) },
      targetYield: toFirestoreValue_(effectiveTarget),
      color: { stringValue: String(modelCfg.color || "#3b82f6") },
      status: { stringValue: statusLabel },
      visibility: { stringValue: ACCESS_MODE },
      allowedEmails: toFirestoreValue_(allowedEmails),
      dailyYield: toFirestoreValue_(summaryMetrics.dailyYield),
      cosmeticYield: toFirestoreValue_(summaryMetrics.cosmeticYield),
      functionYield: toFirestoreValue_(summaryMetrics.functionYield),
      yieldCUM: toFirestoreValue_(summaryMetrics.yieldCUM),
      inputQty: toFirestoreValue_(summaryMetrics.inputQty),
      plusUnits: toFirestoreValue_(summaryMetrics.plusUnits),
      minusUnits: toFirestoreValue_(summaryMetrics.minusUnits),
      wipUnits: toFirestoreValue_(summaryMetrics.wipUnits),
      topIssueText: { stringValue: String(summaryMetrics.topIssueText || "") },
      sources: toFirestoreValue_(sourcesPayload),
      syncedBy: { stringValue: "Apps Script Yield Bot" },
      updatedAt: { timestampValue: new Date().toISOString() }
    }
  };
}

function upsertFirestoreDoc_(docId, firestoreDoc) {
  var url = FIRESTORE_COLLECTION_URL + "/" + encodeURIComponent(docId);
  var res = UrlFetchApp.fetch(url, {
    method: "patch",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    payload: JSON.stringify(firestoreDoc),
    followRedirects: false,
    muteHttpExceptions: true
  });

  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code === 200 && text.indexOf('"name"') !== -1) {
    Logger.log("[YieldSync] Upserted yield_snapshots/" + docId + " OK");
  } else {
    Logger.log("[YieldSync] ERROR HTTP " + code + " for " + docId + ": " + text.slice(0, 350));
  }
  return code;
}
`;
}
