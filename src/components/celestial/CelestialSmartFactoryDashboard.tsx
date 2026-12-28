import React, { useState, useMemo, useEffect } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { ProductionRecord, ProductionKPIs } from '../../types';
import {
  TrendingUp,
  AlertTriangle,
  BarChart3,
  Search,
  ShieldCheck,
  AlertOctagon,
  RefreshCw,
  Lock,
  Unlock,
  MessageSquare,
  Wrench,
  Grid,
  ListFilter,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  CheckCircle2,
  ShieldAlert,
  Sliders,
  Pause,
  Play,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { GoogleSignInButton } from '../GoogleSignInButton';
import {
  LiveModelYieldData,
  ModelNpiYieldTable,
  SOURCE_TYPE_META,
  SpreadsheetMetadata,
  TopIssueStationItem,
  YieldTriplet,
  extractModelWeeklyTrend,
  extractModelYieldBreakdown,
  extractNpiYieldTable,
  isChartSeriesField,
  isNpiStage,
  isTopIssueField,
  isYieldTripletObject,
  parseTopIssueItems,
  parseYieldTriplet,
} from '../../services/googleSheetsService';
import { WeeklyTrendComboChart } from './WeeklyTrendComboChart';
import { FailureListPanel } from './FailureListPanel';
import {
  YieldBasisMode,
  adjustNpiYieldTableDailyOnly,
  adjustTopIssueItems,
  applyAdjustedLineYieldsToWeeklyTrend,
  applyFailureAdjustmentToModel,
  computeAdjustedLineYields,
  getAdjustmentMultiplier,
} from '../../utils/failureAdjustment';

export type SyncStatus =
  | 'needs_google_auth'
  | 'needs_sheet_links'
  | 'syncing'
  | 'synced'
  | 'access_denied'
  | 'error';

interface CelestialSmartFactoryDashboardProps {
  records: ProductionRecord[];
  kpis: ProductionKPIs;
  onOpenChat: (initialPrompt?: string) => void;
  selectedDateRange: string;
  googleUser?: FirebaseUser | null;
  googleAccessToken?: string | null;
  onGoogleSignIn?: (
    forceAccountSelect?: boolean
  ) => Promise<{ user: FirebaseUser; accessToken: string } | null>;
  liveModels: LiveModelYieldData[];
  syncStatus: SyncStatus;
  syncError: string | null;
  workbookMeta: {
    p26?: SpreadsheetMetadata;
    p27?: SpreadsheetMetadata;
  };
  lastSyncedAt: string | null;
  syncLatencyMs?: number | null;
  hasLinkedSheets: boolean;
  onSyncNow: () => Promise<void>;
  isAdminUser?: boolean;
  onOpenAdminTab?: () => void;
  themeVariant?: 'celestial_dark' | 'simple_light' | 'detailed_grid';
  accentColor?: string;
}

interface DefectItem {
  id: string;
  code: string;
  count: number;
  pct: number;
  category: 'Process' | 'Equipment' | 'Component' | 'Test';
  station: string;
  primaryDRI: string;
}

const TOP_DEFECTS: DefectItem[] = [
  { id: 'def-1', code: 'Prox_precal: TEST_TIMEOUT', count: 118, pct: 31.9, category: 'Equipment', station: 'FATP-DS-COMBO', primaryDRI: 'Martin' },
  { id: 'def-2', code: 'Cable Flam Flex on BG was torn', count: 84, pct: 22.7, category: 'Process', station: 'FATP-QT-1M', primaryDRI: 'Tuyen' },
  { id: 'def-3', code: 'Foreign object (FOF) on PSA/CG', count: 56, pct: 15.1, category: 'Process', station: 'FATP-AIRLK-WT', primaryDRI: 'Martin' },
  { id: 'def-4', code: 'Connector B2B Flam Flex deformation (J25002)', count: 42, pct: 11.4, category: 'Process', station: 'FATP-QT-1M', primaryDRI: 'Tuyen' },
  { id: 'def-5', code: 'RF Cal Fail / Antenna Attenuation', count: 38, pct: 10.3, category: 'Equipment', station: 'FATP-RF-CELL', primaryDRI: 'Quang' },
  { id: 'def-6', code: 'Reboot then Retest Pass (NTF)', count: 32, pct: 8.6, category: 'Test', station: 'Multiple', primaryDRI: 'Martin' },
];

interface BonepileRecord {
  dsn: string;
  model: string;
  station: string;
  defectDesc: string;
  category: 'Process' | 'Equipment' | 'Component' | 'Test';
  dri: string;
  agingHours: number;
  status: 'Pending FA' | 'Under Repair' | 'Awaiting Parts' | 'Retest Pass' | 'Quality Locked';
  isLocked: boolean;
  lockReason?: string;
}

const BONEPILE_DATA: BonepileRecord[] = [
  { dsn: '6A210DLKY003CY', model: '4CS4', station: 'FATP-DS-COMBO', defectDesc: 'Prox_precal: TEST_TIMEOUT', category: 'Equipment', dri: 'Martin', agingHours: 14, status: 'Pending FA', isLocked: false },
  { dsn: '6A230DLKY00523', model: '4CS4', station: 'FATP-QT-1M', defectDesc: 'Cable Flam Flex on BG was torn', category: 'Process', dri: 'Tuyen', agingHours: 28, status: 'Under Repair', isLocked: false },
  { dsn: '6A260DLKY000AQ', model: '4CS4', station: 'FATP-QT-1M', defectDesc: 'Cable Flam Flex on BG was torn', category: 'Process', dri: 'Tuyen', agingHours: 52, status: 'Awaiting Parts', isLocked: false },
  { dsn: '6A240DLDV001JR', model: 'PKK4', station: 'FATP-AIRLK-WT', defectDesc: 'Foreign object between CG PSA and CG at A2 pos', category: 'Process', dri: 'Martin', agingHours: 18, status: 'Retest Pass', isLocked: false },
  { dsn: '6A300DLDV0003H', model: 'PKK4', station: 'FATP-RF-CELL', defectDesc: 'FOF on ENCL was missing (Antenna)', category: 'Process', dri: 'Quang', agingHours: 86, status: 'Quality Locked', isLocked: true, lockReason: 'FAE Accessory Lock: 05C7301052411AA69C110081D' },
  { dsn: '6A260DLKY0004R', model: '4CS4', station: 'FATP-QT-1M', defectDesc: 'Connector B2B Flam Flex on J25002 was deformed', category: 'Process', dri: 'Tuyen', agingHours: 6, status: 'Under Repair', isLocked: false },
  { dsn: '6A230DLKY00478', model: '4CS4', station: 'FATP-QT-1M', defectDesc: 'Cable Flam Flex on BG was torn', category: 'Process', dri: 'Duc', agingHours: 32, status: 'Pending FA', isLocked: false },
  { dsn: '6A210DLCG0019A', model: 'CGY4', station: 'SMT-SPI-02', defectDesc: 'Solder volume insufficient on U2301 BGA', category: 'Equipment', dri: 'Quang', agingHours: 192, status: 'Quality Locked', isLocked: true, lockReason: 'Line Stencil Inspection Lock' },
  { dsn: '7A110DLWG0004A', model: 'WGO5', station: 'EVT-PRECAL-01', defectDesc: 'EVT Pre-screening Solder Bridge U1402', category: 'Process', dri: 'Martin', agingHours: 16, status: 'Under Repair', isLocked: false },
  { dsn: '7A120DLAS0002F', model: 'ASK5', station: 'EVT-RF-01', defectDesc: 'RF Chamber Attenuation offset > 2.4dB', category: 'Equipment', dri: 'Quang', agingHours: 22, status: 'Pending FA', isLocked: false },
  { dsn: '7A130DLKS0007B', model: 'KSH5', station: 'EVT-AIRLK-01', defectDesc: 'Sensor Gasket Pressure Leak 1400Pa', category: 'Process', dri: 'Duc', agingHours: 36, status: 'Awaiting Parts', isLocked: false },
];

function formatMetricLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getModelTopIssues(m: LiveModelYieldData | null | undefined): TopIssueStationItem[] {
  if (!m) return [];
  const sortForStage = (items: TopIssueStationItem[]): TopIssueStationItem[] => {
    if (!isNpiStage(m.stage)) return items;
    return [...items].sort((a, b) => {
      if (b.failRate !== a.failRate) return b.failRate - a.failRate;
      return (b.defectQty ?? 0) - (a.defectQty ?? 0);
    });
  };
  const direct = parseTopIssueItems(m.topIssueText);
  if (direct.length > 0) return sortForStage(direct);
  for (const src of m.sourceResults || []) {
    const rawDirect = src.values?.topIssue;
    if (typeof rawDirect === 'string') {
      const parsed = parseTopIssueItems(rawDirect);
      if (parsed.length > 0) return sortForStage(parsed);
    }
    const cfgSrc =
      m.sources?.find((s) => s.id === src.sourceId) ||
      m.sources?.find((s) => s.sourceType === src.sourceType);
    for (const [k, v] of Object.entries(src.values || {})) {
      if (typeof v !== 'string' || !v.trim()) continue;
      const matchedField = cfgSrc?.fields?.find((f) => f.key === k);
      if (isTopIssueField(k, matchedField?.label)) {
        const parsed = parseTopIssueItems(v);
        if (parsed.length > 0) return sortForStage(parsed);
      }
    }
    for (const f of cfgSrc?.fields || []) {
      if (!isTopIssueField(f.key, f.label)) continue;
      const cleanCell = f.cellRef.trim().toUpperCase().replace(/\$/g, '');
      const rawFallback =
        src.rawCells?.[cleanCell] ??
        src.rawCells?.[f.key] ??
        (cleanCell && cfgSrc ? m.rawCells?.[`${cfgSrc.sheetName}!${cleanCell}`] : undefined);
      if (typeof rawFallback === 'string' && rawFallback.trim()) {
        const parsed = parseTopIssueItems(rawFallback);
        if (parsed.length > 0) return sortForStage(parsed);
      }
    }
  }
  return [];
}

function getAdjustedModelTopIssues(
  m: LiveModelYieldData | null | undefined,
  yieldBasisMode: YieldBasisMode
): TopIssueStationItem[] {
  const base = getModelTopIssues(m);
  if (!m || !m.failureData) return base;
  return adjustTopIssueItems(base, m.failureData, yieldBasisMode);
}

function getAdjustedNpiYieldTable(
  m: LiveModelYieldData | null | undefined,
  yieldBasisMode: YieldBasisMode
): ModelNpiYieldTable | null {
  const base = extractNpiYieldTable(m);
  if (!base || !m?.failureData) return base;
  return adjustNpiYieldTableDailyOnly(base, m.failureData, yieldBasisMode, m.inputQty);
}

function isModelDailyYieldAdjusted(
  m: LiveModelYieldData | null | undefined,
  yieldBasisMode: YieldBasisMode
): boolean {
  const fd = m?.failureData;
  if (!fd) return false;
  return getAdjustmentMultiplier(fd.sheetToggleYes, yieldBasisMode) !== 0 && fd.totalNetDelta !== 0;
}

function formatTopIssueRate(item: TopIssueStationItem): string {
  const rateStr = `${item.failRate.toFixed(2)}%`;
  if (
    typeof item.defectQty === 'number' &&
    Number.isFinite(item.defectQty) &&
    typeof item.inputQty === 'number' &&
    Number.isFinite(item.inputQty)
  ) {
    return `${rateStr} [${item.defectQty.toLocaleString()}F/${item.inputQty.toLocaleString()}]`;
  }
  return rateStr;
}

function cleanCumLabelText(text: string): string {
  return text
    .replace(/\b(FATP|CG|BG)\s+Yield\s+CUM\b/gi, (_, prefix) => `${prefix.toUpperCase()} CUM`)
    .replace(/\bYield\s+CUM\b/gi, 'FATP CUM');
}

function resolveFieldDisplayLabel(
  m: LiveModelYieldData,
  sourceId: string,
  sourceType: string,
  key: string
): string {
  const matchedSource =
    m.sources?.find((s) => s.id === sourceId) ||
    m.sources?.find((s) => s.sourceType === sourceType);
  const matchedField = matchedSource?.fields?.find((f) => f.key === key);
  if (matchedField?.label?.trim()) return cleanCumLabelText(matchedField.label.trim());
  return cleanCumLabelText(formatMetricLabel(key));
}

interface NamedYieldTriplet {
  key: string;
  label: string;
  triplet: YieldTriplet;
}

function getModelYieldTriplets(m: LiveModelYieldData | null | undefined): NamedYieldTriplet[] {
  if (!m) return [];
  const list: NamedYieldTriplet[] = [];
  const seen = new Set<string>();
  for (const srcRes of m.sourceResults || []) {
    for (const [k, v] of Object.entries(srcRes.values || {})) {
      if (k === 'topIssue' || seen.has(k)) continue;
      const label = resolveFieldDisplayLabel(m, srcRes.sourceId, srcRes.sourceType, k);
      if (isChartSeriesField(k, label)) continue;
      const triplet = isYieldTripletObject(v) ? v : parseYieldTriplet(v);
      if (triplet) {
        seen.add(k);
        list.push({
          key: k,
          label,
          triplet,
        });
      }
    }
  }
  return list;
}

function shortenNpiRowLabel(label: string, micro = false): string {
  const clean = label.trim();
  if (/^cosmetic\s+yield$/i.test(clean)) return micro ? 'Cos' : 'Cosmetic';
  if (/^functional\s+yield$/i.test(clean)) return micro ? 'Func' : 'Functional';
  if (/^all\s+cum\s+x(?:o)?qc\s+yield$/i.test(clean)) return micro ? 'xQC' : 'xQC Yield';
  if (/^total\s+yield$/i.test(clean)) return micro ? 'Total' : 'Total Yield';
  return clean;
}

interface NpiYieldTableViewProps {
  table: ModelNpiYieldTable;
  targetYield: number;
  compact?: boolean;
  micro?: boolean;
}

const NpiYieldTableView: React.FC<NpiYieldTableViewProps> = ({
  table,
  targetYield,
  compact = false,
  micro = false,
}) => {
  const showCum = table.hasCum || (!table.hasMp && !table.hasDaily);
  const showMp = table.hasMp;
  const showDaily = table.hasDaily;
  const twoCol = table.hasFpyAndTcr;
  const isTight = compact || micro;

  const formatCellColor = (
    cell: { raw: string; value: number | null } | null,
    isTotal: boolean,
    colGroup: 'cum' | 'mp' | 'daily'
  ) => {
    if (!cell || cell.value === null || cell.raw === '-') {
      return isTotal ? 'text-slate-300 font-bold' : 'text-slate-500';
    }
    if (isTotal && colGroup === 'daily') {
      return cell.value >= targetYield ? 'text-emerald-300 font-black' : 'text-amber-300 font-black';
    }
    if (isTotal) return 'text-amber-200 font-black';
    if (cell.value === 0) return 'text-rose-400 font-semibold';
    return 'text-slate-100 font-semibold';
  };

  const numCols = (showCum ? (twoCol ? 2 : 1) : 0) + (showMp ? (twoCol ? 2 : 1) : 0) + (showDaily ? (twoCol ? 2 : 1) : 0);
  const labelPct =
    numCols >= 6
      ? micro ? 14 : 20
      : numCols >= 4
      ? micro ? 17 : 25
      : numCols === 3
      ? micro ? 23 : 29
      : numCols === 2
      ? 32
      : 45;
  const numColPct = numCols > 0 ? (100 - labelPct) / numCols : 100;

  // Fluid font sizing relative to the table container width; font-sans tabular-nums fits ~25% larger than monospace with zero scrollbar
  const bodySizeClass =
    numCols >= 6
      ? micro
        ? 'text-[clamp(5.4px,3.25cqi,12px)]'
        : 'text-[clamp(6px,2.9cqi,13px)]'
      : numCols >= 4
      ? micro
        ? 'text-[clamp(6.8px,4.55cqi,13.5px)]'
        : 'text-[clamp(7.2px,3.85cqi,14px)]'
      : micro
      ? 'text-[clamp(7.5px,4.9cqi,13.5px)]'
      : 'text-[clamp(8px,4.1cqi,14.5px)]';

  const totalSizeClass =
    numCols >= 6
      ? micro
        ? 'text-[clamp(5.6px,3.4cqi,13px)]'
        : 'text-[clamp(6.3px,3.05cqi,14px)]'
      : numCols >= 4
      ? micro
        ? 'text-[clamp(7.2px,4.75cqi,14.5px)]'
        : 'text-[clamp(7.6px,4.05cqi,15px)]'
      : micro
      ? 'text-[clamp(7.8px,5.1cqi,14.5px)]'
      : 'text-[clamp(8.4px,4.3cqi,15.5px)]';

  const headerSizeClass =
    numCols >= 6
      ? 'text-[clamp(5.2px,3.0cqi,12px)]'
      : micro
      ? 'text-[clamp(6.5px,4.2cqi,11.5px)]'
      : 'text-[clamp(7px,3.45cqi,12.5px)]';

  const subHeaderSizeClass =
    numCols >= 6
      ? 'text-[clamp(4.8px,2.75cqi,11px)]'
      : micro
      ? 'text-[clamp(6px,3.85cqi,10.5px)]'
      : 'text-[clamp(6.5px,3.1cqi,11.5px)]';

  const padTh = 'px-[0.14em] py-[0.36em]';
  const padTd = 'px-[0.14em] py-[0.44em]';
  const padTdTotal = 'px-[0.14em] py-[0.58em]';
  const padLabelTh = 'px-[0.22em] py-[0.36em]';
  const padLabelTd = 'px-[0.22em] py-[0.44em]';
  const padLabelTdTotal = 'px-[0.22em] py-[0.58em]';

  return (
    <div className="space-y-1.5 w-full min-w-0">
      <div className="@container overflow-hidden rounded-xl border border-slate-700/60 bg-[#0d1018] w-full">
        <table className={`w-full table-fixed border-collapse font-sans tabular-nums leading-tight ${bodySizeClass}`}>
          <colgroup>
            <col style={{ width: `${labelPct}%` }} />
            {Array.from({ length: numCols }).map((_, i) => (
              <col key={i} style={{ width: `${numColPct}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-slate-700/60 text-slate-200">
              <th
                rowSpan={twoCol ? 2 : 1}
                className={`text-center font-sans font-bold text-slate-300 bg-[#1a1f2e] border-r border-slate-700/60 whitespace-nowrap overflow-hidden ${padLabelTh} ${headerSizeClass}`}
              >
                Yield
              </th>
              {showCum && (
                <th
                  colSpan={twoCol ? 2 : 1}
                  className={`text-center font-sans font-bold text-amber-300 bg-amber-950/60 border-b border-slate-700/60 whitespace-nowrap overflow-hidden ${
                    showMp || showDaily ? 'border-r border-slate-700/60' : ''
                  } ${padTh} ${headerSizeClass}`}
                >
                  {micro ? 'CUM' : 'CUM Yield'}
                </th>
              )}
              {showMp && (
                <th
                  colSpan={twoCol ? 2 : 1}
                  className={`text-center font-sans font-bold text-purple-300 bg-purple-950/60 border-b border-slate-700/60 whitespace-nowrap overflow-hidden ${
                    showDaily ? 'border-r border-slate-700/60' : ''
                  } ${padTh} ${headerSizeClass}`}
                >
                  {micro ? 'MP' : 'MP Yield'}
                </th>
              )}
              {showDaily && (
                <th
                  colSpan={twoCol ? 2 : 1}
                  className={`text-center font-sans font-bold text-sky-300 bg-sky-950/60 border-b border-slate-700/60 whitespace-nowrap overflow-hidden ${padTh} ${headerSizeClass}`}
                >
                  {micro ? 'Daily' : 'Daily Yield'}
                </th>
              )}
            </tr>
            {twoCol && (
              <tr className={`border-b border-slate-700/60 font-sans font-semibold text-slate-300 ${subHeaderSizeClass}`}>
                {showCum && (
                  <>
                    <th className={`text-center bg-amber-950/30 border-r border-slate-800/60 whitespace-nowrap overflow-hidden ${padTh}`}>
                      {isTight ? 'ERS' : 'FPY (ERS)'}
                    </th>
                    <th className={`text-center bg-amber-950/30 whitespace-nowrap overflow-hidden ${showMp || showDaily ? 'border-r border-slate-700/60' : ''} ${padTh}`}>
                      TCR
                    </th>
                  </>
                )}
                {showMp && (
                  <>
                    <th className={`text-center bg-purple-950/30 border-r border-slate-800/60 whitespace-nowrap overflow-hidden ${padTh}`}>
                      {isTight ? 'ERS' : 'FPY (ERS)'}
                    </th>
                    <th className={`text-center bg-purple-950/30 whitespace-nowrap overflow-hidden ${showDaily ? 'border-r border-slate-700/60' : ''} ${padTh}`}>
                      TCR
                    </th>
                  </>
                )}
                {showDaily && (
                  <>
                    <th className={`text-center bg-sky-950/30 border-r border-slate-800/60 whitespace-nowrap overflow-hidden ${padTh}`}>
                      {isTight ? 'ERS' : 'FPY (ERS)'}
                    </th>
                    <th className={`text-center bg-sky-950/30 whitespace-nowrap overflow-hidden ${padTh}`}>
                      TCR
                    </th>
                  </>
                )}
              </tr>
            )}
          </thead>
          <tbody>
            {table.rows.map((row, idx) => {
              const displayLabel = isTight ? shortenNpiRowLabel(row.label, micro) : row.label;
              const cellPad = row.isTotal ? padTdTotal : padTd;
              const labelPad = row.isTotal ? padLabelTdTotal : padLabelTd;
              const isLast = idx === table.rows.length - 1;
              const rowBorderClass = row.isTotal
                ? 'border-t border-amber-500/50 bg-gradient-to-r from-amber-500/15 via-slate-900/20 to-sky-500/15 font-black'
                : `${isLast ? '' : 'border-b border-slate-800/50'} hover:bg-slate-800/40`;
              return (
                <tr
                  key={`${row.label}-${idx}`}
                  className={row.isTotal ? `${rowBorderClass} ${totalSizeClass}` : rowBorderClass}
                >
                  <td
                    className={`text-center font-sans border-r border-slate-800/60 truncate ${labelPad} ${
                      row.isTotal
                        ? 'text-white font-black tracking-tight'
                        : 'text-slate-300 font-medium'
                    }`}
                    title={row.label}
                  >
                    {displayLabel}
                  </td>
                  {showCum && twoCol && (
                    <>
                      <td className={`text-center border-r border-slate-800/50 whitespace-nowrap overflow-hidden ${cellPad} ${formatCellColor(row.cumFpy, row.isTotal, 'cum')}`}>
                        {row.cumFpy?.raw ?? '-'}
                      </td>
                      <td className={`text-center whitespace-nowrap overflow-hidden ${showMp || showDaily ? 'border-r border-slate-700/60' : ''} ${cellPad} ${formatCellColor(row.cumTcr, row.isTotal, 'cum')}`}>
                        {row.cumTcr?.raw ?? '-'}
                      </td>
                    </>
                  )}
                  {showCum && !twoCol && (
                    <td className={`text-center whitespace-nowrap overflow-hidden ${showMp || showDaily ? 'border-r border-slate-700/60' : ''} ${cellPad} ${formatCellColor(row.cumTcr ?? row.cumFpy, row.isTotal, 'cum')}`}>
                      {(row.cumTcr ?? row.cumFpy)?.raw ?? '-'}
                    </td>
                  )}
                  {showMp && twoCol && (
                    <>
                      <td className={`text-center border-r border-slate-800/50 whitespace-nowrap overflow-hidden ${cellPad} ${formatCellColor(row.mpFpy, row.isTotal, 'mp')}`}>
                        {row.mpFpy?.raw ?? '-'}
                      </td>
                      <td className={`text-center whitespace-nowrap overflow-hidden ${showDaily ? 'border-r border-slate-700/60' : ''} ${cellPad} ${formatCellColor(row.mpTcr, row.isTotal, 'mp')}`}>
                        {row.mpTcr?.raw ?? '-'}
                      </td>
                    </>
                  )}
                  {showMp && !twoCol && (
                    <td className={`text-center whitespace-nowrap overflow-hidden ${showDaily ? 'border-r border-slate-700/60' : ''} ${cellPad} ${formatCellColor(row.mpTcr ?? row.mpFpy, row.isTotal, 'mp')}`}>
                      {(row.mpTcr ?? row.mpFpy)?.raw ?? '-'}
                    </td>
                  )}
                  {showDaily && twoCol && (
                    <>
                      <td className={`text-center border-r border-slate-800/50 whitespace-nowrap overflow-hidden ${cellPad} ${formatCellColor(row.dailyFpy, row.isTotal, 'daily')}`}>
                        {row.dailyFpy?.raw ?? '-'}
                      </td>
                      <td className={`text-center whitespace-nowrap overflow-hidden ${cellPad} ${formatCellColor(row.dailyTcr, row.isTotal, 'daily')}`}>
                        {row.dailyTcr?.raw ?? '-'}
                      </td>
                    </>
                  )}
                  {showDaily && !twoCol && (
                    <td className={`text-center whitespace-nowrap overflow-hidden ${cellPad} ${formatCellColor(row.dailyTcr ?? row.dailyFpy, row.isTotal, 'daily')}`}>
                      {(row.dailyTcr ?? row.dailyFpy)?.raw ?? '-'}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {table.needsSync && (
        <div className="text-[9px] font-mono text-amber-300/90 px-0.5">
          Waiting for sync — click Sync Now or re-copy .gs.
        </div>
      )}
    </div>
  );
};

export const CelestialSmartFactoryDashboard: React.FC<CelestialSmartFactoryDashboardProps> = ({
  onOpenChat,
  googleUser = null,
  googleAccessToken = null,
  onGoogleSignIn,
  liveModels,
  syncStatus,
  syncError,
  lastSyncedAt,
  syncLatencyMs = null,
  hasLinkedSheets,
  onSyncNow,
  isAdminUser = false,
  onOpenAdminTab,
  themeVariant = 'celestial_dark',
  accentColor = '#2563eb',
}) => {
  const [viewMode, setViewMode] = useState<'byModel' | 'byCategory'>('byModel');
  const [selectedModel, setSelectedModel] = useState<string>('ALL');
  const [selectedShift, setSelectedShift] = useState<'ALL' | 'Day' | 'Night'>('ALL');
  const [yieldBasisMode, setYieldBasisMode] = useState<YieldBasisMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fih_yield_basis_mode');
      if (saved === 'INT' || saved === 'EXT') return saved;
    }
    return 'EXT';
  });
  const [authLoading, setAuthLoading] = useState(false);
  const [localAuthError, setLocalAuthError] = useState<string | null>(null);
  const [trendSlideIdx, setTrendSlideIdx] = useState(0);
  const [isTrendPaused, setIsTrendPaused] = useState(false);
  const [isTrendHovered, setIsTrendHovered] = useState(false);
  const [hasFocusedTrendModel, setHasFocusedTrendModel] = useState(false);
  const [isChartFullscreen, setIsChartFullscreen] = useState(false);

  useEffect(() => {
    localStorage.setItem('fih_yield_basis_mode', yieldBasisMode);
  }, [yieldBasisMode]);

  useEffect(() => {
    if (!isChartFullscreen) return;
    setIsTrendHovered(false);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsChartFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isChartFullscreen]);

  const handleTriggerGoogleSignIn = async (forceAccountSelect = false) => {
    if (!onGoogleSignIn) return;
    setAuthLoading(true);
    setLocalAuthError(null);
    try {
      await onGoogleSignIn(forceAccountSelect);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setLocalAuthError('Sign-in popup was closed before completing authorization.');
      } else {
        setLocalAuthError(err?.message || 'Google sign-in failed.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const hasFirestoreLiveData = useMemo(
    () => liveModels.some((m) => m.syncSource === 'firestore' && m.status !== 'Locked'),
    [liveModels]
  );

  const hasLiveAuthorizedData = useMemo(
    () => liveModels.some((m) => m.status !== 'Locked'),
    [liveModels]
  );

  const adjustedLiveModels = useMemo(
    () => liveModels.map((m) => applyFailureAdjustmentToModel(m, yieldBasisMode)),
    [liveModels, yieldBasisMode]
  );

  // Aggregated fleet stats computed strictly from live unlocked models (with INT/EXT applied to daily only)
  const totalFleetStats = useMemo(() => {
    let yieldSum = 0;
    let yieldCount = 0;
    let input = 0;
    let plus = 0;
    let minus = 0;
    let wip = 0;
    let hasInputData = false;
    let hasWipData = false;

    adjustedLiveModels.forEach((m) => {
      if (m.status === 'Locked') return;
      const npiTbl = getAdjustedNpiYieldTable(m, yieldBasisMode);
      const effectiveDaily = npiTbl
        ? (npiTbl.totalDailyTcr ?? npiTbl.totalDailyFpy ?? m.dailyYield)
        : m.dailyYield;
      if (effectiveDaily !== null) {
        yieldSum += effectiveDaily;
        yieldCount += 1;
      }
      if (m.inputQty !== null) {
        input += m.inputQty;
        hasInputData = true;
      }
      if (m.plusUnits !== null) plus += m.plusUnits;
      if (m.minusUnits !== null) minus += m.minusUnits;
      if (m.wipUnits !== null) {
        wip += m.wipUnits;
        hasWipData = true;
      }
    });

    const yieldAvg = yieldCount > 0 ? Number((yieldSum / yieldCount).toFixed(2)) : null;
    return {
      yieldAvg,
      unlockedCount: adjustedLiveModels.filter((m) => m.status !== 'Locked').length,
      input: hasInputData ? input : null,
      plus: hasInputData ? plus : null,
      minus: hasInputData ? minus : null,
      wip: hasWipData ? wip : null,
    };
  }, [adjustedLiveModels, yieldBasisMode]);

  const yieldBasisMeta = useMemo(() => {
    let yesCount = 0;
    let noCount = 0;
    let totalPlus = 0;
    let totalMinus = 0;
    let hasAnyPm = false;
    liveModels.forEach((m) => {
      if (selectedModel !== 'ALL' && m.model !== selectedModel) return;
      const fd = m.failureData;
      if (!fd) return;
      if (fd.hasPlusMinusTable) hasAnyPm = true;
      if (fd.sheetToggleYes === true) yesCount++;
      if (fd.sheetToggleYes === false) noCount++;
      totalPlus += fd.activePlusCount;
      totalMinus += fd.activeMinusCount;
    });
    const toggleLabel =
      yesCount > 0 && noCount === 0
        ? 'DM7: YES (Sheet = EXT)'
        : noCount > 0 && yesCount === 0
          ? 'DM7: NO (Sheet = INT)'
          : yesCount > 0 && noCount > 0
            ? 'DM7: Mixed across models'
            : 'No DM7 toggle synced yet';
    return { toggleLabel, totalPlus, totalMinus, net: totalPlus - totalMinus, hasAnyPm };
  }, [liveModels, selectedModel]);

  const singleModelData = useMemo(
    () => adjustedLiveModels.find((m) => m.model === selectedModel) || null,
    [adjustedLiveModels, selectedModel]
  );

  const isSingleModelDetailView =
    viewMode === 'byModel' && selectedModel !== 'ALL' && Boolean(singleModelData);

  const unlockedModels = useMemo(
    () => adjustedLiveModels.filter((m) => m.status !== 'Locked'),
    [adjustedLiveModels]
  );

  const chartModels = useMemo(
    () => unlockedModels.filter((m) => extractModelWeeklyTrend(m) !== null),
    [unlockedModels]
  );

  const sliderModels = useMemo(() => {
    if (selectedModel !== 'ALL') {
      const exact = unlockedModels.filter((m) => m.model === selectedModel);
      return exact.length > 0 ? exact : unlockedModels;
    }
    return chartModels.length > 0 ? chartModels : unlockedModels;
  }, [selectedModel, unlockedModels, chartModels]);

  useEffect(() => {
    if (sliderModels.length === 0) {
      setTrendSlideIdx(0);
      return;
    }
    if (selectedModel !== 'ALL') {
      const idx = sliderModels.findIndex((m) => m.model === selectedModel);
      if (idx >= 0) {
        setTrendSlideIdx(idx);
        return;
      }
    }
    if (!hasFocusedTrendModel && chartModels.length > 0) {
      const firstChartIdx = sliderModels.findIndex((m) => extractModelWeeklyTrend(m) !== null);
      if (firstChartIdx >= 0) {
        setTrendSlideIdx(firstChartIdx);
        setHasFocusedTrendModel(true);
        return;
      }
    }
    if (trendSlideIdx >= sliderModels.length) {
      setTrendSlideIdx(0);
    }
  }, [sliderModels, chartModels, selectedModel, hasFocusedTrendModel, trendSlideIdx]);

  useEffect(() => {
    if (
      sliderModels.length <= 1 ||
      isTrendPaused ||
      isTrendHovered ||
      selectedModel !== 'ALL'
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setTrendSlideIdx((prev) => (prev + 1) % sliderModels.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [sliderModels, isTrendPaused, isTrendHovered, selectedModel]);

  const safeTrendSlideIdx =
    sliderModels.length > 0 ? trendSlideIdx % sliderModels.length : 0;

  const displayedError = localAuthError || syncError;

  return (
    <div className="space-y-4">
      {/* ========================================================================= */}
      {/* 1. COMPACT TOOLBAR: MODEL FILTER + LIVE SYNC STATUS ON RIGHT              */}
      {/* ========================================================================= */}
      <div className="bg-[#181a24] border border-slate-700/60 rounded-xl px-3 sm:px-4 py-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shadow-lg">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* View Mode Switcher */}
          <div className="flex items-center p-0.5 bg-[#12141c] border border-slate-800 rounded-lg font-medium">
            <button
              type="button"
              onClick={() => setViewMode('byModel')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                viewMode === 'byModel'
                  ? 'bg-slate-800 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Grid className="w-3 h-3" />
              <span>By Model</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('byCategory')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                viewMode === 'byCategory'
                  ? 'bg-slate-800 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ListFilter className="w-3 h-3" />
              <span>By Category</span>
            </button>
          </div>

          {/* Model Filter Pills */}
          <div className="flex items-center gap-0.5 p-0.5 bg-[#12141c] border border-slate-800 rounded-lg font-medium overflow-x-auto scrollbar-none">
            {['ALL', ...liveModels.map((m) => m.model)].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSelectedModel(m)}
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold transition-all cursor-pointer shrink-0 ${
                  selectedModel === m
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                {m === 'ALL' ? 'All Models' : m}
              </button>
            ))}
          </div>

          {/* Shift Selector */}
          <div className="hidden xl:flex items-center gap-0.5 p-0.5 bg-[#12141c] border border-slate-800 rounded-lg font-medium">
            {(['ALL', 'Day', 'Night'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSelectedShift(s)}
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-all cursor-pointer ${
                  selectedShift === s
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {s === 'ALL' ? 'All Shifts' : s}
              </button>
            ))}
          </div>
        </div>

        {/* Right: INT/EXT Switch + Sync Now + Live Firestore Sync Status & Timestamp */}
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          {/* INT / EXT Yield Basis Toggle (placed directly before LIVE SYNC) */}
          <div
            className="flex items-center p-0.5 bg-[#12141c] border border-slate-700/80 rounded-lg font-mono text-[10.5px] font-bold"
            title={`${yieldBasisMeta.toggleLabel}${
              yieldBasisMeta.hasAnyPm
                ? ` · Active Plus/Minus: +${yieldBasisMeta.totalPlus} / -${yieldBasisMeta.totalMinus} (Net ${
                    yieldBasisMeta.net >= 0 ? `+${yieldBasisMeta.net}` : yieldBasisMeta.net
                  }) — Daily cut-off only`
                : ' — Adjusts current cut-off day failures & Top Issues only'
            }`}
          >
            {(['INT', 'EXT'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setYieldBasisMode(mode)}
                className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                  yieldBasisMode === mode
                    ? mode === 'EXT'
                      ? 'bg-cyan-600 text-white shadow'
                      : 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {googleAccessToken && hasLinkedSheets && (
            <button
              type="button"
              onClick={() => void onSyncNow()}
              disabled={syncStatus === 'syncing'}
              className="px-2 py-1 rounded-lg text-[10.5px] font-semibold flex items-center gap-1 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
              <span>{syncStatus === 'syncing' ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hasLiveAuthorizedData
                  ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                  : syncStatus === 'access_denied'
                  ? 'bg-rose-500 shadow-[0_0_8px_#f43f5e]'
                  : 'bg-amber-400 animate-pulse'
              }`}
            />
            {hasLiveAuthorizedData ? (
              <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                {hasFirestoreLiveData ? 'Live Sync' : 'Live Sheets'} · {totalFleetStats.unlockedCount}/{liveModels.length}
              </span>
            ) : (
              <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-semibold flex items-center gap-1">
                <Lock className="w-2.5 h-2.5" />
                <span>Locked · No Access</span>
              </span>
            )}
            {lastSyncedAt && hasLiveAuthorizedData && (
              <span className="text-[10.5px] font-mono text-slate-400">
                {lastSyncedAt}
                {syncLatencyMs !== null ? ` (${syncLatencyMs}ms)` : ''}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. GOOGLE OAUTH ACCESS GATE BANNER (ONLY IF NO LIVE FIRESTORE DATA)       */}
      {/* ========================================================================= */}
      {!googleAccessToken && !hasFirestoreLiveData && (
        <div className="bg-gradient-to-r from-[#181a24] via-[#1c1f2e] to-[#181a24] border border-blue-500/35 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white">
                {isAdminUser
                  ? 'Authorize Google Sheets or Wait for Apps Script Firestore Sync'
                  : 'Waiting for Authorized Dashboard Data'}
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
                {isAdminUser ? (
                  <>
                    Signed in as <strong className="text-white font-mono">{googleUser?.email}</strong>. Once Apps Script Yield Sync pushes snapshots to Firestore, this dashboard updates live automatically. You can also authorize direct Google Sheets (<code className="font-mono text-blue-300">spreadsheets.readonly</code>) right now.
                  </>
                ) : (
                  <>
                    Signed in as <strong className="text-white font-mono">{googleUser?.email}</strong>. No Firestore snapshots are visible for this account yet — confirm your email is included in the dashboard access list or wait for Apps Script Yield Sync to publish data.
                  </>
                )}
              </p>
              {displayedError && (
                <p className="text-xs text-rose-400 font-medium pt-1">{displayedError}</p>
              )}
            </div>
          </div>
          {onGoogleSignIn && isAdminUser && (
            <div className="shrink-0">
              <GoogleSignInButton
                onClick={() => void handleTriggerGoogleSignIn(false)}
                disabled={authLoading}
                label={authLoading ? 'Authorizing...' : 'Authorize Google Sheets'}
              />
            </div>
          )}
        </div>
      )}

      {googleAccessToken && !hasLinkedSheets && !hasFirestoreLiveData && (
        <div className="bg-[#181a24] border border-amber-500/40 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white">
              No Google Sheets Workbook Linked Yet
            </h3>
            <p className="text-xs text-slate-400">
              {isAdminUser
                ? 'Open the Admin tab next to Help to link your Excel/Google Sheets URLs, configure phases & cell mappings, and generate your Apps Script.'
                : 'Waiting for Admin to configure spreadsheet links or Apps Script Firestore sync.'}
            </p>
          </div>
          {isAdminUser && onOpenAdminTab && (
            <button
              type="button"
              onClick={onOpenAdminTab}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Open Admin File Mapping</span>
            </button>
          )}
        </div>
      )}

      {googleAccessToken && syncStatus === 'access_denied' && (
        <div className="bg-rose-950/40 border border-rose-500/50 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-rose-200">
                Access Denied (403) — Spreadsheet Locked
              </h3>
              <p className="text-xs text-rose-200/80 leading-relaxed">
                Signed-in account <strong className="text-white font-mono">{googleUser?.email || 'Current Google Account'}</strong> does not have permission to view this Google Sheet. All yield data remains locked.
              </p>
              {syncError && <p className="text-[11px] font-mono text-rose-300">{syncError}</p>}
            </div>
          </div>
          {onGoogleSignIn && (
            <button
              type="button"
              onClick={() => void handleTriggerGoogleSignIn(true)}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer shrink-0 transition-colors"
            >
              Switch Google Account
            </button>
          )}
        </div>
      )}

      {googleAccessToken && syncStatus === 'error' && syncError && (
        <div className="bg-amber-950/40 border border-amber-500/40 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{syncError}</span>
          </div>
          <button
            type="button"
            onClick={() => void onSyncNow()}
            className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. DYNAMIC CONTENT: MODEL CARDS (STRICTLY ACCESS-GATED)                   */}
      {/* ========================================================================= */}
      {viewMode === 'byModel' && (
        <>
          {selectedModel !== 'ALL' && singleModelData ? (
            <div className="bg-[#181a24] border border-slate-700/80 rounded-2xl p-5 shadow-2xl relative space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedModel('ALL')}
                    className="p-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer border border-slate-700"
                    title="Return to All Models view"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <span>Model {singleModelData.fullName}</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                        {singleModelData.project} · {singleModelData.stage}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      {(() => {
                        const hdrTarget = extractModelYieldBreakdown(singleModelData).fatp.target ?? singleModelData.targetYield;
                        return (
                          <>
                            FATP Target: <strong className="text-emerald-400 font-mono">≥ {hdrTarget}%</strong>
                          </>
                        );
                      })()}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onOpenChat(
                      `Analyze model ${singleModelData.model} live yield (${singleModelData.dailyYield !== null ? singleModelData.dailyYield + '%' : 'locked'}).`
                    )
                  }
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer w-fit transition-colors shadow"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Analyze {singleModelData.model}</span>
                </button>
              </div>

              {singleModelData.status === 'Locked' ? (
                <div className="p-6 rounded-xl bg-[#12141c] border border-rose-500/30 text-center space-y-2">
                  <Lock className="w-7 h-7 text-rose-400 mx-auto" />
                  <p className="text-sm font-bold text-white">Model Data Locked</p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    {singleModelData.errorMessage || 'Sign in with an authorized Google account and link the spreadsheet to load live cell values.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-[minmax(350px,430px)_minmax(0,1fr)] gap-4 items-stretch text-xs">
                  {(() => {
                    const npiTable = getAdjustedNpiYieldTable(singleModelData, yieldBasisMode);
                    if (npiTable) {
                      const headlineCumErs = npiTable.totalCumFpy ?? npiTable.totalCumTcr ?? singleModelData.yieldCUM;
                      const headlineCumTcr = npiTable.totalCumTcr;
                      return (
                        <div className="p-4 rounded-xl bg-[#12141c] border border-slate-800 flex flex-col justify-between space-y-2.5">
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs gap-2 flex-wrap">
                              <span className="font-semibold text-purple-300 flex items-center gap-1.5">
                                <span>{singleModelData.stage} CUM</span>
                                <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30">
                                  FPY (ERS) / TCR
                                </span>
                              </span>
                              <span className="flex items-center gap-2 font-mono font-bold text-xs whitespace-nowrap">
                                <span className="text-emerald-400">Tgt ≥ {singleModelData.targetYield}%</span>
                                {headlineCumErs !== null && (
                                  <span
                                    className={`text-[11px] ${
                                      headlineCumErs >= singleModelData.targetYield
                                        ? 'text-emerald-400'
                                        : 'text-rose-400'
                                    }`}
                                  >
                                    ({headlineCumErs >= singleModelData.targetYield ? '+' : ''}
                                    {(headlineCumErs - singleModelData.targetYield).toFixed(2)}%)
                                  </span>
                                )}
                              </span>
                            </div>

                            <div className="flex items-baseline gap-x-2.5 gap-y-1 flex-wrap">
                              <span
                                className={`text-3xl font-black tracking-tight font-mono ${
                                  headlineCumErs !== null && headlineCumErs >= singleModelData.targetYield
                                    ? 'text-emerald-400'
                                    : headlineCumErs !== null
                                    ? 'text-amber-400'
                                    : 'text-white'
                                }`}
                              >
                                {headlineCumErs !== null ? `${headlineCumErs.toFixed(2)}%` : '--%'}
                              </span>
                              <span className="text-xs font-mono text-purple-300/90 font-semibold">
                                CUM {npiTable.totalCumFpy !== null ? 'ERS' : 'TCR'}
                              </span>
                              {headlineCumTcr !== null && (
                                <span className="text-xs font-mono font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded">
                                  CUM TCR: {headlineCumTcr.toFixed(2)}%
                                </span>
                              )}
                              {npiTable.hasMp && (npiTable.totalMpTcr !== null || npiTable.totalMpFpy !== null) && (
                                <span className="text-xs font-mono font-bold text-purple-300 bg-purple-500/10 border border-purple-500/30 px-2 py-0.5 rounded">
                                  MP {npiTable.totalMpTcr !== null ? 'TCR' : 'ERS'}:{' '}
                                  {(npiTable.totalMpTcr ?? npiTable.totalMpFpy)!.toFixed(2)}%
                                </span>
                              )}
                            </div>

                            <NpiYieldTableView
                              table={npiTable}
                              targetYield={singleModelData.targetYield}
                              compact
                            />
                          </div>

                          <div className="pt-2 border-t border-slate-800/80 font-mono text-xs">
                            <div className="flex items-center justify-between gap-4 text-[10.5px] text-slate-400">
                              <span>
                                Input:{' '}
                                <strong className="text-white">
                                  {singleModelData.inputQty !== null ? singleModelData.inputQty.toLocaleString() : '--'}
                                </strong>
                              </span>
                              <span>
                                Pass: <strong className="text-emerald-400">{singleModelData.plusUnits ?? '--'}</strong> | Fail:{' '}
                                <strong className="text-rose-400">{singleModelData.minusUnits ?? '--'}</strong>
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    const bd = extractModelYieldBreakdown(singleModelData);
                    const adjLines = computeAdjustedLineYields(singleModelData.failureData, yieldBasisMode);
                    const fatpTotal =
                      adjLines.fatp?.total ??
                      (isModelDailyYieldAdjusted(singleModelData, yieldBasisMode)
                        ? (singleModelData.dailyYield ?? bd.fatp.yieldTriplet?.total ?? null)
                        : (bd.fatp.yieldTriplet?.total ?? singleModelData.dailyYield));
                    const fatpCos = adjLines.fatp?.cosmetic ?? bd.fatp.yieldTriplet?.cosmetic ?? singleModelData.cosmeticYield;
                    const fatpFunc = adjLines.fatp?.function ?? bd.fatp.yieldTriplet?.function ?? singleModelData.functionYield;
                    const cgTotal = adjLines.cg?.total ?? bd.cg.yieldTriplet?.total ?? null;
                    const cgCos = adjLines.cg?.cosmetic ?? bd.cg.yieldTriplet?.cosmetic ?? null;
                    const cgFunc = adjLines.cg?.function ?? bd.cg.yieldTriplet?.function ?? null;
                    const bgTotal = adjLines.bg?.total ?? bd.bg.yieldTriplet?.total ?? null;
                    const bgCos = adjLines.bg?.cosmetic ?? bd.bg.yieldTriplet?.cosmetic ?? null;
                    const bgFunc = adjLines.bg?.function ?? bd.bg.yieldTriplet?.function ?? null;
                    const fatpTarget = bd.fatp.target ?? singleModelData.targetYield;

                    const excludedKeys = new Set([
                      'dailyyield',
                      'fatpyield',
                      'fatpdailyyield',
                      'dailyfpy',
                      'cgyield',
                      'cgdailyyield',
                      'cgfpy',
                      'bgyield',
                      'bgdailyyield',
                      'bgfpy',
                    ]);
                    const otherTriplets = getModelYieldTriplets(singleModelData).filter(
                      (t) => !excludedKeys.has(t.key.toLowerCase())
                    );

                    return (
                      <div className="p-4 rounded-xl bg-[#12141c] border border-slate-800 flex flex-col justify-between space-y-3">
                        {/* 1. FATP YIELD (Main) */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-slate-400 text-xs gap-2 flex-wrap">
                            <span className="font-bold text-slate-100 text-[13px]">FATP Yield</span>
                            {fatpTarget !== null && (
                              <span className="flex items-center gap-2 font-mono font-bold text-xs whitespace-nowrap">
                                <span className="text-emerald-400">Tgt ≥ {fatpTarget}%</span>
                                {fatpTotal !== null && (
                                  <span
                                    className={`text-[11px] ${
                                      fatpTotal >= fatpTarget ? 'text-emerald-400' : 'text-rose-400'
                                    }`}
                                  >
                                    ({fatpTotal >= fatpTarget ? '+' : ''}
                                    {(fatpTotal - fatpTarget).toFixed(2)}%)
                                  </span>
                                )}
                              </span>
                            )}
                          </div>
                          <div className="flex items-baseline gap-x-2.5 gap-y-1 flex-wrap">
                            <span
                              className={`text-3xl font-black tracking-tight font-mono ${
                                fatpTotal === null || fatpTarget === null
                                  ? 'text-white'
                                  : fatpTotal >= fatpTarget
                                  ? 'text-emerald-400'
                                  : 'text-amber-400'
                              }`}
                            >
                              {fatpTotal !== null ? `${fatpTotal}%` : '--%'}
                            </span>
                            <span className="text-[13px] font-mono font-bold text-sky-300 bg-sky-500/10 border border-sky-500/30 px-2 py-0.5 rounded">
                              CUM: {bd.fatp.cum !== null ? `${bd.fatp.cum}%` : '--'}
                            </span>
                          </div>
                          <div className="flex items-center gap-5 text-[13px] font-mono text-slate-300 pt-0.5">
                            <span>
                              Cosmetic:{' '}
                              <strong className="text-emerald-400 font-bold">
                                {fatpCos !== null ? `${fatpCos}%` : '--'}
                              </strong>
                            </span>
                            <span>
                              Function:{' '}
                              <strong className="text-blue-400 font-bold">
                                {fatpFunc !== null ? `${fatpFunc}%` : '--'}
                              </strong>
                            </span>
                          </div>
                        </div>

                        {/* 2. CG YIELD & 3. BG YIELD */}
                        {(bd.cg.configured || bd.bg.configured) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2.5 pt-2.5 border-t border-slate-800/80">
                            {bd.cg.configured && (
                              <div className="p-3 rounded-lg bg-[#181a24] border border-slate-800 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-100">CG Yield</span>
                                  {bd.cg.target !== null && (
                                    <span className="text-[11px] font-mono font-bold text-emerald-400 whitespace-nowrap">
                                      Tgt ≥ {bd.cg.target}%
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-baseline gap-x-2 gap-y-0.5 flex-wrap">
                                  <span className="text-xl font-extrabold text-white tracking-tight font-mono">
                                    {cgTotal !== null ? `${cgTotal}%` : '--%'}
                                  </span>
                                  <span className="text-[11.5px] font-mono font-semibold text-sky-300">
                                    CUM: {bd.cg.cum !== null ? `${bd.cg.cum}%` : '--'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-3.5 text-[11.5px] font-mono text-slate-300">
                                  <span>
                                    Cos:{' '}
                                    <strong className="text-emerald-400 font-bold">
                                      {cgCos !== null ? `${cgCos}%` : '--'}
                                    </strong>
                                  </span>
                                  <span>
                                    Func:{' '}
                                    <strong className="text-blue-400 font-bold">
                                      {cgFunc !== null ? `${cgFunc}%` : '--'}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            )}

                            {bd.bg.configured && (
                              <div className="p-3 rounded-lg bg-[#181a24] border border-slate-800 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-100">BG Yield</span>
                                  {bd.bg.target !== null && (
                                    <span className="text-[11px] font-mono font-bold text-emerald-400 whitespace-nowrap">
                                      Tgt ≥ {bd.bg.target}%
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-baseline gap-x-2 gap-y-0.5 flex-wrap">
                                  <span className="text-xl font-extrabold text-white tracking-tight font-mono">
                                    {bgTotal !== null ? `${bgTotal}%` : '--%'}
                                  </span>
                                  <span className="text-[11.5px] font-mono font-semibold text-sky-300">
                                    CUM: {bd.bg.cum !== null ? `${bd.bg.cum}%` : '--'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-3.5 text-[11.5px] font-mono text-slate-300">
                                  <span>
                                    Cos:{' '}
                                    <strong className="text-emerald-400 font-bold">
                                      {bgCos !== null ? `${bgCos}%` : '--'}
                                    </strong>
                                  </span>
                                  <span>
                                    Func:{' '}
                                    <strong className="text-blue-400 font-bold">
                                      {bgFunc !== null ? `${bgFunc}%` : '--'}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {otherTriplets.length > 0 && (
                          <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                            <div className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                              Additional Shift / Line Yields
                            </div>
                            <div className="space-y-1">
                              {otherTriplets.map((item) => (
                                <div
                                  key={item.key}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#181a24] border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                                >
                                  <span className="text-slate-200 font-medium truncate">{item.label}</span>
                                  <div className="flex items-center gap-2 font-mono shrink-0">
                                    <span className="text-[10px] text-slate-400">
                                      Cos:{' '}
                                      <strong className="text-emerald-400">
                                        {item.triplet.cosmetic !== null ? `${item.triplet.cosmetic}%` : '--'}
                                      </strong>
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      Func:{' '}
                                      <strong className="text-blue-400">
                                        {item.triplet.function !== null ? `${item.triplet.function}%` : '--'}
                                      </strong>
                                    </span>
                                    <span className="font-bold px-1.5 py-0.5 rounded text-white bg-slate-800">
                                      {item.triplet.total !== null ? `${item.triplet.total}%` : '--'}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Bottom Input/Pass/Fail footer */}
                        <div className="pt-2.5 border-t border-slate-800/80 font-mono text-xs">
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span>
                              Input:{' '}
                              <strong className="text-white">
                                {singleModelData.inputQty !== null ? singleModelData.inputQty.toLocaleString() : '--'}
                              </strong>
                            </span>
                            <span>
                              Pass: <strong className="text-emerald-400">{singleModelData.plusUnits ?? '--'}</strong> | Fail:{' '}
                              <strong className="text-rose-400">{singleModelData.minusUnits ?? '--'}</strong>
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Zone 2: Model Weekly Trend Chart (replaces Top 5 Issues Today) */}
                  {(() => {
                    const bd = extractModelYieldBreakdown(singleModelData);
                    const adjLines = computeAdjustedLineYields(singleModelData.failureData, yieldBasisMode);
                    const baseTrend = extractModelWeeklyTrend(singleModelData);
                    const adjustedTrend = applyAdjustedLineYieldsToWeeklyTrend(baseTrend, adjLines);
                    return (
                      <div
                        className={
                          isChartFullscreen
                            ? 'fixed inset-0 z-50 bg-[#0b0e14] p-4 sm:p-6 flex flex-col space-y-3 overflow-y-auto'
                            : 'p-3.5 rounded-xl bg-[#12141c] border border-slate-800 flex flex-col justify-between min-w-0 space-y-2'
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                            <BarChart3 className="w-3.5 h-3.5 text-blue-400" />
                            <span>{singleModelData.model} Yield vs Target</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsChartFullscreen((prev) => !prev)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                              isChartFullscreen
                                ? 'text-blue-200 bg-blue-600/30 border-blue-500/60'
                                : 'text-sky-300 bg-[#181a24] border-slate-700 hover:text-white hover:border-slate-500'
                            }`}
                            title={isChartFullscreen ? 'Exit fullscreen (Esc)' : 'Full screen chart'}
                          >
                            {isChartFullscreen ? (
                              <>
                                <Minimize2 className="w-3 h-3" />
                                <span>Exit</span>
                              </>
                            ) : (
                              <>
                                <Maximize2 className="w-3 h-3" />
                                <span>Full</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className={isChartFullscreen ? 'flex-1 min-h-0 flex flex-col' : 'flex-1 min-w-0'}>
                          <WeeklyTrendComboChart
                            model={singleModelData.model}
                            stage={singleModelData.stage}
                            color={singleModelData.color}
                            targetYield={singleModelData.targetYield}
                            cgTargetYield={singleModelData.cgTargetYield}
                            bgTargetYield={singleModelData.bgTargetYield}
                            dailyYield={adjLines.fatp?.total ?? singleModelData.dailyYield}
                            cosmeticYield={adjLines.fatp?.cosmetic ?? singleModelData.cosmeticYield}
                            functionYield={adjLines.fatp?.function ?? singleModelData.functionYield}
                            yieldCUM={singleModelData.yieldCUM}
                            cgDailyYield={adjLines.cg?.total ?? bd.cg.yieldTriplet?.total ?? null}
                            bgDailyYield={adjLines.bg?.total ?? bd.bg.yieldTriplet?.total ?? null}
                            weeklyTrend={adjustedTrend ?? null}
                            weeklyTrendSheet={singleModelData.weeklyTrendSheet}
                            weeklyTrendError={singleModelData.weeklyTrendError}
                            isFullscreen={isChartFullscreen}
                            themeVariant={themeVariant}
                            accentColor={accentColor}
                          />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Zones 3 & 4: Detailed Top Issues (left) & Failure List Table (right) */}
              {singleModelData.status !== 'Locked' && (
                <FailureListPanel
                  embedded
                  models={liveModels}
                  topIssuesByModel={Object.fromEntries(
                    liveModels.map((lm) => [lm.model, getAdjustedModelTopIssues(lm, yieldBasisMode)])
                  )}
                  selectedModel={singleModelData.model}
                  yieldBasisMode={yieldBasisMode}
                  onChangeYieldBasisMode={setYieldBasisMode}
                  isAdminUser={isAdminUser}
                  onOpenAdminTab={onOpenAdminTab}
                  googleAccessToken={googleAccessToken}
                  onGoogleSignIn={onGoogleSignIn ? () => void handleTriggerGoogleSignIn(false) : undefined}
                  onSyncNow={() => void onSyncNow()}
                  syncing={syncStatus === 'syncing'}
                  syncError={displayedError}
                />
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {adjustedLiveModels.map((m) => {
                const isLocked = m.status === 'Locked';
                return (
                  <div
                    key={m.model}
                    onClick={() => setSelectedModel(m.model)}
                    className={`bg-[#181a24] border rounded-xl p-3.5 flex flex-col justify-between transition-all duration-200 cursor-pointer group ${
                      isLocked
                        ? 'border-slate-800/90 opacity-85 hover:border-rose-500/40'
                        : 'border-slate-700/60 hover:border-blue-500/60 hover:shadow-lg hover:shadow-blue-950/30'
                    }`}
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                        <h3 className="text-xs font-bold text-white group-hover:text-blue-300 transition-colors">
                          {m.fullName}
                        </h3>
                      </div>
                      <span
                        className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded font-bold flex items-center gap-1 border ${
                          isLocked
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : m.status === 'Optimal'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {isLocked ? <Lock className="w-2.5 h-2.5" /> : null}
                        <span>{isLocked ? 'Locked' : m.stage}</span>
                      </span>
                    </div>

                    {(() => {
                      const cardNpiTable = isLocked ? null : getAdjustedNpiYieldTable(m, yieldBasisMode);
                      if (cardNpiTable) {
                        const cardTopIssues = getAdjustedModelTopIssues(m, yieldBasisMode);
                        const cardMaxFail = cardTopIssues[0]?.failRate || 0.01;
                        const cardHeadlineCumErs =
                          cardNpiTable.totalCumFpy ?? cardNpiTable.totalCumTcr;
                        const cardHeadlineCumTcr = cardNpiTable.totalCumTcr;
                        return (
                          <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2.5 my-2.5 text-xs">
                            <div className="p-2.5 rounded-lg bg-[#12141c] border border-slate-800 flex flex-col justify-between space-y-2 min-w-0">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[10.5px] font-mono gap-1">
                                  <span className="font-sans font-semibold text-purple-300 truncate">
                                    {m.stage} CUM
                                  </span>
                                  <span className="text-emerald-400 font-bold shrink-0">
                                    Tgt: {m.targetYield}%
                                  </span>
                                </div>
                                <div className="flex items-baseline justify-between gap-x-1.5 gap-y-0.5 flex-wrap">
                                  <span className="flex items-baseline gap-1 min-w-0">
                                    <span
                                      className={`text-xl font-black font-mono tracking-tight leading-none ${
                                        cardHeadlineCumErs !== null && cardHeadlineCumErs >= m.targetYield
                                          ? 'text-emerald-400'
                                          : cardHeadlineCumErs !== null
                                          ? 'text-amber-400'
                                          : 'text-white'
                                      }`}
                                    >
                                      {cardHeadlineCumErs !== null ? `${cardHeadlineCumErs.toFixed(2)}%` : '--%'}
                                    </span>
                                    <span className="text-[9px] font-mono font-semibold text-purple-300/80 leading-none">
                                      {cardNpiTable.totalCumFpy !== null ? 'ERS' : 'TCR'}
                                    </span>
                                  </span>
                                  {cardHeadlineCumTcr !== null && (
                                    <span className="text-[9.5px] font-mono font-bold text-amber-300 bg-amber-500/10 border border-amber-500/40 px-1.5 py-[1px] rounded">
                                      CUM TCR: {cardHeadlineCumTcr.toFixed(2)}%
                                    </span>
                                  )}
                                </div>
                              </div>
                              <NpiYieldTableView
                                table={cardNpiTable}
                                targetYield={m.targetYield}
                                micro
                              />
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#12141c] border border-slate-800 flex flex-col justify-between min-w-0">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[9.5px] text-slate-300 font-medium gap-1 px-0.5">
                                  <span className="font-semibold text-slate-100 truncate">Top Issues (CUM ERS)</span>
                                  <span className="text-[8.5px] font-mono font-semibold text-indigo-300 shrink-0">F/R</span>
                                </div>
                                {cardTopIssues.length > 0 ? (
                                  <div className="space-y-1 px-0.5">
                                    {cardTopIssues.slice(0, 5).map((item, idx) => {
                                      const fillPct = Math.max(
                                        14,
                                        Math.min(100, Math.round((item.failRate / cardMaxFail) * 90))
                                      );
                                      const rateLabel = formatTopIssueRate(item);
                                      return (
                                        <div
                                          key={`${item.station}-${idx}`}
                                          className="space-y-0.5"
                                          title={`${item.station} · ${rateLabel}${item.yieldRate !== null ? ` · CUM ERS ${item.yieldRate.toFixed(2)}%` : ''}`}
                                        >
                                          <div className="flex items-center justify-between gap-1">
                                            <span className="text-[8.5px] font-mono font-semibold text-slate-200 truncate min-w-0 leading-tight">
                                              {item.station}
                                            </span>
                                            <span className="shrink-0 bg-indigo-950/70 border border-indigo-500/30 text-indigo-200 text-[7.5px] font-mono font-bold px-1 py-[1px] rounded whitespace-nowrap leading-none">
                                              {rateLabel}
                                            </span>
                                          </div>
                                          <div className="w-full h-1 rounded-full bg-slate-800/80 overflow-hidden">
                                            <div
                                              className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 via-violet-500 to-blue-500"
                                              style={{ width: `${fillPct}%` }}
                                            />
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <p className="text-[9px] text-slate-500 py-1 px-0.5">
                                    Sync B6:V66 for Top 5
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2.5 my-2.5 text-xs">
                          {(() => {
                            const bd = extractModelYieldBreakdown(m);
                            const adjLines = computeAdjustedLineYields(m.failureData, yieldBasisMode);
                            const fatpTotal =
                              adjLines.fatp?.total ??
                              (isModelDailyYieldAdjusted(m, yieldBasisMode)
                                ? (m.dailyYield ?? bd.fatp.yieldTriplet?.total ?? null)
                                : (bd.fatp.yieldTriplet?.total ?? m.dailyYield));
                            const fatpCos = adjLines.fatp?.cosmetic ?? bd.fatp.yieldTriplet?.cosmetic ?? m.cosmeticYield;
                            const fatpFunc = adjLines.fatp?.function ?? bd.fatp.yieldTriplet?.function ?? m.functionYield;
                            const cgTotal = adjLines.cg?.total ?? bd.cg.yieldTriplet?.total ?? null;
                            const cgCos = adjLines.cg?.cosmetic ?? bd.cg.yieldTriplet?.cosmetic ?? null;
                            const cgFunc = adjLines.cg?.function ?? bd.cg.yieldTriplet?.function ?? null;
                            const bgTotal = adjLines.bg?.total ?? bd.bg.yieldTriplet?.total ?? null;
                            const bgCos = adjLines.bg?.cosmetic ?? bd.bg.yieldTriplet?.cosmetic ?? null;
                            const bgFunc = adjLines.bg?.function ?? bd.bg.yieldTriplet?.function ?? null;
                            const fatpTarget = bd.fatp.target ?? m.targetYield;

                            return (
                              <div className="p-2.5 rounded-lg bg-[#12141c] border border-slate-800 flex flex-col justify-between space-y-2 min-w-0">
                                {/* 1. FATP Yield + Target (top row) + Total + CUM + Cos/Func */}
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-1 text-[10.5px]">
                                    <span className="text-slate-200 font-semibold truncate">FATP Yield</span>
                                    <span className="font-mono font-bold text-emerald-400 shrink-0">
                                      Tgt: {fatpTarget !== null ? `${fatpTarget}%` : '--'}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline gap-x-1.5 gap-y-0.5 flex-wrap">
                                    <span
                                      className={`text-xl font-black tracking-tight font-mono leading-none ${
                                        isLocked || fatpTotal === null || fatpTarget === null
                                          ? 'text-white'
                                          : fatpTotal >= fatpTarget
                                          ? 'text-emerald-400'
                                          : 'text-amber-400'
                                      }`}
                                    >
                                      {isLocked ? '--%' : fatpTotal !== null ? `${fatpTotal}%` : '--%'}
                                    </span>
                                    <span className="text-[10px] font-mono font-semibold text-sky-300">
                                      CUM: {isLocked || bd.fatp.cum === null ? '--' : `${bd.fatp.cum}%`}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-300 pt-0.5">
                                    <span>
                                      Cos:{' '}
                                      <strong className="text-emerald-400 font-bold">
                                        {isLocked || fatpCos === null ? '--' : `${fatpCos}%`}
                                      </strong>
                                    </span>
                                    <span>
                                      Func:{' '}
                                      <strong className="text-blue-400 font-bold">
                                        {isLocked || fatpFunc === null ? '--' : `${fatpFunc}%`}
                                      </strong>
                                    </span>
                                  </div>
                                </div>

                                {/* 2. CG Yield (aligned Target header) */}
                                {bd.cg.configured && (
                                  <div className="pt-1.5 border-t border-slate-800/80 space-y-1">
                                    <div className="flex items-center justify-between gap-1 text-[10px]">
                                      <span className="text-slate-200 font-semibold truncate">CG Yield</span>
                                      {bd.cg.target !== null && (
                                        <span className="font-mono font-bold text-emerald-400 shrink-0">
                                          Tgt: {bd.cg.target}%
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-baseline gap-x-1.5 gap-y-0.5 flex-wrap">
                                      <span className="text-[15px] font-extrabold text-white tracking-tight font-mono leading-none">
                                        {isLocked || cgTotal === null ? '--%' : `${cgTotal}%`}
                                      </span>
                                      <span className="text-[10px] font-mono font-semibold text-sky-300">
                                        CUM: {isLocked || bd.cg.cum === null ? '--' : `${bd.cg.cum}%`}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-300">
                                      <span>
                                        Cos:{' '}
                                        <strong className="text-emerald-400 font-bold">
                                          {isLocked || cgCos === null ? '--' : `${cgCos}%`}
                                        </strong>
                                      </span>
                                      <span>
                                        Func:{' '}
                                        <strong className="text-blue-400 font-bold">
                                          {isLocked || cgFunc === null ? '--' : `${cgFunc}%`}
                                        </strong>
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {/* 3. BG Yield (aligned Target header) */}
                                {bd.bg.configured && (
                                  <div className="pt-1.5 border-t border-slate-800/80 space-y-1">
                                    <div className="flex items-center justify-between gap-1 text-[10px]">
                                      <span className="text-slate-200 font-semibold truncate">BG Yield</span>
                                      {bd.bg.target !== null && (
                                        <span className="font-mono font-bold text-emerald-400 shrink-0">
                                          Tgt: {bd.bg.target}%
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-baseline gap-x-1.5 gap-y-0.5 flex-wrap">
                                      <span className="text-[15px] font-extrabold text-white tracking-tight font-mono leading-none">
                                        {isLocked || bgTotal === null ? '--%' : `${bgTotal}%`}
                                      </span>
                                      <span className="text-[10px] font-mono font-semibold text-sky-300">
                                        CUM: {isLocked || bd.bg.cum === null ? '--' : `${bd.bg.cum}%`}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-300">
                                      <span>
                                        Cos:{' '}
                                        <strong className="text-emerald-400 font-bold">
                                          {isLocked || bgCos === null ? '--' : `${bgCos}%`}
                                        </strong>
                                      </span>
                                      <span>
                                        Func:{' '}
                                        <strong className="text-blue-400 font-bold">
                                          {isLocked || bgFunc === null ? '--' : `${bgFunc}%`}
                                        </strong>
                                      </span>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {(() => {
                            const cardTopIssues = isLocked ? [] : getAdjustedModelTopIssues(m, yieldBasisMode);
                            const cardMaxFail = cardTopIssues[0]?.failRate || 0.01;
                            const isCardTruncatedRaw =
                              Boolean(m.topIssueText && m.topIssueText.includes('|'));
                            return (
                              <div className="p-2.5 rounded-lg bg-[#12141c] border border-slate-800 flex flex-col justify-between min-w-0">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[9.5px] text-slate-300 font-medium gap-1 px-0.5">
                                    <span className="truncate font-semibold text-slate-100">Top 5 Issues</span>
                                    {isLocked ? (
                                      <Lock className="w-2.5 h-2.5 text-rose-400 shrink-0" />
                                    ) : (
                                      <span className="text-[8.5px] font-mono font-semibold text-indigo-300 shrink-0">F/R</span>
                                    )}
                                  </div>

                                  {isLocked ? (
                                    <div className="text-[9.5px] text-slate-500 font-mono py-2 px-0.5">
                                      Locked
                                    </div>
                                  ) : cardTopIssues.length > 0 ? (
                                    <div className="space-y-1 px-0.5">
                                      {cardTopIssues.slice(0, 5).map((item, idx) => {
                                        const fillPct = Math.max(
                                          14,
                                          Math.min(100, Math.round((item.failRate / cardMaxFail) * 90))
                                        );
                                        const rateLabel = formatTopIssueRate(item);
                                        return (
                                          <div
                                            key={`${item.station}-${idx}`}
                                            className="space-y-0.5"
                                            title={`${item.station} · ${rateLabel}`}
                                          >
                                            <div className="flex items-center justify-between gap-1">
                                              <span className="text-[8.5px] font-mono font-semibold text-slate-200 truncate min-w-0 leading-tight">
                                                {item.station}
                                              </span>
                                              <span className="shrink-0 bg-indigo-950/70 border border-indigo-500/30 text-indigo-200 text-[7.5px] font-mono font-bold px-1 py-[1px] rounded whitespace-nowrap leading-none">
                                                {rateLabel}
                                              </span>
                                            </div>
                                            <div className="w-full h-1 rounded-full bg-slate-800/80 overflow-hidden">
                                              <div
                                                className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 via-violet-500 to-blue-500"
                                                style={{ width: `${fillPct}%` }}
                                              />
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : isCardTruncatedRaw ? (
                                    <p className="text-[9.5px] text-amber-300 leading-snug px-0.5 py-1">
                                      Needs full-range sync (click Sync Now or update .gs once)
                                    </p>
                                  ) : m.topIssueText ? (
                                    <p className="text-[10px] text-rose-300 line-clamp-3 leading-snug px-0.5">
                                      {m.topIssueText}
                                    </p>
                                  ) : (
                                    <p className="text-[10px] text-slate-500 py-1 px-0.5">No issues reported</p>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}

                    <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[10px]">
                      <span className="text-slate-500 truncate max-w-[210px]">
                        {isLocked
                          ? m.errorMessage || 'Google Sheets access required'
                          : m.syncSource === 'firestore'
                          ? 'Firestore Live Sync'
                          : 'Live Synced'}
                      </span>
                      <span className="text-blue-400 group-hover:text-blue-300 font-semibold flex items-center gap-0.5 group-hover:translate-x-0.5 transition-all">
                        <span>Inspect</span>
                        <ChevronRight className="w-3 h-3" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* VIEW MODE 2: BY CATEGORY */}
      {viewMode === 'byCategory' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4 shadow-lg space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Live Yield &amp; CUM by Model
                </h3>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              {adjustedLiveModels.map((m) => {
                const npiTbl = getAdjustedNpiYieldTable(m, yieldBasisMode);
                const bd = extractModelYieldBreakdown(m);
                const adjLines = computeAdjustedLineYields(m.failureData, yieldBasisMode);
                const fatpTotal = npiTbl
                  ? (npiTbl.totalDailyTcr ?? npiTbl.totalDailyFpy ?? adjLines.fatp?.total ?? bd.fatp.yieldTriplet?.total ?? m.dailyYield)
                  : (adjLines.fatp?.total ??
                    (isModelDailyYieldAdjusted(m, yieldBasisMode)
                      ? (m.dailyYield ?? bd.fatp.yieldTriplet?.total ?? null)
                      : (bd.fatp.yieldTriplet?.total ?? m.dailyYield)));
                const fatpCumVal = npiTbl
                  ? (npiTbl.totalCumTcr ?? npiTbl.totalCumFpy ?? bd.fatp.cum ?? m.yieldCUM)
                  : (bd.fatp.cum ?? m.yieldCUM);
                return (
                  <div key={m.model} className="p-2 rounded-lg bg-[#12141c] border border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                      <span className="font-bold text-white font-mono">{m.model}</span>
                      <span className="text-[10px] text-slate-400 font-mono">({m.stage})</span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px]">
                      {m.status === 'Locked' ? (
                        <span className="text-[10px] text-rose-400 flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Locked
                        </span>
                      ) : npiTbl && npiTbl.hasFpyAndTcr ? (
                        <>
                          <span className="text-slate-400">
                            Daily: <strong className="text-sky-300">{npiTbl.totalDailyTcr !== null ? `${npiTbl.totalDailyTcr.toFixed(2)}%` : '-'}</strong>
                            <span className="text-slate-500 ml-1">({npiTbl.totalDailyFpy !== null ? `${npiTbl.totalDailyFpy.toFixed(2)}%` : '-'})</span>
                          </span>
                          {npiTbl.hasMp && (
                            <span className="text-slate-400">
                              MP: <strong className="text-purple-300">{npiTbl.totalMpTcr !== null ? `${npiTbl.totalMpTcr.toFixed(2)}%` : '-'}</strong>
                              <span className="text-slate-500 ml-1">({npiTbl.totalMpFpy !== null ? `${npiTbl.totalMpFpy.toFixed(2)}%` : '-'})</span>
                            </span>
                          )}
                          <span className="text-slate-400">
                            CUM: <strong className="text-amber-300">{npiTbl.totalCumTcr !== null ? `${npiTbl.totalCumTcr.toFixed(2)}%` : '-'}</strong>
                            <span className="text-slate-500 ml-1">({npiTbl.totalCumFpy !== null ? `${npiTbl.totalCumFpy.toFixed(2)}%` : '-'})</span>
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-slate-400">
                            FATP: <strong className="text-white">{fatpTotal !== null ? `${fatpTotal}%` : '--'}</strong>
                          </span>
                          <span className="text-slate-400">
                            FATP CUM: <strong className="text-sky-300">{fatpCumVal !== null ? `${fatpCumVal}%` : '--'}</strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4 shadow-lg space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <AlertOctagon className="w-4 h-4 text-rose-400" />
                <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                  Top Failures &amp; Root Causes
                </h3>
              </div>
              <span className="text-[10px] font-mono text-rose-300 bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 rounded">
                {hasLiveAuthorizedData ? 'Authorized' : 'Locked'}
              </span>
            </div>

            {!hasLiveAuthorizedData ? (
              <div className="p-6 text-center text-xs text-slate-400 space-y-2 bg-[#12141c] rounded-lg border border-slate-800">
                <Lock className="w-5 h-5 text-rose-400 mx-auto" />
                <p>Top Failures hidden until authorized dashboard data is available.</p>
              </div>
            ) : (() => {
              const liveTopStations = adjustedLiveModels
                .filter((m) => m.status !== 'Locked')
                .flatMap((m) =>
                  getAdjustedModelTopIssues(m, yieldBasisMode).map((it) => ({
                    model: m.model,
                    color: m.color,
                    ...it,
                  }))
                )
                .sort((a, b) => b.failRate - a.failRate)
                .slice(0, 5);

              if (liveTopStations.length > 0) {
                const catMaxFail = liveTopStations[0]?.failRate || 0.01;
                return (
                  <div className="space-y-2.5 text-xs">
                    {liveTopStations.map((item, idx) => {
                      const fillPct = Math.max(
                        12,
                        Math.min(100, Math.round((item.failRate / catMaxFail) * 92))
                      );
                      const rateLabel = formatTopIssueRate(item);
                      return (
                        <div
                          key={`${item.model}-${item.station}-${idx}`}
                          className="p-2 rounded-lg bg-[#12141c] border border-slate-800 space-y-1.5"
                          title={`${item.model} · ${item.station} · ${rateLabel}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 truncate min-w-0">
                              <span
                                className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold text-white shrink-0"
                                style={{ backgroundColor: item.color }}
                              >
                                {item.model}
                              </span>
                              <span className="text-slate-100 font-mono font-semibold truncate">
                                {item.station}
                              </span>
                            </div>
                            <span className="shrink-0 bg-indigo-950/70 border border-indigo-500/30 text-indigo-200 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded whitespace-nowrap leading-none">
                              {rateLabel}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-800/80 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 via-violet-500 to-blue-500 transition-all duration-500"
                              style={{ width: `${fillPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              }

              return (
                <div className="space-y-2 text-xs">
                  {TOP_DEFECTS.slice(0, 5).map((d, idx) => (
                    <div key={d.id} className="p-2 rounded-lg bg-[#12141c] border border-slate-800 flex items-center justify-between">
                      <div className="flex items-center gap-2 truncate max-w-[240px]">
                        <span className="text-slate-500 font-mono text-[10px]">#{idx + 1}</span>
                        <span className="text-slate-200 font-medium truncate" title={d.code}>{d.code}</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono">
                        <span className="text-amber-300 font-bold">{d.count} u</span>
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                          {d.category}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. ACCESS-GATED TELEMETRY SECTIONS                                        */}
      {/* ========================================================================= */}
      {!hasLiveAuthorizedData ? (
        <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-8 text-center shadow-lg space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 mx-auto flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-white">
            Factory Telemetry &amp; Bonepile Inventory Locked
          </h3>
          <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
            To protect confidential production yields and defect records, this dashboard never displays hardcoded numbers when Google Sheets access is missing. Authorize your Google account and ensure it has viewer access to the linked spreadsheet.
          </p>
        </div>
      ) : isSingleModelDetailView ? null : (
        <>
          <div
            className={
              isChartFullscreen
                ? 'fixed inset-0 z-50 bg-[#0b0e14] p-4 sm:p-6 flex flex-col space-y-3 overflow-y-auto'
                : 'bg-[#181a24] border border-slate-700/60 rounded-xl p-4 sm:p-5 shadow-lg space-y-3'
            }
            onMouseEnter={() => {
              if (!isChartFullscreen) setIsTrendHovered(true);
            }}
            onMouseLeave={() => setIsTrendHovered(false)}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-2.5 border-b border-slate-800">
              <div>
                <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-blue-400" />
                  <span>FATP Yield vs Target</span>
                  {sliderModels.length > 0 && (
                    <span className="text-[10px] font-mono font-semibold text-slate-400 normal-case">
                      ({safeTrendSlideIdx + 1}/{sliderModels.length})
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Weekly Yield Report combo charts across models with configured chart series.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Model Switcher Tabs */}
                {sliderModels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sliderModels.map((m, idx) => {
                      const isActive = idx === safeTrendSlideIdx;
                      const hasChart = extractModelWeeklyTrend(m) !== null;
                      return (
                        <button
                          key={`slide-tab-${m.model}`}
                          type="button"
                          onClick={() => {
                            setHasFocusedTrendModel(true);
                            setTrendSlideIdx(idx);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                            isActive
                              ? 'bg-blue-600/20 border-blue-500 text-white shadow'
                              : 'bg-[#12141c] border-slate-700 text-slate-300 hover:text-white hover:border-slate-500'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: m.color }}
                          />
                          <span>{m.model}</span>
                          <span className={`text-[10px] ${isActive ? 'text-blue-200' : 'text-slate-400'}`}>
                            {m.dailyYield !== null ? `${m.dailyYield}%` : '--'}
                          </span>
                          {hasChart && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-sky-400"
                              title="Weekly Yield Report chart active"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {sliderModels.length > 1 && (
                  <div className="inline-flex items-center gap-1 bg-[#12141c] border border-slate-800 rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setHasFocusedTrendModel(true);
                        setTrendSlideIdx((prev) =>
                          (prev - 1 + sliderModels.length) % sliderModels.length
                        );
                      }}
                      className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Previous model"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsTrendPaused((prev) => !prev)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        isTrendPaused
                          ? 'text-amber-300 bg-amber-500/15'
                          : 'text-emerald-300 bg-emerald-500/15'
                      }`}
                      title={isTrendPaused ? 'Resume auto-slider' : 'Pause auto-slider'}
                    >
                      {isTrendPaused ? (
                        <>
                          <Play className="w-2.5 h-2.5" />
                          <span>Paused</span>
                        </>
                      ) : (
                        <>
                          <Pause className="w-2.5 h-2.5" />
                          <span>Auto</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsChartFullscreen((prev) => !prev)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        isChartFullscreen
                          ? 'text-blue-200 bg-blue-600/30 border border-blue-500/60'
                          : 'text-sky-300 hover:text-white hover:bg-slate-800'
                      }`}
                      title={isChartFullscreen ? 'Exit fullscreen (Esc)' : 'Full screen charts only'}
                    >
                      {isChartFullscreen ? (
                        <>
                          <Minimize2 className="w-3 h-3" />
                          <span>Exit</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3 h-3" />
                          <span>Full</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setHasFocusedTrendModel(true);
                        setTrendSlideIdx((prev) => (prev + 1) % sliderModels.length);
                      }}
                      className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Next model"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {sliderModels.length <= 1 && (
                  <button
                    type="button"
                    onClick={() => setIsChartFullscreen((prev) => !prev)}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                      isChartFullscreen
                        ? 'text-blue-200 bg-blue-600/30 border-blue-500/60'
                        : 'text-sky-300 bg-[#12141c] border-slate-700 hover:text-white hover:border-slate-500'
                    }`}
                    title={isChartFullscreen ? 'Exit fullscreen (Esc)' : 'Full screen charts only'}
                  >
                    {isChartFullscreen ? (
                      <>
                        <Minimize2 className="w-3 h-3" />
                        <span>Exit</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-3 h-3" />
                        <span>Full</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Horizontal Smooth Slider Viewport */}
            <div className={`overflow-hidden rounded-xl ${isChartFullscreen ? 'flex-1 min-h-0 flex' : ''}`}>
              <div
                className={`flex transition-transform duration-500 ease-out ${isChartFullscreen ? 'w-full h-full' : ''}`}
                style={{ transform: `translateX(-${safeTrendSlideIdx * 100}%)` }}
              >
                {sliderModels.map((m) => {
                  const bd = extractModelYieldBreakdown(m);
                  const adjLines = computeAdjustedLineYields(m.failureData, yieldBasisMode);
                  const baseTrend = extractModelWeeklyTrend(m);
                  const adjustedTrend = applyAdjustedLineYieldsToWeeklyTrend(baseTrend, adjLines);
                  return (
                    <div
                      key={`slide-panel-${m.model}`}
                      className={`w-full shrink-0 ${isChartFullscreen ? 'h-full flex flex-col' : ''}`}
                    >
                      <WeeklyTrendComboChart
                        model={m.model}
                        stage={m.stage}
                        color={m.color}
                        targetYield={m.targetYield}
                        cgTargetYield={m.cgTargetYield}
                        bgTargetYield={m.bgTargetYield}
                        dailyYield={adjLines.fatp?.total ?? m.dailyYield}
                        cosmeticYield={adjLines.fatp?.cosmetic ?? m.cosmeticYield}
                        functionYield={adjLines.fatp?.function ?? m.functionYield}
                        yieldCUM={m.yieldCUM}
                        cgDailyYield={adjLines.cg?.total ?? bd.cg.yieldTriplet?.total ?? null}
                        bgDailyYield={adjLines.bg?.total ?? bd.bg.yieldTriplet?.total ?? null}
                        weeklyTrend={adjustedTrend ?? null}
                        weeklyTrendSheet={m.weeklyTrendSheet}
                        weeklyTrendError={m.weeklyTrendError}
                        isFullscreen={isChartFullscreen}
                        themeVariant={themeVariant}
                        accentColor={accentColor}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <FailureListPanel
            models={liveModels}
            topIssuesByModel={Object.fromEntries(
              liveModels.map((lm) => [lm.model, getAdjustedModelTopIssues(lm, yieldBasisMode)])
            )}
            selectedModel={selectedModel}
            yieldBasisMode={yieldBasisMode}
            onChangeYieldBasisMode={setYieldBasisMode}
            isAdminUser={isAdminUser}
            onOpenAdminTab={onOpenAdminTab}
            googleAccessToken={googleAccessToken}
            onGoogleSignIn={onGoogleSignIn ? () => void handleTriggerGoogleSignIn(false) : undefined}
            onSyncNow={() => void onSyncNow()}
            syncing={syncStatus === 'syncing'}
            syncError={displayedError}
          />
        </>
      )}
    </div>
  );
};
