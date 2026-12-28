import type {
  LiveModelYieldData,
  ModelNpiYieldTable,
  TopIssueStationItem,
} from '../services/googleSheetsService';

export type YieldBasisMode = 'INT' | 'EXT';

export interface FailureRowRecord {
  id: string;
  model: string;
  sourceKind: 'system' | 'plus_minus';
  flag: string; // 'Plus' | 'Minus' | 'cum' | ''
  isPlusMinusRow: boolean;
  date: string; // normalized YYYY-MM-DD (or raw string)
  sn: string;
  workOrder: string;
  modelName: string;
  time: string;
  line: string;
  station: string;
  shift: string;
  stationId: string;
  keyName: string;
  itemName: string;
  low: string;
  hi: string;
  reading: string;
  retest: string;
  rc: string;
  rcCategory: string;
  link: string;
}

export interface DisplayedFailureRow extends FailureRowRecord {
  displayKind: 'system' | 'plus' | 'minus';
  isExcludedInMode: boolean; // dimmed when excluded under current INT/EXT view
  statusNote: string;
}

export interface ParsedFailureGrid {
  kind: 'system' | 'plus_minus';
  rangeRef?: string;
  cutoffDate: string | null;
  sheetToggleYes: boolean | null;
  rawToggleValue: string;
  rows: FailureRowRecord[];
  availableDates: string[];
}

export type ProcessLineKey = 'fatp' | 'cg' | 'bg';
export type StationYieldCategory = 'cos' | 'func';

export interface StationYieldMetric {
  station: string;
  stationKey: string;
  processLine: ProcessLineKey;
  category: StationYieldCategory | null; // From column DK ('cos' | 'func')
  inputQty: number | null;
  defectQty: number | null;
  yieldRate: number | null; // 0..100
}

export interface LineYieldTriplet {
  cosmetic: number | null;
  function: number | null;
  total: number | null;
}

export interface AdjustedLineYields {
  fatp?: LineYieldTriplet;
  cg?: LineYieldTriplet;
  bg?: LineYieldTriplet;
  hasCategoryAdjustment: boolean;
}

export interface ModelFailureDataset {
  model: string;
  cutoffDate: string | null;
  sheetToggleYes: boolean | null; // DM7: true = YES (sheet is EXT), false = NO (sheet is INT)
  rawToggleValue: string;
  availableDates: string[];
  systemRows: FailureRowRecord[];
  plusMinusRows: FailureRowRecord[];
  activePlusCount: number;
  activeMinusCount: number;
  stationDeltas: Record<string, number>; // normalized station -> (plus - minus)
  stationPlusCounts: Record<string, number>;
  stationMinusCounts: Record<string, number>;
  totalNetDelta: number; // activePlusCount - activeMinusCount
  hasData: boolean;
  hasPlusMinusTable: boolean;
  failureRangeRef?: string;
  plusMinusRangeRef?: string;
  totalSystemRowCount: number;
  stationInputMap?: Record<string, number>; // normalized station -> inputQty (ALL stations from B8:DK69 / B6:V66)
  stationMetrics?: StationYieldMetric[]; // ALL stations with processLine + DK cos/func tag + input/defect/yield
}

function stripRangeTabAndDollars(cellRef: string | undefined): string {
  if (!cellRef) return '';
  const raw = cellRef.trim();
  const bangIdx = raw.lastIndexOf('!');
  const body = bangIdx >= 0 ? raw.slice(bangIdx + 1) : raw;
  return body.replace(/\$/g, '').toUpperCase().trim();
}

