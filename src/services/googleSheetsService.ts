import {
  buildCompactFailureFieldSummary,
  buildModelFailureDataset,
  isFailureListField,
  isPlusMinusField,
  parseFailureGrid,
  type ModelFailureDataset,
  type ParsedFailureGrid,
  type ProcessLineKey,
  type StationYieldCategory,
  type StationYieldMetric,
} from '../utils/failureAdjustment';

export type ModelPhase = 'MP' | 'Proto' | 'EVT' | 'DVT' | 'PVT';

export const MODEL_PHASES: ModelPhase[] = ['MP', 'Proto', 'EVT', 'DVT', 'PVT'];

export type ModelSourceType = 'fatp_yield' | 'fatp_wip' | 'smt' | 'packing' | 'custom';

export type CellFieldType = 'percent' | 'number' | 'text' | 'range' | 'yield_group';

export interface YieldTriplet {
  cosmetic: number | null;
  function: number | null;
  total: number | null;
}

export interface CellFieldMapping {
  id: string;
  key: string;
  label: string;
  cellRef: string;
  valueType: CellFieldType;
}

export interface ModelDataSourceConfig {
  id: string;
  sourceType: ModelSourceType;
  label: string;
  spreadsheetUrl: string;
  sheetName: string;
  fields: CellFieldMapping[];
}

export interface WeeklyTrendPoint {
  label: string;
  input: number | null;
  cosmetic: number | null;
  functional: number | null;
  fpy: number | null;
  projection: number | null;
}

export interface ModelWeeklyTrendData {
  sheetName: string;
  fatp: WeeklyTrendPoint[];
  cg: WeeklyTrendPoint[];
  bg: WeeklyTrendPoint[];
}

export interface ModelSheetMapping {
  model: string;
  fullName: string;
  project: string;
  stage: ModelPhase;
  targetYield: number;
  cgTargetYield?: number;
  bgTargetYield?: number;
  weeklyTrendSheet?: string;
  weeklyTrendSpreadsheetUrl?: string;
  color: string;
  sources: ModelDataSourceConfig[];
  // Legacy / primary FATP Yield & WIP quick fields synced with sources[]
  sheetName: string;
  dailyYieldCell: string;
  cosmeticCell?: string;
  functionCell?: string;
  cumYieldCell?: string;
  inputCell?: string;
  plusCell?: string;
  minusCell?: string;
  wipCell?: string;
}

export interface LiveSourceModuleData {
  sourceId: string;
  sourceType: ModelSourceType;
  label: string;
  sheetName: string;
  spreadsheetId: string | null;
  status: 'Synced' | 'Unlinked' | 'Locked' | 'Error';
  errorMessage?: string;
  values: Record<string, string | number | YieldTriplet | null>;
  rawCells: Record<string, string>;
}

export interface LiveModelYieldData extends ModelSheetMapping {
  dailyYield: number | null;
  cosmeticYield: number | null;
  functionYield: number | null;
  yieldCUM: number | null;
  inputQty: number | null;
  plusUnits: number | null;
  minusUnits: number | null;
  wipUnits: number | null;
  topIssueText?: string | null;
  weeklyTrend?: ModelWeeklyTrendData | null;
  weeklyTrendError?: string | null;
  failureData?: ModelFailureDataset | null;
  sourceResults: LiveSourceModuleData[];
  rawCells: Record<string, string>;
  status: 'Optimal' | 'Warning' | 'Alert' | 'Locked';
  syncSource?: 'firestore' | 'oauth' | 'none';
  lastSyncedIso?: string;
  allowedEmailsCount?: number;
  errorMessage?: string;
}

export interface TopIssueStationItem {
  station: string;
  failRate: number;
  yieldRate: number | null;
  defectQty: number | null;
  inputQty: number | null;
  retestPassRate: number | null;
  ntfRate: number | null;
  tcrRate?: number | null;
}

export function isTopIssueField(key: string, label?: string): boolean {
  const kNorm = (key || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const lClean = (label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    kNorm === 'topissue' ||
    kNorm === 'topissues' ||
    kNorm === 'npitopissue' ||
    kNorm === 'npitopissues' ||
    lClean.includes('top issue') ||
    lClean.includes('topissue') ||
    lClean.includes('top 5')
  );
}

const NPI_TOP_ISSUE_SKIP_RE =
  /^(?:FPY\s*\(|STATION(?:\s*NAME)?|STAGE|CUM|INPUT|DEVICE\s*TESTED|INITIAL\s*PASS|RETEST|OUTPUT|DEFECT|SCOF|COF|FINAL\s*FAIL|TCR|COSMETIC\s*YIELD|FUNCTION(?:AL)?\s*YIELD|ALL\s*CUM\s*X(?:O)?QC\s*YIELD|TOTAL(?:\s*YIELD)?|SUBTOTAL|WK\d+)/i;

export function parseTopIssueItems(raw: unknown): TopIssueStationItem[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item) => item && typeof item.station === 'string' && item.station.trim().length > 0)
      .map((item) => ({
        station: String(item.station).trim(),
        failRate: typeof item.failRate === 'number' && Number.isFinite(item.failRate) ? item.failRate : 0,
        yieldRate: typeof item.yieldRate === 'number' && Number.isFinite(item.yieldRate) ? item.yieldRate : null,
        defectQty: typeof item.defectQty === 'number' && Number.isFinite(item.defectQty) ? item.defectQty : null,
        inputQty: typeof item.inputQty === 'number' && Number.isFinite(item.inputQty) ? item.inputQty : null,
        retestPassRate: typeof item.retestPassRate === 'number' && Number.isFinite(item.retestPassRate) ? item.retestPassRate : null,
        ntfRate: typeof item.ntfRate === 'number' && Number.isFinite(item.ntfRate) ? item.ntfRate : null,
        tcrRate: typeof item.tcrRate === 'number' && Number.isFinite(item.tcrRate) ? item.tcrRate : null,
      }));
  }
  if (!raw || typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parseTopIssueItems(parsed) : [];
    } catch {
      return [];
    }
  }

  // Fallback: parse pipe-delimited raw grid text
  if (trimmed.includes('|')) {
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const mpItems: TopIssueStationItem[] = [];
    const npiItems: TopIssueStationItem[] = [];

    for (const line of lines) {
      const cols = line.split('|').map((c) => c.trim());
      const station = cols[0];
      if (!station || /^\d+$/.test(station)) continue;

      if (cols.length >= 80) {
        if (SUMMARY_OR_HEADER_ROW_RE.test(station)) continue;
        const failRate = parseSheetPercent(cols[79] || '');
        if (failRate === null || failRate <= 0) continue;
        mpItems.push({
          station,
          failRate,
          inputQty: parseSheetInteger(cols[73] || ''),
          defectQty: parseSheetInteger(cols[77] || ''),
          yieldRate: parseSheetPercent(cols[78] || ''),
          retestPassRate: parseSheetPercent(cols[80] || ''),
          ntfRate: parseSheetPercent(cols[81] || ''),
        });
      } else if (cols.length >= 10) {
        // NPI B6:V66 format: [0]=B Station, [1]=C Input, [5]=G SCOF, [6]=H COF, [7]=I Final Fail, [8]=J Retest Pass Rate, [9]=K FPY (ERS), [10]=L TCR
        if (NPI_TOP_ISSUE_SKIP_RE.test(station)) continue;
        const fpy = parseSheetPercent(cols[9] || '');
        if (fpy === null || fpy >= 100) continue;
        const scof = parseSheetInteger(cols[5] || '') ?? 0;
        const cof = parseSheetInteger(cols[6] || '') ?? 0;
        const finalFail = parseSheetInteger(cols[7] || '') ?? 0;
        const defectSum = scof + cof + finalFail;
        npiItems.push({
          station,
          failRate: Number(Math.max(0, 100 - fpy).toFixed(2)),
          yieldRate: fpy,
          tcrRate: cols.length > 10 ? parseSheetPercent(cols[10] || '') : null,
          defectQty: defectSum,
          inputQty: parseSheetInteger(cols[1] || ''),
          retestPassRate: parseSheetPercent(cols[8] || ''),
          ntfRate: null,
        });
      }
    }

    if (mpItems.length > 0) {
      mpItems.sort((a, b) => {
        if (b.failRate !== a.failRate) return b.failRate - a.failRate;
        return (b.defectQty ?? 0) - (a.defectQty ?? 0);
      });
      return mpItems.slice(0, 5);
    }
    if (npiItems.length > 0) {
      npiItems.sort((a, b) => {
        const ya = a.yieldRate ?? 100;
        const yb = b.yieldRate ?? 100;
        if (ya !== yb) return ya - yb;
        return (b.defectQty ?? 0) - (a.defectQty ?? 0);
      });
      return npiItems.slice(0, 5);
    }
  }

  return [];
}

export type YieldAccessMode = 'sheet_viewers' | 'factory_ops';

export interface SpreadsheetLinkConfig {
  version?: 2;
  accessMode: YieldAccessMode;
  extraAllowedEmails: string[];
  p26SpreadsheetUrl: string;
  p27SpreadsheetUrl: string;
  mappings: ModelSheetMapping[];
}

export const SOURCE_TYPE_META: Record<
  ModelSourceType,
  { label: string; shortLabel: string; badgeClass: string; description: string }
> = {
  fatp_yield: {
    label: 'FATP Yield, Failure & Top Issue',
    shortLabel: 'FATP Yield',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    description: 'Daily FPY, Cosmetic/Function Yield, CUM, Input/Pass/Fail & Top Failure summary in one workbook.',
  },
  fatp_wip: {
    label: 'FATP WIP & Bonepile',
    shortLabel: 'FATP WIP',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    description: 'Separate workbook tracking FATP WIP, aging units, pending FA, and quality holds.',
  },
  smt: {
    label: 'SMT Process',
    shortLabel: 'SMT',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    description: 'SMT line yield, SPI/AOI pass rates, SMT input, and SMT WIP from dedicated sheet.',
  },
  packing: {
    label: 'Packing & OQC',
    shortLabel: 'Packing',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    description: 'Packing line yield, OQC pass rate, packed volume, and packing WIP.',
  },
  custom: {
    label: 'Custom Process Module',
    shortLabel: 'Custom',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    description: 'Custom Excel/Google Sheet source for shift breakdown, line-level yield, or test stations.',
  },
};

export function sanitizeModelDocId(modelCode: string): string {
  const cleaned = (modelCode || 'MODEL')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'MODEL';
}

function makeFieldId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createSourceTemplate(
  sourceType: ModelSourceType,
  modelCode: string,
  spreadsheetUrl = '',
  overrides?: {
    sheetName?: string;
    dailyYieldCell?: string;
    cosmeticCell?: string;
    functionCell?: string;
    cumYieldCell?: string;
    inputCell?: string;
    plusCell?: string;
    minusCell?: string;
    wipCell?: string;
  }
): ModelDataSourceConfig {
  const tab = overrides?.sheetName || modelCode || 'Sheet1';

  if (sourceType === 'fatp_yield') {
    return {
      id: makeFieldId('src_fatp_yield'),
      sourceType: 'fatp_yield',
      label: SOURCE_TYPE_META.fatp_yield.label,
      spreadsheetUrl,
      sheetName: tab,
      fields: [
        {
          id: makeFieldId('f'),
          key: 'dailyYield',
          label: 'Daily FPY (%)',
          cellRef: overrides?.dailyYieldCell ?? 'BW69',
          valueType: 'percent',
        },
        {
          id: makeFieldId('f'),
          key: 'cosmeticYield',
          label: 'Cosmetic Yield (%)',
          cellRef: overrides?.cosmeticCell ?? '',
          valueType: 'percent',
        },
        {
          id: makeFieldId('f'),
          key: 'functionYield',
          label: 'Function Yield (%)',
          cellRef: overrides?.functionCell ?? '',
          valueType: 'percent',
        },
        {
          id: makeFieldId('f'),
          key: 'cumYield',
          label: 'Yield CUM (%)',
          cellRef: overrides?.cumYieldCell ?? '',
          valueType: 'percent',
        },
        {
          id: makeFieldId('f'),
          key: 'inputQty',
          label: 'Input Qty',
          cellRef: overrides?.inputCell ?? '',
          valueType: 'number',
        },
        {
          id: makeFieldId('f'),
          key: 'passQty',
          label: 'Pass Qty',
          cellRef: overrides?.plusCell ?? '',
          valueType: 'number',
        },
        {
          id: makeFieldId('f'),
          key: 'failQty',
          label: 'Fail Qty',
          cellRef: overrides?.minusCell ?? '',
          valueType: 'number',
        },
        {
          id: makeFieldId('f'),
          key: 'topIssue',
          label: 'Top Failure / Issue',
          cellRef: '',
          valueType: 'range',
        },
      ],
    };
  }

  if (sourceType === 'fatp_wip') {
    return {
      id: makeFieldId('src_fatp_wip'),
      sourceType: 'fatp_wip',
      label: SOURCE_TYPE_META.fatp_wip.label,
      spreadsheetUrl,
      sheetName: modelCode ? `${modelCode}_WIP` : 'WIP',
      fields: [
        {
          id: makeFieldId('f'),
          key: 'wipTotal',
          label: 'Total FATP WIP',
          cellRef: overrides?.wipCell ?? '',
          valueType: 'number',
        },
        {
          id: makeFieldId('f'),
          key: 'wipAging24h',
          label: 'WIP Aging > 24h',
          cellRef: '',
          valueType: 'number',
        },
        {
          id: makeFieldId('f'),
          key: 'wipPendingFa',
          label: 'Pending FA',
          cellRef: '',
          valueType: 'number',
        },
        {
          id: makeFieldId('f'),
          key: 'wipTopNotes',
          label: 'WIP Highlight / Blocker',
          cellRef: '',
          valueType: 'text',
        },
      ],
    };
  }

  if (sourceType === 'smt') {
    return {
      id: makeFieldId('src_smt'),
      sourceType: 'smt',
      label: SOURCE_TYPE_META.smt.label,
      spreadsheetUrl,
      sheetName: modelCode ? `${modelCode}_SMT` : 'SMT',
      fields: [
        { id: makeFieldId('f'), key: 'smtYield', label: 'SMT FPY (%)', cellRef: '', valueType: 'percent' },
        { id: makeFieldId('f'), key: 'spiPass', label: 'SPI Pass (%)', cellRef: '', valueType: 'percent' },
        { id: makeFieldId('f'), key: 'aoiPass', label: 'AOI Pass (%)', cellRef: '', valueType: 'percent' },
        { id: makeFieldId('f'), key: 'smtInput', label: 'SMT Input Qty', cellRef: '', valueType: 'number' },
        { id: makeFieldId('f'), key: 'smtWip', label: 'SMT WIP', cellRef: '', valueType: 'number' },
        { id: makeFieldId('f'), key: 'smtTopIssue', label: 'SMT Top Issue', cellRef: '', valueType: 'range' },
      ],
    };
  }

  if (sourceType === 'packing') {
    return {
      id: makeFieldId('src_packing'),
      sourceType: 'packing',
      label: SOURCE_TYPE_META.packing.label,
      spreadsheetUrl,
      sheetName: modelCode ? `${modelCode}_PACK` : 'Packing',
      fields: [
        { id: makeFieldId('f'), key: 'packingYield', label: 'Packing Yield (%)', cellRef: '', valueType: 'percent' },
        { id: makeFieldId('f'), key: 'oqcPass', label: 'OQC Pass (%)', cellRef: '', valueType: 'percent' },
        { id: makeFieldId('f'), key: 'packedQty', label: 'Packed Qty', cellRef: '', valueType: 'number' },
        { id: makeFieldId('f'), key: 'packingWip', label: 'Packing WIP', cellRef: '', valueType: 'number' },
        { id: makeFieldId('f'), key: 'packingHold', label: 'Packing Hold / Notes', cellRef: '', valueType: 'text' },
      ],
    };
  }

  return {
    id: makeFieldId('src_custom'),
    sourceType: 'custom',
    label: 'Custom Process Module',
    spreadsheetUrl,
    sheetName: tab,
    fields: [
      { id: makeFieldId('f'), key: 'metric1', label: 'Metric 1', cellRef: '', valueType: 'percent' },
      { id: makeFieldId('f'), key: 'metric2', label: 'Metric 2', cellRef: '', valueType: 'number' },
    ],
  };
}

export function syncLegacyMirrorFields(m: ModelSheetMapping): ModelSheetMapping {
  const sources = Array.isArray(m.sources) ? m.sources : [];
  const fatpYieldSource = sources.find((s) => s.sourceType === 'fatp_yield') || sources[0];
  const fatpWipSource = sources.find((s) => s.sourceType === 'fatp_wip');

  const getCell = (src: ModelDataSourceConfig | undefined, key: string): string => {
    if (!src) return '';
    return src.fields.find((f) => f.key === key)?.cellRef || '';
  };

  return {
    ...m,
    fullName: `${m.model} (${m.project} ${m.stage})`,
    sheetName: fatpYieldSource?.sheetName || m.sheetName || m.model,
    dailyYieldCell: getCell(fatpYieldSource, 'dailyYield') || m.dailyYieldCell || '',
    cosmeticCell: getCell(fatpYieldSource, 'cosmeticYield') || '',
    functionCell: getCell(fatpYieldSource, 'functionYield') || '',
    cumYieldCell: getCell(fatpYieldSource, 'cumYield') || '',
    inputCell: getCell(fatpYieldSource, 'inputQty') || '',
    plusCell: getCell(fatpYieldSource, 'passQty') || '',
    minusCell: getCell(fatpYieldSource, 'failQty') || '',
    wipCell: getCell(fatpWipSource, 'wipTotal') || getCell(fatpYieldSource, 'wipTotal') || m.wipCell || '',
  };
}

