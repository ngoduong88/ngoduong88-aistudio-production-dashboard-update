import type { ProductionKPIs, ProductionRecord } from '../types';
import type { LiveModelYieldData, TopIssueStationItem } from '../services/googleSheetsService';
import { parseTopIssueItems } from '../services/googleSheetsService';
import type { WebhookSummaryEntry } from '../services/webhookSummaryService';
import {
  buildDetailedTopIssues,
  getDisplayedFailureRows,
  getFailureRowFailMode,
  resolveDefaultFailureDate,
  type DisplayedFailureRow,
  type YieldBasisMode,
} from './failureAdjustment';

export interface CopilotRcCategoryStat {
  category: string;
  total: number;
  pct: number;
  day: number;
  night: number;
  otherShift: number;
}

export interface CopilotTopFailMode {
  rank: number;
  station: string;
  failMode: string;
  failCount: number;
  inputQty: number | null;
  failRatePct: number | null;
  day: number;
  night: number;
  lines: string[];
  faCount: number;
  faRatePct: number;
  rcCategories: Array<{ category: string; count: number }>;
  topRootCauses: Array<{ rc: string; category?: string; count: number }>;
}

export interface CopilotTopStation {
  rank: number;
  station: string;
  failCount: number;
  inputQty: number | null;
  failRatePct: number | null;
  day: number;
  night: number;
  lines: string[];
  faCount: number;
  faRatePct: number;
  topFailModes: Array<{
    failMode: string;
    failCount: number;
    failRatePct: number | null;
    day: number;
    night: number;
    rcCategories: Array<{ category: string; count: number }>;
    topRootCauses: Array<{ rc: string; category?: string; count: number }>;
  }>;
}

export interface CopilotFailureBasisSummary {
  basis: YieldBasisMode;
  date: string;
  totalRowsInView: number;
  countedFailCount: number;
  excludedMinusCount: number;
  plusCount: number;
  dayCount: number;
  nightCount: number;
  otherShiftCount: number;
  overallFaCount: number;
  overallFaRatePct: number;
  unclassifiedCount: number;
  rcCategoryBreakdown: CopilotRcCategoryStat[];
  topStations: CopilotTopStation[];
  topFailModes: CopilotTopFailMode[];
}

export interface CopilotDateTrendEntry {
  date: string;
  intCount: number;
  extCount: number;
  intProcessIssues: number;
  extProcessIssues: number;
  intFaRatePct: number;
}

export interface CopilotModelContext {
  model: string;
  project: string;
  phase: string;
  status: LiveModelYieldData['status'];
  locked: boolean;
  lockReason?: string;
  syncSource?: string;
  lastSyncedIso?: string;
  yields?: {
    fatpDaily: number | null;
    fatpCosmetic: number | null;
    fatpFunction: number | null;
    fatpCum: number | null;
    fatpTarget: number | null;
    inputQty: number | null;
    plusUnits: number | null;
    minusUnits: number | null;
    wipUnits: number | null;
    cgDaily: number | null;
    bgDaily: number | null;
  };
  topIssueSummaryFromSheet?: TopIssueStationItem[];
  hasFailureRows: boolean;
  availableFailureDates?: string[];
  resolvedLatestDate?: string;
  sheetIsAlreadyExt?: boolean | null;
  failureSummaryByBasis?: {
    INT: CopilotFailureBasisSummary;
    EXT: CopilotFailureBasisSummary;
  };
  recentDateBreakdown?: CopilotDateTrendEntry[];
}

export interface CopilotChatSummary {
  type: 'line_down' | 'mil' | 'fa_result';
  sourceName: string;
  title: string;
  subtitle: string;
  status: WebhookSummaryEntry['status'];
  receivedAt: string;
  pendingCount: number | null;
  resumedCount: number | null;
  ongoingIssueCount: number | null;
  lines: string[];
}