export function isPlusMinusField(
  key: string,
  label?: string,
  cellRef?: string
): boolean {
  const kNorm = (key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const lNorm = (label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const rangeClean = stripRangeTabAndDollars(cellRef);

  if (
    kNorm.includes('plusminus') ||
    kNorm.includes('pmfailure') ||
    kNorm.includes('pmfail') ||
    kNorm.includes('pmlist') ||
    kNorm.includes('specialissue') ||
    kNorm.includes('failurespecial') ||
    kNorm.includes('faiurespecial') ||
    kNorm.includes('listspecial') ||
    kNorm === 'special' ||
    lNorm.includes('plus/minus') ||
    lNorm.includes('plus minus') ||
    lNorm.includes('plus-minus') ||
    lNorm.includes('special issue') ||
    lNorm.includes('list special') ||
    lNorm.includes('failure special') ||
    lNorm.includes('faiure special')
  ) {
    return true;
  }

  if (/^DM\d+:EE\d+$/.test(rangeClean) || /^DM7:/.test(rangeClean)) {
    return true;
  }

  return false;
}

export function isFailureListField(
  key: string,
  label?: string,
  cellRef?: string
): boolean {
  if (isPlusMinusField(key, label, cellRef)) return false;

  const kNorm = (key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const lNorm = (label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const rangeClean = stripRangeTabAndDollars(cellRef);

  // Never hijack Top Issues or chart series fields
  if (
    kNorm.includes('topissue') ||
    kNorm.includes('top5') ||
    lNorm.includes('top issue') ||
    kNorm.includes('chart') ||
    lNorm.includes('chart')
  ) {
    return false;
  }

  if (
    kNorm === 'failurelist' ||
    kNorm === 'faiurelist' ||
    kNorm === 'faillist' ||
    kNorm === 'failures' ||
    kNorm === 'failure' ||
    kNorm === 'defectlist' ||
    kNorm === 'bonepile' ||
    kNorm.includes('failurelist') ||
    kNorm.includes('faiurelist') ||
    kNorm.includes('faillist') ||
    kNorm.includes('skwyield') ||
    lNorm.includes('failure list') ||
    lNorm.includes('faiure list') ||
    lNorm.includes('fail list') ||
    lNorm.includes('defect list') ||
    lNorm === 'failure' ||
    lNorm === 'failures'
  ) {
    return true;
  }

  if (/^EG\d+:E[WY]\d+$/.test(rangeClean) || /^EG7:/.test(rangeClean)) {
    return true;
  }

  return false;
}

export interface DetectedFailureFieldMapping {
  model: string;
  sheetName: string;
  key: string;
  label: string;
  cellRef: string;
}

export function getFailureFieldMappings(models: LiveModelYieldData[]): {
  failureFields: DetectedFailureFieldMapping[];
  plusMinusFields: DetectedFailureFieldMapping[];
} {
  const failureFields: DetectedFailureFieldMapping[] = [];
  const plusMinusFields: DetectedFailureFieldMapping[] = [];

  for (const m of models) {
    for (const src of m.sources || []) {
      for (const f of src.fields || []) {
        const ref = (f.cellRef || '').trim();
        if (!ref) continue;
        if (isPlusMinusField(f.key, f.label, ref)) {
          plusMinusFields.push({
            model: m.model,
            sheetName: src.sheetName,
            key: f.key,
            label: f.label,
            cellRef: ref,
          });
        } else if (isFailureListField(f.key, f.label, ref)) {
          failureFields.push({
            model: m.model,
            sheetName: src.sheetName,
            key: f.key,
            label: f.label,
            cellRef: ref,
          });
        }
      }
    }
  }

  return { failureFields, plusMinusFields };
}

export function normalizeFailureDate(raw: string | undefined | null): string {
  if (!raw) return '';
  const text = String(raw).trim();
  if (!text) return '';

  // ISO style: 2026-12-25 or 2026-12-25T02:55:02 or 2026/12/25 09:59:44
  const iso = text.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const y = iso[1];
    const m = iso[2].padStart(2, '0');
    const d = iso[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // US style: 12/25/2026
  const us = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (us) {
    const m = us[1].padStart(2, '0');
    const d = us[2].padStart(2, '0');
    const y = us[3];
    return `${y}-${m}-${d}`;
  }

  return text;
}

export function normalizeStationKey(station: string | undefined | null): string {
  if (!station) return '';
  return station.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES: Record<string, keyof FailureRowRecord> = {
  date: 'date',
  sn: 'sn',
  serial: 'sn',
  serialno: 'sn',
  serialnumber: 'sn',
  dsn: 'sn',
  workorder: 'workOrder',
  wo: 'workOrder',
  modelname: 'modelName',
  time: 'time',
  datetime: 'time',
  timestamp: 'time',
  line: 'line',
  station: 'station',
  shift: 'shift',
  stationid: 'stationId',
  keyname: 'keyName',
  itemname: 'itemName',
  low: 'low',
  lsl: 'low',
  hi: 'hi',
  high: 'hi',
  usl: 'hi',
  reading: 'reading',
  value: 'reading',
  retest: 'retest',
  rc: 'rc',
  rootcause: 'rc',
  rccategory: 'rcCategory',
  rccategroy: 'rcCategory',
  rccat: 'rcCategory',
  rccate: 'rcCategory',
  rcclass: 'rcCategory',
  rcgroup: 'rcCategory',
  rctype: 'rcCategory',
  rootcausecategory: 'rcCategory',
  rootcausecat: 'rcCategory',
  rootcausetype: 'rcCategory',
  causecategory: 'rcCategory',
  causetype: 'rcCategory',
  facategory: 'rcCategory',
  faclass: 'rcCategory',
  issuecategory: 'rcCategory',
  issuetype: 'rcCategory',
  failcategory: 'rcCategory',
  failtype: 'rcCategory',
  failurecategory: 'rcCategory',
  failuretype: 'rcCategory',
  defectcategory: 'rcCategory',
  defecttype: 'rcCategory',
  subcategory: 'rcCategory',
  subcat: 'rcCategory',
  categoryrc: 'rcCategory',
  category: 'rcCategory',
  categroy: 'rcCategory',
  cat: 'rcCategory',
  link: 'link',
};

function normHeaderToken(val: unknown): string {
  return String(val ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function parseToggleValue(raw: unknown): { value: boolean | null; text: string } {
  const text = String(raw ?? '').trim();
  if (!text) return { value: null, text: '' };
  if (/^(yes|true|y|on|1)$/i.test(text)) return { value: true, text: text.toUpperCase() };
  if (/^(no|false|n|off|0)$/i.test(text)) return { value: false, text: text.toUpperCase() };
  return { value: null, text };
}

function extractCutoffDateFromBannerRows(rows: any[][], maxRowIdx: number): string | null {
  const dateCandidates: string[] = [];
  for (let r = 0; r < Math.min(rows.length, maxRowIdx); r++) {
    const row = rows[r] || [];
    for (let c = 0; c < Math.min(row.length, 10); c++) {
      const cell = String(row[c] ?? '').trim();
      if (!cell) continue;
      // Prefer pure YYYY-MM-DD cells like EJ7 ("2026-12-25")
      if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(cell)) {
        return normalizeFailureDate(cell);
      }
      // Skip range strings like "14:00 - 2026-12-25 ..."
      if (!cell.includes(' - ') && /\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(cell)) {
        dateCandidates.push(normalizeFailureDate(cell));
      }
    }
  }
  return dateCandidates[0] || null;
}

export function hasMinimumFailureInfo(row: {
  sn?: string | null;
  station?: string | null;
}): boolean {
  return Boolean((row.sn || '').trim() || (row.station || '').trim());
}

export function parseFailureGrid(
  values: any[][] | undefined,
  model: string,
  kind: 'system' | 'plus_minus',
  rangeRef?: string
): ParsedFailureGrid {
  if (!Array.isArray(values) || values.length === 0) {
    return {
      kind,
      rangeRef,
      cutoffDate: null,
      sheetToggleYes: null,
      rawToggleValue: '',
      rows: [],
      availableDates: [],
    };
  }

  // 1. Detect DM7 toggle (YES/NO) in first column of the top few rows
  let sheetToggleYes: boolean | null = null;
  let rawToggleValue = '';
  if (kind === 'plus_minus') {
    for (let r = 0; r < Math.min(values.length, 4); r++) {
      const parsed = parseToggleValue(values[r]?.[0]);
      if (parsed.value !== null) {
        sheetToggleYes = parsed.value;
        rawToggleValue = parsed.text;
        break;
      }
    }
  }

  // 2. Locate the header row (first row within top 8 rows matching >= 3 known column names)
  let headerRowIdx = -1;
  let colMap: Partial<Record<keyof FailureRowRecord, number>> = {};

  for (let r = 0; r < Math.min(values.length, 8); r++) {
    const row = values[r] || [];
    const candidateMap: Partial<Record<keyof FailureRowRecord, number>> = {};
    let hits = 0;
    for (let c = 0; c < row.length; c++) {
      const token = normHeaderToken(row[c]);
      let field = HEADER_ALIASES[token];
      if (
        !field &&
        candidateMap.rcCategory === undefined &&
        /(category|categroy|rccat|rcclass|rcgroup|rootcausecat|rctype|rootcausetype|facat|issuecat|causecat|failcat|defectcat)/.test(token)
      ) {
        field = 'rcCategory';
      }
      if (field && candidateMap[field] === undefined) {
        candidateMap[field] = c;
        hits++;
      }
    }
    if (hits >= 3) {
      headerRowIdx = r;
      colMap = candidateMap;
      break;
    }
  }

  // Safe positional fallback if header row wasn't captured inside range
  if (headerRowIdx < 0) {
    headerRowIdx = 0;
    colMap = {
      date: 1,
      sn: 2,
      workOrder: 3,
      modelName: 4,
      time: 5,
      line: 6,
      station: 7,
    };
  }

  // 3. Detect cut-off date from banner rows above the header (e.g. EJ7 = 2026-12-25)
  const bannerCutoff =
    kind === 'system' ? extractCutoffDateFromBannerRows(values, headerRowIdx) : null;

  // 4. Parse data rows
  const rows: FailureRowRecord[] = [];
  const dateSet = new Set<string>();
  const getCell = (row: any[], col: number | undefined): string => {
    if (col === undefined || col < 0) return '';
    const v = row[col];
    return v !== undefined && v !== null ? String(v).trim() : '';
  };

  for (let r = headerRowIdx + 1; r < values.length; r++) {
    const row = values[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const flag = getCell(row, 0);
    const rawDate = getCell(row, colMap.date);
    const date = normalizeFailureDate(rawDate);
    const sn = getCell(row, colMap.sn);
    const station = getCell(row, colMap.station);

    if (kind === 'plus_minus') {
      // Only include rows marked Plus or Minus that actually have failure details (SN or Station)
      if (!/^(plus|minus)$/i.test(flag)) continue;
      if (!hasMinimumFailureInfo({ sn, station })) continue;
    } else {
      if (!hasMinimumFailureInfo({ sn, station })) continue;
    }

    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      dateSet.add(date);
    }

    rows.push({
      id: `${model}-${kind}-${r}`,
      model,
      sourceKind: kind,
      flag: /^plus$/i.test(flag)
        ? 'Plus'
        : /^minus$/i.test(flag)
          ? 'Minus'
          : flag,
      isPlusMinusRow: kind === 'plus_minus',
      date,
      sn,
      workOrder: getCell(row, colMap.workOrder),
      modelName: getCell(row, colMap.modelName),
      time: getCell(row, colMap.time),
      line: getCell(row, colMap.line),
      station,
      shift: getCell(row, colMap.shift),
      stationId: getCell(row, colMap.stationId),
      keyName: getCell(row, colMap.keyName),
      itemName: getCell(row, colMap.itemName),
      low: getCell(row, colMap.low),
      hi: getCell(row, colMap.hi),
      reading: getCell(row, colMap.reading),
      retest: getCell(row, colMap.retest),
      rc: getCell(row, colMap.rc),
      rcCategory: getCell(row, colMap.rcCategory),
      link: getCell(row, colMap.link),
    });
  }

  const availableDates = Array.from(dateSet).sort((a, b) => b.localeCompare(a));
  const cutoffDate = bannerCutoff || availableDates[0] || null;

  return {
    kind,
    rangeRef,
    cutoffDate,
    sheetToggleYes,
    rawToggleValue,
    rows,
    availableDates,
  };
}

const MAX_STORED_SYSTEM_ROWS = 2000;

export function buildModelFailureDataset(
  model: string,
  systemParsed: ParsedFailureGrid | null,
  plusMinusParsed: ParsedFailureGrid | null,
  stationInputMap?: Record<string, number>,
  stationMetrics?: StationYieldMetric[]
): ModelFailureDataset | null {
  if (!systemParsed && !plusMinusParsed) return null;

  const dateSet = new Set<string>();
  systemParsed?.availableDates.forEach((d) => dateSet.add(d));
  plusMinusParsed?.availableDates.forEach((d) => dateSet.add(d));
  const availableDates = Array.from(dateSet).sort((a, b) => b.localeCompare(a));

  const cutoffDate =
    systemParsed?.cutoffDate || plusMinusParsed?.cutoffDate || availableDates[0] || null;

  const allPmRows = (plusMinusParsed?.rows || []).filter(hasMinimumFailureInfo);
  // Filter plus/minus rows to active cut-off date when date-matched rows exist;
  // otherwise use all active Plus/Minus rows marked in DM7:EE150.
  const matchingDatePmRows = cutoffDate
    ? allPmRows.filter((r) => !r.date || r.date === cutoffDate)
    : allPmRows;
  const activePmRows = matchingDatePmRows.length > 0 ? matchingDatePmRows : allPmRows;

  let activePlusCount = 0;
  let activeMinusCount = 0;
  const stationDeltas: Record<string, number> = {};
  const stationPlusCounts: Record<string, number> = {};
  const stationMinusCounts: Record<string, number> = {};

  for (const row of activePmRows) {
    const isPlus = /^plus$/i.test(row.flag);
    const isMinus = /^minus$/i.test(row.flag);
    if (!isPlus && !isMinus) continue;

    const stKey = normalizeStationKey(row.station);
    if (isPlus) {
      activePlusCount++;
      if (stKey) {
        stationPlusCounts[stKey] = (stationPlusCounts[stKey] || 0) + 1;
        stationDeltas[stKey] = (stationDeltas[stKey] || 0) + 1;
      }
    } else if (isMinus) {
      activeMinusCount++;
      if (stKey) {
        stationMinusCounts[stKey] = (stationMinusCounts[stKey] || 0) + 1;
        stationDeltas[stKey] = (stationDeltas[stKey] || 0) - 1;
      }
    }
  }

  const allSysRows = (systemParsed?.rows || []).filter(hasMinimumFailureInfo);
  const newestDate = availableDates[0] || cutoffDate;
  // Prioritize rows for the newest/active date and cap total stored rows for snappy UI rendering
  const prioritizedSysRows =
    allSysRows.length <= MAX_STORED_SYSTEM_ROWS
      ? allSysRows
      : [
          ...allSysRows.filter((r) => newestDate && r.date === newestDate),
          ...allSysRows.filter((r) => cutoffDate && cutoffDate !== newestDate && r.date === cutoffDate),
          ...allSysRows.filter(
            (r) =>
              (!newestDate || r.date !== newestDate) &&
              (!cutoffDate || r.date !== cutoffDate)
          ),
        ].slice(0, MAX_STORED_SYSTEM_ROWS);

  return {
    model,
    cutoffDate,
    sheetToggleYes: plusMinusParsed?.sheetToggleYes ?? null,
    rawToggleValue: plusMinusParsed?.rawToggleValue ?? '',
    availableDates,
    systemRows: prioritizedSysRows,
    plusMinusRows: allPmRows,
    activePlusCount,
    activeMinusCount,
    stationDeltas,
    stationPlusCounts,
    stationMinusCounts,
    totalNetDelta: activePlusCount - activeMinusCount,
    hasData: allSysRows.length > 0 || allPmRows.length > 0,
    hasPlusMinusTable: Boolean(plusMinusParsed),
    failureRangeRef: systemParsed?.rangeRef,
    plusMinusRangeRef: plusMinusParsed?.rangeRef,
    totalSystemRowCount: allSysRows.length,
    stationInputMap:
      stationInputMap && Object.keys(stationInputMap).length > 0
        ? stationInputMap
        : undefined,
    stationMetrics:
      stationMetrics && stationMetrics.length > 0
        ? stationMetrics
        : undefined,
  };
}

/**
 * Signed adjustment multiplier based on DM7 (YES/NO) and desired INT/EXT mode:
 * - DM7 = YES (sheet currently displays EXT):
 *     desired EXT -> 0  (keep as-is)
 *     desired INT -> -1 (reverse plus/minus: remove Plus, restore Minus)
 * - DM7 = NO (sheet currently displays INT):
 *     desired INT -> 0  (keep as-is)
 *     desired EXT -> +1 (apply plus/minus: add Plus, subtract Minus)
 */
export function getAdjustmentMultiplier(
  sheetToggleYes: boolean | null | undefined,
  desiredMode: YieldBasisMode
): -1 | 0 | 1 {
  if (sheetToggleYes === true) {
    return desiredMode === 'INT' ? -1 : 0;
  }
  if (sheetToggleYes === false) {
    return desiredMode === 'EXT' ? 1 : 0;
  }
  return 0;
}

export function adjustTopIssueItems(
  items: TopIssueStationItem[],
  failureData: ModelFailureDataset | null | undefined,
  mode: YieldBasisMode
): TopIssueStationItem[] {
  if (!failureData || items.length === 0) return items;
  const multiplier = getAdjustmentMultiplier(failureData.sheetToggleYes, mode);
  if (multiplier === 0) return items;

  const adjusted = items.map((item) => {
    const stKey = normalizeStationKey(item.station);
    const delta = stKey ? failureData.stationDeltas[stKey] || 0 : 0;
    if (delta === 0) return item;

    const baseDefect =
      item.defectQty !== null && Number.isFinite(item.defectQty)
        ? item.defectQty
        : item.inputQty && item.inputQty > 0
          ? Math.round((item.inputQty * item.failRate) / 100)
          : null;

    if (baseDefect === null || !item.inputQty || item.inputQty <= 0) {
      return item;
    }

    const nextDefect = Math.max(0, Math.min(item.inputQty, baseDefect + multiplier * delta));
    const nextFailRate = Number(((nextDefect / item.inputQty) * 100).toFixed(2));
    const nextYieldRate = Number(Math.max(0, 100 - nextFailRate).toFixed(2));

    return {
      ...item,
      defectQty: nextDefect,
      failRate: nextFailRate,
      yieldRate: item.yieldRate !== null ? nextYieldRate : null,
    };
  });

  return adjusted.sort((a, b) => {
    if (b.failRate !== a.failRate) return b.failRate - a.failRate;
    return (b.defectQty ?? 0) - (a.defectQty ?? 0);
  });
}

export function adjustNpiYieldTableDailyOnly(
  table: ModelNpiYieldTable,
  failureData: ModelFailureDataset | null | undefined,
  mode: YieldBasisMode,
  inputQty: number | null
): ModelNpiYieldTable {
  if (!failureData || !inputQty || inputQty <= 0) return table;
  const multiplier = getAdjustmentMultiplier(failureData.sheetToggleYes, mode);
  if (multiplier === 0 || failureData.totalNetDelta === 0) return table;

  const adjustPct = (pct: number | null): number | null => {
    if (pct === null || !Number.isFinite(pct)) return null;
    const impliedFail = Math.round(inputQty * (1 - pct / 100));
    const nextFail = Math.max(0, Math.min(inputQty, impliedFail + multiplier * failureData.totalNetDelta));
    return Number((((inputQty - nextFail) / inputQty) * 100).toFixed(2));
  };

  // ONLY adjust Daily values (current cut-off time). Never touch CUM or MP totals!
  return {
    ...table,
    totalDailyFpy: adjustPct(table.totalDailyFpy),
    totalDailyTcr: adjustPct(table.totalDailyTcr),
  };
}

/**
 * Recompute Cosmetic, Function, and Total yields per process line (FATP / CG / BG)
 * by multiplying adjusted station yields together using column DK ('cos' | 'func'):
 *   Cosmetic Yield = ∏ (station yield of all 'cos' stations)
 *   Function Yield = ∏ (station yield of all 'func' stations)
 *   Total Yield    = Cosmetic Yield * Function Yield
 */
export function computeAdjustedLineYields(
  failureData: ModelFailureDataset | null | undefined,
  mode: YieldBasisMode
): AdjustedLineYields {
  if (!failureData) return { hasCategoryAdjustment: false };
  const multiplier = getAdjustmentMultiplier(failureData.sheetToggleYes, mode);
  if (multiplier === 0) return { hasCategoryAdjustment: false };

  const metrics = failureData.stationMetrics;
  if (!metrics || metrics.length === 0) return { hasCategoryAdjustment: false };

  const hasAnyCategory = metrics.some((s) => s.category === 'cos' || s.category === 'func');
  if (!hasAnyCategory) return { hasCategoryAdjustment: false };

  // Build delta lookup with exact match first and safe unique stripped-prefix fallback
  const strippedDeltaMap = new Map<string, number | null>();
  for (const [k, d] of Object.entries(failureData.stationDeltas || {})) {
    const stripped = k.replace(/^(?:fatp|sa|fg|pack)/, '');
    if (stripped && stripped !== k) {
      if (!strippedDeltaMap.has(stripped)) strippedDeltaMap.set(stripped, d);
      else if (strippedDeltaMap.get(stripped) !== d) strippedDeltaMap.set(stripped, null);
    }
  }
  const getDeltaForStation = (stationKey: string): number => {
    if (stationKey in (failureData.stationDeltas || {})) {
      return failureData.stationDeltas[stationKey] || 0;
    }
    const stripped = stationKey.replace(/^(?:fatp|sa|fg|pack)/, '');
    if (stripped && stripped !== stationKey) {
      const m = strippedDeltaMap.get(stripped);
      if (typeof m === 'number') return m;
    }
    return 0;
  };

  const out: AdjustedLineYields = { hasCategoryAdjustment: true };
  const lines: ProcessLineKey[] = ['fatp', 'cg', 'bg'];

  for (const line of lines) {
    const lineStations = metrics.filter(
      (s) => s.processLine === line && (s.category === 'cos' || s.category === 'func')
    );
    if (lineStations.length === 0) continue;

    let cosProd = 1;
    let funcProd = 1;
    let hasCos = false;
    let hasFunc = false;

    for (const s of lineStations) {
      const delta = getDeltaForStation(s.stationKey);
      let ratio: number | null = null;

      if (s.inputQty && s.inputQty > 0) {
        const baseDefect =
          s.defectQty !== null && Number.isFinite(s.defectQty)
            ? s.defectQty
            : s.yieldRate !== null && Number.isFinite(s.yieldRate)
              ? Math.round(s.inputQty * (1 - s.yieldRate / 100))
              : 0;
        const adjDefect = Math.max(0, Math.min(s.inputQty, baseDefect + multiplier * delta));
        ratio = (s.inputQty - adjDefect) / s.inputQty;
      } else if (s.yieldRate !== null && Number.isFinite(s.yieldRate)) {
        ratio = Math.max(0, Math.min(1, s.yieldRate / 100));
      }

      if (ratio === null) continue;
      if (s.category === 'cos') {
        cosProd *= ratio;
        hasCos = true;
      } else if (s.category === 'func') {
        funcProd *= ratio;
        hasFunc = true;
      }
    }

    if (hasCos || hasFunc) {
      out[line] = {
        cosmetic: hasCos ? Number((cosProd * 100).toFixed(2)) : null,
        function: hasFunc ? Number((funcProd * 100).toFixed(2)) : null,
        total: Number(((hasCos ? cosProd : 1) * (hasFunc ? funcProd : 1) * 100).toFixed(2)),
      };
    }
  }

  return out;
}

/**
 * Update ONLY the last non-CUM day in each line's weeklyTrend with recomputed
 * Cosmetic, Function, and Total FPY yields. Earlier days and CUM remain untouched.
 */
export function applyAdjustedLineYieldsToWeeklyTrend(
  trend: LiveModelYieldData['weeklyTrend'],
  adjusted: AdjustedLineYields
): LiveModelYieldData['weeklyTrend'] {
  if (!trend || !adjusted.hasCategoryAdjustment) return trend;

  const updateLine = (
    points: NonNullable<LiveModelYieldData['weeklyTrend']>['fatp'],
    triplet: LineYieldTriplet | undefined
  ) => {
    if (!triplet || !Array.isArray(points) || points.length === 0) return points;
    let targetIdx = -1;
    for (let i = points.length - 1; i >= 0; i--) {
      const lbl = (points[i]?.label || '').trim();
      if (lbl && !/^cum$/i.test(lbl)) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx < 0) return points;

    const next = points.slice();
    const prevPt = next[targetIdx];
    next[targetIdx] = {
      ...prevPt,
      fpy: triplet.total ?? prevPt.fpy,
      cosmetic: triplet.cosmetic ?? prevPt.cosmetic,
      functional: triplet.function ?? prevPt.functional,
    };
    return next;
  };

  return {
    ...trend,
    fatp: updateLine(trend.fatp, adjusted.fatp),
    cg: updateLine(trend.cg, adjusted.cg),
    bg: updateLine(trend.bg, adjusted.bg),
  };
}

export function applyFailureAdjustmentToModel(
  m: LiveModelYieldData,
  mode: YieldBasisMode
): LiveModelYieldData {
  const fd = m.failureData;
  if (!fd || m.status === 'Locked') return m;

  const multiplier = getAdjustmentMultiplier(fd.sheetToggleYes, mode);
  if (multiplier === 0) return m;

  const adjLines = computeAdjustedLineYields(fd, mode);

  // Preferred path: column DK ('cos' | 'func') is present — use exact multiplicative station formula
  if (adjLines.hasCategoryAdjustment && (adjLines.fatp || adjLines.cg || adjLines.bg)) {
    const nextDailyYield = adjLines.fatp?.total ?? m.dailyYield;
    const nextCosYield = adjLines.fatp?.cosmetic ?? m.cosmeticYield;
    const nextFuncYield = adjLines.fatp?.function ?? m.functionYield;
    const nextTrend = applyAdjustedLineYieldsToWeeklyTrend(m.weeklyTrend, adjLines);

    let nextMinusUnits = m.minusUnits;
    let nextPlusUnits = m.plusUnits;
    if (m.inputQty !== null && m.inputQty > 0 && adjLines.fatp?.total !== null && adjLines.fatp?.total !== undefined) {
      const adjFail = Math.max(0, Math.min(m.inputQty, Math.round(m.inputQty * (1 - adjLines.fatp.total / 100))));
      if (m.minusUnits !== null) nextMinusUnits = adjFail;
      if (m.plusUnits !== null) nextPlusUnits = Math.max(0, m.inputQty - adjFail);
    }

    let nextStatus = m.status;
    if (nextDailyYield !== null) {
      if (nextDailyYield < m.targetYield - 1.0) nextStatus = 'Alert';
      else if (nextDailyYield < m.targetYield) nextStatus = 'Warning';
      else nextStatus = 'Optimal';
    }

    return {
      ...m,
      dailyYield: nextDailyYield,
      cosmeticYield: nextCosYield,
      functionYield: nextFuncYield,
      minusUnits: nextMinusUnits,
      plusUnits: nextPlusUnits,
      weeklyTrend: nextTrend,
      status: nextStatus,
    };
  }

  // Fallback path (when column DK is not yet synced): adjust total daily yield via net delta
  if (fd.totalNetDelta === 0) return m;

  const signedDelta = multiplier * fd.totalNetDelta;
  let nextDailyYield = m.dailyYield;
  let nextMinusUnits = m.minusUnits;
  let nextPlusUnits = m.plusUnits;

  if (m.inputQty !== null && m.inputQty > 0) {
    const baseFail =
      m.minusUnits !== null && Number.isFinite(m.minusUnits)
        ? m.minusUnits
        : m.dailyYield !== null && Number.isFinite(m.dailyYield)
          ? Math.round(m.inputQty * (1 - m.dailyYield / 100))
          : null;

    if (baseFail !== null) {
      const adjFail = Math.max(0, Math.min(m.inputQty, baseFail + signedDelta));
      const adjPass = Math.max(0, m.inputQty - adjFail);
      if (m.minusUnits !== null) nextMinusUnits = adjFail;
      if (m.plusUnits !== null) nextPlusUnits = adjPass;
      if (m.dailyYield !== null) {
        nextDailyYield = Number(((adjPass / m.inputQty) * 100).toFixed(2));
      }
    }
  } else if (m.minusUnits !== null) {
    nextMinusUnits = Math.max(0, m.minusUnits + signedDelta);
  }

  let nextStatus = m.status;
  if (nextDailyYield !== null) {
    if (nextDailyYield < m.targetYield - 1.0) nextStatus = 'Alert';
    else if (nextDailyYield < m.targetYield) nextStatus = 'Warning';
    else nextStatus = 'Optimal';
  }

  return {
    ...m,
    dailyYield: nextDailyYield,
    minusUnits: nextMinusUnits,
    plusUnits: nextPlusUnits,
    status: nextStatus,
    // Keep yieldCUM and previous days untouched per specification!
  };
}

export type FailureStatusFilter = 'int' | 'ext' | 'plus' | 'minus';

export function resolveDefaultFailureDate(
  models: LiveModelYieldData[],
  availableDates: string[]
): string {
  // 1. Try matching the last date label from the model's trend chart (weeklyTrend.fatp)
  for (const m of models) {
    const pts = m.weeklyTrend?.fatp || [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const label = (pts[i]?.label || '').trim();
      if (!label || /^cum$/i.test(label)) continue;
      // Full YYYY-MM-DD / YYYY/MM/DD
      const isoMatch = label.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
      if (isoMatch) {
        const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
        if (availableDates.includes(candidate)) return candidate;
      }
      // Short MM/DD or M/D or MM-DD
      const shortMatch = label.match(/(?:^|\D)(\d{1,2})[/-](\d{1,2})(?:\D|$)/);
      if (shortMatch) {
        const mm = shortMatch[1].padStart(2, '0');
        const dd = shortMatch[2].padStart(2, '0');
        const matched = availableDates.find((d) => d.endsWith(`-${mm}-${dd}`));
        if (matched) return matched;
      }
    }
  }

  // 2. Prefer browser's local today (YYYY-MM-DD) when present in availableDates
  const now = new Date();
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (availableDates.includes(localToday)) return localToday;

  // 3. Fallback to the model's detected cut-off date (e.g. EJ7)
  for (const m of models) {
    const cutoff = m.failureData?.cutoffDate;
    if (cutoff && (availableDates.length === 0 || availableDates.includes(cutoff))) {
      return cutoff;
    }
  }

  // 4. Fallback to the latest available date (sorted descending)
  return availableDates[0] || 'ALL';
}

export function getDisplayedFailureRows(
  models: LiveModelYieldData[],
  selectedModel: string,
  mode: YieldBasisMode,
  selectedDate: string, // 'ALL' or 'YYYY-MM-DD'
  statusFilter: FailureStatusFilter,
  searchQuery: string
): DisplayedFailureRow[] {
  const q = searchQuery.trim().toLowerCase();
  const out: DisplayedFailureRow[] = [];

  for (const m of models) {
    if (selectedModel !== 'ALL' && m.model !== selectedModel) continue;
    const fd = m.failureData;
    if (!fd) continue;

    // Build lookup sets of SN+Station keys for Plus & Minus rows in DM7:EE150
    // (exact normalized station first, plus stripped-prefix fallback e.g. FATP-RF-CELL <-> RF-CELL)
    const isSheetAlreadyExt = fd.sheetToggleYes === true;
    const validPmRows = fd.plusMinusRows.filter(hasMinimumFailureInfo);
    const validSysRows = fd.systemRows.filter(hasMinimumFailureInfo);
    const stripStationPrefix = (stKey: string) =>
      stKey.replace(/^(?:fatp|sa|fg|pack)/, '');
    const makeExactKey = (sn: string, station: string) =>
      `${sn.trim().toUpperCase()}::${normalizeStationKey(station)}`;
    const makeStrippedKey = (sn: string, station: string) => {
      const norm = normalizeStationKey(station);
      const stripped = stripStationPrefix(norm);
      return `${sn.trim().toUpperCase()}::${stripped || norm}`;
    };

    const pmPlusExact = new Set<string>();
    const pmMinusExact = new Set<string>();
    const pmPlusStripped = new Set<string>();
    const pmMinusStripped = new Set<string>();
    for (const pm of validPmRows) {
      if (selectedDate !== 'ALL' && pm.date && pm.date !== selectedDate) continue;
      const eKey = makeExactKey(pm.sn, pm.station);
      const sKey = makeStrippedKey(pm.sn, pm.station);
      if (/^plus$/i.test(pm.flag)) {
        pmPlusExact.add(eKey);
        pmPlusStripped.add(sKey);
      } else if (/^minus$/i.test(pm.flag)) {
        pmMinusExact.add(eKey);
        pmMinusStripped.add(sKey);
      }
    }

    const seenExactKeys = new Set<string>();
    const seenStrippedKeys = new Set<string>();

    // 1. System rows from EG7:EW6500
    for (const row of validSysRows) {
      if (selectedDate !== 'ALL' && row.date && row.date !== selectedDate) continue;
      const eKey = makeExactKey(row.sn, row.station);
      const sKey = makeStrippedKey(row.sn, row.station);
      const isMarkedPlusInSystem = /^plus$/i.test(row.flag);
      const isMarkedMinusInSystem = /^minus$/i.test(row.flag);
      const isInPmPlus = pmPlusExact.has(eKey) || pmPlusStripped.has(sKey);
      const isInPmMinus = pmMinusExact.has(eKey) || pmMinusStripped.has(sKey);

      let displayKind: DisplayedFailureRow['displayKind'] = 'system';
      let isExcludedInMode = false;
      let statusNote = '';

      if (isMarkedPlusInSystem || isInPmPlus) {
        displayKind = 'plus';
        if (mode === 'INT') {
          isExcludedInMode = true;
          statusNote = 'Excluded in INT';
        } else {
          statusNote = 'Included in EXT';
        }
      } else if (isMarkedMinusInSystem || isInPmMinus) {
        displayKind = 'minus';
        if (mode === 'EXT') {
          isExcludedInMode = true;
          statusNote = 'Removed in EXT';
        } else {
          statusNote = 'Original in INT';
        }
      }

      if (isInPmPlus || isInPmMinus) {
        seenExactKeys.add(eKey);
        seenStrippedKeys.add(sKey);
      }

      out.push({
        ...row,
        displayKind,
        isExcludedInMode,
        statusNote,
      });
    }

    // 2. Any Plus/Minus rows from DM7:EE150 not already matched in the system slice
    for (const pm of validPmRows) {
      if (selectedDate !== 'ALL' && pm.date && pm.date !== selectedDate) continue;
      const eKey = makeExactKey(pm.sn, pm.station);
      const sKey = makeStrippedKey(pm.sn, pm.station);
      if (seenExactKeys.has(eKey) || seenStrippedKeys.has(sKey)) continue;

      const isPlus = /^plus$/i.test(pm.flag);
      const isMinus = /^minus$/i.test(pm.flag);
      if (!isPlus && !isMinus) continue;

      const displayKind: DisplayedFailureRow['displayKind'] = isPlus ? 'plus' : 'minus';
      // When DM7=YES, the sheet already removed Minus rows from EG7:EW6500 — so restore them in INT!
      // When DM7=NO, standalone Minus rows not present in system slice are never counted as extra failures.
      const isExcludedInMode = isPlus
        ? mode === 'INT'
        : isSheetAlreadyExt
          ? mode === 'EXT'
          : true;
      const statusNote = isPlus
        ? mode === 'EXT'
          ? 'Added in EXT'
          : 'Excluded in INT'
        : mode === 'EXT'
          ? 'Removed in EXT'
          : isSheetAlreadyExt
            ? 'Restored in INT'
            : 'Not in system list';

      out.push({
        ...pm,
        displayKind,
        isExcludedInMode,
        statusNote,
      });
    }
  }

  return out
    .filter((row) => {
      if (statusFilter === 'int') {
        // INT => System only: exclude Plus rows, keep original system rows AND restored DM7 Minus rows (when DM7=YES)
        if (row.displayKind === 'plus') return false;
        if (row.sourceKind !== 'system' && row.isExcludedInMode) return false;
      } else if (statusFilter === 'plus') {
        if (row.displayKind !== 'plus') return false;
      } else if (statusFilter === 'minus') {
        if (row.displayKind !== 'minus') return false;
      }
      // EXT => show all rows (System + Plus + Minus audit), while excluded Minus rows are NOT counted in totals / Top Issues

      if (!q) return true;
      const haystack = [
        row.displayKind,
        row.flag,
        row.statusNote,
        row.date,
        row.sn,
        row.model,
        row.modelName,
        row.station,
        row.stationId,
        row.keyName,
        row.itemName,
        row.line,
        row.shift,
        row.time,
        row.low,
        row.hi,
        row.reading,
        row.workOrder,
        row.retest,
        row.rc,
        row.rcCategory,
        row.link,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    })
    .map((row) => {
      if (statusFilter === 'int') {
        return {
          ...row,
          displayKind: 'system' as const,
          flag: /^(plus|minus)$/i.test(row.flag) ? 'System' : row.flag || 'System',
          isExcludedInMode: false,
          statusNote:
            row.sourceKind === 'plus_minus' ? 'Restored in INT' : 'System only (INT)',
        };
      }
      if (statusFilter === 'ext') {
        // Preserve isExcludedInMode so Minus rows stay dimmed & excluded from EXT totals / Top Issues
        return row;
      }
      // Inside Plus / Minus audit tabs, render all shown rows clearly
      return { ...row, isExcludedInMode: false };
    });
}

export function buildCompactFailureFieldSummary(
  parsed: ParsedFailureGrid
): string {
  if (parsed.kind === 'plus_minus') {
    const plus = parsed.rows.filter((r) => /^plus$/i.test(r.flag)).length;
    const minus = parsed.rows.filter((r) => /^minus$/i.test(r.flag)).length;
    const net = plus - minus;
    const toggle =
      parsed.sheetToggleYes === true
        ? 'YES'
        : parsed.sheetToggleYes === false
          ? 'NO'
          : '—';
    return `DM7: ${toggle} · +${plus} / -${minus} (Net ${net >= 0 ? `+${net}` : net})`;
  }
  const dateLabel = parsed.cutoffDate ? ` (${parsed.cutoffDate})` : '';
  return `${parsed.rows.length.toLocaleString()} rows${dateLabel}`;
}

const FAILURE_CACHE_STORAGE_KEY = 'fih_failure_data_cache_v1';
const MAX_CACHED_SYSTEM_ROWS_PER_MODEL = 350;

export function saveFailureDataCache(models: LiveModelYieldData[]): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = loadFailureDataCache();
    let changed = false;

    for (const m of models) {
      const fd = m.failureData;
      if (!fd) continue;
      // Only cache real datasets (don't overwrite cached rows with an empty placeholder)
      if (!fd.hasData && existing[m.model]?.hasData) continue;

      const newestDate = fd.availableDates?.[0] || fd.cutoffDate;
      const prioritizedSystem =
        fd.systemRows.length <= MAX_CACHED_SYSTEM_ROWS_PER_MODEL
          ? fd.systemRows
          : [
              ...fd.systemRows.filter((r) => newestDate && r.date === newestDate),
              ...fd.systemRows.filter(
                (r) => fd.cutoffDate && fd.cutoffDate !== newestDate && r.date === fd.cutoffDate
              ),
              ...fd.systemRows.filter(
                (r) =>
                  (!newestDate || r.date !== newestDate) &&
                  (!fd.cutoffDate || r.date !== fd.cutoffDate)
              ),
            ].slice(0, MAX_CACHED_SYSTEM_ROWS_PER_MODEL);

      existing[m.model] = {
        ...fd,
        systemRows: prioritizedSystem,
      };
      changed = true;
    }

    if (changed) {
      window.localStorage.setItem(FAILURE_CACHE_STORAGE_KEY, JSON.stringify(existing));
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadFailureDataCache(): Record<string, ModelFailureDataset> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FAILURE_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};

    // Sanitize cached datasets on read so any old blank template rows are scrubbed
    const cleaned: Record<string, ModelFailureDataset> = {};
    for (const [model, fd] of Object.entries(parsed as Record<string, ModelFailureDataset>)) {
      if (!fd || typeof fd !== 'object') continue;
      const systemRows = Array.isArray(fd.systemRows)
        ? fd.systemRows.filter(hasMinimumFailureInfo)
        : [];
      const plusMinusRows = Array.isArray(fd.plusMinusRows)
        ? fd.plusMinusRows.filter(hasMinimumFailureInfo)
        : [];
      const matchingPm = fd.cutoffDate
        ? plusMinusRows.filter((r) => !r.date || r.date === fd.cutoffDate)
        : plusMinusRows;
      const activePm = matchingPm.length > 0 ? matchingPm : plusMinusRows;

      let activePlusCount = 0;
      let activeMinusCount = 0;
      const stationDeltas: Record<string, number> = {};
      const stationPlusCounts: Record<string, number> = {};
      const stationMinusCounts: Record<string, number> = {};
      for (const row of activePm) {
        const isPlus = /^plus$/i.test(row.flag);
        const isMinus = /^minus$/i.test(row.flag);
        const stKey = normalizeStationKey(row.station);
        if (isPlus) {
          activePlusCount++;
          if (stKey) {
            stationPlusCounts[stKey] = (stationPlusCounts[stKey] || 0) + 1;
            stationDeltas[stKey] = (stationDeltas[stKey] || 0) + 1;
          }
        } else if (isMinus) {
          activeMinusCount++;
          if (stKey) {
            stationMinusCounts[stKey] = (stationMinusCounts[stKey] || 0) + 1;
            stationDeltas[stKey] = (stationDeltas[stKey] || 0) - 1;
          }
        }
      }

      cleaned[model] = {
        ...fd,
        systemRows,
        plusMinusRows,
        activePlusCount,
        activeMinusCount,
        stationDeltas,
        stationPlusCounts,
        stationMinusCounts,
        totalNetDelta: activePlusCount - activeMinusCount,
        hasData: systemRows.length > 0 || plusMinusRows.length > 0,
      };
    }
    return cleaned;
  } catch {
    return {};
  }
}

export interface DetailedTopIssueRc {
  key: string;
  label: string;
  rcCategory?: string;
  count: number;
}

export interface DetailedTopIssueLineCount {
  label: string;
  count: number;
}

export interface DetailedTopIssueFailMode {
  key: string;
  label: string;
  failCount: number;
  inputQty: number | null;
  failRatePct: number | null;
  dayCount: number;
  nightCount: number;
  otherShiftCount: number;
  lineCounts: DetailedTopIssueLineCount[];
  rcBreakdown: DetailedTopIssueRc[];
  rcCategoryBreakdown: DetailedTopIssueRc[];
}

export interface DetailedTopIssueStation {
  stationKey: string;
  station: string;
  models: string[];
  failCount: number;
  inputQty: number | null;
  inputSource: 'station' | 'model' | 'none';
  failRatePct: number | null;
  dayCount: number;
  nightCount: number;
  lineLabels: string[];
  faCount: number;
  faRatePct: number;
  failModes: DetailedTopIssueFailMode[];
}

export function getFailureRowFailMode(row: FailureRowRecord): string {
  const key = (row.keyName || '').trim();
  if (key) return key;
  const item = (row.itemName || '').trim();
  if (item) return item;
  const cat = (row.rcCategory || '').trim();
  if (cat) return cat;
  return 'Unspecified';
}

function buildLineLabelResolver(rawLines: string[]): (raw: string) => string {
  const distinct = Array.from(new Set(rawLines.map((l) => l.trim()).filter(Boolean)));
  // Check if lines like "CGY4_FVN-E2F4-G01", "CGY4_FVN-E2F4-G02" share a single prefix letter + trailing number
  const suffixEntries = distinct.map((raw) => {
    const explicit = raw.match(/\bline\s*[-_#]?\s*(\d+)\b/i);
    if (explicit) return { raw, explicitNum: parseInt(explicit[1], 10), prefix: '', num: parseInt(explicit[1], 10) };
    const code = raw.match(/([A-Za-z]+)0*(\d+)$/);
    if (code) return { raw, explicitNum: null, prefix: code[1].toUpperCase(), num: parseInt(code[2], 10) };
    return { raw, explicitNum: null, prefix: '', num: null };
  });

  const nonExplicitPrefixes = new Set(
    suffixEntries.filter((e) => e.explicitNum === null && e.prefix).map((e) => e.prefix)
  );
  const useGenericLineLabel = nonExplicitPrefixes.size <= 1;
  const map = new Map<string, string>();

  for (const e of suffixEntries) {
    if (e.explicitNum !== null) {
      map.set(e.raw, `Line${e.explicitNum}`);
    } else if (e.prefix && e.num !== null) {
      map.set(e.raw, useGenericLineLabel ? `Line${e.num}` : `${e.prefix}${e.num}`);
    } else {
      const parts = e.raw.split(/[-_]/).filter(Boolean);
      map.set(e.raw, parts[parts.length - 1] || e.raw);
    }
  }

  return (raw: string) => map.get(raw.trim()) || raw.trim();
}

function compareLineLabels(a: string, b: string): number {
  const ma = a.match(/^([A-Za-z]+)(\d+)$/);
  const mb = b.match(/^([A-Za-z]+)(\d+)$/);
  if (ma && mb && ma[1] === mb[1]) {
    return parseInt(ma[2], 10) - parseInt(mb[2], 10);
  }
  return a.localeCompare(b);
}

export function buildDetailedTopIssues(
  rows: DisplayedFailureRow[],
  models: LiveModelYieldData[],
  topIssuesByModel?: Record<string, TopIssueStationItem[]>
): DetailedTopIssueStation[] {
  if (rows.length === 0) return [];

  // Build station inputQty lookup per model:
  // 1. ALL stations from failureData.stationInputMap (extracted from full B8:DF69 / B6:V66 grid)
  // 2. Top 5 station items fallback from topIssuesByModel
  // 3. Safe unique prefix-stripped fallback (e.g. FATP-RF-CELL <-> RF-CELL)
  const stationInputByModel = new Map<string, Map<string, number>>();
  const strippedInputByModel = new Map<string, Map<string, number | null>>();
  const modelInputLookup = new Map<string, number>();

  const registerStationInput = (modelCode: string, rawKey: string, qty: number) => {
    if (!qty || qty <= 0) return;
    const norm = normalizeStationKey(rawKey);
    if (!norm) return;
    let map = stationInputByModel.get(modelCode);
    if (!map) {
      map = new Map<string, number>();
      stationInputByModel.set(modelCode, map);
    }
    if (!map.has(norm)) map.set(norm, qty);

    const stripped = norm.replace(/^(?:fatp|sa|fg|pack)/, '');
    if (stripped && stripped !== norm) {
      let sMap = strippedInputByModel.get(modelCode);
      if (!sMap) {
        sMap = new Map<string, number | null>();
        strippedInputByModel.set(modelCode, sMap);
      }
      if (!sMap.has(stripped)) sMap.set(stripped, qty);
      else if (sMap.get(stripped) !== qty) sMap.set(stripped, null); // ambiguous -> disable
    }
  };

  for (const m of models) {
    if (m.inputQty && m.inputQty > 0) {
      modelInputLookup.set(m.model, m.inputQty);
    }
    // Prefer full stationInputMap first
    const fullMap = m.failureData?.stationInputMap;
    if (fullMap) {
      for (const [k, qty] of Object.entries(fullMap)) {
        if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
          registerStationInput(m.model, k, qty);
        }
      }
    }
    // Overlay/fallback from Top 5 items
    const items = topIssuesByModel?.[m.model] || [];
    for (const item of items) {
      if (item.inputQty && item.inputQty > 0) {
        registerStationInput(m.model, item.station, item.inputQty);
      }
    }
  }

  const lookupStationInput = (modelCode: string, stationKey: string): number | null => {
    const map = stationInputByModel.get(modelCode);
    if (map) {
      const exact = map.get(stationKey);
      if (exact && exact > 0) return exact;
      const stripped = stationKey.replace(/^(?:fatp|sa|fg|pack)/, '');
      if (stripped && stripped !== stationKey) {
        const directStripped = map.get(stripped);
        if (directStripped && directStripped > 0) return directStripped;
      }
    }
    const sMap = strippedInputByModel.get(modelCode);
    if (sMap) {
      const stripped = stationKey.replace(/^(?:fatp|sa|fg|pack)/, '');
      const uniqueMatch = sMap.get(stripped);
      if (typeof uniqueMatch === 'number' && uniqueMatch > 0) return uniqueMatch;
    }
    return null;
  };

  // Group rows by normalized station
  const stationMap = new Map<
    string,
    {
      station: string;
      rows: DisplayedFailureRow[];
      models: Set<string>;
    }
  >();

  for (const row of rows) {
    const rawStation = (row.station || '').trim() || 'Unknown';
    const stKey = normalizeStationKey(rawStation) || 'unknown';
    let entry = stationMap.get(stKey);
    if (!entry) {
      entry = { station: rawStation, rows: [], models: new Set<string>() };
      stationMap.set(stKey, entry);
    }
    entry.rows.push(row);
    if (row.model) entry.models.add(row.model);
  }

  const results: DetailedTopIssueStation[] = [];

  for (const [stationKey, group] of stationMap.entries()) {
    const modelList = Array.from(group.models);
    // Compute station denominator T from real station inputQty (prefer station-level, fallback to model inputQty)
    let stationInputTotal = 0;
    let stationInputHits = 0;
    for (const mdl of modelList) {
      const stQty = lookupStationInput(mdl, stationKey);
      if (stQty && stQty > 0) {
        stationInputTotal += stQty;
        stationInputHits++;
      }
    }

    let inputQty: number | null = null;
    let inputSource: 'station' | 'model' | 'none' = 'none';
    if (stationInputHits === modelList.length && stationInputTotal > 0) {
      inputQty = stationInputTotal;
      inputSource = 'station';
    } else if (stationInputHits > 0 && modelList.length === 1) {
      inputQty = stationInputTotal;
      inputSource = 'station';
    } else {
      let modelFallbackSum = 0;
      let modelHits = 0;
      for (const mdl of modelList) {
        const qty = lookupStationInput(mdl, stationKey) ?? modelInputLookup.get(mdl);
        if (qty && qty > 0) {
          modelFallbackSum += qty;
          modelHits++;
        }
      }
      if (modelHits > 0 && modelFallbackSum > 0) {
        inputQty = modelFallbackSum;
        inputSource = stationInputHits > 0 ? 'station' : 'model';
      }
    }

    // Build normalized line labels shared across this station
    const rawLines = group.rows.map((r) => r.line).filter(Boolean);
    const resolveLine = buildLineLabelResolver(rawLines);
    const stationLineLabelSet = new Set<string>();
    for (const rawLine of rawLines) {
      const lbl = resolveLine(rawLine);
      if (lbl) stationLineLabelSet.add(lbl);
    }
    const lineLabels = Array.from(stationLineLabelSet).sort(compareLineLabels);

    let stationDayCount = 0;
    let stationNightCount = 0;
    let stationFaCount = 0;

    // Group by fail mode
    const fmMap = new Map<
      string,
      {
        label: string;
        failCount: number;
        dayCount: number;
        nightCount: number;
        otherShiftCount: number;
        lineMap: Map<string, number>;
        rcMap: Map<string, { label: string; rcCategory?: string; count: number }>;
        rcCatMap: Map<string, { label: string; count: number }>;
      }
    >();

    for (const row of group.rows) {
      const rawShift = (row.shift || '').trim();
      const isDay = /^d(ay)?$/i.test(rawShift);
      const isNight = /^n(ight)?$/i.test(rawShift);
      if (isDay) stationDayCount++;
      else if (isNight) stationNightCount++;

      const fmLabel = getFailureRowFailMode(row);
      const fmKey = fmLabel.toLowerCase();
      let fm = fmMap.get(fmKey);
      if (!fm) {
        fm = {
          label: fmLabel,
          failCount: 0,
          dayCount: 0,
          nightCount: 0,
          otherShiftCount: 0,
          lineMap: new Map<string, number>(),
          rcMap: new Map<string, { label: string; rcCategory?: string; count: number }>(),
          rcCatMap: new Map<string, { label: string; count: number }>(),
        };
        fmMap.set(fmKey, fm);
      }

      fm.failCount++;
      if (isDay) fm.dayCount++;
      else if (isNight) fm.nightCount++;
      else fm.otherShiftCount++;

      if (row.line && row.line.trim()) {
        const lineLbl = resolveLine(row.line);
        fm.lineMap.set(lineLbl, (fm.lineMap.get(lineLbl) || 0) + 1);
      }

      const rcClean = (row.rc || '').trim();
      const rcCatClean = (row.rcCategory || '').trim();
      if (rcClean || rcCatClean) {
        stationFaCount++;
      }
      if (rcClean) {
        const rcKey = `${rcClean.toLowerCase().replace(/\s+/g, ' ')}||${rcCatClean.toLowerCase().replace(/\s+/g, ' ')}`;
        const existingRc = fm.rcMap.get(rcKey);
        if (existingRc) {
          existingRc.count++;
        } else {
          fm.rcMap.set(rcKey, {
            label: rcClean,
            ...(rcCatClean ? { rcCategory: rcCatClean } : {}),
            count: 1,
          });
        }
      }
      if (rcCatClean) {
        const catKey = rcCatClean.toLowerCase().replace(/\s+/g, ' ');
        const existingCat = fm.rcCatMap.get(catKey);
        if (existingCat) {
          existingCat.count++;
        } else {
          fm.rcCatMap.set(catKey, { label: rcCatClean, count: 1 });
        }
      }
    }

    const failModes: DetailedTopIssueFailMode[] = Array.from(fmMap.entries())
      .map(([key, fm]) => ({
        key,
        label: fm.label,
        failCount: fm.failCount,
        inputQty,
        failRatePct:
          inputQty && inputQty > 0
            ? Number(((fm.failCount / inputQty) * 100).toFixed(2))
            : null,
        dayCount: fm.dayCount,
        nightCount: fm.nightCount,
        otherShiftCount: fm.otherShiftCount,
        lineCounts: lineLabels.map((lbl) => ({
          label: lbl,
          count: fm.lineMap.get(lbl) || 0,
        })),
        rcBreakdown: Array.from(fm.rcMap.entries())
          .map(([rcKey, rc]) => ({
            key: rcKey,
            label: rc.label,
            ...(rc.rcCategory ? { rcCategory: rc.rcCategory } : {}),
            count: rc.count,
          }))
          .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.label.localeCompare(b.label))),
        rcCategoryBreakdown: Array.from(fm.rcCatMap.entries())
          .map(([catKey, cat]) => ({
            key: catKey,
            label: cat.label,
            count: cat.count,
          }))
          .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.label.localeCompare(b.label))),
      }))
      .sort((a, b) =>
        b.failCount !== a.failCount ? b.failCount - a.failCount : a.label.localeCompare(b.label)
      );

    const failCount = group.rows.length;
    results.push({
      stationKey,
      station: group.station,
      models: modelList,
      failCount,
      inputQty,
      inputSource,
      failRatePct:
        inputQty && inputQty > 0 ? Number(((failCount / inputQty) * 100).toFixed(2)) : null,
      dayCount: stationDayCount,
      nightCount: stationNightCount,
      lineLabels,
      faCount: stationFaCount,
      faRatePct: failCount > 0 ? Number(((stationFaCount / failCount) * 100).toFixed(2)) : 0,
      failModes,
    });
  }

  return results.sort((a, b) => {
    const rateA = a.failRatePct ?? -1;
    const rateB = b.failRatePct ?? -1;
    if (b.failCount !== a.failCount) return b.failCount - a.failCount;
    if (rateB !== rateA) return rateB - rateA;
    return a.station.localeCompare(b.station);
  });
}

export function formatDetailedStationReportText(station: DetailedTopIssueStation): string {
  const lines: string[] = [];
  const stHeaderRate =
    station.failRatePct !== null && station.inputQty
      ? `${station.failRatePct.toFixed(2)}% ${station.failCount}F/${station.inputQty}T`
      : `${station.failCount}F`;
  lines.push(`${station.station}: ${stHeaderRate}`);

  for (const fm of station.failModes) {
    const ratePart =
      fm.failRatePct !== null && fm.inputQty
        ? `${fm.failRatePct.toFixed(2)}% ${fm.failCount}F/${fm.inputQty}T`
        : `${fm.failCount}F`;
    const shiftPart =
      fm.dayCount > 0 || fm.nightCount > 0 ? ` (${fm.dayCount}x D, ${fm.nightCount}x N)` : '';
    const linePart =
      fm.lineCounts.length > 0
        ? ` (${fm.lineCounts.map((l) => `${l.count}x ${l.label}`).join(', ')})`
        : '';
    lines.push(`${fm.label}: ${ratePart}${shiftPart}${linePart}`);
    for (const rc of fm.rcBreakdown) {
      const catPart =
        rc.rcCategory && !rc.label.toLowerCase().endsWith(`(${rc.rcCategory.toLowerCase()})`)
          ? ` (${rc.rcCategory})`
          : '';
      lines.push(`  ${rc.count}x ${rc.label}${catPart}`);
    }
  }

  return lines.join('\n');
}