export function createNewModelTemplate(opts: {
  model: string;
  project: string;
  stage: ModelPhase;
  targetYield: number;
  color: string;
  fatpYieldUrl?: string;
  fatpWipUrl?: string;
}): ModelSheetMapping {
  const code = opts.model.trim().toUpperCase();
  const base: ModelSheetMapping = {
    model: code,
    fullName: `${code} (${opts.project} ${opts.stage})`,
    project: opts.project.trim() || 'P26',
    stage: opts.stage,
    targetYield: opts.targetYield,
    color: opts.color || '#3b82f6',
    sheetName: code,
    dailyYieldCell: 'BW69',
    sources: [
      createSourceTemplate('fatp_yield', code, opts.fatpYieldUrl || '', {
        sheetName: code,
        dailyYieldCell: 'BW69',
      }),
      createSourceTemplate('fatp_wip', code, opts.fatpWipUrl || ''),
    ],
  };
  return syncLegacyMirrorFields(base);
}

export function findRichestModel(
  existingMappings: ModelSheetMapping[],
  preferredProject?: string
): ModelSheetMapping | null {
  if (!Array.isArray(existingMappings) || existingMappings.length === 0) return null;

  const scoreModel = (m: ModelSheetMapping): number => {
    const sources = Array.isArray(m.sources) ? m.sources : [];
    const totalFields = sources.reduce((acc, s) => acc + (s.fields?.length || 0), 0);
    const mappedCells = sources.reduce(
      (acc, s) => acc + (s.fields?.filter((f) => f.cellRef.trim().length > 0).length || 0),
      0
    );
    const sameProjectBonus =
      preferredProject && m.project.trim().toUpperCase() === preferredProject.trim().toUpperCase()
        ? 0.5
        : 0;
    return totalFields * 1000 + mappedCells * 10 + sources.length + sameProjectBonus;
  };

  let best = existingMappings[0];
  let bestScore = scoreModel(best);
  for (let i = 1; i < existingMappings.length; i++) {
    const sc = scoreModel(existingMappings[i]);
    if (sc > bestScore) {
      best = existingMappings[i];
      bestScore = sc;
    }
  }
  return best;
}

export function cloneRichestModelTemplate(
  existingMappings: ModelSheetMapping[],
  opts: {
    model: string;
    project: string;
    stage: ModelPhase;
    targetYield: number;
    color: string;
    config?: SpreadsheetLinkConfig;
  }
): { mapping: ModelSheetMapping; clonedFromModel: string | null } {
  const code = opts.model.trim().toUpperCase();
  const cleanProject = opts.project.trim() || 'P26';
  const richest = findRichestModel(existingMappings, cleanProject);

  if (!richest) {
    return {
      mapping: createNewModelTemplate({
        model: code,
        project: cleanProject,
        stage: opts.stage,
        targetYield: opts.targetYield,
        color: opts.color,
      }),
      clonedFromModel: null,
    };
  }

  const richestCodeUpper = richest.model.trim().toUpperCase();
  const sameProjectMatch = existingMappings.find(
    (m) => m.project.trim().toUpperCase() === cleanProject.toUpperCase()
  );

  const clonedSources: ModelDataSourceConfig[] = (richest.sources || []).map((src) => {
    const projectUrl =
      sameProjectMatch?.sources.find((s) => s.sourceType === src.sourceType && s.spreadsheetUrl.trim())
        ?.spreadsheetUrl ||
      (richest.project.trim().toUpperCase() === cleanProject.toUpperCase()
        ? src.spreadsheetUrl
        : '') ||
      (src.sourceType === 'fatp_yield' && cleanProject.toUpperCase() === 'P26'
        ? opts.config?.p26SpreadsheetUrl || ''
        : src.sourceType === 'fatp_yield' && cleanProject.toUpperCase() === 'P27'
          ? opts.config?.p27SpreadsheetUrl || ''
          : '');

    const rawTab = (src.sheetName || '').trim();
    let clonedTab = rawTab || code;
    if (rawTab.toUpperCase() === richestCodeUpper) {
      clonedTab = code;
    } else if (rawTab.toUpperCase().startsWith(`${richestCodeUpper}_`)) {
      clonedTab = `${code}${rawTab.slice(richestCodeUpper.length)}`;
    }

    return {
      id: makeFieldId(`src_${src.sourceType}`),
      sourceType: src.sourceType,
      label: src.label,
      spreadsheetUrl: projectUrl,
      sheetName: clonedTab,
      fields: (src.fields || []).map((f) => ({
        id: makeFieldId('f'),
        key: f.key,
        label: f.label,
        cellRef: f.cellRef,
        valueType: f.valueType,
      })),
    };
  });

  const base: ModelSheetMapping = {
    model: code,
    fullName: `${code} (${cleanProject} ${opts.stage})`,
    project: cleanProject,
    stage: opts.stage,
    targetYield: opts.targetYield,
    ...(typeof richest.cgTargetYield === 'number' && Number.isFinite(richest.cgTargetYield)
      ? { cgTargetYield: richest.cgTargetYield }
      : {}),
    ...(typeof richest.bgTargetYield === 'number' && Number.isFinite(richest.bgTargetYield)
      ? { bgTargetYield: richest.bgTargetYield }
      : {}),
    color: opts.color || '#3b82f6',
    sheetName: code,
    dailyYieldCell: richest.dailyYieldCell || 'BW69',
    sources:
      clonedSources.length > 0
        ? clonedSources
        : [
            createSourceTemplate('fatp_yield', code, ''),
            createSourceTemplate('fatp_wip', code, ''),
          ],
  };

  return {
    mapping: syncLegacyMirrorFields(base),
    clonedFromModel: richest.model,
  };
}

export const DEFAULT_MODEL_MAPPINGS: ModelSheetMapping[] = [
  syncLegacyMirrorFields({
    model: '4CS4',
    fullName: '4CS4 (P26 MP)',
    project: 'P26',
    stage: 'MP',
    sheetName: '4CS4',
    dailyYieldCell: 'BW69',
    cosmeticCell: 'BW67',
    functionCell: 'BW68',
    cumYieldCell: 'BX69',
    targetYield: 98.5,
    color: '#3b82f6',
    sources: [
      createSourceTemplate('fatp_yield', '4CS4', '', {
        sheetName: '4CS4',
        dailyYieldCell: 'BW69',
        cosmeticCell: 'BW67',
        functionCell: 'BW68',
        cumYieldCell: 'BX69',
      }),
      createSourceTemplate('fatp_wip', '4CS4', ''),
    ],
  }),
  syncLegacyMirrorFields({
    model: 'CGY4',
    fullName: 'CGY4 (P26 MP)',
    project: 'P26',
    stage: 'MP',
    sheetName: 'CGY4',
    dailyYieldCell: 'BW71',
    cosmeticCell: 'BW69',
    functionCell: 'BW70',
    cumYieldCell: 'BX71',
    targetYield: 98.5,
    color: '#f59e0b',
    sources: [
      createSourceTemplate('fatp_yield', 'CGY4', '', {
        sheetName: 'CGY4',
        dailyYieldCell: 'BW71',
        cosmeticCell: 'BW69',
        functionCell: 'BW70',
        cumYieldCell: 'BX71',
      }),
      createSourceTemplate('fatp_wip', 'CGY4', ''),
    ],
  }),
  syncLegacyMirrorFields({
    model: 'PKK4',
    fullName: 'PKK4 (P26 MP)',
    project: 'P26',
    stage: 'MP',
    sheetName: 'PKK4',
    dailyYieldCell: 'BW71',
    cosmeticCell: 'BW69',
    functionCell: 'BW70',
    cumYieldCell: 'BX71',
    targetYield: 98.5,
    color: '#a855f7',
    sources: [
      createSourceTemplate('fatp_yield', 'PKK4', '', {
        sheetName: 'PKK4',
        dailyYieldCell: 'BW71',
        cosmeticCell: 'BW69',
        functionCell: 'BW70',
        cumYieldCell: 'BX71',
      }),
      createSourceTemplate('fatp_wip', 'PKK4', ''),
    ],
  }),
  syncLegacyMirrorFields({
    model: 'WGO5',
    fullName: 'WGO5 (P27 EVT)',
    project: 'P27',
    stage: 'EVT',
    sheetName: 'PPT',
    dailyYieldCell: 'V55',
    cumYieldCell: 'L66',
    targetYield: 97.0,
    color: '#10b981',
    sources: [
      createSourceTemplate('fatp_yield', 'WGO5', '', {
        sheetName: 'PPT',
        dailyYieldCell: 'V55',
        cumYieldCell: 'L66',
      }),
      createSourceTemplate('fatp_wip', 'WGO5', ''),
    ],
  }),
  syncLegacyMirrorFields({
    model: 'ASK5',
    fullName: 'ASK5 (P27 EVT)',
    project: 'P27',
    stage: 'EVT',
    sheetName: 'PPT',
    dailyYieldCell: 'V60',
    cumYieldCell: 'L70',
    targetYield: 97.0,
    color: '#ec4899',
    sources: [
      createSourceTemplate('fatp_yield', 'ASK5', '', {
        sheetName: 'PPT',
        dailyYieldCell: 'V60',
        cumYieldCell: 'L70',
      }),
      createSourceTemplate('fatp_wip', 'ASK5', ''),
    ],
  }),
  syncLegacyMirrorFields({
    model: 'KSH5',
    fullName: 'KSH5 (P27 EVT)',
    project: 'P27',
    stage: 'EVT',
    sheetName: 'PPT',
    dailyYieldCell: 'V65',
    cumYieldCell: 'L75',
    targetYield: 97.0,
    color: '#06b6d4',
    sources: [
      createSourceTemplate('fatp_yield', 'KSH5', '', {
        sheetName: 'PPT',
        dailyYieldCell: 'V65',
        cumYieldCell: 'L75',
      }),
      createSourceTemplate('fatp_wip', 'KSH5', ''),
    ],
  }),
];

const CONFIG_STORAGE_KEY = 'fih_gsheet_yield_config_v1';

export function normalizePhase(raw: any): ModelPhase {
  const val = String(raw || '').trim();
  if (val === 'MP' || val === 'Proto' || val === 'EVT' || val === 'DVT' || val === 'PVT') {
    return val;
  }
  if (val.toLowerCase() === 'pilot') return 'PVT';
  if (val.toLowerCase() === 'sustaining') return 'MP';
  if (val.toLowerCase() === 'proto') return 'Proto';
  return 'EVT';
}

export function normalizeSpreadsheetConfig(parsed: any): SpreadsheetLinkConfig {
  const p26Url = typeof parsed?.p26SpreadsheetUrl === 'string' ? parsed.p26SpreadsheetUrl : '';
  const p27Url = typeof parsed?.p27SpreadsheetUrl === 'string' ? parsed.p27SpreadsheetUrl : '';
  const rawMappings: any[] =
    Array.isArray(parsed?.mappings) && parsed.mappings.length > 0
      ? parsed.mappings
      : DEFAULT_MODEL_MAPPINGS;

  const mappings: ModelSheetMapping[] = rawMappings.map((raw) => {
    const project = String(raw?.project || 'P26').trim() || 'P26';
    const stage = normalizePhase(raw?.stage);
    const model = String(raw?.model || 'MODEL').trim().toUpperCase();
    const defaultProjectUrl = project.toUpperCase() === 'P27' ? p27Url : p26Url;

    let sources: ModelDataSourceConfig[];
    if (Array.isArray(raw?.sources) && raw.sources.length > 0) {
      sources = raw.sources.map((src: any) => ({
        id: String(src?.id || makeFieldId('src')),
        sourceType: (['fatp_yield', 'fatp_wip', 'smt', 'packing', 'custom'].includes(src?.sourceType)
          ? src.sourceType
          : 'custom') as ModelSourceType,
        label: String(src?.label || SOURCE_TYPE_META.custom.label),
        spreadsheetUrl: String(src?.spreadsheetUrl ?? ''),
        sheetName: String(src?.sheetName ?? model),
        fields: Array.isArray(src?.fields)
          ? src.fields.map((f: any) => ({
              id: String(f?.id || makeFieldId('f')),
              key: String(f?.key || 'metric'),
              label: String(f?.label || f?.key || 'Metric'),
              cellRef: String(f?.cellRef || ''),
              valueType: (['percent', 'number', 'text', 'range', 'yield_group'].includes(f?.valueType)
                ? f.valueType
                : 'text') as CellFieldType,
            }))
          : [],
      }));
    } else {
      const fatpYield = createSourceTemplate('fatp_yield', model, defaultProjectUrl, {
        sheetName: raw?.sheetName || model,
        dailyYieldCell: raw?.dailyYieldCell || '',
        cosmeticCell: raw?.cosmeticCell || '',
        functionCell: raw?.functionCell || '',
        cumYieldCell: raw?.cumYieldCell || '',
        inputCell: raw?.inputCell || '',
        plusCell: raw?.plusCell || '',
        minusCell: raw?.minusCell || '',
      });
      const fatpWip = createSourceTemplate('fatp_wip', model, '', {
        wipCell: raw?.wipCell || '',
      });
      sources = [fatpYield, fatpWip];
    }

    const resolvedTrendSheet =
      typeof raw?.weeklyTrendSheet === 'string'
        ? raw.weeklyTrendSheet.trim()
        : model === '4CS4'
        ? 'Weekly Yield Report'
        : '';
    const resolvedTrendUrl =
      typeof raw?.weeklyTrendSpreadsheetUrl === 'string'
        ? raw.weeklyTrendSpreadsheetUrl.trim()
        : '';

    return syncLegacyMirrorFields({
      model,
      fullName: `${model} (${project} ${stage})`,
      project,
      stage,
      targetYield: typeof raw?.targetYield === 'number' && Number.isFinite(raw.targetYield) ? raw.targetYield : 98.0,
      ...(typeof raw?.cgTargetYield === 'number' && Number.isFinite(raw.cgTargetYield)
        ? { cgTargetYield: raw.cgTargetYield }
        : {}),
      ...(typeof raw?.bgTargetYield === 'number' && Number.isFinite(raw.bgTargetYield)
        ? { bgTargetYield: raw.bgTargetYield }
        : {}),
      ...(resolvedTrendSheet ? { weeklyTrendSheet: resolvedTrendSheet } : {}),
      ...(resolvedTrendUrl ? { weeklyTrendSpreadsheetUrl: resolvedTrendUrl } : {}),
      color: typeof raw?.color === 'string' && raw.color ? raw.color : '#3b82f6',
      sources,
      sheetName: raw?.sheetName || model,
      dailyYieldCell: raw?.dailyYieldCell || '',
      cosmeticCell: raw?.cosmeticCell || '',
      functionCell: raw?.functionCell || '',
      cumYieldCell: raw?.cumYieldCell || '',
      inputCell: raw?.inputCell || '',
      plusCell: raw?.plusCell || '',
      minusCell: raw?.minusCell || '',
      wipCell: raw?.wipCell || '',
    });
  });

  // Backfill p26SpreadsheetUrl / p27SpreadsheetUrl if missing from top-level
  const inferredP26 =
    p26Url ||
    mappings
      .find((m) => m.project.toUpperCase() === 'P26')
      ?.sources.find((s) => s.sourceType === 'fatp_yield')?.spreadsheetUrl ||
    '';
  const inferredP27 =
    p27Url ||
    mappings
      .find((m) => m.project.toUpperCase() === 'P27')
      ?.sources.find((s) => s.sourceType === 'fatp_yield')?.spreadsheetUrl ||
    '';

  return {
    version: 2,
    accessMode: parsed?.accessMode === 'factory_ops' ? 'factory_ops' : 'sheet_viewers',
    extraAllowedEmails: Array.isArray(parsed?.extraAllowedEmails)
      ? parsed.extraAllowedEmails
          .map((e: any) => String(e || '').trim().toLowerCase())
          .filter(Boolean)
      : [],
    p26SpreadsheetUrl: inferredP26,
    p27SpreadsheetUrl: inferredP27,
    mappings,
  };
}

export function extractSpreadsheetId(urlOrId: string): string | null {
  const trimmed = (urlOrId || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (match) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function getAllUniqueSpreadsheetIds(config: SpreadsheetLinkConfig): string[] {
  const ids = new Set<string>();
  const p26 = extractSpreadsheetId(config.p26SpreadsheetUrl);
  const p27 = extractSpreadsheetId(config.p27SpreadsheetUrl);
  if (p26) ids.add(p26);
  if (p27) ids.add(p27);
  config.mappings.forEach((m) => {
    m.sources.forEach((src) => {
      const id = extractSpreadsheetId(src.spreadsheetUrl);
      if (id) ids.add(id);
    });
  });
  return Array.from(ids);
}

export function resolveEffectiveSourceUrl(
  model: ModelSheetMapping,
  src: ModelDataSourceConfig,
  config: SpreadsheetLinkConfig
): string {
  if (src.spreadsheetUrl && extractSpreadsheetId(src.spreadsheetUrl)) {
    return src.spreadsheetUrl.trim();
  }
  if (src.sourceType === 'fatp_yield') {
    if (model.project.toUpperCase() === 'P26' && config.p26SpreadsheetUrl) {
      return config.p26SpreadsheetUrl.trim();
    }
    if (model.project.toUpperCase() === 'P27' && config.p27SpreadsheetUrl) {
      return config.p27SpreadsheetUrl.trim();
    }
  }
  return src.spreadsheetUrl.trim();
}

export function loadSpreadsheetConfig(): SpreadsheetLinkConfig {
  let base: SpreadsheetLinkConfig = normalizeSpreadsheetConfig({
    p26SpreadsheetUrl: '',
    p27SpreadsheetUrl: '',
    mappings: DEFAULT_MODEL_MAPPINGS,
  });

  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        base = normalizeSpreadsheetConfig(parsed);
      }

      // Allow URL query parameters (?p26=...&p27=...) to populate workbook links cleanly
      const params = new URLSearchParams(window.location.search);
      const p26Param = params.get('p26');
      const p27Param = params.get('p27');
      if (p26Param) {
        base.p26SpreadsheetUrl = p26Param;
        base.mappings = base.mappings.map((m) =>
          m.project.toUpperCase() === 'P26'
            ? {
                ...m,
                sources: m.sources.map((s) =>
                  s.sourceType === 'fatp_yield' && !s.spreadsheetUrl
                    ? { ...s, spreadsheetUrl: p26Param }
                    : s
                ),
              }
            : m
        );
      }
      if (p27Param) {
        base.p27SpreadsheetUrl = p27Param;
        base.mappings = base.mappings.map((m) =>
          m.project.toUpperCase() === 'P27'
            ? {
                ...m,
                sources: m.sources.map((s) =>
                  s.sourceType === 'fatp_yield' && !s.spreadsheetUrl
                    ? { ...s, spreadsheetUrl: p27Param }
                    : s
                ),
              }
            : m
        );
      }
    } catch {
      // Ignore invalid local config
    }
  }

  return base;
}