export interface CopilotLiveContext {
  generatedAtIso: string;
  localToday: string;
  userEmail: string | null;
  counts: {
    totalConfiguredModels: number;
    unlockedModels: number;
    lockedModels: number;
    modelsWithFailureRows: number;
    totalFailureRowsIndexed: number;
    chatSummariesCount: number;
  };
  models: CopilotModelContext[];
  chatSummaries: CopilotChatSummary[];
  calendar2027: {
    title: string;
    totalDays: number;
    workDays: number;
    offDays: number;
    keyDates: string[];
  };
  legacyLineStats?: {
    kpis: ProductionKPIs;
    recordsCount: number;
    lines: Array<{
      lineId: string;
      station: string;
      shift: string;
      yieldRatePct: number;
      defects: number;
      downtimeMin: number;
      downtimeReason?: string;
      topDefect?: string;
    }>;
  };
}

function getLocalTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function classifyShift(shiftRaw: string | undefined): 'day' | 'night' | 'other' {
  const s = (shiftRaw || '').trim();
  if (/^d(ay)?$/i.test(s)) return 'day';
  if (/^n(ight)?$/i.test(s)) return 'night';
  return 'other';
}

function parseOptionalNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[%,\s]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function extractProcessLineYield(model: LiveModelYieldData, line: 'cg' | 'bg'): number | null {
  const src = model.sourceResults?.find((s) => {
    const t = (s.sourceType || '').toLowerCase();
    const lbl = (s.label || '').toLowerCase();
    return t.includes(line) || lbl.includes(line);
  });
  if (!src) return null;
  for (const key of ['dailyYield', 'totalYield', 'fpy', 'yield']) {
    const v = src.values?.[key];
    if (v && typeof v === 'object' && 'total' in v) {
      return parseOptionalNumber((v as { total?: unknown }).total);
    }
    const n = parseOptionalNumber(v);
    if (n !== null) return n;
  }
  return null;
}

function isProcessIssueCategory(rawCategory: string | undefined): boolean {
  const norm = (rawCategory || '').trim().toLowerCase();
  return norm.includes('process');
}

