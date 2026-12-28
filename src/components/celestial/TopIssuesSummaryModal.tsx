import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, X, Table2, Search } from 'lucide-react';
import type {
  LiveModelYieldData,
  TopIssueStationItem,
} from '../../services/googleSheetsService';
import {
  buildDetailedTopIssues,
  normalizeStationKey,
  type DetailedTopIssueFailMode,
  type DetailedTopIssueStation,
  type DisplayedFailureRow,
  type StationYieldCategory,
  type YieldBasisMode,
} from '../../utils/failureAdjustment';

type PopupFilterMode = 'ALL' | 'DAY' | 'NIGHT' | 'FAED' | 'PENDING_FA';
type StationCategoryFilter = 'ALL' | StationYieldCategory;

interface TopIssuesSummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  modelLabel: string;
  yieldPct: number | null;
  cosmeticYieldPct?: number | null;
  functionYieldPct?: number | null;
  targetPct: number | null;
  dateLabel: string;
  yieldBasisMode: YieldBasisMode;
  onSelectBasisMode: (mode: YieldBasisMode) => void;
  rows: DisplayedFailureRow[];
  models: LiveModelYieldData[];
  topIssuesByModel?: Record<string, TopIssueStationItem[]>;
}

function formatDateBanner(raw: string): string {
  if (!raw || raw === 'ALL') return 'All Dates';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[2]}/${m[3]}/${m[1]}`;
  return raw;
}

function formatFailModeSummaryLine(fm: DetailedTopIssueFailMode): string {
  const ratePart =
    fm.failRatePct !== null && fm.inputQty
      ? `${fm.failRatePct.toFixed(2)}% ${fm.failCount}F/${fm.inputQty}T`
      : `${fm.failCount}F`;
  const hasShift = fm.dayCount > 0 || fm.nightCount > 0;
  const shiftPart = hasShift ? ` (${fm.dayCount}x D, ${fm.nightCount}x N)` : '';
  const linePart =
    fm.lineCounts.length > 0
      ? ` (${fm.lineCounts.map((l) => `${l.count}x ${l.label}`).join(', ')})`
      : '';
  return `${fm.label}: ${ratePart}${shiftPart}${linePart}`;
}

function getRankCellClass(rank: number): string {
  if (rank === 1) {
    return 'bg-amber-500/25 text-amber-300 border-amber-500/40';
  }
  if (rank === 2) {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  if (rank === 3) {
    return 'bg-amber-500/10 text-amber-200 border-amber-500/30';
  }
  return 'bg-[#12141c] text-slate-300 border-slate-700/60';
}

interface StationFaStats {
  faCount: number;
  failCount: number;
  faRatePct: number;
}

function buildCopyTsv(
  stations: DetailedTopIssueStation[],
  overallFaMap?: Map<string, StationFaStats>
): string {
  const headers = [
    'Rank',
    'Station',
    'Fail Qty',
    'Total input',
    'FR (%)',
    'Failure item',
    'Root cause',
    'RC Category',
    "FA'ed",
  ];
  const esc = (val: string) => `"${val.replace(/"/g, '""')}"`;

  const rows = stations.map((st, idx) => {
    const failureItems = st.failModes.map(formatFailModeSummaryLine).join('\n');
    const rootCauses = st.failModes
      .map((fm) => {
        const hdr = formatFailModeSummaryLine(fm);
        if (fm.rcBreakdown.length === 0) return hdr;
        return [hdr, ...fm.rcBreakdown.map((rc) => `${rc.count}x ${rc.label}`)].join('\n');
      })
      .join('\n');
    const rcCategories = st.failModes
      .map((fm) => {
        const hdr = formatFailModeSummaryLine(fm);
        if (fm.rcCategoryBreakdown.length === 0) return hdr;
        return [
          hdr,
          ...fm.rcCategoryBreakdown.map((cat) => `${cat.count}x ${cat.label}`),
        ].join('\n');
      })
      .join('\n');

    const faStats = overallFaMap?.get(st.stationKey);
    const faRatePct = faStats ? faStats.faRatePct : st.faRatePct;

    return [
      String(idx + 1),
      st.station,
      String(st.failCount),
      st.inputQty !== null ? st.inputQty.toLocaleString() : '--',
      st.failRatePct !== null ? `${st.failRatePct.toFixed(2)}%` : '--',
      esc(failureItems),
      esc(rootCauses),
      esc(rcCategories),
      `${faRatePct.toFixed(2)}%`,
    ].join('\t');
  });

  return [headers.join('\t'), ...rows].join('\n');
}