export function saveSpreadsheetConfig(config: SpreadsheetLinkConfig) {
  const normalized = normalizeSpreadsheetConfig(config);
  if (typeof window !== 'undefined') {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(normalized));
  }
}

export function parseSheetPercent(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned) return null;
  if (cleaned.endsWith('%')) {
    const num = parseFloat(cleaned.slice(0, -1));
    return Number.isFinite(num) ? Number(num.toFixed(2)) : null;
  }
  const num = parseFloat(cleaned);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num <= 1.05) {
    return Number((num * 100).toFixed(2));
  }
  return Number(num.toFixed(2));
}

export function parseSheetInteger(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/,/g, '');
  if (!cleaned) return null;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num) : null;
}

export function isThreeCellRange(cellRef: string | undefined): boolean {
  if (!cellRef) return false;
  const clean = cellRef.trim().toUpperCase().replace(/\$/g, '').replace(/\s+/g, '');
  const m = clean.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
  if (!m) return false;
  const col1 = colLettersToIndex1Based(m[1]);
  const row1 = parseInt(m[2], 10);
  const col2 = colLettersToIndex1Based(m[3]);
  const row2 = parseInt(m[4], 10);
  const verticalTriplet = col1 === col2 && row2 - row1 === 2;
  const horizontalTriplet = row1 === row2 && col2 - col1 === 2;
  return verticalTriplet || horizontalTriplet;
}

export function isYieldTripletObject(val: unknown): val is YieldTriplet {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return (
    'total' in obj &&
    ('cosmetic' in obj || 'function' in obj || 'func' in obj)
  );
}

function coerceTripletNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    if (v > 0 && v <= 1.05) return Number((v * 100).toFixed(2));
    return Number(v.toFixed(2));
  }
  if (typeof v === 'string') return parseSheetPercent(v);
  return null;
}

export function parseYieldTriplet(
  rawOrValue: unknown,
  cellRef?: string,
  forceGroup = false
): YieldTriplet | null {
  if (rawOrValue === null || rawOrValue === undefined) return null;

  if (typeof rawOrValue === 'object' && !Array.isArray(rawOrValue)) {
    const obj = rawOrValue as Record<string, unknown>;
    const hasCos = 'cosmetic' in obj || 'cosmeticYield' in obj;
    const hasFunc = 'function' in obj || 'func' in obj || 'functionYield' in obj;
    const hasTot = 'total' in obj || 'totalYield' in obj || 'dailyYield' in obj;
    if (hasCos || hasFunc || hasTot) {
      const cosmetic = coerceTripletNumber(obj.cosmetic ?? obj.cosmeticYield);
      const fn = coerceTripletNumber(obj.function ?? obj.func ?? obj.functionYield);
      const total = coerceTripletNumber(obj.total ?? obj.totalYield ?? obj.dailyYield);
      if (cosmetic !== null || fn !== null || total !== null) {
        return { cosmetic, function: fn, total };
      }
    }
    return null;
  }

  if (Array.isArray(rawOrValue)) {
    if (rawOrValue.length >= 3) {
      return {
        cosmetic: coerceTripletNumber(rawOrValue[0]),
        function: coerceTripletNumber(rawOrValue[1]),
        total: coerceTripletNumber(rawOrValue[2]),
      };
    }
    if (forceGroup && rawOrValue.length === 1) {
      return {
        cosmetic: null,
        function: null,
        total: coerceTripletNumber(rawOrValue[0]),
      };
    }
    return null;
  }

  if (typeof rawOrValue === 'number') {
    if (!forceGroup) return null;
    return {
      cosmetic: null,
      function: null,
      total: coerceTripletNumber(rawOrValue),
    };
  }

  if (typeof rawOrValue !== 'string') return null;
  const trimmed = rawOrValue.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const res = parseYieldTriplet(parsed, cellRef, forceGroup);
      if (res) return res;
    } catch {
      // Fall through to plain-text parsing
    }
  }

  // Do not misparse 2D multi-row + multi-column tables (e.g. NPI FPY/TCR matrix) as a 1D triplet
  if (trimmed.includes('|') && /\r?\n/.test(trimmed)) {
    return null;
  }

  const sepLines = trimmed.split(/\r?\n|\|/);
  const nonEmptySepLines = sepLines.filter((s) => s.trim().length > 0);
  if (
    sepLines.length >= 3 &&
    (forceGroup ||
      isThreeCellRange(cellRef) ||
      nonEmptySepLines.length === 3)
  ) {
    if (sepLines.length <= 4 && nonEmptySepLines.length <= 3) {
      return {
        cosmetic: parseSheetPercent(sepLines[0]),
        function: parseSheetPercent(sepLines[1]),
        total: parseSheetPercent(sepLines[2]),
      };
    }
  }

  // Handle space-separated 3 percentage tokens on a single line (e.g. "99.32% 97.83% 97.17%")
  const matches = trimmed.match(/-?\d+(?:[.,]\d+)?%?/g);
  if (matches && matches.length === 3 && (forceGroup || isThreeCellRange(cellRef) || trimmed.includes('%'))) {
    return {
      cosmetic: parseSheetPercent(matches[0]),
      function: parseSheetPercent(matches[1]),
      total: parseSheetPercent(matches[2]),
    };
  }

  if (forceGroup || isThreeCellRange(cellRef)) {
    const single = parseSheetPercent(trimmed);
    if (single !== null && sepLines.length === 1) {
      return { cosmetic: null, function: null, total: single };
    }
  }

  return null;
}

export interface ChartSeriesFieldTemplate {
  key: string;
  label: string;
  valueType: CellFieldType;
  placeholder: string;
}

export const CHART_SERIES_FIELD_TEMPLATES: ChartSeriesFieldTemplate[] = [
  { key: 'chartLabels', label: 'Chart Labels', valueType: 'text', placeholder: 'e.g. PVT Cum, MP Cum, E3, O3, AT3, HJ3:HO3' },
  { key: 'fatpChartInput', label: 'FATP Input', valueType: 'text', placeholder: 'e.g. 619, D5, E5, O5, AT5, HJ5:HO5' },
  { key: 'fatpChartCosmetic', label: 'FATP Cosmetic', valueType: 'text', placeholder: 'e.g. C6:E6, O6, AT6, HJ6:HO6' },
  { key: 'fatpChartFunction', label: 'FATP Function', valueType: 'text', placeholder: 'e.g. C7:E7, O7, AT7, HJ7:HO7' },
  { key: 'fatpChartFpy', label: 'FATP FPY', valueType: 'text', placeholder: 'e.g. C8:E8, O8, AT8, HJ8:HO8' },
  { key: 'fatpChartProjection', label: 'FATP Projection', valueType: 'text', placeholder: 'e.g. 90%, 96.25%, C9:E9, HJ9:HO9' },
  { key: 'cgChartInput', label: 'CG Input', valueType: 'text', placeholder: 'e.g. C13:E13, O13, AT13, HJ13:HO13' },
  { key: 'cgChartCosmetic', label: 'CG Cosmetic', valueType: 'text', placeholder: 'e.g. C14:E14, O14, AT14, HJ14:HO14' },
  { key: 'cgChartFunction', label: 'CG Function', valueType: 'text', placeholder: 'e.g. C15:E15, O15, AT15, HJ15:HO15' },
  { key: 'cgChartFpy', label: 'CG FPY', valueType: 'text', placeholder: 'e.g. C16:E16, O16, AT16, HJ16:HO16' },
  { key: 'cgChartProjection', label: 'CG Projection', valueType: 'text', placeholder: 'e.g. 95%, 99.75%, HJ17:HO17' },
  { key: 'bgChartInput', label: 'BG Input', valueType: 'text', placeholder: 'e.g. C21:E21, O21, AT21, HJ21:HO21' },
  { key: 'bgChartCosmetic', label: 'BG Cosmetic', valueType: 'text', placeholder: 'e.g. C22:E22, O22, AT22, HJ22:HO22' },
  { key: 'bgChartFunction', label: 'BG Function', valueType: 'text', placeholder: 'e.g. C23:E23, O23, AT23, HJ23:HO23' },
  { key: 'bgChartFpy', label: 'BG FPY', valueType: 'text', placeholder: 'e.g. C24:E24, O24, AT24, HJ24:HO24' },
  { key: 'bgChartProjection', label: 'BG Projection', valueType: 'text', placeholder: 'e.g. 95%, 99.65%, HJ25:HO25' },
];

const CHART_LABEL_KEYS = new Set([
  'chartlabels',
  'chartlabel',
  'trendlabels',
  'trendlabel',
  'xaxislabels',
  'xaxislabel',
  'labels',
]);

const CHART_METRIC_KEY_RE = /^(fatp|cg|bg)(?:chart)?(input|cosmetic|functional|function|fpy|projection)$/;
const CHART_METRIC_LABEL_RE = /^(fatp|cg|bg)\s+(?:chart\s+)?(input|cosmetic|functional|function|fpy|projection)$/i;

export function isChartSeriesField(
  key: string,
  label?: string,
  valueType?: CellFieldType
): boolean {
  if (valueType === 'yield_group') return false;
  const kNorm = (key || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const lClean = (label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (CHART_LABEL_KEYS.has(kNorm)) return true;
  if (/\bchart\s*labels?\b/.test(lClean) || /^labels?$/.test(lClean)) return true;
  if (CHART_METRIC_KEY_RE.test(kNorm)) return true;
  if (CHART_METRIC_LABEL_RE.test(lClean)) return true;
  return false;
}

export type ParsedChartExprToken =
  | { kind: 'literal'; text: string }
  | { kind: 'a1'; sheetName?: string; a1Range: string; rows: number; cols: number };

const TOKEN_A1_RE =
  /^(?:(?:'((?:[^']|'')+)'|([A-Za-z0-9_.-]+))!)?(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?)$/;

function parseA1GridShape(a1Clean: string): { rows: number; cols: number } {
  const m = a1Clean.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
  if (!m) return { rows: 1, cols: 1 };
  const c1 = colLettersToIndex1Based(m[1]);
  const r1 = parseInt(m[2], 10);
  const c2 = m[3] ? colLettersToIndex1Based(m[3]) : c1;
  const r2 = m[4] ? parseInt(m[4], 10) : r1;
  return {
    rows: Math.max(1, Math.abs(r2 - r1) + 1),
    cols: Math.max(1, Math.abs(c2 - c1) + 1),
  };
}

export function splitCommaTokensRespectingQuotes(expr: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quoteChar: '"' | "'" | null = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quoteChar) {
      if (ch === quoteChar) {
        if (expr[i + 1] === quoteChar) {
          current += ch + ch;
          i += 1;
          continue;
        }
        quoteChar = null;
      }
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quoteChar = ch;
      current += ch;
    } else if (ch === ',') {
      tokens.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  tokens.push(current.trim());
  return tokens.filter((t) => t.length > 0);
}

export function parseChartExpressionTokens(expr: string): ParsedChartExprToken[] {
  const trimmed = (expr || '').trim();
  if (!trimmed) return [];
  const rawTokens = splitCommaTokensRespectingQuotes(trimmed);
  return rawTokens.map((tok): ParsedChartExprToken => {
    if (
      (tok.startsWith('"') && tok.endsWith('"') && tok.length >= 2) ||
      (tok.startsWith("'") && tok.endsWith("'") && tok.length >= 2 && !tok.includes('!'))
    ) {
      return { kind: 'literal', text: tok.slice(1, -1).trim() };
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)%?$/.test(tok)) {
      return { kind: 'literal', text: tok };
    }
    const a1Match = tok.match(TOKEN_A1_RE);
    if (a1Match) {
      const sheetName = a1Match[1]
        ? a1Match[1].replace(/''/g, "'")
        : a1Match[2] || undefined;
      const a1Clean = a1Match[3].replace(/\$/g, '').toUpperCase();
      const shape = parseA1GridShape(a1Clean);
      return {
        kind: 'a1',
        sheetName,
        a1Range: a1Clean,
        rows: shape.rows,
        cols: shape.cols,
      };
    }
    return { kind: 'literal', text: tok };
  });
}

export function shouldEvaluateAsMultiToken(
  expr: string,
  key: string,
  label?: string,
  valueType?: CellFieldType
): boolean {
  const trimmed = (expr || '').trim();
  if (!trimmed) return false;
  if (trimmed.includes(',')) return true;
  if (valueType === 'yield_group') return false;
  if (isChartSeriesField(key, label, valueType)) {
    if (isChartLabelFieldOnly(key, label) || isExplicitChartMetricField(key, label)) return true;
    return trimmed.includes(',') || (trimmed.includes(':') && !isThreeCellRange(trimmed));
  }
  const tokens = parseChartExpressionTokens(trimmed);
  return tokens.length === 1 && tokens[0].kind === 'literal';
}

export function isNpiStage(stage: ModelPhase | string | undefined): boolean {
  return String(stage || '').trim().toUpperCase() !== 'MP';
}

function stripSheetPrefixFromRef(cellRef: string): string {
  const trimmed = (cellRef || '').trim();
  const bangIdx = trimmed.lastIndexOf('!');
  return bangIdx >= 0 ? trimmed.slice(bangIdx + 1).trim() : trimmed;
}

function getRefGridShape(cellRef: string | undefined): { rows: number; cols: number; hasComma: boolean } {
  if (!cellRef) return { rows: 0, cols: 0, hasComma: false };
  const trimmed = cellRef.trim();
  if (!trimmed) return { rows: 0, cols: 0, hasComma: false };
  if (trimmed.includes(',')) {
    const tokens = splitCommaTokensRespectingQuotes(trimmed);
    const shapes = tokens.map((t) => {
      const bare = stripSheetPrefixFromRef(t).toUpperCase().replace(/\$/g, '').replace(/\s+/g, '');
      return parseA1GridShape(bare);
    });
    const maxRows = Math.max(0, ...shapes.map((s) => s.rows));
    const totalCols = shapes.reduce((acc, s) => acc + Math.max(0, s.cols), 0);
    return { rows: maxRows, cols: totalCols, hasComma: true };
  }
  const bare = stripSheetPrefixFromRef(trimmed).toUpperCase().replace(/\$/g, '').replace(/\s+/g, '');
  const shape = parseA1GridShape(bare);
  return { rows: shape.rows, cols: shape.cols, hasComma: false };
}

function isMultiRowMatrixRange(cellRef: string | undefined): boolean {
  const shape = getRefGridShape(cellRef);
  if (shape.rows >= 2 && shape.cols >= 2) return true;
  if (shape.cols >= 2 && shape.rows >= 1 && !isThreeCellRange(cellRef)) return true;
  return false;
}

export function isNpiYieldField(key: string, label?: string, cellRef?: string): boolean {
  const kNorm = (key || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const lClean = (label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (/\bchart\b/.test(lClean) || kNorm.includes('chart')) return false;
  if (/\b(?:cg|bg)\b/.test(lClean) || /^(?:cg|bg)/.test(kNorm)) return false;
  if (/\b(?:target|input|projection|wip|pass|fail)\b/.test(lClean) && !lClean.includes('label')) return false;

  if (
    kNorm === 'yieldlabels' ||
    kNorm === 'yieldlabel' ||
    kNorm === 'npiyieldlabels' ||
    kNorm === 'npiyieldlabel' ||
    kNorm === 'npilabels' ||
    kNorm === 'fatpyieldlabels' ||
    ((lClean.includes('yield') || lClean.includes('npi')) && lClean.includes('label'))
  ) {
    return true;
  }

  if (
    kNorm === 'npiyieldcum' ||
    kNorm === 'npiyieldscum' ||
    kNorm === 'npiyieldmp' ||
    kNorm === 'npiyieldsmp' ||
    kNorm === 'yieldmp' ||
    kNorm === 'mpyield' ||
    kNorm === 'fatpyieldmp' ||
    kNorm === 'npiyielddaily' ||
    kNorm === 'npiyieldsdaily' ||
    kNorm === 'yielddaily'
  ) {
    return true;
  }

  const hasMatrixShape = isMultiRowMatrixRange(cellRef) || Boolean(cellRef && cellRef.includes(','));
  const noCellRef = !cellRef || !cellRef.trim();

  if (
    kNorm === 'yieldcum' ||
    (lClean.includes('yield') && lClean.includes('cum'))
  ) {
    return hasMatrixShape || noCellRef;
  }

  if (
    (lClean.includes('mp') && (lClean.includes('yield') || lClean.includes('ers') || lClean.includes('tcr')))
  ) {
    return hasMatrixShape || noCellRef;
  }

  if (
    (kNorm === 'yielddaily' || (lClean.includes('yield') && lClean.includes('daily')))
  ) {
    return hasMatrixShape || noCellRef;
  }

  if (
    (lClean.includes('ers') || lClean.includes('tcr')) &&
    (hasMatrixShape || noCellRef)
  ) {
    return true;
  }

  return false;
}

export function resolvePrimaryDailyYieldKey(fields: CellFieldMapping[]): string | null {
  if (fields.some((f) => f.key === 'dailyYield')) return 'dailyYield';
  const candidate = fields.find((f) => {
    if (
      isChartSeriesField(f.key, f.label) ||
      isNpiYieldField(f.key, f.label, f.cellRef) ||
      f.cellRef.includes(',') ||
      isMultiRowMatrixRange(f.cellRef)
    ) {
      return false;
    }
    const k = f.key.toLowerCase();
    const l = f.label.toLowerCase();
    const isExcluded =
      k.includes('cum') ||
      k.includes('cosmetic') ||
      k.includes('function') ||
      k.includes('target') ||
      k.includes('input') ||
      k.includes('projection') ||
      k.includes('label') ||
      k.includes('chart') ||
      l.includes('cum') ||
      l.includes('input') ||
      l.includes('projection') ||
      l.includes('label') ||
      l.includes('chart');
    if (isExcluded) return false;
    return (
      k === 'fatpyield' ||
      k === 'fatpdailyyield' ||
      k === 'dailyfpy' ||
      /\bfatp\b/.test(l) ||
      /\bdaily\b/.test(l)
    );
  });
  return candidate ? candidate.key : null;
}

export interface LineYieldGroupSummary {
  yieldTriplet: YieldTriplet | null;
  target: number | null;
  cum: number | null;
  configured: boolean;
}

export interface ModelYieldBreakdown {
  fatp: LineYieldGroupSummary;
  cg: LineYieldGroupSummary;
  bg: LineYieldGroupSummary;
}

function parseFlexiblePercentNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (isYieldTripletObject(val)) {
    return val.total ?? val.cosmetic ?? val.function ?? null;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val > 0 && val <= 1.05) return Number((val * 100).toFixed(2));
    return Number(val.toFixed(2));
  }
  if (typeof val === 'string') {
    const single = parseSheetPercent(val);
    if (single !== null) return single;
    const triplet = parseYieldTriplet(val);
    if (triplet) return triplet.total ?? triplet.cosmetic ?? triplet.function ?? null;
  }
  return null;
}