function summarizeBasisForModel(
  model: LiveModelYieldData,
  basis: YieldBasisMode,
  selectedDate: string
): CopilotFailureBasisSummary {
  const filterKey = basis === 'INT' ? 'int' : 'ext';
  const allRows: DisplayedFailureRow[] = getDisplayedFailureRows(
    [model],
    model.model,
    basis,
    selectedDate,
    filterKey,
    ''
  );
  const countedRows = allRows.filter((r) => !r.isExcludedInMode);
  const excludedMinusCount = allRows.filter((r) => r.isExcludedInMode && r.displayKind === 'minus').length;
  const plusCount = countedRows.filter((r) => r.displayKind === 'plus').length;

  let dayCount = 0;
  let nightCount = 0;
  let otherShiftCount = 0;
  let overallFaCount = 0;
  let unclassifiedCount = 0;

  const rcCatAgg = new Map<
    string,
    { category: string; total: number; day: number; night: number; otherShift: number }
  >();

  // Aggregate flat fail modes across all stations for exact "Top N issues" answers
  const flatModeMap = new Map<
    string,
    {
      station: string;
      failMode: string;
      failCount: number;
      day: number;
      night: number;
      lines: Set<string>;
      faCount: number;
      rcCatMap: Map<string, { label: string; count: number }>;
      rcMap: Map<string, { rc: string; category?: string; count: number }>;
    }
  >();

  for (const row of countedRows) {
    const shiftKind = classifyShift(row.shift);
    if (shiftKind === 'day') dayCount++;
    else if (shiftKind === 'night') nightCount++;
    else otherShiftCount++;

    const rcClean = (row.rc || '').trim();
    const rcCatClean = (row.rcCategory || '').trim();
    if (rcClean || rcCatClean) {
      overallFaCount++;
    } else {
      unclassifiedCount++;
    }

    const catLabel = rcCatClean || 'Unclassified / Pending FA';
    const catKey = catLabel.toLowerCase().replace(/\s+/g, ' ');
    let catEntry = rcCatAgg.get(catKey);
    if (!catEntry) {
      catEntry = { category: catLabel, total: 0, day: 0, night: 0, otherShift: 0 };
      rcCatAgg.set(catKey, catEntry);
    }
    catEntry.total++;
    if (shiftKind === 'day') catEntry.day++;
    else if (shiftKind === 'night') catEntry.night++;
    else catEntry.otherShift++;

    const stLabel = (row.station || 'Unknown Station').trim();
    const fmLabel = getFailureRowFailMode(row);
    const flatKey = `${stLabel.toLowerCase()}||${fmLabel.toLowerCase()}`;
    let fm = flatModeMap.get(flatKey);
    if (!fm) {
      fm = {
        station: stLabel,
        failMode: fmLabel,
        failCount: 0,
        day: 0,
        night: 0,
        lines: new Set<string>(),
        faCount: 0,
        rcCatMap: new Map(),
        rcMap: new Map(),
      };
      flatModeMap.set(flatKey, fm);
    }
    fm.failCount++;
    if (shiftKind === 'day') fm.day++;
    else if (shiftKind === 'night') fm.night++;
    if (row.line && row.line.trim()) fm.lines.add(row.line.trim());
    if (rcClean || rcCatClean) fm.faCount++;
    if (rcCatClean) {
      const ck = rcCatClean.toLowerCase().replace(/\s+/g, ' ');
      const ex = fm.rcCatMap.get(ck);
      if (ex) ex.count++;
      else fm.rcCatMap.set(ck, { label: rcCatClean, count: 1 });
    }
    if (rcClean) {
      const rk = `${rcClean.toLowerCase().replace(/\s+/g, ' ')}||${rcCatClean.toLowerCase()}`;
      const ex = fm.rcMap.get(rk);
      if (ex) ex.count++;
      else fm.rcMap.set(rk, { rc: rcClean, ...(rcCatClean ? { category: rcCatClean } : {}), count: 1 });
    }
  }

  const detailedStations = buildDetailedTopIssues(countedRows, [model]);
  const stationInputLookup = new Map<string, number | null>();
  detailedStations.forEach((st) => {
    stationInputLookup.set(st.station.trim().toLowerCase(), st.inputQty);
  });

  const topStations: CopilotTopStation[] = detailedStations.slice(0, 12).map((st, idx) => ({
    rank: idx + 1,
    station: st.station,
    failCount: st.failCount,
    inputQty: st.inputQty,
    failRatePct: st.failRatePct,
    day: st.dayCount,
    night: st.nightCount,
    lines: st.lineLabels.slice(0, 6),
    faCount: st.faCount,
    faRatePct: st.faRatePct,
    topFailModes: st.failModes.slice(0, 5).map((fm) => ({
      failMode: fm.label,
      failCount: fm.failCount,
      failRatePct: fm.failRatePct,
      day: fm.dayCount,
      night: fm.nightCount,
      rcCategories: fm.rcCategoryBreakdown.slice(0, 5).map((c) => ({
        category: c.label,
        count: c.count,
      })),
      topRootCauses: fm.rcBreakdown.slice(0, 3).map((r) => ({
        rc: r.label,
        ...(r.rcCategory ? { category: r.rcCategory } : {}),
        count: r.count,
      })),
    })),
  }));

  const topFailModes: CopilotTopFailMode[] = Array.from(flatModeMap.values())
    .sort((a, b) =>
      b.failCount !== a.failCount
        ? b.failCount - a.failCount
        : a.failMode.localeCompare(b.failMode)
    )
    .slice(0, 15)
    .map((fm, idx) => {
      const inputQty = stationInputLookup.get(fm.station.toLowerCase()) ?? null;
      return {
        rank: idx + 1,
        station: fm.station,
        failMode: fm.failMode,
        failCount: fm.failCount,
        inputQty,
        failRatePct:
          inputQty && inputQty > 0
            ? Number(((fm.failCount / inputQty) * 100).toFixed(2))
            : null,
        day: fm.day,
        night: fm.night,
        lines: Array.from(fm.lines).slice(0, 5),
        faCount: fm.faCount,
        faRatePct: fm.failCount > 0 ? Number(((fm.faCount / fm.failCount) * 100).toFixed(1)) : 0,
        rcCategories: Array.from(fm.rcCatMap.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
          .map((c) => ({ category: c.label, count: c.count })),
        topRootCauses: Array.from(fm.rcMap.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 3)
          .map((r) => ({
            rc: r.rc,
            ...(r.category ? { category: r.category } : {}),
            count: r.count,
          })),
      };
    });

  const rcCategoryBreakdown: CopilotRcCategoryStat[] = Array.from(rcCatAgg.values())
    .map((c) => ({
      category: c.category,
      total: c.total,
      pct:
        countedRows.length > 0
          ? Number(((c.total / countedRows.length) * 100).toFixed(1))
          : 0,
      day: c.day,
      night: c.night,
      otherShift: c.otherShift,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    basis,
    date: selectedDate,
    totalRowsInView: allRows.length,
    countedFailCount: countedRows.length,
    excludedMinusCount,
    plusCount,
    dayCount,
    nightCount,
    otherShiftCount,
    overallFaCount,
    overallFaRatePct:
      countedRows.length > 0
        ? Number(((overallFaCount / countedRows.length) * 100).toFixed(1))
        : 0,
    unclassifiedCount,
    rcCategoryBreakdown,
    topStations,
    topFailModes,
  };
}

export function buildCopilotLiveContext(params: {
  liveModels: LiveModelYieldData[];
  webhookSummaries: WebhookSummaryEntry[];
  userEmail?: string | null;
  records?: ProductionRecord[];
  kpis?: ProductionKPIs;
}): CopilotLiveContext {
  const { liveModels, webhookSummaries, userEmail = null, records, kpis } = params;

  let unlockedModels = 0;
  let lockedModels = 0;
  let modelsWithFailureRows = 0;
  let totalFailureRowsIndexed = 0;

  const models: CopilotModelContext[] = liveModels.map((m) => {
    const isLocked = m.status === 'Locked';
    if (isLocked) {
      lockedModels++;
      return {
        model: m.model,
        project: m.project,
        phase: m.stage,
        status: m.status,
        locked: true,
        lockReason: m.errorMessage || 'Account does not have ACL access to this model snapshot.',
        hasFailureRows: false,
      };
    }

    unlockedModels++;

    const fd = m.failureData;
    const hasFailureRows = Boolean(
      fd && fd.hasData && (fd.systemRows.length > 0 || fd.plusMinusRows.length > 0)
    );

    const parsedTopSheet = m.topIssueText ? parseTopIssueItems(m.topIssueText).slice(0, 10) : [];

    const baseCtx: CopilotModelContext = {
      model: m.model,
      project: m.project,
      phase: m.stage,
      status: m.status,
      locked: false,
      syncSource: m.syncSource,
      lastSyncedIso: m.lastSyncedIso,
      yields: {
        fatpDaily: m.dailyYield,
        fatpCosmetic: m.cosmeticYield,
        fatpFunction: m.functionYield,
        fatpCum: m.yieldCUM,
        fatpTarget: parseOptionalNumber(m.targetYield),
        inputQty: m.inputQty,
        plusUnits: m.plusUnits,
        minusUnits: m.minusUnits,
        wipUnits: m.wipUnits,
        cgDaily: extractProcessLineYield(m, 'cg'),
        bgDaily: extractProcessLineYield(m, 'bg'),
      },
      ...(parsedTopSheet.length > 0 ? { topIssueSummaryFromSheet: parsedTopSheet } : {}),
      hasFailureRows,
    };

    if (hasFailureRows && fd) {
      modelsWithFailureRows++;
      totalFailureRowsIndexed += fd.systemRows.length + fd.plusMinusRows.length;

      const sortedDates = [...(fd.availableDates || [])].sort((a, b) => b.localeCompare(a));
      const resolvedLatestDate = resolveDefaultFailureDate([m], sortedDates);

      baseCtx.availableFailureDates = sortedDates.slice(0, 10);
      baseCtx.resolvedLatestDate = resolvedLatestDate;
      baseCtx.sheetIsAlreadyExt = fd.sheetToggleYes;
      baseCtx.failureSummaryByBasis = {
        INT: summarizeBasisForModel(m, 'INT', resolvedLatestDate),
        EXT: summarizeBasisForModel(m, 'EXT', resolvedLatestDate),
      };

      // Compact breakdown of last 5 dates for trend / "hôm qua" questions
      baseCtx.recentDateBreakdown = sortedDates.slice(0, 5).map((dateStr) => {
        const intRows = getDisplayedFailureRows([m], m.model, 'INT', dateStr, 'int', '').filter(
          (r) => !r.isExcludedInMode
        );
        const extRows = getDisplayedFailureRows([m], m.model, 'EXT', dateStr, 'ext', '').filter(
          (r) => !r.isExcludedInMode
        );
        const intFa = intRows.filter(
          (r) => (r.rc || '').trim() || (r.rcCategory || '').trim()
        ).length;
        return {
          date: dateStr,
          intCount: intRows.length,
          extCount: extRows.length,
          intProcessIssues: intRows.filter((r) => isProcessIssueCategory(r.rcCategory)).length,
          extProcessIssues: extRows.filter((r) => isProcessIssueCategory(r.rcCategory)).length,
          intFaRatePct:
            intRows.length > 0 ? Number(((intFa / intRows.length) * 100).toFixed(1)) : 0,
        };
      });
    }

    return baseCtx;
  });

  // Include latest 3 Line Down + latest 3 MIL + latest 3 FA Result summaries
  const lineDown = webhookSummaries.filter((s) => s.type === 'line_down').slice(0, 3);
  const mil = webhookSummaries.filter((s) => s.type === 'mil').slice(0, 3);
  const faResults = webhookSummaries.filter((s) => s.type === 'fa_result').slice(0, 3);
  const chatSummaries: CopilotChatSummary[] = [...lineDown, ...mil, ...faResults].map((s) => ({
    type: s.type,
    sourceName: s.sourceName,
    title: s.title,
    subtitle: s.subtitle,
    status: s.status,
    receivedAt: s.receivedAt,
    pendingCount: s.pendingCount,
    resumedCount: s.resumedCount,
    ongoingIssueCount: s.ongoingIssueCount,
    lines: (s.bodyLines || []).slice(0, s.type === 'fa_result' ? 36 : 22),
  }));

  const legacyLineStats =
    unlockedModels === 0 && records && records.length > 0 && kpis
      ? {
          kpis,
          recordsCount: records.length,
          lines: records.slice(0, 20).map((r) => ({
            lineId: r.lineId,
            station: r.station,
            shift: r.shift,
            yieldRatePct: r.yieldRate,
            defects: r.defectUnits,
            downtimeMin: r.downtimeMinutes,
            downtimeReason: r.downtimeReason,
            topDefect: r.topDefectCode,
          })),
        }
      : undefined;

  return {
    generatedAtIso: new Date().toISOString(),
    localToday: getLocalTodayIso(),
    userEmail,
    counts: {
      totalConfiguredModels: liveModels.length,
      unlockedModels,
      lockedModels,
      modelsWithFailureRows,
      totalFailureRowsIndexed,
      chatSummariesCount: webhookSummaries.length,
    },
    models,
    chatSummaries,
    calendar2027: {
      title: 'Fushan DMS Production Working Calendar 2027',
      totalDays: 365,
      workDays: 301,
      offDays: 64,
      keyDates: [
        '2027-01-01 New Year Day (Tết Dương lịch)',
        '2027-02-05 to 2027-02-10 Lunar New Year (Tết Nguyên Đán)',
        '2027-04-16 Hung Kings Anniversary (Giỗ Tổ Hùng Vương)',
        '2027-04-30 Reunification Day (Giải phóng Miền Nam)',
        '2027-05-01 International Labor Day (Quốc tế Lao động)',
        '2027-07-27 War Invalids & Martyrs Day (Working commemorative day)',
        '2027-09-02 to 2027-09-03 Vietnam National Day (Quốc khánh)',
        '2027-11-24 Vietnamese Culture Day (Ngày Văn hóa Việt Nam)',
        '2027-12-29 to 2027-12-31 Inventory Days (Kiểm kê - Working)',
      ],
    },
    ...(legacyLineStats ? { legacyLineStats } : {}),
  };
}
