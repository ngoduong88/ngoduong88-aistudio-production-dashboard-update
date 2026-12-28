import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
  MinusCircle,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Table2,
  X,
} from 'lucide-react';
import type {
  LiveModelYieldData,
  TopIssueStationItem,
} from '../../services/googleSheetsService';
import {
  DetailedTopIssueStation,
  FailureStatusFilter,
  YieldBasisMode,
  buildDetailedTopIssues,
  computeAdjustedLineYields,
  formatDetailedStationReportText,
  getDisplayedFailureRows,
  getFailureFieldMappings,
  getFailureRowFailMode,
  normalizeStationKey,
  resolveDefaultFailureDate,
} from '../../utils/failureAdjustment';
import { TopIssuesSummaryModal } from './TopIssuesSummaryModal';

interface FailureListPanelProps {
  models: LiveModelYieldData[];
  topIssuesByModel?: Record<string, TopIssueStationItem[]>;
  selectedModel: string;
  yieldBasisMode: YieldBasisMode;
  onChangeYieldBasisMode?: (mode: YieldBasisMode) => void;
  isAdminUser?: boolean;
  onOpenAdminTab?: () => void;
  googleAccessToken?: string | null;
  onGoogleSignIn?: () => void;
  onSyncNow?: () => void;
  syncing?: boolean;
  syncError?: string | null;
  embedded?: boolean;
}

interface FailurePanelPrefs {
  panelModel?: string;
  statusFilter?: FailureStatusFilter;
  showExtraCols?: boolean;
}

const PANEL_PREFS_STORAGE_KEY = 'fih_failure_panel_prefs_v1';

function loadPanelPrefs(): FailurePanelPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PANEL_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as FailurePanelPrefs;
  } catch {
    return {};
  }
}