export const TopIssuesSummaryModal: React.FC<TopIssuesSummaryModalProps> = ({
  isOpen,
  onClose,
  modelLabel,
  yieldPct,
  cosmeticYieldPct = null,
  functionYieldPct = null,
  targetPct,
  dateLabel,
  yieldBasisMode,
  onSelectBasisMode,
  rows,
  models,
  topIssuesByModel,
}) => {
  const [filterMode, setFilterMode] = useState<PopupFilterMode>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<StationCategoryFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  // Build station -> 'cos' | 'func' lookup from column DK (stationMetrics)
  const categoryMaps = useMemo(() => {
    const exactByModel = new Map<string, Map<string, StationYieldCategory>>();
    const strippedByModel = new Map<string, Map<string, StationYieldCategory | null>>();
    const globalExact = new Map<string, StationYieldCategory | null>();
    const globalStripped = new Map<string, StationYieldCategory | null>();
    let hasAnyTag = false;

    const strip = (k: string) => k.replace(/^(?:fatp|sa|fg|pack)/, '');

    for (const m of models) {
      const metrics = m.failureData?.stationMetrics || [];
      if (metrics.length === 0) continue;
      const eMap = new Map<string, StationYieldCategory>();
      const sMap = new Map<string, StationYieldCategory | null>();
      for (const sm of metrics) {
        if (sm.category !== 'cos' && sm.category !== 'func') continue;
        hasAnyTag = true;
        eMap.set(sm.stationKey, sm.category);

        if (!globalExact.has(sm.stationKey)) globalExact.set(sm.stationKey, sm.category);
        else if (globalExact.get(sm.stationKey) !== sm.category) globalExact.set(sm.stationKey, null);

        const sk = strip(sm.stationKey);
        if (sk && sk !== sm.stationKey) {
          if (!sMap.has(sk)) sMap.set(sk, sm.category);
          else if (sMap.get(sk) !== sm.category) sMap.set(sk, null);

          if (!globalStripped.has(sk)) globalStripped.set(sk, sm.category);
          else if (globalStripped.get(sk) !== sm.category) globalStripped.set(sk, null);
        }
      }
      exactByModel.set(m.model, eMap);
      strippedByModel.set(m.model, sMap);
    }

    return { exactByModel, strippedByModel, globalExact, globalStripped, hasAnyTag };
  }, [models]);

  const lookupStationCategory = useCallback(
    (modelCode: string | undefined, rawStation: string | undefined): StationYieldCategory | null => {
      const stKey = normalizeStationKey(rawStation);
      if (!stKey) return null;
      const stripped = stKey.replace(/^(?:fatp|sa|fg|pack)/, '');

      if (modelCode) {
        const eMap = categoryMaps.exactByModel.get(modelCode);
        if (eMap?.has(stKey)) return eMap.get(stKey) || null;
        if (stripped && eMap?.has(stripped)) return eMap.get(stripped) || null;

        const sMap = categoryMaps.strippedByModel.get(modelCode);
        if (stripped && sMap?.has(stripped)) return sMap.get(stripped) || null;
      }

      const gExact = categoryMaps.globalExact.get(stKey);
      if (gExact === 'cos' || gExact === 'func') return gExact;
      if (stripped) {
        const gStrip = categoryMaps.globalStripped.get(stripped);
        if (gStrip === 'cos' || gStrip === 'func') return gStrip;
      }
      return null;
    },
    [categoryMaps]
  );

  const isFaFilterActive = filterMode === 'FAED' || filterMode === 'PENDING_FA';

  // Keep rows before FA filter so FA'ed rate always reflects each station's overall rate under Has FA / Pending FA
  const rowsBeforeFaFilter = useMemo(() => {
    return rows.filter((row) => {
      if (categoryFilter !== 'ALL') {
        const rowCat = lookupStationCategory(row.model, row.station);
        if (rowCat !== categoryFilter) return false;
      }
      const rawShift = (row.shift || '').trim();
      if (filterMode === 'DAY' && !/^d(ay)?$/i.test(rawShift)) return false;
      if (filterMode === 'NIGHT' && !/^n(ight)?$/i.test(rawShift)) return false;
      return true;
    });
  }, [rows, categoryFilter, filterMode, lookupStationCategory]);

  const stationOverallFaMap = useMemo(() => {
    const map = new Map<string, StationFaStats>();
    for (const row of rowsBeforeFaFilter) {
      const stKey = normalizeStationKey(row.station) || 'unknown';
      let cur = map.get(stKey);
      if (!cur) {
        cur = { faCount: 0, failCount: 0, faRatePct: 0 };
        map.set(stKey, cur);
      }
      cur.failCount++;
      if ((row.rc || '').trim() || (row.rcCategory || '').trim()) {
        cur.faCount++;
      }
    }
    for (const stats of map.values()) {
      stats.faRatePct =
        stats.failCount > 0 ? Number(((stats.faCount / stats.failCount) * 100).toFixed(2)) : 0;
    }
    return map;
  }, [rowsBeforeFaFilter]);

  // Filter at INDIVIDUAL FAILURE ROW level BEFORE grouping so Day / Night / Has FA / Pending FA / Cosmetic / Function
  // recompute Fail Qty, FR (%), Failure items, Root cause, and RC Category accurately!
  const filteredRows = useMemo(() => {
    if (!isFaFilterActive) return rowsBeforeFaFilter;
    return rowsBeforeFaFilter.filter((row) => {
      const hasFa = Boolean((row.rc || '').trim() || (row.rcCategory || '').trim());
      if (filterMode === 'FAED' && !hasFa) return false;
      if (filterMode === 'PENDING_FA' && hasFa) return false;
      return true;
    });
  }, [rowsBeforeFaFilter, filterMode, isFaFilterActive]);

  const recomputedStations = useMemo(
    () => buildDetailedTopIssues(filteredRows, models, topIssuesByModel),
    [filteredRows, models, topIssuesByModel]
  );

  const filteredStations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return recomputedStations;
    return recomputedStations.filter((st) => {
      if (st.station.toLowerCase().includes(q)) return true;
      return st.failModes.some(
        (fm) =>
          fm.label.toLowerCase().includes(q) ||
          fm.rcBreakdown.some((rc) => rc.label.toLowerCase().includes(q)) ||
          fm.rcCategoryBreakdown.some((c) => c.label.toLowerCase().includes(q))
      );
    });
  }, [recomputedStations, searchTerm]);

  const totals = useMemo(() => {
    let totalFails = 0;
    let totalFa = 0;
    let totalFaDenom = 0;
    let totalRcCat = 0;
    for (const st of filteredStations) {
      totalFails += st.failCount;
      if (isFaFilterActive) {
        const overall = stationOverallFaMap.get(st.stationKey);
        totalFa += overall ? overall.faCount : st.faCount;
        totalFaDenom += overall ? overall.failCount : st.failCount;
      } else {
        totalFa += st.faCount;
        totalFaDenom += st.failCount;
      }
      for (const fm of st.failModes) {
        for (const c of fm.rcCategoryBreakdown) {
          totalRcCat += c.count;
        }
      }
    }
    const faPct = totalFaDenom > 0 ? (totalFa / totalFaDenom) * 100 : 0;
    return { totalFails, totalFa, totalFaDenom, totalRcCat, faPct };
  }, [filteredStations, isFaFilterActive, stationOverallFaMap]);

  if (!isOpen) return null;

  const activeYieldPct =
    categoryFilter === 'cos'
      ? cosmeticYieldPct
      : categoryFilter === 'func'
        ? functionYieldPct
        : yieldPct;
  const activeYieldLabel =
    categoryFilter === 'cos'
      ? 'Cosmetic'
      : categoryFilter === 'func'
        ? 'Function'
        : 'Total';
  const isYieldOnTarget =
    categoryFilter === 'ALL' && activeYieldPct !== null && targetPct !== null
      ? activeYieldPct >= targetPct
      : true;

  const handleCopyTable = async () => {
    try {
      await navigator.clipboard.writeText(
        buildCopyTsv(filteredStations, isFaFilterActive ? stationOverallFaMap : undefined)
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`[${modelLabel}] FA Result Summary`}
    >
      <div
        className="w-full max-w-[96vw] max-h-[93vh] bg-[#181a24] border border-slate-700/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Executive Summary Banner */}
        <div className="px-4 py-2.5 bg-[#1c202e] border-b border-slate-700/80 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex items-center gap-2 pr-1">
              <Table2 className="w-4 h-4 text-sky-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-white tracking-tight whitespace-nowrap">
                [{modelLabel}] FA Result Summary
              </h2>
            </div>

            {/* Yield KPI Cell */}
            <div
              className={`px-3 py-1 rounded-lg border font-mono text-sm font-extrabold tabular-nums whitespace-nowrap flex items-center gap-1.5 ${
                activeYieldPct === null
                  ? 'bg-[#12141c] border-slate-700 text-slate-300'
                  : categoryFilter === 'cos'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : categoryFilter === 'func'
                      ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                      : isYieldOnTarget
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
              }`}
              title={`${activeYieldLabel} Yield (${yieldBasisMode})${
                categoryFilter === 'ALL' && targetPct !== null ? ` vs Target ≥ ${targetPct}%` : ''
              }`}
            >
              {categoryFilter !== 'ALL' && (
                <span className="text-[10px] font-semibold uppercase opacity-85">
                  {activeYieldLabel}
                </span>
              )}
              <span>{activeYieldPct !== null ? `${activeYieldPct.toFixed(2)}%` : '--'}</span>
            </div>

            {/* Date Cell */}
            <div className="px-3 py-1 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-300 font-mono text-xs sm:text-sm font-bold tabular-nums whitespace-nowrap">
              {formatDateBanner(dateLabel)}
            </div>

            {/* Cosmetic / Function / All Station Category Selector */}
            <div
              className="flex items-center p-0.5 bg-[#12141c] border border-slate-700/80 rounded-lg text-[11px] font-bold"
              role="group"
              aria-label="Filter stations by Cosmetic or Function"
            >
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'cos', label: 'Cosmetic' },
                  { id: 'func', label: 'Function' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCategoryFilter(opt.id)}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    categoryFilter === opt.id
                      ? opt.id === 'cos'
                        ? 'bg-emerald-600 text-white'
                        : opt.id === 'func'
                          ? 'bg-blue-600 text-white'
                          : 'bg-purple-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Shift / FA Filter Cell */}
            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as PopupFilterMode)}
              aria-label="Filter FA Result Summary"
              className="px-2.5 py-1 rounded-lg bg-purple-500/15 border border-purple-500/35 text-purple-200 font-mono text-xs font-bold focus:outline-none cursor-pointer"
            >
              <option value="ALL">ALL</option>
              <option value="DAY">Day (D)</option>
              <option value="NIGHT">Night (N)</option>
              <option value="FAED">Has FA</option>
              <option value="PENDING_FA">Pending FA</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* INT / EXT Toggle */}
            <div
              className="flex items-center p-0.5 bg-[#12141c] border border-slate-700/80 rounded-lg text-[11px] font-bold font-mono"
              role="group"
              aria-label="Switch INT or EXT mode"
            >
              <button
                type="button"
                onClick={() => onSelectBasisMode('INT')}
                title="INT = System only"
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                  yieldBasisMode === 'INT'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                INT
              </button>
              <button
                type="button"
                onClick={() => onSelectBasisMode('EXT')}
                title="EXT = System + Plus − Minus"
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                  yieldBasisMode === 'EXT'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                EXT
              </button>
            </div>

            {/* Search */}
            <div className="relative w-36 sm:w-44">
              <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search station / RC..."
                className="w-full pl-7 pr-2 py-1 rounded-lg bg-[#12141c] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Copy TSV for Excel / Sheets */}
            <button
              type="button"
              onClick={() => void handleCopyTable()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#12141c] border border-slate-700 hover:border-slate-500 text-xs font-semibold text-slate-200 hover:text-white cursor-pointer transition-colors"
              title="Copy full table (paste directly into Excel / Google Sheets)"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-[#12141c] border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
              aria-label="Close FA Result Summary"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Table Viewport */}
        <div className="flex-1 min-h-0 overflow-auto bg-[#12141c]">
          {filteredStations.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400 space-y-1">
              <p>
                No stations match the active filter ({categoryFilter === 'ALL' ? 'All' : categoryFilter === 'cos' ? 'Cosmetic' : 'Function'} / {filterMode} / {yieldBasisMode}).
              </p>
              {categoryFilter !== 'ALL' && !categoryMaps.hasAnyTag && (
                <p className="text-[11px] text-amber-300">
                  No cos/func classification found from column DK yet — click Sync Now once to pull it.
                </p>
              )}
            </div>
          ) : (
            <table className="w-full min-w-[1260px] border-collapse text-left text-[11.5px] leading-snug">
              <thead className="sticky top-0 z-10 bg-[#181a24]">
                <tr className="bg-sky-500/10 border-b border-slate-700 text-slate-100 font-bold text-[11.5px]">
                  <th className="py-2.5 px-2 text-center border-r border-slate-700/70 w-[56px] whitespace-nowrap">
                    Rank
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-700/70 w-[140px] whitespace-nowrap">
                    Station
                  </th>
                  <th className="py-2.5 px-2.5 text-center border-r border-slate-700/70 w-[68px]">
                    Fail Qty
                  </th>
                  <th className="py-2.5 px-2.5 text-center border-r border-slate-700/70 w-[78px]">
                    Total input
                  </th>
                  <th className="py-2.5 px-2.5 text-center border-r border-slate-700/70 w-[68px]">
                    FR (%)
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-700/70 w-[26%]">
                    Failure item
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-700/70 w-[26%]">
                    Root cause
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-700/70 w-[21%]">
                    RC Category
                  </th>
                  <th className="py-2.5 px-2.5 text-center bg-amber-500/15 text-amber-300 w-[76px] whitespace-nowrap">
                    FA&apos;ed
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/70">
                {filteredStations.map((st, idx) => {
                  const rank = idx + 1;
                  const stCat = lookupStationCategory(st.models[0], st.station);
                  return (
                    <tr
                      key={st.stationKey}
                      className="bg-[#181a24] hover:bg-slate-800/40 transition-colors align-middle"
                    >
                      {/* Rank */}
                      <td
                        className={`py-2.5 px-2 text-center font-mono font-extrabold text-sm border-r ${getRankCellClass(rank)}`}
                      >
                        {rank}
                      </td>

                      {/* Station */}
                      <td className="py-2.5 px-3 text-center border-r border-slate-700/70 font-mono font-bold text-white break-words">
                        <div>{st.station}</div>
                        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
                          {stCat && (
                            <span
                              className={`text-[9.5px] px-1.5 py-0.5 rounded font-semibold uppercase ${
                                stCat === 'cos'
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                              }`}
                            >
                              {stCat === 'cos' ? 'Cos' : 'Func'}
                            </span>
                          )}
                          {modelLabel === 'ALL' && st.models.length > 0 && st.models.length <= 2 && (
                            <span className="text-[10px] font-semibold text-blue-300">
                              {st.models.join('/')}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Fail Qty */}
                      <td className="py-2.5 px-2.5 text-center border-r border-slate-700/70 font-mono font-bold text-rose-300 tabular-nums">
                        {st.failCount.toLocaleString()}
                      </td>

                      {/* Total input */}
                      <td className="py-2.5 px-2.5 text-center border-r border-slate-700/70 font-mono text-slate-200 tabular-nums">
                        {st.inputQty !== null ? st.inputQty.toLocaleString() : '--'}
                      </td>

                      {/* FR (%) */}
                      <td className="py-2.5 px-2.5 text-center border-r border-slate-700/70 font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">
                        {st.failRatePct !== null ? `${st.failRatePct.toFixed(2)}%` : '--'}
                      </td>

                      {/* Failure item */}
                      <td className="py-2.5 px-3 border-r border-slate-700/70 align-top font-mono text-[11px] text-slate-200 space-y-1">
                        {st.failModes.map((fm) => (
                          <div key={`fi-${fm.key}`} className="break-words leading-relaxed">
                            <span className="font-bold text-cyan-300">{fm.label}:</span>{' '}
                            <span className="text-slate-200">
                              {fm.failRatePct !== null && fm.inputQty
                                ? `${fm.failRatePct.toFixed(2)}% ${fm.failCount}F/${fm.inputQty}T`
                                : `${fm.failCount}F`}
                              {(fm.dayCount > 0 || fm.nightCount > 0) &&
                                ` (${fm.dayCount}x D, ${fm.nightCount}x N)`}
                              {fm.lineCounts.length > 0 &&
                                ` (${fm.lineCounts.map((l) => `${l.count}x ${l.label}`).join(', ')})`}
                            </span>
                          </div>
                        ))}
                      </td>

                      {/* Root cause */}
                      <td className="py-2.5 px-3 border-r border-slate-700/70 align-top font-mono text-[11px] text-slate-200 space-y-1.5">
                        {st.failModes.map((fm) => (
                          <div key={`rc-${fm.key}`} className="break-words leading-relaxed">
                            <div>
                              <span className="font-bold text-cyan-300">{fm.label}:</span>{' '}
                              <span className="text-slate-300">
                                {fm.failRatePct !== null && fm.inputQty
                                  ? `${fm.failRatePct.toFixed(2)}% ${fm.failCount}F/${fm.inputQty}T`
                                  : `${fm.failCount}F`}
                                {(fm.dayCount > 0 || fm.nightCount > 0) &&
                                  ` (${fm.dayCount}x D, ${fm.nightCount}x N)`}
                                {fm.lineCounts.length > 0 &&
                                  ` (${fm.lineCounts.map((l) => `${l.count}x ${l.label}`).join(', ')})`}
                              </span>
                            </div>
                            {fm.rcBreakdown.length > 0 && (
                              <div className="pl-3 mt-0.5 space-y-0.5 border-l border-slate-700/70">
                                {fm.rcBreakdown.map((rc) => (
                                  <div key={rc.key} className="text-slate-300 break-words">
                                    <span className="font-bold text-rose-300 tabular-nums">
                                      {rc.count}x
                                    </span>{' '}
                                    <span>{rc.label}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </td>

                      {/* RC Category */}
                      <td className="py-2.5 px-3 border-r border-slate-700/70 align-top font-mono text-[11px] text-slate-200 space-y-1.5">
                        {st.failModes.map((fm) => (
                          <div key={`cat-${fm.key}`} className="break-words leading-relaxed">
                            <div>
                              <span className="font-bold text-cyan-300">{fm.label}:</span>{' '}
                              <span className="text-slate-300">
                                {fm.failRatePct !== null && fm.inputQty
                                  ? `${fm.failRatePct.toFixed(2)}% ${fm.failCount}F/${fm.inputQty}T`
                                  : `${fm.failCount}F`}
                                {(fm.dayCount > 0 || fm.nightCount > 0) &&
                                  ` (${fm.dayCount}x D, ${fm.nightCount}x N)`}
                                {fm.lineCounts.length > 0 &&
                                  ` (${fm.lineCounts.map((l) => `${l.count}x ${l.label}`).join(', ')})`}
                              </span>
                            </div>
                            {fm.rcCategoryBreakdown.length > 0 && (
                              <div className="pl-3 mt-0.5 space-y-0.5 border-l border-slate-700/70">
                                {fm.rcCategoryBreakdown.map((cat) => (
                                  <div key={cat.key} className="text-slate-300 break-words">
                                    <span className="font-bold text-emerald-300 tabular-nums">
                                      {cat.count}x
                                    </span>{' '}
                                    <span>{cat.label}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </td>

                      {/* FA'ed */}
                      {(() => {
                        const displayFa = isFaFilterActive
                          ? (stationOverallFaMap.get(st.stationKey) ?? st)
                          : st;
                        return (
                          <td
                            className="py-2.5 px-2.5 text-center font-mono font-bold tabular-nums bg-amber-500/10 text-amber-300 whitespace-nowrap"
                            title={
                              isFaFilterActive
                                ? `${displayFa.faCount} / ${displayFa.failCount} total station failures have RC or RC Category`
                                : `${displayFa.faCount} / ${displayFa.failCount} failures have RC or RC Category`
                            }
                          >
                            {displayFa.faRatePct.toFixed(2)}%
                          </td>
                        );
                      })()}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2 bg-[#1c202e] border-t border-slate-700/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 shrink-0">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>
              Stations: <strong className="text-white">{filteredStations.length}</strong>
            </span>
            <span>
              Total Fail: <strong className="text-rose-300">{totals.totalFails.toLocaleString()}</strong>
            </span>
            <span>
              FA&apos;ed:{' '}
              <strong className="text-amber-300">
                {totals.totalFa}/{totals.totalFaDenom} ({totals.faPct.toFixed(2)}%)
              </strong>
            </span>
            {totals.totalFa > 0 && totals.totalRcCat === 0 && (
              <span className="text-amber-300">
                · RC Category empty (click Sync Now or verify column header)
              </span>
            )}
          </div>
          <span>
            Mode:{' '}
            <strong className={yieldBasisMode === 'EXT' ? 'text-cyan-300' : 'text-indigo-300'}>
              {yieldBasisMode === 'INT' ? 'INT (System only)' : 'EXT (System + Plus − Minus)'}
            </strong>
          </span>
        </div>
      </div>
    </div>
  );
};