export function extractModelYieldBreakdown(m: LiveModelYieldData): ModelYieldBreakdown {
  const allEntries: Array<{
    keyLower: string;
    labelLower: string;
    configured: boolean;
    value: unknown;
  }> = [];

  for (const cfgSrc of m.sources || []) {
    const resSrc =
      m.sourceResults?.find((r) => r.sourceId === cfgSrc.id) ||
      m.sourceResults?.find((r) => r.sourceType === cfgSrc.sourceType);
    for (const f of cfgSrc.fields || []) {
      const keyLower = f.key.trim().toLowerCase();
      let val = resSrc?.values?.[f.key];
      if (val === undefined || val === null || val === '') {
        val = Object.entries(resSrc?.values || {}).find(
          ([k]) => k.trim().toLowerCase() === keyLower
        )?.[1];
      }
      if ((val === undefined || val === null || val === '') && f.cellRef.trim()) {
        const cleanCell = f.cellRef.trim().toUpperCase().replace(/\$/g, '');
        val =
          resSrc?.rawCells?.[cleanCell] ??
          m.rawCells?.[`${cfgSrc.sheetName}!${cleanCell}`] ??
          m.rawCells?.[`${resSrc?.sheetName || ''}!${cleanCell}`];
      }
      allEntries.push({
        keyLower,
        labelLower: (f.label || '').trim().toLowerCase(),
        configured: f.cellRef.trim().length > 0 || (val !== undefined && val !== null && val !== ''),
        value: val,
      });
    }
  }

  for (const resSrc of m.sourceResults || []) {
    for (const [k, val] of Object.entries(resSrc.values || {})) {
      const kl = k.trim().toLowerCase();
      if (!allEntries.some((e) => e.keyLower === kl)) {
        allEntries.push({
          keyLower: kl,
          labelLower: kl,
          configured: val !== undefined && val !== null && val !== '',
          value: val,
        });
      }
    }
  }

  const hasValue = (val: unknown) => val !== undefined && val !== null && val !== '';

  const findEntry = (
    preferredKeys: string[],
    predicate?: (e: { keyLower: string; labelLower: string; value: unknown }) => boolean
  ) => {
    for (const pk of preferredKeys) {
      const hitWithVal = allEntries.find((e) => e.keyLower === pk && hasValue(e.value));
      if (hitWithVal) return hitWithVal;
    }
    if (predicate) {
      const predWithVal = allEntries.find((e) => predicate(e) && hasValue(e.value));
      if (predWithVal) return predWithVal;
    }
    for (const pk of preferredKeys) {
      const hit = allEntries.find((e) => e.keyLower === pk);
      if (hit) return hit;
    }
    return predicate ? allEntries.find(predicate) : undefined;
  };

  const toTriplet = (val: unknown): YieldTriplet | null => {
    if (isYieldTripletObject(val)) return val;
    const parsed = parseYieldTriplet(val);
    if (parsed) return parsed;
    const num = parseFlexiblePercentNumber(val);
    if (num !== null) return { cosmetic: null, function: null, total: num };
    return null;
  };

  const isNpiMatrixValue = (val: unknown) =>
    typeof val === 'string' && ((val.includes('|') && /\r?\n/.test(val)) || val.split(/\r?\n|\|/).length >= 4);

  const isChartLikeEntry = (e: { keyLower: string; labelLower: string; value: unknown }) =>
    isChartSeriesField(e.keyLower, e.labelLower) ||
    (typeof e.value === 'string' && e.value.includes('|'));

  const findNonMatrixEntry = (
    preferredKeys: string[],
    predicate?: (e: { keyLower: string; labelLower: string; value: unknown }) => boolean
  ) => {
    for (const pk of preferredKeys) {
      const hitWithVal = allEntries.find(
        (e) => e.keyLower === pk && hasValue(e.value) && !isNpiMatrixValue(e.value)
      );
      if (hitWithVal) return hitWithVal;
    }
    if (predicate) {
      const predWithVal = allEntries.find(
        (e) => predicate(e) && hasValue(e.value) && !isNpiMatrixValue(e.value)
      );
      if (predWithVal) return predWithVal;
    }
    return undefined;
  };

  // FATP
  const fatpYieldEntry =
    findNonMatrixEntry(
      ['fatpyield', 'dailyyield', 'fatpdailyyield', 'dailyfpy'],
      (e) =>
        !isChartLikeEntry(e) &&
        /\bfatp\b/.test(e.labelLower) &&
        e.labelLower.includes('yield') &&
        !e.labelLower.includes('target') &&
        !e.labelLower.includes('cum') &&
        !e.labelLower.includes('label')
    ) ||
    findEntry(
      ['fatpyield', 'dailyyield', 'fatpdailyyield', 'dailyfpy'],
      (e) =>
        !isChartLikeEntry(e) &&
        /\bfatp\b/.test(e.labelLower) &&
        e.labelLower.includes('yield') &&
        !e.labelLower.includes('target') &&
        !e.labelLower.includes('cum') &&
        !e.labelLower.includes('label')
    );
  const fatpTargetEntry = findEntry(
    ['fatpyieldtarget', 'fatptarget', 'targetfpy'],
    (e) => !isChartLikeEntry(e) && /\bfatp\b/.test(e.labelLower) && e.labelLower.includes('target')
  );
  const fatpCumEntry =
    findNonMatrixEntry(
      ['fatpyieldcum', 'fatp_yield_cum', 'fatpcum', 'fatp_cum', 'cumyield', 'yieldcum'],
      (e) =>
        !isChartLikeEntry(e) &&
        (/\bfatp\b/.test(e.labelLower) || !/\b(?:cg|bg)\b/.test(e.labelLower)) &&
        e.labelLower.includes('cum') &&
        !e.labelLower.includes('label')
    );
  const rawFatpTriplet = toTriplet(fatpYieldEntry?.value);
  const fatpTriplet: YieldTriplet | null =
    rawFatpTriplet || m.dailyYield !== null || m.cosmeticYield !== null || m.functionYield !== null
      ? {
          cosmetic: rawFatpTriplet?.cosmetic ?? m.cosmeticYield ?? null,
          function: rawFatpTriplet?.function ?? m.functionYield ?? null,
          total: rawFatpTriplet?.total ?? m.dailyYield ?? null,
        }
      : null;

  // CG
  const cgYieldEntry = findEntry(
    ['cgyield', 'cgdailyyield'],
    (e) =>
      !isChartLikeEntry(e) &&
      /\bcg\b/.test(e.labelLower) &&
      e.labelLower.includes('yield') &&
      !e.labelLower.includes('target') &&
      !e.labelLower.includes('cum')
  );
  const cgTargetEntry = findEntry(
    ['cgyieldtarget', 'cgtarget'],
    (e) => !isChartLikeEntry(e) && /\bcg\b/.test(e.labelLower) && e.labelLower.includes('target')
  );
  const cgCumEntry = findEntry(
    ['cgyieldcum', 'cg_yield_cum', 'cgcum', 'cg_cum'],
    (e) => !isChartLikeEntry(e) && /\bcg\b/.test(e.labelLower) && e.labelLower.includes('cum')
  );

  // BG
  const bgYieldEntry = findEntry(
    ['bgyield', 'bgdailyyield'],
    (e) =>
      !isChartLikeEntry(e) &&
      /\bbg\b/.test(e.labelLower) &&
      e.labelLower.includes('yield') &&
      !e.labelLower.includes('target') &&
      !e.labelLower.includes('cum')
  );
  const bgTargetEntry = findEntry(
    ['bgyieldtarget', 'bgtarget'],
    (e) => !isChartLikeEntry(e) && /\bbg\b/.test(e.labelLower) && e.labelLower.includes('target')
  );
  const bgCumEntry = findEntry(
    ['bgyieldcum', 'bg_yield_cum', 'bgcum', 'bg_cum'],
    (e) => !isChartLikeEntry(e) && /\bbg\b/.test(e.labelLower) && e.labelLower.includes('cum')
  );

  return {
    fatp: {
      yieldTriplet: fatpTriplet,
      target:
        (typeof m.targetYield === 'number' && Number.isFinite(m.targetYield)
          ? m.targetYield
          : null) ?? parseFlexiblePercentNumber(fatpTargetEntry?.value),
      cum: parseFlexiblePercentNumber(fatpCumEntry?.value) ?? m.yieldCUM ?? null,
      configured: true,
    },
    cg: {
      yieldTriplet: toTriplet(cgYieldEntry?.value),
      target:
        (typeof m.cgTargetYield === 'number' && Number.isFinite(m.cgTargetYield)
          ? m.cgTargetYield
          : null) ?? parseFlexiblePercentNumber(cgTargetEntry?.value),
      cum: parseFlexiblePercentNumber(cgCumEntry?.value),
      configured: Boolean(
        (typeof m.cgTargetYield === 'number' && Number.isFinite(m.cgTargetYield)) ||
          cgYieldEntry?.configured ||
          cgTargetEntry?.configured ||
          cgCumEntry?.configured
      ),
    },
    bg: {
      yieldTriplet: toTriplet(bgYieldEntry?.value),
      target:
        (typeof m.bgTargetYield === 'number' && Number.isFinite(m.bgTargetYield)
          ? m.bgTargetYield
          : null) ?? parseFlexiblePercentNumber(bgTargetEntry?.value),
      cum: parseFlexiblePercentNumber(bgCumEntry?.value),
      configured: Boolean(
        (typeof m.bgTargetYield === 'number' && Number.isFinite(m.bgTargetYield)) ||
          bgYieldEntry?.configured ||
          bgTargetEntry?.configured ||
          bgCumEntry?.configured
      ),
    },
  };
}

export interface NpiYieldMetricCell {
  raw: string;
  value: number | null;
}

export interface NpiYieldRow {
  label: string;
  isTotal: boolean;
  cumFpy: NpiYieldMetricCell | null;
  cumTcr: NpiYieldMetricCell | null;
  mpFpy: NpiYieldMetricCell | null;
  mpTcr: NpiYieldMetricCell | null;
  dailyFpy: NpiYieldMetricCell | null;
  dailyTcr: NpiYieldMetricCell | null;
}

export interface ModelNpiYieldTable {
  hasCum: boolean;
  hasMp: boolean;
  hasDaily: boolean;
  hasFpyAndTcr: boolean;
  needsSync: boolean;
  rows: NpiYieldRow[];
  totalDailyFpy: number | null;
  totalDailyTcr: number | null;
  totalMpFpy: number | null;
  totalMpTcr: number | null;
  totalCumFpy: number | null;
  totalCumTcr: number | null;
  sourceKeys: string[];
}

function parseNpiMetricCell(raw: string | number | null | undefined): NpiYieldMetricCell {
  if (raw === null || raw === undefined) {
    return { raw: '-', value: null };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const pct = raw > 0 && raw <= 1.05 ? Number((raw * 100).toFixed(2)) : Number(raw.toFixed(2));
    return { raw: `${pct.toFixed(2)}%`, value: pct };
  }
  const text = String(raw).trim();
  if (!text || /^[-–—]+$/.test(text) || /^n\/?a$/i.test(text) || /^#/.test(text)) {
    return { raw: '-', value: null };
  }
  const num = parseSheetPercent(text);
  if (num !== null) {
    return { raw: `${num.toFixed(2)}%`, value: num };
  }
  return { raw: text, value: null };
}