export const FailureListPanel: React.FC<FailureListPanelProps> = ({
  models,
  topIssuesByModel,
  selectedModel,
  yieldBasisMode,
  onChangeYieldBasisMode,
  isAdminUser = false,
  onOpenAdminTab,
  googleAccessToken = null,
  onGoogleSignIn,
  onSyncNow,
  syncing = false,
  syncError = null,
  embedded = false,
}) => {
  const initialPrefs = useMemo(() => loadPanelPrefs(), []);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FailureStatusFilter>(() => {
    const saved = initialPrefs.statusFilter;
    if (saved === 'int' || saved === 'ext' || saved === 'plus' || saved === 'minus') {
      return saved;
    }
    return yieldBasisMode === 'INT' ? 'int' : 'ext';
  });
  // Always start on the current date on page load (do not restore old date from localStorage)
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [panelModel, setPanelModel] = useState<string>(() => {
    if (selectedModel && selectedModel !== 'ALL') return selectedModel;
    return typeof initialPrefs.panelModel === 'string' && initialPrefs.panelModel
      ? initialPrefs.panelModel
      : 'ALL';
  });
  const [showExtraCols, setShowExtraCols] = useState<boolean>(
    () => Boolean(initialPrefs.showExtraCols) // Default: hidden (false)
  );
  const [expandedStations, setExpandedStations] = useState<Set<string>>(() => new Set());
  const [didInitExpand, setDidInitExpand] = useState(false);
  const [activeIssueFilter, setActiveIssueFilter] = useState<{
    stationKey: string;
    stationLabel: string;
    failModeKey?: string;
    failModeLabel?: string;
  } | null>(null);
  const [copiedStationKey, setCopiedStationKey] = useState<string | null>(null);
  const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);

  const prevYieldBasisRef = useRef<YieldBasisMode>(yieldBasisMode);
  const prevParentModelRef = useRef<string>(selectedModel);

  // Persist last viewed selections (except date, which always resets to current day on reload)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: FailurePanelPrefs = {
        panelModel,
        statusFilter,
        showExtraCols,
      };
      window.localStorage.setItem(PANEL_PREFS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [panelModel, statusFilter, showExtraCols]);

  // Only sync top-bar INT/EXT changes after mount (don't overwrite saved Plus/Minus)
  useEffect(() => {
    if (prevYieldBasisRef.current === yieldBasisMode) return;
    prevYieldBasisRef.current = yieldBasisMode;
    setStatusFilter((prev) =>
      prev === 'plus' || prev === 'minus'
        ? prev
        : yieldBasisMode === 'INT'
          ? 'int'
          : 'ext'
    );
  }, [yieldBasisMode]);

  // Only override saved panelModel when the parent dashboard's selectedModel actively changes
  useEffect(() => {
    if (prevParentModelRef.current === selectedModel) return;
    prevParentModelRef.current = selectedModel;
    setPanelModel(selectedModel || 'ALL');
  }, [selectedModel]);

  const availableModels = useMemo(() => {
    const out: string[] = [];
    for (const m of models) {
      if (m.failureData?.hasData && !out.includes(m.model)) {
        out.push(m.model);
      }
    }
    return out;
  }, [models]);

  const effectiveModel =
    panelModel !== 'ALL' && availableModels.length > 0 && !availableModels.includes(panelModel)
      ? 'ALL'
      : panelModel;

  const relevantModels = useMemo(
    () =>
      models.filter(
        (m) => (effectiveModel === 'ALL' || m.model === effectiveModel) && m.failureData?.hasData
      ),
    [models, effectiveModel]
  );

  const availableDates = useMemo(() => {
    const s = new Set<string>();
    for (const m of relevantModels) {
      m.failureData?.availableDates.forEach((d) => s.add(d));
    }
    return Array.from(s).sort((a, b) => b.localeCompare(a));
  }, [relevantModels]);

  const defaultCutoffDate = useMemo(
    () => resolveDefaultFailureDate(relevantModels, availableDates),
    [relevantModels, availableDates]
  );

  // If user previously picked a date that is no longer available under the active model/sync, fall back to auto (current date)
  useEffect(() => {
    if (
      selectedDate &&
      selectedDate !== 'ALL' &&
      availableDates.length > 0 &&
      !availableDates.includes(selectedDate)
    ) {
      setSelectedDate('');
    }
  }, [availableDates, selectedDate]);

  const summaryStats = useMemo(() => {
    let plusCount = 0;
    let minusCount = 0;
    let yesCount = 0;
    let noCount = 0;
    let hasPmTable = false;

    for (const m of relevantModels) {
      const fd = m.failureData;
      if (!fd) continue;
      if (fd.hasPlusMinusTable) hasPmTable = true;
      plusCount += fd.activePlusCount;
      minusCount += fd.activeMinusCount;
      if (fd.sheetToggleYes === true) yesCount++;
      if (fd.sheetToggleYes === false) noCount++;
    }

    const toggleSummary =
      yesCount > 0 && noCount === 0
        ? 'YES'
        : noCount > 0 && yesCount === 0
          ? 'NO'
          : yesCount > 0 && noCount > 0
            ? 'MIXED'
            : null;

    return { plusCount, minusCount, net: plusCount - minusCount, toggleSummary, hasPmTable };
  }, [relevantModels]);

  const effectiveDate = selectedDate || defaultCutoffDate;

  const effectiveRowMode: YieldBasisMode =
    statusFilter === 'int' ? 'INT' : statusFilter === 'ext' ? 'EXT' : yieldBasisMode;

  const allDisplayedRows = useMemo(
    () =>
      getDisplayedFailureRows(
        models,
        effectiveModel,
        effectiveRowMode,
        effectiveDate,
        statusFilter,
        searchQuery
      ),
    [models, effectiveModel, effectiveRowMode, effectiveDate, statusFilter, searchQuery]
  );

  const activeCountedRows = useMemo(() => {
    if (statusFilter === 'int' || statusFilter === 'ext') {
      return allDisplayedRows.filter((row) => !row.isExcludedInMode);
    }
    return allDisplayedRows;
  }, [allDisplayedRows, statusFilter]);

  const excludedMinusCount = useMemo(() => {
    if (statusFilter !== 'ext') return 0;
    return allDisplayedRows.filter((row) => row.isExcludedInMode && row.displayKind === 'minus').length;
  }, [allDisplayedRows, statusFilter]);

  const detailedTopIssues = useMemo(
    () => buildDetailedTopIssues(activeCountedRows, models, topIssuesByModel),
    [activeCountedRows, models, topIssuesByModel]
  );

  const popupModelMeta = useMemo(() => {
    if (effectiveModel === 'ALL') {
      return {
        yieldPct: null as number | null,
        cosmeticYieldPct: null as number | null,
        functionYieldPct: null as number | null,
        targetPct: null as number | null,
      };
    }
    const target = models.find((m) => m.model === effectiveModel);
    if (!target) {
      return {
        yieldPct: null as number | null,
        cosmeticYieldPct: null as number | null,
        functionYieldPct: null as number | null,
        targetPct: null as number | null,
      };
    }
    const adj = computeAdjustedLineYields(target.failureData, yieldBasisMode);
    return {
      yieldPct: adj.fatp?.total ?? target.dailyYield ?? null,
      cosmeticYieldPct: adj.fatp?.cosmetic ?? target.cosmeticYield ?? null,
      functionYieldPct: adj.fatp?.function ?? target.functionYield ?? null,
      targetPct: target.targetYield ?? null,
    };
  }, [effectiveModel, models, yieldBasisMode]);

  // Auto-expand the top station on initial data load so users immediately see fail modes & RCs
  useEffect(() => {
    if (detailedTopIssues.length === 0) return;
    if (!didInitExpand) {
      const initialKeys = detailedTopIssues
        .slice(0, detailedTopIssues.length <= 2 ? detailedTopIssues.length : 1)
        .map((st) => st.stationKey);
      setExpandedStations(new Set(initialKeys));
      setDidInitExpand(true);
    }
  }, [detailedTopIssues, didInitExpand]);

  // Clear cross-filter if the selected station no longer exists under the active filters
  useEffect(() => {
    if (!activeIssueFilter) return;
    const stillExists = detailedTopIssues.some(
      (st) => st.stationKey === activeIssueFilter.stationKey
    );
    if (!stillExists) {
      setActiveIssueFilter(null);
    }
  }, [detailedTopIssues, activeIssueFilter]);

  const tableRows = useMemo(() => {
    if (!activeIssueFilter) return allDisplayedRows;
    return allDisplayedRows.filter((row) => {
      const stKey = normalizeStationKey(row.station) || 'unknown';
      if (stKey !== activeIssueFilter.stationKey) return false;
      if (activeIssueFilter.failModeKey) {
        const fmKey = getFailureRowFailMode(row).toLowerCase();
        return fmKey === activeIssueFilter.failModeKey;
      }
      return true;
    });
  }, [allDisplayedRows, activeIssueFilter]);

  const toggleStationExpanded = (stationKey: string) => {
    setExpandedStations((prev) => {
      const next = new Set(prev);
      if (next.has(stationKey)) next.delete(stationKey);
      else next.add(stationKey);
      return next;
    });
  };

  const handleCopyStation = async (
    e: React.MouseEvent,
    station: DetailedTopIssueStation
  ) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(formatDetailedStationReportText(station));
      setCopiedStationKey(station.stationKey);
      window.setTimeout(() => {
        setCopiedStationKey((cur) => (cur === station.stationKey ? null : cur));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const allStationsExpanded =
    detailedTopIssues.length > 0 &&
    detailedTopIssues.every((st) => expandedStations.has(st.stationKey));

  const hasAnyFailureConfig = models.some((m) => Boolean(m.failureData));

  const detectedMappings = useMemo(
    () => getFailureFieldMappings(models),
    [models]
  );
  const uniqueFailureFieldSummary = useMemo(() => {
    const map = new Map<string, { label: string; cellRef: string }>();
    for (const f of detectedMappings.failureFields) {
      map.set(`${f.label}::${f.cellRef}`, { label: f.label, cellRef: f.cellRef });
    }
    return Array.from(map.values());
  }, [detectedMappings.failureFields]);
  const uniquePmFieldSummary = useMemo(() => {
    const map = new Map<string, { label: string; cellRef: string }>();
    for (const f of detectedMappings.plusMinusFields) {
      map.set(`${f.label}::${f.cellRef}`, { label: f.label, cellRef: f.cellRef });
    }
    return Array.from(map.values());
  }, [detectedMappings.plusMinusFields]);
  const hasMappedFailureFields =
    uniqueFailureFieldSummary.length > 0 || uniquePmFieldSummary.length > 0;

  return (
    <div
      className={
        embedded
          ? 'pt-4 border-t border-slate-800 space-y-3'
          : 'bg-[#181a24] border border-slate-700/60 rounded-xl p-4 sm:p-5 shadow-lg space-y-3'
      }
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2 flex-wrap">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <h3 className="text-xs font-bold text-white uppercase tracking-wider">
            Failure List
          </h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-semibold tabular-nums">
            {activeCountedRows.length.toLocaleString()}{' '}
            {activeCountedRows.length === 1 ? 'failure' : 'failures'}
          </span>
          {excludedMinusCount > 0 && (
            <span
              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 font-semibold tabular-nums"
              title="Minus rows are displayed dimmed below for audit, not counted in EXT failures or Top Issues"
            >
              -{excludedMinusCount} excluded
            </span>
          )}
          {summaryStats.toggleSummary && (
            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded font-semibold border ${
                summaryStats.toggleSummary === 'YES'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : summaryStats.toggleSummary === 'NO'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
              title={
                summaryStats.toggleSummary === 'YES'
                  ? 'DM7 = YES (Sheet values currently include Plus/Minus = EXT)'
                  : summaryStats.toggleSummary === 'NO'
                    ? 'DM7 = NO (Sheet values are raw system = INT)'
                    : 'Different models have different DM7 states'
              }
            >
              DM7: {summaryStats.toggleSummary}
            </span>
          )}
          {summaryStats.hasPmTable && (
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono px-2 py-0.5 rounded bg-[#12141c] border border-slate-700/80 tabular-nums">
              <span className="text-rose-300 font-bold">+{summaryStats.plusCount}</span>
              <span className="text-slate-600">/</span>
              <span className="text-emerald-300 font-bold">-{summaryStats.minusCount}</span>
              <span className="text-slate-400">
                (Net {summaryStats.net >= 0 ? `+${summaryStats.net}` : summaryStats.net})
              </span>
            </span>
          )}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Model filter */}
          {!embedded && availableModels.length > 0 && (
            <div className="relative flex items-center">
              <Layers className="w-3 h-3 text-slate-400 absolute left-2.5 pointer-events-none" />
              <select
                value={effectiveModel}
                onChange={(e) => setPanelModel(e.target.value)}
                aria-label="Filter failure list by model"
                className="pl-7 pr-2.5 py-1 text-[11px] font-mono bg-[#12141c] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="ALL">All Models ({availableModels.length})</option>
                {availableModels.map((modelCode) => (
                  <option key={modelCode} value={modelCode}>
                    {modelCode}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Date filter (from column 2: Date) */}
          {availableDates.length > 0 && (
            <div className="relative flex items-center">
              <Calendar className="w-3 h-3 text-slate-400 absolute left-2.5 pointer-events-none" />
              <select
                value={effectiveDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Filter failure list by date"
                className="pl-7 pr-2.5 py-1 text-[11px] font-mono bg-[#12141c] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="ALL">All Dates</option>
                {availableDates.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Status filter pills: INT (System only) / EXT (System + Plus + Minus) / Plus / Minus */}
          <div className="flex items-center p-0.5 bg-[#12141c] border border-slate-800 rounded-lg text-[10.5px] font-semibold">
            {(
              [
                { id: 'int', label: 'INT', title: 'INT = System failures only' },
                { id: 'ext', label: 'EXT', title: 'EXT = System + Plus − Minus' },
                { id: 'plus', label: 'Plus', title: 'Only Plus failures' },
                { id: 'minus', label: 'Minus', title: 'Only Minus failures' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.title}
                onClick={() => {
                  setStatusFilter(opt.id);
                  if (opt.id === 'int' && onChangeYieldBasisMode) {
                    onChangeYieldBasisMode('INT');
                  } else if (opt.id === 'ext' && onChangeYieldBasisMode) {
                    onChangeYieldBasisMode('EXT');
                  }
                }}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                  statusFilter === opt.id
                    ? opt.id === 'plus'
                      ? 'bg-rose-600 text-white'
                      : opt.id === 'minus'
                        ? 'bg-emerald-600 text-white'
                        : opt.id === 'ext'
                          ? 'bg-cyan-600 text-white'
                          : 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Direct toggle button for Station_ID, Line, Shift, Time, WO columns (hidden by default) */}
          <button
            type="button"
            onClick={() => setShowExtraCols((prev) => !prev)}
            aria-pressed={showExtraCols}
            title={
              showExtraCols
                ? 'Hide Station_ID, Line, Shift, Time, WO columns'
                : 'Show Station_ID, Line, Shift, Time, WO columns'
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-semibold border cursor-pointer transition-colors ${
              showExtraCols
                ? 'bg-blue-600/20 border-blue-500/50 text-blue-200'
                : 'bg-[#12141c] border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'
            }`}
          >
            {showExtraCols ? (
              <Eye className="w-3 h-3" />
            ) : (
              <EyeOff className="w-3 h-3" />
            )}
            <span>Show/Hide More</span>
          </button>

          {/* Search */}
          <div className="relative w-48 sm:w-56">
            <Search className="w-3 h-3 absolute left-2.5 top-2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search all columns..."
              className="w-full pl-8 pr-2.5 py-1 text-xs bg-[#12141c] border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      </div>

      {/* Table / Empty state */}
      {!hasAnyFailureConfig ? (
        <div className="rounded-lg border border-slate-800 bg-[#12141c] p-6 text-center space-y-2.5">
          {hasMappedFailureFields ? (
            <>
              <p className="text-xs font-semibold text-slate-200">
                {googleAccessToken
                  ? 'Ready to sync live Failure List & Special adjustments'
                  : 'Connect Google Sheets to load live Failure List'}
              </p>
              <p className="text-[11px] text-slate-400 max-w-xl mx-auto leading-relaxed">
                Detected{' '}
                {uniqueFailureFieldSummary.map((f, i) => (
                  <React.Fragment key={`fl-${i}`}>
                    {i > 0 && ', '}
                    <span className="text-slate-200 font-medium">{f.label}</span> (
                    <code className="font-mono text-sky-300">{f.cellRef}</code>)
                  </React.Fragment>
                ))}
                {uniqueFailureFieldSummary.length > 0 && uniquePmFieldSummary.length > 0 && ' & '}
                {uniquePmFieldSummary.map((f, i) => (
                  <React.Fragment key={`pm-${i}`}>
                    {i > 0 && ', '}
                    <span className="text-slate-200 font-medium">{f.label}</span> (
                    <code className="font-mono text-rose-300">{f.cellRef}</code>)
                  </React.Fragment>
                ))}
                .{' '}
                {googleAccessToken
                  ? 'Click Sync Now to pull rows and apply DM7 INT/EXT adjustments.'
                  : 'Sign in with Google Sheets once on this browser to load and cache rows.'}
              </p>
              {syncError && (
                <p className="text-[11px] text-rose-400 max-w-xl mx-auto">{syncError}</p>
              )}
              <div className="flex items-center justify-center gap-2 pt-0.5">
                {!googleAccessToken && onGoogleSignIn && (
                  <button
                    type="button"
                    onClick={onGoogleSignIn}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    <span>Connect Google Sheets</span>
                  </button>
                )}
                {googleAccessToken && onSyncNow && (
                  <button
                    type="button"
                    onClick={onSyncNow}
                    disabled={syncing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
                    <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="text-xs font-semibold text-slate-200">
                No live failure list synced yet
              </p>
              <p className="text-[11px] text-slate-400 max-w-xl mx-auto leading-relaxed">
                Map <code className="font-mono text-sky-300">EG7:EW6500</code> (Failure List) and{' '}
                <code className="font-mono text-rose-300">DM7:EE150</code> (Faiure List Special) in
                Admin, then connect Google Sheets to sync live failures and INT/EXT adjustments.
              </p>
              {isAdminUser && onOpenAdminTab && (
                <button
                  type="button"
                  onClick={onOpenAdminTab}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer transition-colors"
                >
                  <Sliders className="w-3 h-3" />
                  <span>Open Admin Mapping</span>
                </button>
              )}
            </>
          )}
        </div>
      ) : allDisplayedRows.length === 0 ? (
        <div className="rounded-lg border border-slate-800 bg-[#12141c] p-6 text-center text-xs text-slate-400">
          No failure rows match the selected model, date ({effectiveDate}), or filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(350px,430px)_minmax(0,1fr)] gap-4 items-start">
          {/* LEFT: Detailed Top Issues (Station -> Fail Mode -> Shift/Line -> RC) */}
          <div className="rounded-lg border border-slate-800 bg-[#12141c] flex flex-col max-h-[540px] overflow-hidden">
            <div className="px-3 py-2 bg-[#1c202e] border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <BarChart3 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-[11px] font-bold text-slate-200 uppercase tracking-wider truncate">
                  Detailed Top Issues
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/70 tabular-nums shrink-0">
                  {detailedTopIssues.length}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeIssueFilter && (
                  <button
                    type="button"
                    onClick={() => setActiveIssueFilter(null)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-600/20 text-blue-300 border border-blue-500/40 text-[10px] font-semibold cursor-pointer hover:bg-blue-600/30"
                    title="Clear table filter"
                  >
                    <X className="w-2.5 h-2.5" />
                    <span>Clear</span>
                  </button>
                )}
                {detailedTopIssues.some((st) => st.inputQty === null) &&
                  googleAccessToken &&
                  onSyncNow && (
                    <button
                      type="button"
                      onClick={onSyncNow}
                      disabled={syncing}
                      title="Sync sheets to load input qty for all stations"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 text-[10px] font-semibold cursor-pointer hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-2.5 h-2.5 ${syncing ? 'animate-spin' : ''}`} />
                      <span>Sync input</span>
                    </button>
                  )}
                {detailedTopIssues.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (allStationsExpanded) {
                        setExpandedStations(new Set());
                      } else {
                        setExpandedStations(
                          new Set(detailedTopIssues.map((st) => st.stationKey))
                        );
                      }
                    }}
                    className="text-[10px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer whitespace-nowrap"
                  >
                    {allStationsExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsSummaryModalOpen(true)}
                  title="Open full FA Result Summary table"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/35 text-[10px] font-semibold cursor-pointer hover:bg-sky-500/25 transition-colors whitespace-nowrap"
                >
                  <Table2 className="w-2.5 h-2.5" />
                  <span>Full table</span>
                </button>
              </div>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-800/80 flex-1">
              {detailedTopIssues.map((st) => {
                const isExpanded = expandedStations.has(st.stationKey);
                const isStationSelected =
                  activeIssueFilter?.stationKey === st.stationKey &&
                  !activeIssueFilter.failModeKey;
                return (
                  <div key={st.stationKey} className="bg-[#12141c]">
                    {/* Station Header */}
                    <div
                      onClick={() => toggleStationExpanded(st.stationKey)}
                      className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isStationSelected
                          ? 'bg-blue-500/15'
                          : 'hover:bg-slate-800/45'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveIssueFilter((prev) =>
                              prev?.stationKey === st.stationKey && !prev.failModeKey
                                ? null
                                : { stationKey: st.stationKey, stationLabel: st.station }
                            );
                          }}
                          title="Click to filter Failure List by this station"
                          className="text-[11.5px] font-mono font-bold text-white hover:text-cyan-300 truncate cursor-pointer text-left"
                        >
                          {st.station}
                        </button>
                        {effectiveModel === 'ALL' &&
                          st.models.length > 0 &&
                          st.models.length <= 2 && (
                            <span className="text-[9.5px] font-mono px-1 py-0.5 rounded bg-slate-800 text-blue-300 border border-slate-700/70 shrink-0">
                              {st.models.join('/')}
                            </span>
                          )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="text-[10.5px] font-mono font-bold text-rose-300 tabular-nums"
                          title={
                            st.inputSource === 'model'
                              ? 'Fail rate calculated using model inputQty'
                              : st.inputSource === 'station'
                                ? 'Fail rate calculated using station inputQty'
                                : 'No inputQty available for this station'
                          }
                        >
                          {st.failRatePct !== null && st.inputQty
                            ? `${st.failRatePct.toFixed(2)}% `
                            : ''}
                          {st.failCount}F
                          {st.inputQty ? `/${st.inputQty}T` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => void handleCopyStation(e, st)}
                          title="Copy station detailed breakdown"
                          className="p-1 rounded hover:bg-slate-700/60 text-slate-400 hover:text-white cursor-pointer transition-colors"
                        >
                          {copiedStationKey === st.stationKey ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Fail Mode Breakdown */}
                    {isExpanded && (
                      <div className="px-3 pb-2.5 pt-1 space-y-1.5 border-t border-slate-800/50 bg-[#0f1118]">
                        {st.failModes.map((fm) => {
                          const isFmActive =
                            activeIssueFilter?.stationKey === st.stationKey &&
                            activeIssueFilter.failModeKey === fm.key;
                          const hasShift = fm.dayCount > 0 || fm.nightCount > 0;
                          const shiftText = hasShift
                            ? `(${fm.dayCount}x D, ${fm.nightCount}x N)`
                            : '';
                          const lineText =
                            fm.lineCounts.length > 0
                              ? `(${fm.lineCounts
                                  .map((l) => `${l.count}x ${l.label}`)
                                  .join(', ')})`
                              : '';

                          return (
                            <div
                              key={fm.key}
                              onClick={() =>
                                setActiveIssueFilter((prev) =>
                                  prev?.stationKey === st.stationKey &&
                                  prev.failModeKey === fm.key
                                    ? null
                                    : {
                                        stationKey: st.stationKey,
                                        stationLabel: st.station,
                                        failModeKey: fm.key,
                                        failModeLabel: fm.label,
                                      }
                                )
                              }
                              title="Click to filter Failure List by this fail mode"
                              className={`rounded-md px-2 py-1.5 cursor-pointer transition-colors border ${
                                isFmActive
                                  ? 'bg-blue-500/15 border-blue-500/50'
                                  : 'bg-transparent border-transparent hover:bg-slate-800/40 hover:border-slate-800'
                              }`}
                            >
                              <div className="text-[11px] font-mono leading-snug break-words">
                                <span className="font-bold text-cyan-300">{fm.label}:</span>{' '}
                                <span className="font-semibold text-amber-300 tabular-nums">
                                  {fm.failRatePct !== null ? `${fm.failRatePct.toFixed(2)}% ` : ''}
                                  {fm.failCount}F
                                  {fm.inputQty ? `/${fm.inputQty}T` : ''}
                                </span>
                                {shiftText && (
                                  <span className="text-slate-300 tabular-nums"> {shiftText}</span>
                                )}
                                {lineText && (
                                  <span className="text-slate-400 tabular-nums"> {lineText}</span>
                                )}
                              </div>

                              {fm.rcBreakdown.length > 0 && (
                                <div className="mt-1 pl-2.5 ml-0.5 border-l border-slate-700/80 space-y-0.5">
                                  {fm.rcBreakdown.map((rc) => {
                                    const showCat =
                                      Boolean(rc.rcCategory) &&
                                      !rc.label
                                        .toLowerCase()
                                        .endsWith(`(${rc.rcCategory!.toLowerCase()})`);
                                    return (
                                      <div
                                        key={rc.key}
                                        className="text-[10.5px] font-mono text-slate-300 leading-snug break-words"
                                      >
                                        <span className="text-rose-300 font-bold tabular-nums">
                                          {rc.count}x
                                        </span>{' '}
                                        <span>{rc.label}</span>
                                        {showCat && (
                                          <span className="text-slate-400">
                                            {' '}
                                            ({rc.rcCategory})
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* RIGHT: Failure List Table (shifted right beside Detailed Top Issues) */}
          <div className="min-w-0 space-y-2">
            {activeIssueFilter && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-blue-500/10 border border-blue-500/35 text-[11px]">
                <span className="text-blue-200 truncate">
                  Filtered by{' '}
                  <strong className="font-mono text-white">
                    {activeIssueFilter.stationLabel}
                  </strong>
                  {activeIssueFilter.failModeLabel && (
                    <>
                      {' '}
                      ›{' '}
                      <strong className="font-mono text-cyan-300">
                        {activeIssueFilter.failModeLabel}
                      </strong>
                    </>
                  )}{' '}
                  <span className="text-slate-400 font-mono">
                    ({tableRows.length} of {allDisplayedRows.length})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveIssueFilter(null)}
                  className="text-blue-300 hover:text-white font-semibold cursor-pointer shrink-0"
                >
                  Show all
                </button>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-slate-800 bg-[#12141c] max-h-[540px] overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#1c202e] text-slate-300 border-b border-slate-800 font-semibold text-[11px]">
                    <th className="py-2 px-2.5 whitespace-nowrap">Status</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Date</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">SN</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Model</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Station</th>
                    {showExtraCols && (
                      <th className="py-2 px-2.5 whitespace-nowrap">Station_ID</th>
                    )}
                    {showExtraCols && (
                      <th className="py-2 px-2.5 whitespace-nowrap">Line</th>
                    )}
                    {showExtraCols && (
                      <th className="py-2 px-2.5 whitespace-nowrap">Shift</th>
                    )}
                    {showExtraCols && (
                      <th className="py-2 px-2.5 whitespace-nowrap">Time</th>
                    )}
                    <th className="py-2 px-2.5 whitespace-nowrap">Key Name</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Item Name</th>
                    <th className="py-2 px-2.5 whitespace-nowrap">Reading (Low / Hi)</th>
                    {showExtraCols && (
                      <th className="py-2 px-2.5 whitespace-nowrap">WorkOrder</th>
                    )}
                    <th className="py-2 px-2.5 whitespace-nowrap">RC / Retest</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-300">
                  {tableRows.map((row) => {
                    const isPlus = row.displayKind === 'plus';
                    const isMinus = row.displayKind === 'minus';
                    const isExcluded = Boolean(row.isExcludedInMode) && (statusFilter === 'ext' || statusFilter === 'int');
                    return (
                      <tr
                        key={row.id}
                        className={`hover:bg-slate-800/40 transition-colors ${isExcluded ? 'opacity-55' : ''}`}
                      >
                        <td className="py-1.5 px-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              isPlus
                                ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                                : isMinus
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                  : 'bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                            title={row.statusNote || undefined}
                          >
                            {isPlus && <PlusCircle className="w-2.5 h-2.5" />}
                            {isMinus && <MinusCircle className="w-2.5 h-2.5" />}
                            <span>
                              {isPlus ? 'Plus' : isMinus ? 'Minus' : row.flag || 'System'}
                            </span>
                          </span>
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-[11px] whitespace-nowrap text-slate-300">
                          {row.date || '--'}
                        </td>
                        <td className={`py-1.5 px-2.5 font-mono font-bold text-white whitespace-nowrap ${isExcluded ? 'line-through' : ''}`}>
                          {row.sn || '--'}
                        </td>
                        <td className="py-1.5 px-2.5 font-semibold text-blue-300 whitespace-nowrap">
                          {row.model}
                        </td>
                        <td
                          className="py-1.5 px-2.5 font-mono text-[11px] text-slate-200 max-w-[190px] truncate"
                          title={row.station}
                        >
                          {row.station || '--'}
                        </td>
                        {showExtraCols && (
                          <td
                            className="py-1.5 px-2.5 font-mono text-[10.5px] text-slate-400 max-w-[190px] truncate"
                            title={row.stationId}
                          >
                            {row.stationId || '--'}
                          </td>
                        )}
                        {showExtraCols && (
                          <td
                            className="py-1.5 px-2.5 font-mono text-[10.5px] text-slate-400 max-w-[170px] truncate"
                            title={row.line}
                          >
                            {row.line || '--'}
                          </td>
                        )}
                        {showExtraCols && (
                          <td className="py-1.5 px-2.5 font-mono text-[10.5px] text-center">
                            {row.shift || '--'}
                          </td>
                        )}
                        {showExtraCols && (
                          <td className="py-1.5 px-2.5 font-mono text-[10.5px] text-slate-400 whitespace-nowrap">
                            {row.time || '--'}
                          </td>
                        )}
                        <td
                          className="py-1.5 px-2.5 font-mono text-[10.5px] text-slate-300 max-w-[180px] truncate"
                          title={row.keyName}
                        >
                          {row.keyName || '--'}
                        </td>
                        <td
                          className="py-1.5 px-2.5 font-mono text-[10.5px] text-slate-300 max-w-[180px] truncate"
                          title={row.itemName}
                        >
                          {row.itemName || '--'}
                        </td>
                        <td
                          className="py-1.5 px-2.5 font-mono text-[10.5px] whitespace-nowrap"
                          title={
                            row.itemName
                              ? `${row.itemName} | Low: ${row.low || '-'} | Hi: ${row.hi || '-'} | Reading: ${row.reading || '-'}`
                              : undefined
                          }
                        >
                          <span className="text-slate-100 font-semibold">
                            {row.reading || '--'}
                          </span>
                          {(row.low || row.hi) && (
                            <span className="text-slate-500 ml-1">
                              ({row.low || '-'} / {row.hi || '-'})
                            </span>
                          )}
                        </td>
                        {showExtraCols && (
                          <td className="py-1.5 px-2.5 font-mono text-[10.5px] text-slate-400 whitespace-nowrap">
                            {row.workOrder || '--'}
                          </td>
                        )}
                        <td className="py-1.5 px-2.5 max-w-[200px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="truncate text-[11px] text-slate-300"
                              title={[row.retest, row.rcCategory, row.rc]
                                .filter(Boolean)
                                .join(' · ')}
                            >
                              {row.rc
                                ? row.rcCategory
                                  ? `${row.rc} (${row.rcCategory})`
                                  : row.rc
                                : row.rcCategory || row.retest || '--'}
                            </span>
                            {row.link && /^https?:\/\//i.test(row.link) && (
                              <a
                                href={row.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-sky-400 hover:text-sky-300 shrink-0"
                                title="Open FA Link"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <TopIssuesSummaryModal
        isOpen={isSummaryModalOpen}
        onClose={() => setIsSummaryModalOpen(false)}
        modelLabel={effectiveModel}
        yieldPct={popupModelMeta.yieldPct}
        cosmeticYieldPct={popupModelMeta.cosmeticYieldPct}
        functionYieldPct={popupModelMeta.functionYieldPct}
        targetPct={popupModelMeta.targetPct}
        dateLabel={effectiveDate}
        yieldBasisMode={yieldBasisMode}
        onSelectBasisMode={(mode) => {
          setStatusFilter(mode === 'INT' ? 'int' : 'ext');
          onChangeYieldBasisMode?.(mode);
        }}
        rows={activeCountedRows}
        models={models}
        topIssuesByModel={topIssuesByModel}
      />
    </div>
  );
};