function parseNpiLabelList(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  const text = String(raw).trim();
  if (!text) return [];
  if (/\r?\n/.test(text)) {
    return text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  if (text.includes('|')) {
    return text.split('|').map((s) => s.trim()).filter(Boolean);
  }
  if (text.includes(',')) {
    return text.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [text];
}

interface ParsedNpiColumnPair {
  fpy: NpiYieldMetricCell | null;
  tcr: NpiYieldMetricCell | null;
}

function isColumnMajorCommaRef(cellRef: string | undefined): boolean {
  if (!cellRef || !cellRef.includes(',')) return false;
  const tokens = splitCommaTokensRespectingQuotes(cellRef);
  if (tokens.length !== 2) return false;
  const parsed = tokens.map((t) => parseChartExpressionTokens(t)[0]);
  return (
    parsed.every((p) => p && p.kind === 'a1' && p.cols === 1 && p.rows >= 2)
  );
}

function parseNpiValueRows(
  rawVal: unknown,
  cellRef: string | undefined,
  expectedRowCount: number
): { rows: ParsedNpiColumnPair[]; hasTwoCols: boolean } {
  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return { rows: [], hasTwoCols: false };
  }
  if (typeof rawVal === 'object' && !Array.isArray(rawVal)) {
    return { rows: [], hasTwoCols: false };
  }

  const str = String(rawVal).trim();
  if (!str) return { rows: [], hasTwoCols: false };

  // Format A: Newline-delimited rows (e.g. from K67:L70 or L67:L70)
  if (/\r?\n/.test(str)) {
    const lines = str.split(/\r?\n/);
    const parsedRows = lines.map((line) => {
      const cells = line.includes('|')
        ? line.split('|').map((c) => c.trim())
        : [line.trim()];
      if (cells.length >= 2) {
        return {
          fpy: parseNpiMetricCell(cells[0]),
          tcr: parseNpiMetricCell(cells[1]),
        };
      }
      return {
        fpy: null,
        tcr: parseNpiMetricCell(cells[0]),
      };
    });
    const hasTwoCols = parsedRows.some((r) => r.fpy !== null);
    return { rows: parsedRows, hasTwoCols };
  }

  // Format B: Single-line pipe-separated tokens (e.g. from multi-token expression or 1xN range)
  if (str.includes('|')) {
    const tokens = str.split('|').map((t) => t.trim());
    if (tokens.length === 2 && expectedRowCount <= 1) {
      return {
        rows: [{ fpy: parseNpiMetricCell(tokens[0]), tcr: parseNpiMetricCell(tokens[1]) }],
        hasTwoCols: true,
      };
    }

    const colMajor = isColumnMajorCommaRef(cellRef);
    const shouldPair =
      colMajor ||
      (expectedRowCount >= 2 && tokens.length === expectedRowCount * 2) ||
      (expectedRowCount === 0 && tokens.length >= 4 && tokens.length % 2 === 0);

    if (shouldPair) {
      const rowCount = Math.floor(tokens.length / 2);
      const rows: ParsedNpiColumnPair[] = [];
      for (let i = 0; i < rowCount; i++) {
        if (colMajor) {
          rows.push({
            fpy: parseNpiMetricCell(tokens[i]),
            tcr: parseNpiMetricCell(tokens[i + rowCount]),
          });
        } else {
          rows.push({
            fpy: parseNpiMetricCell(tokens[i * 2]),
            tcr: parseNpiMetricCell(tokens[i * 2 + 1]),
          });
        }
      }
      return { rows, hasTwoCols: true };
    }

    return {
      rows: tokens.map((tok) => ({ fpy: null, tcr: parseNpiMetricCell(tok) })),
      hasTwoCols: false,
    };
  }

  // Format C: Single cell
  return {
    rows: [{ fpy: null, tcr: parseNpiMetricCell(str) }],
    hasTwoCols: false,
  };
}

export function extractNpiYieldTable(
  m: LiveModelYieldData | null | undefined
): ModelNpiYieldTable | null {
  if (!m || !isNpiStage(m.stage)) return null;

  interface CandidateEntry {
    key: string;
    keyNorm: string;
    labelLower: string;
    cellRef: string;
    value: unknown;
    rawVal: string | undefined;
    order: number;
  }

  const entries: CandidateEntry[] = [];
  const seenKeys = new Set<string>();
  let orderCounter = 0;

  for (const cfgSrc of m.sources || []) {
    const resSrc =
      m.sourceResults?.find((r) => r.sourceId === cfgSrc.id) ||
      m.sourceResults?.find((r) => r.sourceType === cfgSrc.sourceType);
    for (const f of cfgSrc.fields || []) {
      const cleanCell = f.cellRef.trim().toUpperCase().replace(/\$/g, '');
      const val = resSrc?.values?.[f.key];
      const rawVal =
        resSrc?.rawCells?.[f.key] ??
        (cleanCell ? resSrc?.rawCells?.[cleanCell] : undefined) ??
        (cleanCell ? m.rawCells?.[`${cfgSrc.sheetName}!${cleanCell}`] : undefined) ??
        (cleanCell ? m.rawCells?.[`${resSrc?.sheetName || ''}!${cleanCell}`] : undefined);
      entries.push({
        key: f.key,
        keyNorm: f.key.trim().toLowerCase().replace(/[^a-z0-9]/g, ''),
        labelLower: (f.label || '').trim().toLowerCase().replace(/\s+/g, ' '),
        cellRef: f.cellRef.trim(),
        value: val,
        rawVal,
        order: orderCounter++,
      });
      seenKeys.add(f.key);
    }
  }

  for (const resSrc of m.sourceResults || []) {
    for (const [k, val] of Object.entries(resSrc.values || {})) {
      if (seenKeys.has(k)) continue;
      entries.push({
        key: k,
        keyNorm: k.trim().toLowerCase().replace(/[^a-z0-9]/g, ''),
        labelLower: k.trim().toLowerCase().replace(/\s+/g, ' '),
        cellRef: '',
        value: val,
        rawVal: resSrc.rawCells?.[k],
        order: orderCounter++,
      });
    }
  }

  const pickBestText = (entry: CandidateEntry | undefined): unknown => {
    if (!entry) return undefined;
    // Prefer raw multi-row / pipe string if values got coerced to a number (e.g. 0) or emptied
    if (
      typeof entry.rawVal === 'string' &&
      entry.rawVal.trim().length > 0 &&
      (entry.rawVal.includes('|') || /\r?\n/.test(entry.rawVal))
    ) {
      return entry.rawVal;
    }
    if (entry.value !== undefined && entry.value !== null && entry.value !== '') {
      if (typeof entry.value === 'object' && entry.rawVal) return entry.rawVal;
      return entry.value;
    }
    return entry.rawVal;
  };

  const hasMatrixText = (e: CandidateEntry): boolean => {
    const txt = pickBestText(e);
    return typeof txt === 'string' && (txt.includes('|') || /\r?\n/.test(txt));
  };

  const hasAnyText = (e: CandidateEntry): boolean => {
    const txt = pickBestText(e);
    return txt !== undefined && txt !== null && String(txt).trim() !== '';
  };

  const isNonChartNonSub = (e: CandidateEntry) =>
    !e.keyNorm.includes('chart') &&
    !e.labelLower.includes('chart') &&
    !/\b(?:cg|bg)\b/.test(e.labelLower) &&
    !/^(?:cg|bg)/.test(e.keyNorm) &&
    !/\b(?:target|input|projection|wip|pass|fail)\b/.test(e.labelLower);

  // Score candidate entries so newly added matrix fields (e.g. "yield CUM" K67:L70) ALWAYS beat legacy single-cell fields (e.g. "cumYield" L66)
  const pickBestEntry = (
    candidates: CandidateEntry[],
    exactKeyNames: string[],
    exactLabels: string[]
  ): CandidateEntry | undefined => {
    if (candidates.length === 0) return undefined;
    return [...candidates].sort((a, b) => {
      const score = (e: CandidateEntry) => {
        let s = 0;
        if (hasMatrixText(e)) s += 200;
        if (isMultiRowMatrixRange(e.cellRef) || e.cellRef.includes(',')) s += 100;
        if (exactKeyNames.includes(e.keyNorm) || exactLabels.includes(e.labelLower)) s += 50;
        if (hasAnyText(e)) s += 20;
        if (e.cellRef.trim().length > 0) s += 10;
        return s;
      };
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      // Tie-break: prefer later entry (user-added rows sit at the bottom)
      return b.order - a.order;
    })[0];
  };

  const labelEntry = pickBestEntry(
    entries.filter(
      (e) =>
        !e.keyNorm.includes('chart') &&
        !e.labelLower.includes('chart') &&
        !/\b(?:cg|bg)\b/.test(e.labelLower) &&
        !/^(?:cg|bg)/.test(e.keyNorm) &&
        (['yieldlabels', 'yieldlabel', 'npiyieldlabels', 'npiyieldlabel', 'npilabels', 'fatpyieldlabels'].includes(
          e.keyNorm
        ) ||
          ((e.labelLower.includes('yield') || e.labelLower.includes('npi')) &&
            e.labelLower.includes('label')))
    ),
    ['yieldlabels', 'yieldlabel', 'npiyieldlabels', 'npiyieldlabel', 'npilabels', 'fatpyieldlabels'],
    ['yield labels', 'yield label', 'npi yield labels', 'npi labels']
  );

  const cumEntry = pickBestEntry(
    entries.filter(
      (e) =>
        isNonChartNonSub(e) &&
        !e.labelLower.includes('label') &&
        (['npiyieldcum', 'npiyieldscum', 'yieldcum', 'fatpyieldcum', 'cumyield', 'fatpcum'].includes(
          e.keyNorm
        ) ||
          (e.labelLower.includes('yield') && e.labelLower.includes('cum')))
    ),
    ['npiyieldcum', 'npiyieldscum', 'yieldcum', 'fatpyieldcum'],
    ['yield cum', 'npi yield cum', 'cum yield']
  );

  const mpEntry = pickBestEntry(
    entries.filter(
      (e) =>
        isNonChartNonSub(e) &&
        !e.labelLower.includes('label') &&
        (['npiyieldmp', 'npiyieldsmp', 'yieldmp', 'mpyield', 'fatpyieldmp', 'mpyieldcum'].includes(
          e.keyNorm
        ) ||
          (e.labelLower.includes('mp') &&
            (e.labelLower.includes('yield') ||
              e.labelLower.includes('ers') ||
              e.labelLower.includes('tcr'))))
    ),
    ['npiyieldmp', 'npiyieldsmp', 'yieldmp', 'mpyield', 'fatpyieldmp'],
    ['yield mp', 'mp yield', 'npi yield mp']
  );

  const dailyEntry = pickBestEntry(
    entries.filter(
      (e) =>
        isNonChartNonSub(e) &&
        !e.labelLower.includes('label') &&
        (['npiyielddaily', 'npiyieldsdaily', 'yielddaily', 'dailyyield', 'fatpyielddaily', 'fatpdailyyield'].includes(
          e.keyNorm
        ) ||
          (e.labelLower.includes('yield') && e.labelLower.includes('daily')))
    ),
    ['npiyielddaily', 'npiyieldsdaily', 'yielddaily', 'fatpyielddaily'],
    ['yield daily', 'npi yield daily', 'daily yield']
  );

  const labels = parseNpiLabelList(pickBestText(labelEntry));
  const rawCum = pickBestText(cumEntry);
  const rawMp = pickBestText(mpEntry);
  const rawDaily = pickBestText(dailyEntry);

  const isTableEntryConfigured = (e: CandidateEntry | undefined): boolean =>
    Boolean(e && (isMultiRowMatrixRange(e.cellRef) || e.cellRef.includes(',') || hasMatrixText(e)));

  const cumConfiguredAsTable = isTableEntryConfigured(cumEntry);
  const mpConfiguredAsTable = isTableEntryConfigured(mpEntry);
  const dailyConfiguredAsTable = isTableEntryConfigured(dailyEntry);
  const labelConfigured = Boolean(labelEntry && (labelEntry.cellRef.trim().length > 0 || hasAnyText(labelEntry)));

  const parsedCum = parseNpiValueRows(rawCum, cumEntry?.cellRef, labels.length);
  const parsedMp = parseNpiValueRows(rawMp, mpEntry?.cellRef, labels.length);
  const parsedDaily = parseNpiValueRows(rawDaily, dailyEntry?.cellRef, labels.length);

  const configuredTwoCols =
    getRefGridShape(cumEntry?.cellRef).cols >= 2 ||
    getRefGridShape(mpEntry?.cellRef).cols >= 2 ||
    getRefGridShape(dailyEntry?.cellRef).cols >= 2;

  const configuredRowCount = Math.max(
    labels.length,
    getRefGridShape(labelEntry?.cellRef).rows,
    cumConfiguredAsTable ? getRefGridShape(cumEntry?.cellRef).rows : 0,
    mpConfiguredAsTable ? getRefGridShape(mpEntry?.cellRef).rows : 0,
    dailyConfiguredAsTable ? getRefGridShape(dailyEntry?.cellRef).rows : 0
  );

  const dataRowCount = Math.max(
    labels.length,
    parsedCum.rows.length,
    parsedMp.rows.length,
    parsedDaily.rows.length
  );

  const hasAnyNumericCell = [
    ...parsedCum.rows,
    ...parsedMp.rows,
    ...parsedDaily.rows,
  ].some((r) => (r.fpy && r.fpy.value !== null) || (r.tcr && r.tcr.value !== null));

  const maxRows = Math.max(
    dataRowCount,
    configuredRowCount > 1 ? configuredRowCount : 0,
    4
  );

  const defaultLabels4 = [
    'Cosmetic Yield',
    'Functional Yield',
    'All Cum xQC Yield',
    'Total Yield',
  ];

  const rows: NpiYieldRow[] = [];
  for (let i = 0; i < maxRows; i++) {
    const label =
      labels[i] ||
      (maxRows === 4 ? defaultLabels4[i] : `Metric ${i + 1}`);
    const isTotal =
      /\btotal\b/i.test(label) || (i === maxRows - 1 && !labels.some((l) => /\btotal\b/i.test(l)) && maxRows >= 3);
    const c = parsedCum.rows[i];
    const mp = parsedMp.rows[i];
    const d = parsedDaily.rows[i];
    rows.push({
      label,
      isTotal,
      cumFpy: c?.fpy ?? null,
      cumTcr: c?.tcr ?? null,
      mpFpy: mp?.fpy ?? null,
      mpTcr: mp?.tcr ?? null,
      dailyFpy: d?.fpy ?? null,
      dailyTcr: d?.tcr ?? null,
    });
  }

  const totalRow = rows.find((r) => r.isTotal) || rows[rows.length - 1] || null;
  const sourceKeys: string[] = [];
  if (labelEntry?.key) sourceKeys.push(labelEntry.key);
  if (cumEntry?.key && cumConfiguredAsTable) sourceKeys.push(cumEntry.key);
  if (mpEntry?.key && mpConfiguredAsTable) sourceKeys.push(mpEntry.key);
  if (dailyEntry?.key && dailyConfiguredAsTable) sourceKeys.push(dailyEntry.key);

  const hasAnyTableConfig = labelConfigured || cumConfiguredAsTable || mpConfiguredAsTable || dailyConfiguredAsTable;
  const hasCum = parsedCum.rows.length > 0 || cumConfiguredAsTable || !hasAnyTableConfig;
  const hasMp = parsedMp.rows.length > 0 || mpConfiguredAsTable;
  const hasDaily = parsedDaily.rows.length > 0 || dailyConfiguredAsTable || !hasAnyTableConfig;

  return {
    hasCum,
    hasMp,
    hasDaily,
    hasFpyAndTcr: parsedCum.hasTwoCols || parsedMp.hasTwoCols || parsedDaily.hasTwoCols || configuredTwoCols || !hasAnyTableConfig,
    needsSync: !hasAnyNumericCell,
    rows,
    totalDailyFpy: totalRow?.dailyFpy?.value ?? null,
    totalDailyTcr: totalRow?.dailyTcr?.value ?? null,
    totalMpFpy: totalRow?.mpFpy?.value ?? null,
    totalMpTcr: totalRow?.mpTcr?.value ?? null,
    totalCumFpy: totalRow?.cumFpy?.value ?? null,
    totalCumTcr: totalRow?.cumTcr?.value ?? null,
    sourceKeys,
  };
}

function sanitizeTrendPointArray(raw: unknown): WeeklyTrendPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((pt) => pt && typeof pt === 'object' && typeof (pt as any).label === 'string' && (pt as any).label.trim().length > 0)
    .map((pt: any) => ({
      label: String(pt.label).trim(),
      input:
        typeof pt.input === 'number' && Number.isFinite(pt.input)
          ? pt.input
          : parseSheetInteger(String(pt.input ?? '')),
      cosmetic: parseFlexiblePercentNumber(pt.cosmetic),
      functional: parseFlexiblePercentNumber(pt.functional),
      fpy: parseFlexiblePercentNumber(pt.fpy),
      projection: parseFlexiblePercentNumber(pt.projection),
    }));
}

export function parseWeeklyTrendJson(
  raw: unknown,
  sheetName = 'Weekly Yield Report'
): ModelWeeklyTrendData | null {
  if (!raw) return null;
  let obj: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const fatp = sanitizeTrendPointArray(obj.fatp);
  const cg = sanitizeTrendPointArray(obj.cg);
  const bg = sanitizeTrendPointArray(obj.bg);
  if (fatp.length === 0 && cg.length === 0 && bg.length === 0) return null;
  return {
    sheetName: typeof obj.sheetName === 'string' && obj.sheetName ? obj.sheetName : sheetName,
    fatp,
    cg,
    bg,
  };
}

export function parseWeeklyTrendFromGrid(
  gridRows: string[][],
  hiddenCols: Set<number>,
  sheetName = 'Weekly Yield Report'
): ModelWeeklyTrendData | null {
  if (!Array.isArray(gridRows) || gridRows.length === 0) return null;

  interface BlockAcc {
    headerRow: number;
    lineKey: 'fatp' | 'cg' | 'bg' | null;
    inputRow: number | null;
    cosmeticRow: number | null;
    functionalRow: number | null;
    fpyRow: number | null;
    projectionRow: number | null;
  }

  const blocks: BlockAcc[] = [];
  let current: BlockAcc | null = null;

  const maxRow = Math.min(gridRows.length, 45);
  for (let r = 0; r < maxRow; r++) {
    const row = gridRows[r] || [];
    const colA = String(row[0] || '').trim().toLowerCase();
    const colB = String(row[1] || '').trim().toLowerCase();
    const colC = String(row[2] || '').trim();
    const colD = String(row[3] || '').trim();

    const isHeaderRow =
      colA.includes('cut time') ||
      colB.includes('cut time') ||
      (/^(pvt|mp)\s*cum/i.test(colC) && (!colB || colB.includes('cut time'))) ||
      (/^(pvt|mp)\s*cum/i.test(colC) && /^(pvt|mp)\s*cum/i.test(colD));

    if (isHeaderRow) {
      if (current) blocks.push(current);
      current = {
        headerRow: r,
        lineKey: null,
        inputRow: null,
        cosmeticRow: null,
        functionalRow: null,
        fpyRow: null,
        projectionRow: null,
      };
      continue;
    }

    if (!current) continue;

    if (!current.lineKey) {
      if (/\bfatp\b/.test(colA) || /\bfatp\b/.test(colB)) current.lineKey = 'fatp';
      else if (/\bcg\b/.test(colA) || /\bcg\b/.test(colB)) current.lineKey = 'cg';
      else if (/\bbg\b/.test(colA) || /\bbg\b/.test(colB)) current.lineKey = 'bg';
    }

    if (colB === 'input' || colB.startsWith('input')) current.inputRow = r;
    else if (colB.includes('cosmetic')) current.cosmeticRow = r;
    else if (colB.includes('functional') || colB.includes('function')) current.functionalRow = r;
    else if (colB.includes('fpy')) current.fpyRow = r;
    else if (colB.includes('projection') || colB.includes('target')) current.projectionRow = r;
  }
  if (current) blocks.push(current);

  const result: ModelWeeklyTrendData = {
    sheetName,
    fatp: [],
    cg: [],
    bg: [],
  };

  blocks.forEach((blk, idx) => {
    const lineKey: 'fatp' | 'cg' | 'bg' =
      blk.lineKey || (idx === 0 ? 'fatp' : idx === 1 ? 'cg' : 'bg');
    const headerCells = gridRows[blk.headerRow] || [];
    const maxCol = Math.max(
      headerCells.length,
      blk.inputRow !== null ? (gridRows[blk.inputRow] || []).length : 0,
      blk.fpyRow !== null ? (gridRows[blk.fpyRow] || []).length : 0
    );

    const points: WeeklyTrendPoint[] = [];
    for (let c = 2; c < maxCol; c++) {
      if (hiddenCols.has(c)) continue;
      const label = String(headerCells[c] || '').trim();
      if (!label) continue;

      const input =
        blk.inputRow !== null ? parseSheetInteger(gridRows[blk.inputRow]?.[c]) : null;
      const cosmetic =
        blk.cosmeticRow !== null ? parseSheetPercent(gridRows[blk.cosmeticRow]?.[c]) : null;
      const functional =
        blk.functionalRow !== null ? parseSheetPercent(gridRows[blk.functionalRow]?.[c]) : null;
      const fpy =
        blk.fpyRow !== null ? parseSheetPercent(gridRows[blk.fpyRow]?.[c]) : null;
      const projection =
        blk.projectionRow !== null ? parseSheetPercent(gridRows[blk.projectionRow]?.[c]) : null;

      if (input === null && cosmetic === null && functional === null && fpy === null) {
        continue;
      }

      points.push({
        label,
        input,
        cosmetic,
        functional,
        fpy,
        projection,
      });
    }

    if (points.length > 0 && result[lineKey].length === 0) {
      result[lineKey] = points;
    }
  });

  if (result.fatp.length === 0 && result.cg.length === 0 && result.bg.length === 0) {
    return null;
  }
  return result;
}

function splitSeriesString(val: unknown): string[] {
  if (val === null || val === undefined) return [];
  const str = String(val).trim();
  if (!str) return [];
  if (str.includes('|')) {
    return str.split('|').map((s) => s.trim());
  }
  return str.split(/\r?\n/).map((s) => s.trim());
}

function parseStrictChartInteger(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num) : null;
}

function parseStrictChartPercent(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/,/g, '');
  if (cleaned.endsWith('%')) {
    const inner = cleaned.slice(0, -1).trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(inner)) return null;
    const num = parseFloat(inner);
    return Number.isFinite(num) ? Number(num.toFixed(2)) : null;
  }
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const num = parseFloat(cleaned);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num <= 1.05) return Number((num * 100).toFixed(2));
  return Number(num.toFixed(2));
}

function isChartLabelFieldOnly(key: string, label?: string): boolean {
  const kNorm = (key || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const lClean = (label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return CHART_LABEL_KEYS.has(kNorm) || /\bchart\s*labels?\b/.test(lClean) || /^labels?$/.test(lClean);
}

function isExplicitChartMetricField(key: string, label?: string): boolean {
  const kNorm = (key || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const lClean = (label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    /^(fatp|cg|bg)chart(input|cosmetic|functional|function|fpy|projection)$/.test(kNorm) ||
    /^(fatp|cg|bg)\s+chart\s+(input|cosmetic|functional|function|fpy|projection)$/i.test(lClean)
  );
}

export function buildWeeklyTrendFromChartSeriesFields(
  m: LiveModelYieldData | null | undefined
): ModelWeeklyTrendData | null {
  if (!m) return null;

  const seriesMap = new Map<string, string[]>();
  const explicitOrMultiSeriesKeys = new Set<string>();
  const labelTextByKey = new Map<string, string>();
  const valueTypeByKey = new Map<string, CellFieldType>();
  let preferredSheetName = '';

  for (const cfgSrc of m.sources || []) {
    if (!preferredSheetName && cfgSrc.sourceType === 'fatp_yield' && cfgSrc.sheetName) {
      preferredSheetName = cfgSrc.sheetName;
    }
    for (const f of cfgSrc.fields || []) {
      const kNorm = f.key.toLowerCase().replace(/[^a-z0-9]/g, '');
      labelTextByKey.set(kNorm, f.label || '');
      valueTypeByKey.set(kNorm, f.valueType);
    }
  }
  if (!preferredSheetName) {
    preferredSheetName = m.weeklyTrendSheet || '';
  }

  const registerSeries = (
    rawKey: string,
    label: string,
    rawVal: unknown,
    valueType?: CellFieldType
  ) => {
    if (valueType === 'yield_group') return;
    if (!isChartSeriesField(rawKey, label)) return;
    if (typeof rawVal !== 'string' && typeof rawVal !== 'number') return;
    const parts = splitSeriesString(rawVal);
    if (parts.length === 0) return;
    const kNorm = rawKey.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const lClean = (label || '').trim().toLowerCase().replace(/\s+/g, ' ');

    if (isChartLabelFieldOnly(rawKey, label)) {
      if (!seriesMap.has('labels')) seriesMap.set('labels', parts);
      return;
    }

    const matchKey = kNorm.match(CHART_METRIC_KEY_RE);
    const matchLabel = lClean.match(CHART_METRIC_LABEL_RE);
    const line = (matchKey?.[1] || matchLabel?.[1] || '').toLowerCase();
    const rawMetric = (matchKey?.[2] || matchLabel?.[2] || '').toLowerCase();
    if (!line || !rawMetric) return;
    const metric = rawMetric === 'functional' ? 'function' : rawMetric;
    const slot = `${line}:${metric}`;
    if (!seriesMap.has(slot)) {
      seriesMap.set(slot, parts);
    }
    if (isExplicitChartMetricField(rawKey, label) || parts.length >= 2) {
      explicitOrMultiSeriesKeys.add(slot);
    }
  };

  for (const srcRes of m.sourceResults || []) {
    if (srcRes.sourceId === 'src_weekly_trend') continue;
    const cfgSrc =
      m.sources?.find((s) => s.id === srcRes.sourceId) ||
      m.sources?.find((s) => s.sourceType === srcRes.sourceType);
    for (const [k, v] of Object.entries(srcRes.values || {})) {
      const kNorm = k.toLowerCase().replace(/[^a-z0-9]/g, '');
      const cfgField = cfgSrc?.fields?.find((f) => f.key === k);
      const label = cfgField?.label || labelTextByKey.get(kNorm) || '';
      const vType = cfgField?.valueType ?? valueTypeByKey.get(kNorm);
      registerSeries(k, label, v, vType);
    }
    for (const f of cfgSrc?.fields || []) {
      const val = srcRes.values?.[f.key] ?? srcRes.rawCells?.[f.key];
      registerSeries(f.key, f.label, val, f.valueType);
    }
  }

  const labelTokens = seriesMap.get('labels') || [];

  const buildLine = (line: 'fatp' | 'cg' | 'bg'): WeeklyTrendPoint[] => {
    const inputs = seriesMap.get(`${line}:input`) || [];
    const cosmetics = seriesMap.get(`${line}:cosmetic`) || [];
    const functionals = seriesMap.get(`${line}:function`) || [];
    const fpys = seriesMap.get(`${line}:fpy`) || [];
    const projections = seriesMap.get(`${line}:projection`) || [];

    const maxLen = Math.max(
      inputs.length,
      cosmetics.length,
      functionals.length,
      fpys.length,
      projections.length
    );
    if (maxLen === 0) return [];

    // Guard against turning a single unlabelled KPI cell (e.g. a 1-cell FATP Input or CG FPY) into a "Col 1" chart.
    // A valid line series requires either Chart Labels OR a multi-point series (>= 2 points).
    const hasExplicitLineSeries = ['input', 'cosmetic', 'function', 'fpy', 'projection'].some(
      (metric) => explicitOrMultiSeriesKeys.has(`${line}:${metric}`)
    );
    if (labelTokens.length === 0 && (maxLen < 2 || !hasExplicitLineSeries)) {
      return [];
    }

    const totalLen = labelTokens.length > 0 ? Math.max(labelTokens.length, maxLen) : maxLen;
    const points: WeeklyTrendPoint[] = [];

    for (let i = 0; i < totalLen; i++) {
      const rawLabel = (labelTokens[i] ?? '').trim();
      const label = labelTokens.length > 0 ? rawLabel : `Col ${i + 1}`;
      if (!label) continue;

      const input = parseStrictChartInteger(inputs[i]);
      const cosmetic = parseStrictChartPercent(cosmetics[i]);
      const functional = parseStrictChartPercent(functionals[i]);
      const fpy = parseStrictChartPercent(fpys[i]);
      const projection = parseStrictChartPercent(projections[i]);

      if (
        input === null &&
        cosmetic === null &&
        functional === null &&
        fpy === null &&
        projection === null
      ) {
        continue;
      }

      points.push({ label, input, cosmetic, functional, fpy, projection });
    }
    return points;
  };

  const fatp = buildLine('fatp');
  const cg = buildLine('cg');
  const bg = buildLine('bg');

  if (fatp.length === 0 && cg.length === 0 && bg.length === 0) {
    return null;
  }

  return {
    sheetName: preferredSheetName || m.sheetName || 'Chart Series',
    fatp,
    cg,
    bg,
  };
}

export function hasModelConfiguredChartSeries(model: ModelSheetMapping | LiveModelYieldData): boolean {
  return (model.sources || []).some((src) =>
    (src.fields || []).some((f) => {
      const expr = f.cellRef.trim();
      if (!expr || f.valueType === 'yield_group') return false;
      if (!isChartSeriesField(f.key, f.label)) return false;
      if (isChartLabelFieldOnly(f.key, f.label)) return true;
      if (isExplicitChartMetricField(f.key, f.label)) return true;
      return expr.includes(',') || (expr.includes(':') && !isThreeCellRange(expr));
    })
  );
}

export function extractModelWeeklyTrend(
  m: LiveModelYieldData | null | undefined
): ModelWeeklyTrendData | null {
  if (!m) return null;
  const fromChartFields = buildWeeklyTrendFromChartSeriesFields(m);
  if (fromChartFields) return fromChartFields;

  const hasChartSeriesCfg = hasModelConfiguredChartSeries(m);
  const hasWeeklyTabCfg = Boolean(m.weeklyTrendSheet && m.weeklyTrendSheet.trim());
  const hasSourcesConfigured = Array.isArray(m.sources) && m.sources.length > 0;
  if (hasSourcesConfigured && !hasChartSeriesCfg && !hasWeeklyTabCfg) {
    return null;
  }

  if (
    m.weeklyTrend &&
    (m.weeklyTrend.fatp.length > 0 || m.weeklyTrend.cg.length > 0 || m.weeklyTrend.bg.length > 0)
  ) {
    return m.weeklyTrend;
  }
  for (const src of m.sourceResults || []) {
    const rawJson = src.values?.weeklyTrendJson;
    if (rawJson) {
      const parsed = parseWeeklyTrendJson(
        rawJson,
        src.sheetName || m.weeklyTrendSheet || 'Weekly Yield Report'
      );
      if (parsed) return parsed;
    }
  }
  return null;
}

export class SheetsApiError extends Error {
  status: number;
  code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'BAD_REQUEST' | 'UNKNOWN';

  constructor(
    message: string,
    status: number,
    code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'BAD_REQUEST' | 'UNKNOWN'
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheetTitles: string[];
}

const metadataCache = new Map<string, { meta: SpreadsheetMetadata; fetchedAt: number }>();
const METADATA_TTL_MS = 5 * 60 * 1000;

export function clearSpreadsheetMetadataCache(spreadsheetId?: string) {
  if (spreadsheetId) {
    metadataCache.delete(spreadsheetId);
  } else {
    metadataCache.clear();
  }
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string,
  forceRefresh = false
): Promise<SpreadsheetMetadata> {
  if (!forceRefresh) {
    const cached = metadataCache.get(spreadsheetId);
    if (cached && Date.now() - cached.fetchedAt < METADATA_TTL_MS) {
      return cached.meta;
    }
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties.title,sheets.properties.title`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    metadataCache.delete(spreadsheetId);
    throw new SheetsApiError(
      'Google session expired. Please authorize Google Sheets again.',
      401,
      'UNAUTHORIZED'
    );
  }
  if (res.status === 403) {
    metadataCache.delete(spreadsheetId);
    throw new SheetsApiError(
      'Access Denied (403): Your Google account does not have permission to view this spreadsheet.',
      403,
      'FORBIDDEN'
    );
  }
  if (res.status === 404) {
    metadataCache.delete(spreadsheetId);
    throw new SheetsApiError(
      'Spreadsheet not found (404). Please verify the Google Sheets URL.',
      404,
      'NOT_FOUND'
    );
  }
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new SheetsApiError(
      errBody?.error?.message || `Google Sheets API error (${res.status})`,
      res.status,
      'UNKNOWN'
    );
  }

  const data = await res.json();
  const sheetTitles = (data.sheets || [])
    .map((s: any) => s?.properties?.title)
    .filter((t: any): t is string => typeof t === 'string');

  const meta: SpreadsheetMetadata = {
    spreadsheetId,
    title: data?.properties?.title || 'Google Spreadsheet',
    sheetTitles,
  };
  metadataCache.set(spreadsheetId, { meta, fetchedAt: Date.now() });
  return meta;
}

function resolveTabName(requestedTab: string, availableTabs: string[]): string {
  if (availableTabs.includes(requestedTab)) return requestedTab;
  const lowerReq = requestedTab.toLowerCase();
  const ciExact = availableTabs.find((t) => t.toLowerCase() === lowerReq);
  if (ciExact) return ciExact;
  const partial = availableTabs.find((t) => t.toLowerCase().includes(lowerReq));
  if (partial) return partial;
  return availableTabs[0] || requestedTab;
}

function formatA1Range(sheetName: string, cellRef: string): string {
  const escaped = sheetName.replace(/'/g, "''");
  return `'${escaped}'!${cellRef.trim().toUpperCase()}`;
}

function serializeRangeValues(values: any[][] | undefined): string {
  if (!Array.isArray(values) || values.length === 0) return '';
  if (values.length === 1 && (values[0]?.length || 0) <= 1) {
    const single = values[0]?.[0];
    return single !== undefined && single !== null ? String(single) : '';
  }
  return values
    .map((row) =>
      row
        .map((cell) => (cell !== undefined && cell !== null ? String(cell).trim() : ''))
        .filter(Boolean)
        .join(' | ')
    )
    .filter(Boolean)
    .join('\n');
}

function serializeTableRangeValues(values: any[][] | undefined, a1Range: string): string {
  if (!Array.isArray(values) || values.length === 0) return '';
  const shape = parseA1GridShape(a1Range.replace(/\$/g, '').toUpperCase());
  const rowCount = Math.max(values.length, shape.rows);
  const colCount = Math.max(
    shape.cols,
    ...values.map((r) => (Array.isArray(r) ? r.length : 0))
  );
  const lines: string[] = [];
  for (let r = 0; r < rowCount; r++) {
    const row = values[r] || [];
    const cols: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const cell = row[c];
      const str = cell !== undefined && cell !== null ? String(cell).trim() : '';
      cols.push(str || '-');
    }
    lines.push(cols.join(' | '));
  }
  return lines.join('\n');
}

function serializeThreeCellTriplet(values: any[][] | undefined): string {
  if (!Array.isArray(values) || values.length === 0) return '';
  if (values.length === 1 && (values[0]?.length || 0) <= 1) {
    const single = values[0]?.[0];
    return single !== undefined && single !== null ? String(single).trim() : '';
  }
  if (values.length >= 3) {
    return [0, 1, 2]
      .map((i) => {
        const cell = values[i]?.[0];
        return cell !== undefined && cell !== null ? String(cell).trim() : '';
      })
      .join('\n');
  }
  if ((values[0]?.length || 0) >= 3) {
    return [0, 1, 2]
      .map((i) => {
        const cell = values[0]?.[i];
        return cell !== undefined && cell !== null ? String(cell).trim() : '';
      })
      .join('\n');
  }
  return serializeRangeValues(values);
}

function colLettersToIndex1Based(letters: string): number {
  let num = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    num = num * 26 + (upper.charCodeAt(i) - 64);
  }
  return num;
}

function parseA1ColBounds(cellRef: string): { startCol: number; endCol: number } | null {
  const clean = cellRef.trim().toUpperCase().replace(/\$/g, '');
  const m = clean.match(/^([A-Z]+)\d*(?::([A-Z]+)\d*)?$/);
  if (!m) return null;
  const startCol = colLettersToIndex1Based(m[1]);
  const endCol = m[2] ? colLettersToIndex1Based(m[2]) : startCol;
  return { startCol, endCol };
}

const SUMMARY_OR_HEADER_ROW_RE =
  /^(?:FPY\s*\(|MAIN\s*PROCESS\s*LINE|CG\s*PROCESS\s*LINE|BG\s*PROCESS\s*LINE|STATION(?:\s*NAME)?|INPUT\s*Q|FIRST\s*PASS|RETEST|OUTPUT\s*Q|DEFECT\s*Q|SKYWALKER|YIELD\s*RATE|F\/R|TOTAL|SUBTOTAL|CUM|WK\d+)/i;

function extractTopIssuesFromGrid(values: any[][] | undefined, cellRef: string): string {
  if (!Array.isArray(values) || values.length === 0) return '';
  const bounds = parseA1ColBounds(stripSheetPrefixFromRef(cellRef));

  // Branch 1: MP format B8:DF69 (Station col B through Today Fail Rate col CC)
  if (bounds && bounds.startCol <= 2 && bounds.endCol >= 81) {
    const stationIdx = 2 - bounds.startCol; // Col B
    const inputIdx = 75 - bounds.startCol; // Col BW
    const defectIdx = 79 - bounds.startCol; // Col CA
    const yieldIdx = 80 - bounds.startCol; // Col CB
    const failRateIdx = 81 - bounds.startCol; // Col CC
    const retestIdx = 82 - bounds.startCol; // Col CD
    const ntfIdx = 83 - bounds.startCol; // Col CE

    const items: TopIssueStationItem[] = [];

    for (const row of values) {
      if (!Array.isArray(row)) continue;
      const station = String(row[stationIdx] ?? '').trim();
      if (!station || /^\d+$/.test(station) || SUMMARY_OR_HEADER_ROW_RE.test(station)) {
        continue;
      }

      const rawFailRate = row[failRateIdx] !== undefined ? String(row[failRateIdx]) : '';
      const failRate = parseSheetPercent(rawFailRate);
      if (failRate === null || failRate <= 0) continue;

      items.push({
        station,
        failRate,
        yieldRate: row[yieldIdx] !== undefined ? parseSheetPercent(String(row[yieldIdx])) : null,
        defectQty: row[defectIdx] !== undefined ? parseSheetInteger(String(row[defectIdx])) : null,
        inputQty: row[inputIdx] !== undefined ? parseSheetInteger(String(row[inputIdx])) : null,
        retestPassRate:
          row[retestIdx] !== undefined ? parseSheetPercent(String(row[retestIdx])) : null,
        ntfRate: row[ntfIdx] !== undefined ? parseSheetPercent(String(row[ntfIdx])) : null,
      });
    }

    items.sort((a, b) => {
      if (b.failRate !== a.failRate) return b.failRate - a.failRate;
      return (b.defectQty ?? 0) - (a.defectQty ?? 0);
    });

    return JSON.stringify(items.slice(0, 5));
  }

  // Branch 2: NPI format B6:V66 (Col B Station, C Input, G SCOF, H COF, I Final Fail, J Retest Pass Rate, K FPY (ERS), L TCR)
  if (bounds && bounds.startCol <= 2 && bounds.endCol >= 11) {
    const stationIdx = 2 - bounds.startCol; // Col B
    const inputIdx = 3 - bounds.startCol; // Col C
    const scofIdx = 7 - bounds.startCol; // Col G
    const cofIdx = 8 - bounds.startCol; // Col H
    const finalFailIdx = 9 - bounds.startCol; // Col I
    const retestIdx = 10 - bounds.startCol; // Col J
    const fpyIdx = 11 - bounds.startCol; // Col K (FPY ERS)
    const tcrIdx = 12 - bounds.startCol; // Col L (TCR)

    const items: TopIssueStationItem[] = [];

    for (const row of values) {
      if (!Array.isArray(row)) continue;
      const station = String(row[stationIdx] ?? '').trim();
      if (!station || /^\d+$/.test(station) || NPI_TOP_ISSUE_SKIP_RE.test(station)) {
        continue;
      }

      const rawFpy = row[fpyIdx] !== undefined ? String(row[fpyIdx]).trim() : '';
      if (!rawFpy || /^[-–—]+$/.test(rawFpy)) continue;
      const fpy = parseSheetPercent(rawFpy);
      if (fpy === null || fpy >= 100) continue;

      const scof = row[scofIdx] !== undefined ? parseSheetInteger(String(row[scofIdx])) ?? 0 : 0;
      const cof = row[cofIdx] !== undefined ? parseSheetInteger(String(row[cofIdx])) ?? 0 : 0;
      const finalFail =
        row[finalFailIdx] !== undefined ? parseSheetInteger(String(row[finalFailIdx])) ?? 0 : 0;
      const totalDefects = scof + cof + finalFail;

      const inputQtyVal =
        row[inputIdx] !== undefined ? parseSheetInteger(String(row[inputIdx])) : null;

      items.push({
        station,
        failRate: Number(Math.max(0, 100 - fpy).toFixed(2)),
        yieldRate: fpy,
        tcrRate: row[tcrIdx] !== undefined ? parseSheetPercent(String(row[tcrIdx])) : null,
        defectQty: totalDefects,
        inputQty: inputQtyVal,
        retestPassRate:
          row[retestIdx] !== undefined ? parseSheetPercent(String(row[retestIdx])) : null,
        ntfRate: null,
      });
    }

    // Sort by fail rate descending (1 - FPY ERS)
    items.sort((a, b) => {
      if (b.failRate !== a.failRate) return b.failRate - a.failRate;
      return (b.defectQty ?? 0) - (a.defectQty ?? 0);
    });

    return JSON.stringify(items.slice(0, 5));
  }

  return serializeRangeValues(values);
}

function extractAllStationMetricsFromGrid(
  values: any[][] | undefined,
  cellRef: string
): { inputMap: Record<string, number>; metrics: StationYieldMetric[] } {
  const inputMap: Record<string, number> = {};
  const metrics: StationYieldMetric[] = [];
  if (!Array.isArray(values) || values.length === 0) return { inputMap, metrics };
  const bounds = parseA1ColBounds(stripSheetPrefixFromRef(cellRef));

  const parseCategory = (raw: unknown): StationYieldCategory | null => {
    const t = String(raw ?? '').trim().toLowerCase();
    if (/^cos(metic)?$/.test(t)) return 'cos';
    if (/^func(tion|tional)?$/.test(t)) return 'func';
    return null;
  };

  const detectProcessLine = (text: string): ProcessLineKey | null => {
    const t = text.trim();
    if (/cg\s*process\s*line/i.test(t)) return 'cg';
    if (/bg\s*process\s*line/i.test(t)) return 'bg';
    if (/main\s*process\s*line|fatp\s*process\s*line/i.test(t)) return 'fatp';
    return null;
  };

  // Branch 1: MP format B8:DF69 / B8:DK69 (Col B Station, BW Input, CA Defect, CB Yield, DK cos/func)
  if (bounds && bounds.startCol <= 2 && bounds.endCol >= 75) {
    const stationIdx = 2 - bounds.startCol; // Col B
    const inputIdx = 75 - bounds.startCol; // Col BW
    const defectIdx = bounds.endCol >= 79 ? 79 - bounds.startCol : -1; // Col CA
    const yieldIdx = bounds.endCol >= 80 ? 80 - bounds.startCol : -1; // Col CB
    const categoryIdx = bounds.endCol >= 115 ? 115 - bounds.startCol : -1; // Col DK

    let currentLine: ProcessLineKey = 'fatp';

    for (const row of values) {
      if (!Array.isArray(row)) continue;
      const rawStation = String(row[stationIdx] ?? '').trim();
      if (!rawStation) continue;

      const lineChange = detectProcessLine(rawStation);
      if (lineChange) {
        currentLine = lineChange;
        continue;
      }

      if (/^\d+$/.test(rawStation)) continue;
      if (SUMMARY_OR_HEADER_ROW_RE.test(rawStation) || NPI_TOP_ISSUE_SKIP_RE.test(rawStation)) {
        continue;
      }

      const inputQty =
        row[inputIdx] !== undefined && row[inputIdx] !== null
          ? parseSheetInteger(String(row[inputIdx]))
          : null;
      const defectQty =
        defectIdx >= 0 && row[defectIdx] !== undefined && row[defectIdx] !== null
          ? parseSheetInteger(String(row[defectIdx]))
          : null;
      const yieldRate =
        yieldIdx >= 0 && row[yieldIdx] !== undefined && row[yieldIdx] !== null
          ? parseSheetPercent(String(row[yieldIdx]))
          : null;
      const category = categoryIdx >= 0 ? parseCategory(row[categoryIdx]) : null;
      const stationKey = rawStation.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!stationKey) continue;

      if (inputQty !== null && inputQty > 0) {
        inputMap[stationKey] = inputQty;
      }

      if ((inputQty !== null && inputQty > 0) || yieldRate !== null || category !== null) {
        metrics.push({
          station: rawStation,
          stationKey,
          processLine: currentLine,
          category,
          inputQty,
          defectQty,
          yieldRate,
        });
      }
    }

    if (Object.keys(inputMap).length > 0 || metrics.length > 0) {
      return { inputMap, metrics };
    }
  }

  // Branch 2: NPI format B6:V66 (Station col B, Input col C = 3)
  if (bounds && bounds.startCol <= 2 && bounds.endCol >= 11) {
    const stationIdx = 2 - bounds.startCol; // Col B
    const inputIdx = 3 - bounds.startCol; // Col C
    for (const row of values) {
      if (!Array.isArray(row)) continue;
      const rawStation = String(row[stationIdx] ?? '').trim();
      if (!rawStation || /^\d+$/.test(rawStation)) continue;
      if (SUMMARY_OR_HEADER_ROW_RE.test(rawStation) || NPI_TOP_ISSUE_SKIP_RE.test(rawStation)) continue;
      const qty =
        row[inputIdx] !== undefined && row[inputIdx] !== null
          ? parseSheetInteger(String(row[inputIdx]))
          : null;
      const key = rawStation.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (key && qty !== null && qty > 0) {
        inputMap[key] = qty;
      }
    }
  }

  return { inputMap, metrics };
}

export interface MultiSourceOAuthSyncResult {
  liveModels: LiveModelYieldData[];
  workbookMetaById: Record<string, SpreadsheetMetadata>;
  syncLatencyMs: number;
  anySuccess: boolean;
  unauthorizedError: string | null;
  accessDeniedError: string | null;
  otherError: string | null;
}

export async function syncAllSourcesWithOAuth(
  config: SpreadsheetLinkConfig,
  accessToken: string
): Promise<MultiSourceOAuthSyncResult> {
  const startTime = performance.now();

  // Group all active source requests by spreadsheetId so each Excel file is queried in one batchGet
  interface SourceRequestItem {
    modelIndex: number;
    sourceIndex: number;
    model: ModelSheetMapping;
    source: ModelDataSourceConfig;
    spreadsheetId: string;
  }

  const bySpreadsheet = new Map<string, SourceRequestItem[]>();

  config.mappings.forEach((model, modelIndex) => {
    model.sources.forEach((source, sourceIndex) => {
      const effectiveUrl = resolveEffectiveSourceUrl(model, source, config);
      const sid = extractSpreadsheetId(effectiveUrl);
      if (!sid) return;
      const hasMappedCell = source.fields.some((f) => f.cellRef.trim().length > 0);
      if (!hasMappedCell) return;
      const list = bySpreadsheet.get(sid) || [];
      list.push({ modelIndex, sourceIndex, model, source, spreadsheetId: sid });
      bySpreadsheet.set(sid, list);
    });
  });

  const workbookMetaById: Record<string, SpreadsheetMetadata> = {};
  const sourceValueMap = new Map<string, { rawByFieldKey: Record<string, string>; rawByCell: Record<string, string> }>();
  const failureGridsByModel = new Map<
    string,
    { system?: ParsedFailureGrid; plusMinus?: ParsedFailureGrid }
  >();
  const stationInputsByModel = new Map<string, Record<string, number>>();
  const stationMetricsByModel = new Map<string, StationYieldMetric[]>();
  const spreadsheetErrorMap = new Map<string, { code: string; message: string }>();

  let anySuccess = false;
  let unauthorizedError: string | null = null;
  let accessDeniedError: string | null = null;
  let otherError: string | null = null;

  await Promise.all(
    Array.from(bySpreadsheet.entries()).map(async ([spreadsheetId, items]) => {
      try {
        const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken, false);
        workbookMetaById[spreadsheetId] = meta;

        const uniqueRanges = new Map<string, string>();
        const bindingList: Array<{
          bindingKey: string;
          modelCode: string;
          modelStage: ModelPhase;
          fieldKey: string;
          fieldLabel: string;
          valueType: CellFieldType;
          cleanCell: string;
          a1Range: string;
          multiTokens?: ParsedChartExprToken[];
          resolvedTab: string;
        }> = [];

        items.forEach((item) => {
          const resolvedTab = resolveTabName(item.source.sheetName, meta.sheetTitles);
          item.source.fields.forEach((field) => {
            const rawExpr = field.cellRef.trim();
            if (!rawExpr) return;

            if (shouldEvaluateAsMultiToken(rawExpr, field.key, field.label, field.valueType)) {
              const tokens = parseChartExpressionTokens(rawExpr);
              let hasRemoteCell = false;
              tokens.forEach((tok) => {
                if (tok.kind === 'a1') {
                  hasRemoteCell = true;
                  const targetTab = tok.sheetName
                    ? resolveTabName(tok.sheetName, meta.sheetTitles)
                    : resolvedTab;
                  const a1Range = formatA1Range(targetTab, tok.a1Range);
                  uniqueRanges.set(a1Range, a1Range);
                }
              });
              if (!hasRemoteCell) {
                const literalJoined = tokens
                  .map((t) => (t.kind === 'literal' ? t.text : ''))
                  .join(' | ');
                const bKey = `${item.model.model}::${item.source.id}`;
                const entry = sourceValueMap.get(bKey) || { rawByFieldKey: {}, rawByCell: {} };
                entry.rawByFieldKey[field.key] = literalJoined;
                entry.rawByCell[field.key] = literalJoined;
                sourceValueMap.set(bKey, entry);
                return;
              }
              bindingList.push({
                bindingKey: `${item.model.model}::${item.source.id}`,
                modelCode: item.model.model,
                modelStage: item.model.stage,
                fieldKey: field.key,
                fieldLabel: field.label,
                valueType: field.valueType,
                cleanCell: rawExpr,
                a1Range: '',
                multiTokens: tokens,
                resolvedTab,
              });
              return;
            }

            const cleanCell = rawExpr.toUpperCase();
            // Skip querying Sheets API if user typed a literal number/percent (e.g. "96.25")
            if (/^\d+(?:\.\d+)?%?$/.test(cleanCell)) {
              const bKey = `${item.model.model}::${item.source.id}`;
              const entry = sourceValueMap.get(bKey) || { rawByFieldKey: {}, rawByCell: {} };
              entry.rawByFieldKey[field.key] = cleanCell;
              entry.rawByCell[cleanCell] = cleanCell;
              sourceValueMap.set(bKey, entry);
              return;
            }
            const bangIdx = rawExpr.lastIndexOf('!');
            let a1Range: string;
            if (bangIdx >= 0) {
              const rawTabPart = rawExpr.slice(0, bangIdx).trim().replace(/^'|'$/g, '').replace(/''/g, "'");
              const rawRangePart = rawExpr.slice(bangIdx + 1).trim().toUpperCase();
              const targetTab = resolveTabName(rawTabPart, meta.sheetTitles);
              a1Range = formatA1Range(targetTab, rawRangePart);
            } else {
              a1Range = formatA1Range(resolvedTab, cleanCell);
            }
            uniqueRanges.set(a1Range, a1Range);
            bindingList.push({
              bindingKey: `${item.model.model}::${item.source.id}`,
              modelCode: item.model.model,
              modelStage: item.model.stage,
              fieldKey: field.key,
              fieldLabel: field.label,
              valueType: field.valueType,
              cleanCell,
              a1Range,
              resolvedTab,
            });
          });
        });

        const distinctRanges = Array.from(uniqueRanges.keys());
        if (distinctRanges.length === 0) return;

        const params = new URLSearchParams();
        distinctRanges.forEach((r) => params.append('ranges', r));
        params.set('valueRenderOption', 'FORMATTED_VALUE');

        const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values:batchGet?${params.toString()}`;

        const res = await fetch(batchUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (res.status === 401) {
          metadataCache.delete(spreadsheetId);
          throw new SheetsApiError(
            'Google session expired. Please authorize Google Sheets again.',
            401,
            'UNAUTHORIZED'
          );
        }
        if (res.status === 403) {
          metadataCache.delete(spreadsheetId);
          throw new SheetsApiError(
            'Access Denied (403): Your Google account does not have permission to read this spreadsheet.',
            403,
            'FORBIDDEN'
          );
        }
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new SheetsApiError(
            errBody?.error?.message || `Failed to read cell ranges (${res.status})`,
            res.status,
            'BAD_REQUEST'
          );
        }

        const batchData = await res.json();
        const valueRanges: any[] = batchData.valueRanges || [];
        const rawGridByRange = new Map<string, any[][] | undefined>();
        distinctRanges.forEach((a1Range, idx) => {
          rawGridByRange.set(a1Range, valueRanges[idx]?.values);
        });

        bindingList.forEach(
          ({ bindingKey, modelCode, modelStage, fieldKey, fieldLabel, valueType, cleanCell, a1Range, multiTokens, resolvedTab }) => {
            const entry = sourceValueMap.get(bindingKey) || { rawByFieldKey: {}, rawByCell: {} };
            if (multiTokens) {
              const outParts: string[] = [];
              multiTokens.forEach((tok) => {
                if (tok.kind === 'literal') {
                  outParts.push(tok.text);
                } else {
                  const targetTab = tok.sheetName
                    ? resolveTabName(tok.sheetName, meta.sheetTitles)
                    : resolvedTab;
                  const rangeKey = formatA1Range(targetTab, tok.a1Range);
                  const grid = rawGridByRange.get(rangeKey) || [];
                  for (let r = 0; r < tok.rows; r++) {
                    for (let c = 0; c < tok.cols; c++) {
                      const cell = grid[r]?.[c];
                      outParts.push(cell !== undefined && cell !== null ? String(cell).trim() : '');
                    }
                  }
                }
              });
              const joined = outParts.join(' | ');
              entry.rawByFieldKey[fieldKey] = joined;
              entry.rawByCell[fieldKey] = joined;
              sourceValueMap.set(bindingKey, entry);
              return;
            }

            const gridValues = rawGridByRange.get(a1Range);

            // Detect Plus/Minus List (e.g. Faiure List Special / DM7:EE150) & System Failure List (e.g. Failure List / EG7:EW6500)
            if (isPlusMinusField(fieldKey, fieldLabel, cleanCell)) {
              const parsed = parseFailureGrid(gridValues, modelCode, 'plus_minus', a1Range);
              const cur = failureGridsByModel.get(modelCode) || {};
              if (!cur.plusMinus || parsed.rows.length > 0 || parsed.sheetToggleYes !== null) {
                cur.plusMinus = parsed;
              }
              failureGridsByModel.set(modelCode, cur);
              const summary = buildCompactFailureFieldSummary(parsed);
              entry.rawByFieldKey[fieldKey] = summary;
              entry.rawByCell[cleanCell] = summary;
              sourceValueMap.set(bindingKey, entry);
              return;
            }

            if (isFailureListField(fieldKey, fieldLabel, cleanCell)) {
              const parsed = parseFailureGrid(gridValues, modelCode, 'system', a1Range);
              const cur = failureGridsByModel.get(modelCode) || {};
              if (!cur.system || parsed.rows.length > 0 || parsed.cutoffDate) {
                cur.system = parsed;
              }
              failureGridsByModel.set(modelCode, cur);
              const summary = buildCompactFailureFieldSummary(parsed);
              entry.rawByFieldKey[fieldKey] = summary;
              entry.rawByCell[cleanCell] = summary;
              sourceValueMap.set(bindingKey, entry);
              return;
            }

            const gridShape = getRefGridShape(cleanCell);
            const isTopIssue = isTopIssueField(fieldKey, fieldLabel);
            if (isTopIssue) {
              const extracted = extractAllStationMetricsFromGrid(gridValues, cleanCell);
              if (Object.keys(extracted.inputMap).length > 0) {
                const prev = stationInputsByModel.get(modelCode) || {};
                stationInputsByModel.set(modelCode, { ...prev, ...extracted.inputMap });
              }
              if (extracted.metrics.length > 0) {
                const prevMetrics = stationMetricsByModel.get(modelCode) || [];
                const merged = new Map<string, StationYieldMetric>();
                prevMetrics.forEach((sm) => merged.set(`${sm.processLine}::${sm.stationKey}`, sm));
                extracted.metrics.forEach((sm) => merged.set(`${sm.processLine}::${sm.stationKey}`, sm));
                stationMetricsByModel.set(modelCode, Array.from(merged.values()));
              }
            }
            const isNpiTableField =
              isNpiStage(modelStage) &&
              !isTopIssue &&
              !isChartSeriesField(fieldKey, fieldLabel, valueType) &&
              (isNpiYieldField(fieldKey, fieldLabel, cleanCell) ||
                (gridShape.rows >= 2 && gridShape.cols >= 2));
            const isTripletField =
              !isTopIssue &&
              !isNpiTableField &&
              !isChartSeriesField(fieldKey, fieldLabel, valueType) &&
              (valueType === 'yield_group' ||
                ((valueType === 'percent' || valueType === 'range') && isThreeCellRange(cleanCell)));
            const valStr = isTopIssue
              ? extractTopIssuesFromGrid(gridValues, cleanCell)
              : isNpiTableField
              ? serializeTableRangeValues(gridValues, cleanCell)
              : isTripletField
              ? serializeThreeCellTriplet(gridValues)
              : serializeRangeValues(gridValues);
            entry.rawByFieldKey[fieldKey] = valStr;
            entry.rawByCell[cleanCell] = valStr;
            sourceValueMap.set(bindingKey, entry);
          }
        );

        anySuccess = true;
      } catch (err: any) {
        const msg = err?.message || 'Failed to read workbook.';
        const code = err instanceof SheetsApiError ? err.code : 'UNKNOWN';
        spreadsheetErrorMap.set(spreadsheetId, { code, message: msg });
        if (code === 'UNAUTHORIZED') unauthorizedError = msg;
        else if (code === 'FORBIDDEN') accessDeniedError = msg;
        else otherError = msg;
      }
    })
  );

  const trendByModel = new Map<string, ModelWeeklyTrendData>();
  const trendErrorByModel = new Map<string, string>();

  // Fetch Weekly Yield Report visible columns via spreadsheets.get (unless model uses custom chart series fields)
  await Promise.all(
    config.mappings.map(async (model) => {
      if (hasModelConfiguredChartSeries(model)) return;
      const trendSheetReq =
        model.weeklyTrendSheet?.trim() || (model.model === '4CS4' ? 'Weekly Yield Report' : '');
      if (!trendSheetReq) return;

      const candidateSids: string[] = [];
      const addCandidate = (urlOrId: string | undefined) => {
        const sid = urlOrId ? extractSpreadsheetId(urlOrId) : null;
        if (sid && !candidateSids.includes(sid)) {
          candidateSids.push(sid);
        }
      };

      if (model.weeklyTrendSpreadsheetUrl?.trim()) {
        addCandidate(model.weeklyTrendSpreadsheetUrl);
      }
      model.sources.forEach((src) => {
        addCandidate(resolveEffectiveSourceUrl(model, src, config));
      });
      addCandidate(
        model.project.toUpperCase() === 'P27' ? config.p27SpreadsheetUrl : config.p26SpreadsheetUrl
      );

      if (candidateSids.length === 0) {
        trendErrorByModel.set(
          model.model,
          'No linked Google Spreadsheet found for Weekly Yield Report.'
        );
        return;
      }

      const checkedWorkbooks: string[] = [];
      let matchedTabFound = false;

      for (const sid of candidateSids) {
        try {
          const meta =
            workbookMetaById[sid] || (await fetchSpreadsheetMetadata(sid, accessToken, false));
          workbookMetaById[sid] = meta;
          checkedWorkbooks.push(meta.title || sid);

          const exactTab = meta.sheetTitles.find(
            (t) => t.trim().toLowerCase() === trendSheetReq.toLowerCase()
          );
          if (!exactTab) continue;

          matchedTabFound = true;
          const escapedTab = `'${exactTab.replace(/'/g, "''")}'`;
          const gridUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            sid
          )}?ranges=${encodeURIComponent(
            escapedTab
          )}&includeGridData=true&fields=sheets(properties(title),data(columnMetadata(hiddenByUser,hiddenByFilter),rowData(values(formattedValue))))`;

          const res = await fetch(gridUrl, {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (!res.ok) {
            const errJson = await res.json().catch(() => ({}));
            trendErrorByModel.set(
              model.model,
              errJson?.error?.message || `Google Sheets API HTTP ${res.status} reading "${exactTab}"`
            );
            return;
          }

          const data = await res.json();
          const sheetObj = data?.sheets?.[0];
          const gridData = sheetObj?.data?.[0];
          if (!gridData) {
            trendErrorByModel.set(
              model.model,
              `Tab "${exactTab}" in "${meta.title}" returned no grid data.`
            );
            return;
          }

          const hiddenCols = new Set<number>();
          const colMeta: any[] = Array.isArray(gridData.columnMetadata)
            ? gridData.columnMetadata
            : [];
          colMeta.forEach((cm, idx) => {
            if (cm?.hiddenByUser || cm?.hiddenByFilter) hiddenCols.add(idx);
          });

          const rowData: any[] = Array.isArray(gridData.rowData) ? gridData.rowData : [];
          const gridRows: string[][] = rowData
            .slice(0, 45)
            .map((r) =>
              Array.isArray(r?.values)
                ? r.values.map((cell: any) => String(cell?.formattedValue ?? ''))
                : []
            );

          const parsedTrend = parseWeeklyTrendFromGrid(gridRows, hiddenCols, exactTab);
          if (parsedTrend) {
            trendByModel.set(model.model, parsedTrend);
            trendErrorByModel.delete(model.model);
            return;
          } else {
            trendErrorByModel.set(
              model.model,
              `Found tab "${exactTab}" in "${meta.title}" (${gridRows.length} rows), but could not match Cut time / FATP / CG / BG rows.`
            );
            return;
          }
        } catch (err: any) {
          trendErrorByModel.set(
            model.model,
            err?.message || `Failed to read "${trendSheetReq}"`
          );
        }
      }

      if (!matchedTabFound && !trendErrorByModel.has(model.model)) {
        trendErrorByModel.set(
          model.model,
          `Tab "${trendSheetReq}" not found in linked workbook(s): ${checkedWorkbooks.join(', ')}. Paste the workbook URL containing "${trendSheetReq}" in Admin > Trend Sheet URL.`
        );
      }
    })
  );

  const liveModels: LiveModelYieldData[] = config.mappings.map((model) => {
    const allRawCells: Record<string, string> = {};
    const sourceResults: LiveSourceModuleData[] = [];

    let dailyYield: number | null = null;
    let cosmeticYield: number | null = null;
    let functionYield: number | null = null;
    let yieldCUM: number | null = null;
    let inputQty: number | null = null;
    let plusUnits: number | null = null;
    let minusUnits: number | null = null;
    let wipUnits: number | null = null;
    let topIssueText: string | null = null;
    let modelError: string | undefined;
    let anySourceSynced = false;

    model.sources.forEach((src) => {
      const sid = extractSpreadsheetId(resolveEffectiveSourceUrl(model, src, config));
      if (!sid) {
        sourceResults.push({
          sourceId: src.id,
          sourceType: src.sourceType,
          label: src.label,
          sheetName: src.sheetName,
          spreadsheetId: null,
          status: 'Unlinked',
          values: {},
          rawCells: {},
        });
        return;
      }

      const sheetErr = spreadsheetErrorMap.get(sid);
      if (sheetErr) {
        if (!modelError) modelError = sheetErr.message;
        sourceResults.push({
          sourceId: src.id,
          sourceType: src.sourceType,
          label: src.label,
          sheetName: src.sheetName,
          spreadsheetId: sid,
          status: sheetErr.code === 'FORBIDDEN' || sheetErr.code === 'UNAUTHORIZED' ? 'Locked' : 'Error',
          errorMessage: sheetErr.message,
          values: {},
          rawCells: {},
        });
        return;
      }

      const binding = sourceValueMap.get(`${model.model}::${src.id}`);
      if (!binding) {
        sourceResults.push({
          sourceId: src.id,
          sourceType: src.sourceType,
          label: src.label,
          sheetName: src.sheetName,
          spreadsheetId: sid,
          status: 'Unlinked',
          values: {},
          rawCells: {},
        });
        return;
      }

      anySourceSynced = true;
      const parsedValues: Record<string, string | number | YieldTriplet | null> = {};
      src.fields.forEach((f) => {
        const raw = binding.rawByFieldKey[f.key] ?? '';
        const isChart =
          isChartSeriesField(f.key, f.label, f.valueType) &&
          (isChartLabelFieldOnly(f.key, f.label) ||
            isExplicitChartMetricField(f.key, f.label) ||
            f.cellRef.includes(',') ||
            (f.cellRef.includes(':') && !isThreeCellRange(f.cellRef)));
        if (isChart) {
          parsedValues[f.key] = raw || null;
          return;
        }
        const isTopIssue = isTopIssueField(f.key, f.label);
        if (isTopIssue) {
          parsedValues[f.key] = raw || null;
          return;
        }
        if (isPlusMinusField(f.key, f.label, f.cellRef) || isFailureListField(f.key, f.label, f.cellRef)) {
          parsedValues[f.key] = raw || null;
          return;
        }
        const fieldGridShape = getRefGridShape(f.cellRef);
        const isMatrixStr =
          typeof raw === 'string' &&
          ((raw.includes('|') && /\r?\n/.test(raw)) ||
            (raw.includes('|') && fieldGridShape.cols >= 2) ||
            (/\r?\n/.test(raw) && fieldGridShape.rows >= 2 && !isThreeCellRange(f.cellRef)));
        const isNpiTableField =
          isNpiStage(model.stage) &&
          (isNpiYieldField(f.key, f.label, f.cellRef) || isMatrixStr);
        if (isNpiTableField) {
          parsedValues[f.key] = raw || null;
          return;
        }
        const triplet =
          f.valueType === 'yield_group' ||
          ((f.valueType === 'percent' || f.valueType === 'range' || f.valueType === 'text') &&
            isThreeCellRange(f.cellRef))
            ? parseYieldTriplet(raw, f.cellRef, f.valueType === 'yield_group')
            : null;
        if (triplet) {
          parsedValues[f.key] = triplet;
        } else if (f.valueType === 'percent') {
          parsedValues[f.key] = parseSheetPercent(raw);
        } else if (f.valueType === 'number') {
          parsedValues[f.key] = parseSheetInteger(raw);
        } else {
          parsedValues[f.key] = raw || null;
        }
      });

      Object.entries(binding.rawByCell).forEach(([cell, val]) => {
        allRawCells[`${src.sheetName}!${cell}`] = val;
      });

      if (src.sourceType === 'fatp_yield') {
        const primaryKey = resolvePrimaryDailyYieldKey(src.fields);
        const primaryVal = primaryKey ? parsedValues[primaryKey] : undefined;
        if (typeof primaryVal === 'number') {
          dailyYield = primaryVal;
        } else if (isYieldTripletObject(primaryVal)) {
          if (primaryVal.total !== null) dailyYield = primaryVal.total;
          if (cosmeticYield === null && primaryVal.cosmetic !== null) cosmeticYield = primaryVal.cosmetic;
          if (functionYield === null && primaryVal.function !== null) functionYield = primaryVal.function;
        }
        if (typeof parsedValues.cosmeticYield === 'number') cosmeticYield = parsedValues.cosmeticYield;
        if (typeof parsedValues.functionYield === 'number') functionYield = parsedValues.functionYield;
        const fatpCumVal =
          parsedValues.fatpYieldCum ??
          parsedValues.fatpCum ??
          parsedValues.cumYield ??
          Object.entries(parsedValues).find(
            ([k, v]) =>
              v !== null &&
              v !== undefined &&
              v !== '' &&
              ['fatpyieldcum', 'fatpcum', 'cumyield', 'yieldcum'].includes(k.toLowerCase())
          )?.[1];
        const parsedCum = parseFlexiblePercentNumber(fatpCumVal);
        if (parsedCum !== null) yieldCUM = parsedCum;
        if (typeof parsedValues.inputQty === 'number') inputQty = parsedValues.inputQty;
        if (typeof parsedValues.passQty === 'number') plusUnits = parsedValues.passQty;
        if (typeof parsedValues.failQty === 'number') minusUnits = parsedValues.failQty;
        if (typeof parsedValues.topIssue === 'string' && parsedValues.topIssue) {
          topIssueText = parsedValues.topIssue;
        } else {
          const matchedTopIssueField = src.fields.find((f) => isTopIssueField(f.key, f.label));
          if (
            matchedTopIssueField &&
            typeof parsedValues[matchedTopIssueField.key] === 'string' &&
            parsedValues[matchedTopIssueField.key]
          ) {
            topIssueText = String(parsedValues[matchedTopIssueField.key]);
          }
        }
      }

      if (src.sourceType === 'fatp_wip') {
        if (typeof parsedValues.wipTotal === 'number') wipUnits = parsedValues.wipTotal;
      }

      sourceResults.push({
        sourceId: src.id,
        sourceType: src.sourceType,
        label: src.label,
        sheetName: src.sheetName,
        spreadsheetId: sid,
        status: 'Synced',
        values: parsedValues,
        rawCells: binding.rawByCell,
      });
    });

    const fatpTargetRaw = sourceResults
      .find((s) => s.sourceType === 'fatp_yield')
      ?.values?.fatpYieldTarget;
    const resolvedTargetYield =
      (typeof model.targetYield === 'number' && Number.isFinite(model.targetYield)
        ? model.targetYield
        : null) ??
      parseFlexiblePercentNumber(fatpTargetRaw) ??
      98.0;

    let status: LiveModelYieldData['status'] = 'Locked';
    if (anySourceSynced) {
      status = 'Optimal';
      if (dailyYield === null) status = 'Warning';
      else if (dailyYield < resolvedTargetYield - 1.0) status = 'Alert';
      else if (dailyYield < resolvedTargetYield) status = 'Warning';
    }

    return {
      ...syncLegacyMirrorFields(model),
      targetYield: resolvedTargetYield,
      dailyYield,
      cosmeticYield,
      functionYield,
      yieldCUM,
      inputQty,
      plusUnits,
      minusUnits,
      wipUnits,
      topIssueText,
      weeklyTrend: trendByModel.get(model.model) || null,
      weeklyTrendError: trendErrorByModel.get(model.model) || null,
      failureData: (() => {
        const fg = failureGridsByModel.get(model.model);
        const stInputs = stationInputsByModel.get(model.model);
        const stMetrics = stationMetricsByModel.get(model.model);
        return fg
          ? buildModelFailureDataset(
              model.model,
              fg.system || null,
              fg.plusMinus || null,
              stInputs,
              stMetrics
            )
          : null;
      })(),
      sourceResults,
      rawCells: allRawCells,
      status,
      syncSource: anySourceSynced ? 'oauth' : 'none',
      errorMessage: anySourceSynced ? undefined : modelError || 'No linked spreadsheet synced yet',
    };
  });

  return {
    liveModels,
    workbookMetaById,
    syncLatencyMs: Math.round(performance.now() - startTime),
    anySuccess,
    unauthorizedError,
    accessDeniedError,
    otherError,
  };
}

// Keep legacy function exported cleanly for compatibility if called directly
export interface WorkbookSyncResult {
  spreadsheetId: string;
  spreadsheetTitle: string;
  availableTabs: string[];
  cellValues: Record<string, string>;
  syncLatencyMs: number;
}

export async function syncModelsFromWorkbook(
  spreadsheetId: string,
  models: ModelSheetMapping[],
  accessToken: string,
  forceRefreshMetadata = false
): Promise<WorkbookSyncResult> {
  const startTime = performance.now();
  const metadata = await fetchSpreadsheetMetadata(spreadsheetId, accessToken, forceRefreshMetadata);

  const uniqueRanges = new Map<string, string>();
  const keyToRange: Array<{ key: string; a1Range: string }> = [];

  for (const m of models) {
    const resolvedTab = resolveTabName(m.sheetName, metadata.sheetTitles);
    const cells = [
      m.dailyYieldCell,
      m.cosmeticCell,
      m.functionCell,
      m.cumYieldCell,
      m.inputCell,
      m.plusCell,
      m.minusCell,
      m.wipCell,
    ].filter((c): c is string => Boolean(c && c.trim()));

    for (const cellRef of cells) {
      const cleanCell = cellRef.trim().toUpperCase();
      const a1Range = formatA1Range(resolvedTab, cleanCell);
      uniqueRanges.set(a1Range, a1Range);
      keyToRange.push({ key: `${m.model}:${cleanCell}`, a1Range });
    }
  }

  const distinctRanges = Array.from(uniqueRanges.keys());
  if (distinctRanges.length === 0) {
    return {
      spreadsheetId,
      spreadsheetTitle: metadata.title,
      availableTabs: metadata.sheetTitles,
      cellValues: {},
      syncLatencyMs: Math.round(performance.now() - startTime),
    };
  }

  const params = new URLSearchParams();
  distinctRanges.forEach((r) => params.append('ranges', r));
  params.set('valueRenderOption', 'FORMATTED_VALUE');

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values:batchGet?${params.toString()}`;

  const res = await fetch(batchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    metadataCache.delete(spreadsheetId);
    throw new SheetsApiError('Google session expired. Please authorize Google Sheets again.', 401, 'UNAUTHORIZED');
  }
  if (res.status === 403) {
    metadataCache.delete(spreadsheetId);
    throw new SheetsApiError('Access Denied (403): Your Google account does not have permission to read this spreadsheet.', 403, 'FORBIDDEN');
  }
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new SheetsApiError(errBody?.error?.message || `Failed to read cell ranges (${res.status})`, res.status, 'BAD_REQUEST');
  }

  const batchData = await res.json();
  const valueRanges: any[] = batchData.valueRanges || [];
  const rangeValues = new Map<string, string>();
  distinctRanges.forEach((a1Range, idx) => {
    rangeValues.set(a1Range, serializeRangeValues(valueRanges[idx]?.values));
  });

  const cellValues: Record<string, string> = {};
  keyToRange.forEach(({ key, a1Range }) => {
    cellValues[key] = rangeValues.get(a1Range) ?? '';
  });

  return {
    spreadsheetId,
    spreadsheetTitle: metadata.title,
    availableTabs: metadata.sheetTitles,
    cellValues,
    syncLatencyMs: Math.round(performance.now() - startTime),
  };
}
