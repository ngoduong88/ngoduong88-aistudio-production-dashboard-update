import React, { useMemo, useState, useEffect } from 'react';
import {
  ModelWeeklyTrendData,
  WeeklyTrendPoint,
} from '../../services/googleSheetsService';

export type TrendLineKey = 'fatp' | 'cg' | 'bg';

interface WeeklyTrendComboChartProps {
  model: string;
  stage: string;
  color: string;
  targetYield: number;
  cgTargetYield?: number;
  bgTargetYield?: number;
  dailyYield: number | null;
  cosmeticYield?: number | null;
  functionYield?: number | null;
  yieldCUM?: number | null;
  cgDailyYield?: number | null;
  bgDailyYield?: number | null;
  weeklyTrend: ModelWeeklyTrendData | null;
  weeklyTrendSheet?: string;
  weeklyTrendError?: string | null;
  isFullscreen?: boolean;
  themeVariant?: 'celestial_dark' | 'simple_light' | 'detailed_grid';
  accentColor?: string;
}

const LINE_META: Record<
  TrendLineKey,
  { tabLabel: string; seriesLabel: string; getTitle: (model: string) => string }
> = {
  fatp: {
    tabLabel: 'FATP',
    seriesLabel: 'FATP FPY',
    getTitle: (m) => `${m} VN FATP Overall FPY`,
  },
  cg: {
    tabLabel: 'CG',
    seriesLabel: 'CG FPY',
    getTitle: (m) => `${m} CG Overall FPY`,
  },
  bg: {
    tabLabel: 'BG',
    seriesLabel: 'BG FPY',
    getTitle: (m) => `${m} BG Overall FPY`,
  },
};

function niceCeiling(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 10000;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / exp;
  let niceFrac = 10;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 1.2) niceFrac = 1.2;
  else if (frac <= 1.5) niceFrac = 1.5;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 2.5) niceFrac = 2.5;
  else if (frac <= 3) niceFrac = 3;
  else if (frac <= 4) niceFrac = 4;
  else if (frac <= 5) niceFrac = 5;
  else if (frac <= 6) niceFrac = 6;
  else if (frac <= 8) niceFrac = 8;
  return Math.ceil(niceFrac * exp);
}

function computeSmartInputAxisMax(points: WeeklyTrendPoint[]): number {
  const inputs = points
    .map((p) => p.input)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (inputs.length === 0) return 100000;
  const sorted = [...inputs].sort((a, b) => a - b);
  const maxVal = sorted[sorted.length - 1];
  // Match spreadsheet dual-scale legibility: if massive cumulative columns dwarf weekly/monthly bars,
  // cap the Input Y-axis based on typical operational columns so smaller bars stay cleanly readable.
  if (sorted.length >= 5) {
    const refIdx = Math.max(1, Math.floor(sorted.length * 0.65));
    const upperTypical = sorted[refIdx];
    if (upperTypical > 0 && maxVal > upperTypical * 4) {
      return niceCeiling(upperTypical * 1.45);
    }
  }
  return niceCeiling(maxVal * 1.12);
}

function computePercentBounds(
  points: WeeklyTrendPoint[],
  showCosFunc: boolean
): { minPct: number; maxPct: number; ticks: number[] } {
  const vals: number[] = [];
  points.forEach((p) => {
    if (p.fpy !== null) vals.push(p.fpy);
    if (p.projection !== null) vals.push(p.projection);
    if (showCosFunc) {
      if (p.cosmetic !== null) vals.push(p.cosmetic);
      if (p.functional !== null) vals.push(p.functional);
    }
  });

  if (vals.length === 0) {
    return {
      minPct: 88,
      maxPct: 102,
      ticks: [88, 90, 92, 94, 96, 98, 100, 102],
    };
  }

  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);

  // Unify the right Y-axis baseline at 88% across FATP, CG, and BG for standard high-yield lines (>=85%)
  if (rawMin >= 85 && rawMax <= 102) {
    const minPct = 88;
    const step = 2;
    const maxPct = rawMax > 98 ? 102 : 100;
    const ticks: number[] = [];
    for (let v = minPct; v <= maxPct + 0.001; v += step) {
      ticks.push(Number(v.toFixed(2)));
    }
    return { minPct, maxPct, ticks };
  }

  const rawSpan = Math.max(2, rawMax - rawMin);
  const step = rawSpan > 26 ? 10 : rawSpan > 11 ? 5 : 2;
  let minPct = Math.floor((rawMin - (step === 2 ? 1.5 : 3)) / step) * step;
  minPct = Math.max(0, minPct);

  let maxPct = Math.ceil((rawMax + (step === 2 ? 1.5 : 3)) / step) * step;
  if (maxPct < rawMax + 2.5) {
    maxPct += step;
  }
  if (maxPct - minPct < step * 3) {
    minPct = Math.max(0, maxPct - step * 3);
  }

  const ticks: number[] = [];
  for (let v = minPct; v <= maxPct + 0.001; v += step) {
    ticks.push(Number(v.toFixed(2)));
  }

  return { minPct, maxPct, ticks };
}

function formatCompactInput(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '--';
  return val.toLocaleString();
}

function formatAxisCount(val: number): string {
  if (val === 0) return '0';
  return Math.round(val).toLocaleString();
}

type SeriesLabelKey = 'fpy' | 'proj' | 'cos' | 'func';

interface ColumnLabelItem {
  key: SeriesLabelKey;
  dotY: number;
  text: string;
  className: string;
  y: number;
}

function resolveColumnLabelPositions(
  candidates: Array<Omit<ColumnLabelItem, 'y'>>,
  minY: number,
  maxY: number,
  minGap: number
): ColumnLabelItem[] {
  if (candidates.length === 0) return [];

  const sorted = [...candidates]
    .sort((a, b) => a.dotY - b.dotY)
    .map((item, i, arr) => {
      const preferredOffset = arr.length === 1 ? -10 : i === arr.length - 1 ? 13 : -9;
      return {
        ...item,
        y: Math.min(maxY, Math.max(minY, item.dotY + preferredOffset)),
      };
    });

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].y < sorted[i - 1].y + minGap) {
      sorted[i].y = sorted[i - 1].y + minGap;
    }
  }
  if (sorted[sorted.length - 1].y > maxY) {
    sorted[sorted.length - 1].y = maxY;
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (sorted[i].y > sorted[i + 1].y - minGap) {
        sorted[i].y = sorted[i + 1].y - minGap;
      }
    }
  }
  if (sorted[0].y < minY) {
    sorted[0].y = minY;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].y < sorted[i - 1].y + minGap) {
        sorted[i].y = Math.min(maxY, sorted[i - 1].y + minGap);
      }
    }
  }

  return sorted;
}

export const WeeklyTrendComboChart: React.FC<WeeklyTrendComboChartProps> = ({
  model,
  stage,
  color,
  targetYield,
  cgTargetYield,
  bgTargetYield,
  dailyYield,
  cosmeticYield,
  functionYield,
  yieldCUM,
  cgDailyYield,
  bgDailyYield,
  weeklyTrend,
  weeklyTrendSheet,
  weeklyTrendError,
  isFullscreen = false,
  themeVariant = 'celestial_dark',
  accentColor = '#2563eb',
}) => {
  const isSimpleLight = themeVariant === 'simple_light' || themeVariant === 'detailed_grid';
  const chartHaloColor = isSimpleLight ? '#ffffff' : '#12141c';
  const chartGridColor = isSimpleLight ? '#e2e8f0' : '#1f2535';
  const chartBaselineColor = isSimpleLight ? '#cbd5e1' : '#334155';
  const barTopColor = isSimpleLight ? accentColor : '#38bdf8';
  const barBottomColor = isSimpleLight ? accentColor : '#1e3a8a';
  const fpyStrokeColor = isSimpleLight ? accentColor : '#60a5fa';
  const cosStrokeColor = isSimpleLight ? '#d97706' : '#fbbf24';
  const funcStrokeColor = isSimpleLight ? '#059669' : '#34d399';
  const projStrokeColor = isSimpleLight ? '#e11d48' : '#fb7185';
  const availableLines = useMemo<TrendLineKey[]>(() => {
    if (!weeklyTrend) return [];
    const list: TrendLineKey[] = [];
    if (weeklyTrend.fatp.length > 0) list.push('fatp');
    if (weeklyTrend.cg.length > 0) list.push('cg');
    if (weeklyTrend.bg.length > 0) list.push('bg');
    return list;
  }, [weeklyTrend]);

  const [activeLine, setActiveLine] = useState<TrendLineKey>('fatp');
  const [showCosFunc, setShowCosFunc] = useState<boolean>(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (availableLines.length > 0 && !availableLines.includes(activeLine)) {
      setActiveLine(availableLines[0]);
    }
    setHoverIdx(null);
  }, [model, availableLines, activeLine]);

  const points: WeeklyTrendPoint[] = useMemo(() => {
    if (!weeklyTrend) return [];
    return weeklyTrend[activeLine] || [];
  }, [weeklyTrend, activeLine]);

  const activeTarget =
    activeLine === 'cg'
      ? cgTargetYield ?? null
      : activeLine === 'bg'
      ? bgTargetYield ?? null
      : targetYield;

  // SVG Layout geometry
  const svgWidth = 920;
  const svgHeight = 320;
  const marginLeft = 64;
  const marginRight = 64;
  const marginTop = 26;
  const marginBottom = 42;
  const plotW = svgWidth - marginLeft - marginRight;
  const plotH = svgHeight - marginTop - marginBottom;

  const inputMax = useMemo(() => computeSmartInputAxisMax(points), [points]);
  const { minPct, maxPct, ticks: pctTicks } = useMemo(
    () => computePercentBounds(points, showCosFunc),
    [points, showCosFunc]
  );

  const inputTicks = useMemo(() => {
    const count = 4;
    const arr: number[] = [];
    for (let i = 0; i <= count; i++) {
      arr.push((inputMax * i) / count);
    }
    return arr;
  }, [inputMax]);

  const pctToY = (pct: number): number => {
    const clamped = Math.max(minPct, Math.min(maxPct, pct));
    const ratio = (clamped - minPct) / Math.max(0.0001, maxPct - minPct);
    return marginTop + plotH - ratio * plotH;
  };

  const inputToBarHeight = (inp: number): number => {
    if (inp <= 0 || inputMax <= 0) return 0;
    const ratio = Math.min(1, inp / inputMax);
    return Math.max(3, ratio * plotH);
  };

  const stepW = points.length > 0 ? plotW / points.length : plotW;
  const barW = Math.min(54, Math.max(20, stepW * 0.62));
  const xForIdx = (idx: number) => marginLeft + stepW * idx + stepW / 2;

  const buildPolylinePath = (getter: (p: WeeklyTrendPoint) => number | null): string => {
    let d = '';
    points.forEach((p, idx) => {
      const val = getter(p);
      if (val === null) return;
      const x = xForIdx(idx);
      const y = pctToY(val);
      d += d === '' ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    return d;
  };

  const fpyPath = buildPolylinePath((p) => p.fpy);
  const projPath = buildPolylinePath((p) => p.projection);
  const cosPath = showCosFunc ? buildPolylinePath((p) => p.cosmetic) : '';
  const funcPath = showCosFunc ? buildPolylinePath((p) => p.functional) : '';

  const hoveredPoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const latestPoint = points.length > 0 ? points[points.length - 1] : null;
  const labelFontSize = points.length > 14 ? 8.5 : showCosFunc ? 9.5 : 10.5;
  const barInputFontSize = points.length > 14 ? 8.5 : 9.5;

  const widthPct = Math.max(0, Math.min(100, dailyYield ?? 0));

  const resolvedCgDaily =
    cgDailyYield !== null && cgDailyYield !== undefined
      ? cgDailyYield
      : weeklyTrend && weeklyTrend.cg.length > 0
      ? [...weeklyTrend.cg].reverse().find((p) => p.fpy !== null)?.fpy ?? null
      : null;

  const resolvedBgDaily =
    bgDailyYield !== null && bgDailyYield !== undefined
      ? bgDailyYield
      : weeklyTrend && weeklyTrend.bg.length > 0
      ? [...weeklyTrend.bg].reverse().find((p) => p.fpy !== null)?.fpy ?? null
      : null;

  const showCgBadge = resolvedCgDaily !== null || availableLines.includes('cg');
  const showBgBadge = resolvedBgDaily !== null || availableLines.includes('bg');
  const cgBadgeTarget = cgTargetYield ?? targetYield;
  const bgBadgeTarget = bgTargetYield ?? targetYield;

  const readoutPt = hoveredPoint || latestPoint;
  const readoutInput = readoutPt?.input ?? null;
  const readoutFpy =
    hoveredPoint
      ? hoveredPoint.fpy
      : activeLine === 'fatp'
      ? dailyYield ?? latestPoint?.fpy ?? null
      : latestPoint?.fpy ?? null;
  const readoutCos =
    hoveredPoint
      ? hoveredPoint.cosmetic
      : activeLine === 'fatp'
      ? cosmeticYield ?? latestPoint?.cosmetic ?? null
      : latestPoint?.cosmetic ?? null;
  const readoutFunc =
    hoveredPoint
      ? hoveredPoint.functional
      : activeLine === 'fatp'
      ? functionYield ?? latestPoint?.functional ?? null
      : latestPoint?.functional ?? null;
  const readoutProj = readoutPt?.projection ?? null;
  const readoutTarget = activeLine === 'fatp' ? targetYield : activeTarget ?? targetYield;

  return (
    <div className={`space-y-3 ${isFullscreen ? 'flex flex-col flex-1 min-h-0 h-full' : ''}`}>
      {/* Model Header & Live FPY vs Target Summary Bar (combined with hover readout) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#12141c] border border-slate-800 rounded-xl px-3.5 py-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: color }}
            />
            <span className="text-sm font-black text-white tracking-tight">{model}</span>
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono font-semibold text-slate-300">
              {stage}
            </span>
          </div>

          <div className="h-4 w-px bg-slate-700/80 hidden sm:block" />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-mono tabular-nums">
            <span>
              <span className="text-slate-400">Daily FPY: </span>
              <strong
                className={
                  readoutFpy === null
                    ? 'text-slate-300'
                    : readoutFpy >= readoutTarget
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }
              >
                {readoutFpy !== null ? `${readoutFpy.toFixed(2)}%` : '--'}
              </strong>
            </span>
            {readoutCos !== null && readoutCos !== undefined && (
              <span className="text-slate-400">
                Cos: <strong className="text-amber-300">{readoutCos.toFixed(2)}%</strong>
              </span>
            )}
            {readoutFunc !== null && readoutFunc !== undefined && (
              <span className="text-slate-400">
                Func: <strong className="text-emerald-400">{readoutFunc.toFixed(2)}%</strong>
              </span>
            )}
            {yieldCUM !== null && yieldCUM !== undefined && (
              <span className="text-slate-400">
                CUM: <strong className="text-sky-400">{yieldCUM.toFixed(2)}%</strong>
              </span>
            )}
            <span className="text-slate-400">
              Target: <strong className="text-white">{readoutTarget.toFixed(2)}%</strong>
            </span>
            {readoutInput !== null && (
              <span className="text-slate-400">
                Input: <strong className="text-sky-300">{formatCompactInput(readoutInput)}</strong>
              </span>
            )}
            {readoutProj !== null && (
              <span className="text-slate-400">
                Proj: <strong className="text-rose-400">{readoutProj.toFixed(2)}%</strong>
              </span>
            )}

            {(showCgBadge || showBgBadge) && (
              <>
                <span className="h-3.5 w-px bg-slate-700/80 mx-1 hidden sm:inline-block" />
                <div className="inline-flex items-center gap-2">
                  {showCgBadge && (
                    <button
                      type="button"
                      disabled={!availableLines.includes('cg')}
                      onClick={() => availableLines.includes('cg') && setActiveLine('cg')}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold transition-colors whitespace-nowrap ${
                        activeLine === 'cg'
                          ? 'bg-blue-600/25 border-blue-500/70 text-white'
                          : availableLines.includes('cg')
                          ? 'bg-[#181a24] border-slate-700/80 hover:border-slate-500 cursor-pointer'
                          : 'bg-[#181a24] border-slate-800 cursor-default'
                      }`}
                      title={
                        availableLines.includes('cg')
                          ? `Click to view CG chart${cgTargetYield ? ` (Target: ${cgTargetYield.toFixed(2)}%)` : ''}`
                          : 'CG yield'
                      }
                    >
                      <span className="text-slate-400">CG: </span>
                      <span
                        className={
                          resolvedCgDaily === null
                            ? 'text-slate-300'
                            : resolvedCgDaily >= cgBadgeTarget
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }
                      >
                        {resolvedCgDaily !== null ? `${resolvedCgDaily.toFixed(2)}%` : '--'}
                      </span>
                    </button>
                  )}

                  {showBgBadge && (
                    <button
                      type="button"
                      disabled={!availableLines.includes('bg')}
                      onClick={() => availableLines.includes('bg') && setActiveLine('bg')}
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold transition-colors whitespace-nowrap ${
                        activeLine === 'bg'
                          ? 'bg-blue-600/25 border-blue-500/70 text-white'
                          : availableLines.includes('bg')
                          ? 'bg-[#181a24] border-slate-700/80 hover:border-slate-500 cursor-pointer'
                          : 'bg-[#181a24] border-slate-800 cursor-default'
                      }`}
                      title={
                        availableLines.includes('bg')
                          ? `Click to view BG chart${bgTargetYield ? ` (Target: ${bgTargetYield.toFixed(2)}%)` : ''}`
                          : 'BG yield'
                      }
                    >
                      <span className="text-slate-400">BG: </span>
                      <span
                        className={
                          resolvedBgDaily === null
                            ? 'text-slate-300'
                            : resolvedBgDaily >= bgBadgeTarget
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        }
                      >
                        {resolvedBgDaily !== null ? `${resolvedBgDaily.toFixed(2)}%` : '--'}
                      </span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Line Tabs & Cosmetic/Functional Overlay Toggle */}
        {availableLines.length > 0 && (
          <div className="flex flex-nowrap items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-md bg-[#181a24] border border-slate-800">
              {(['fatp', 'cg', 'bg'] as TrendLineKey[]).map((lineKey) => {
                const enabled = availableLines.includes(lineKey);
                const isActive = activeLine === lineKey;
                return (
                  <button
                    key={lineKey}
                    type="button"
                    disabled={!enabled}
                    onClick={() => setActiveLine(lineKey)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono transition-colors cursor-pointer whitespace-nowrap leading-tight ${
                      !enabled
                        ? 'text-slate-600 cursor-not-allowed'
                        : isActive
                        ? 'bg-blue-600 text-white shadow'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    {LINE_META[lineKey].tabLabel}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowCosFunc((prev) => !prev)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap leading-tight ${
                showCosFunc
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                  : 'bg-[#181a24] border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Overlay Cosmetic & Functional yield lines"
            >
              Cos / Func
            </button>
          </div>
        )}
      </div>

      {/* Progress Bar for current FATP Daily vs Target */}
      <div className="w-full h-1.5 rounded-full bg-[#12141c] overflow-hidden border border-slate-800/80">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${widthPct}%`,
            backgroundColor: (dailyYield ?? 0) >= targetYield ? '#10b981' : '#f59e0b',
          }}
        />
      </div>

      {/* Main Combo Chart Canvas or Empty State */}
      {points.length === 0 ? (
        <div className="rounded-xl bg-[#12141c] border border-dashed border-slate-700/80 px-4 py-8 text-center space-y-1.5">
          <p className="text-xs font-semibold text-slate-200">
            Weekly Yield Report chart is not configured for <span className="font-mono text-white">{model}</span> yet
          </p>
          <p className="text-[11px] text-slate-400 max-w-xl mx-auto leading-relaxed">
            {weeklyTrendError
              ? weeklyTrendError
              : weeklyTrendSheet
              ? `Sheet tab "${weeklyTrendSheet}" had no visible columns synced yet. Click Sync Now or copy the updated Apps Script.`
              : `Currently live for 4CS4 ("Weekly Yield Report"). Enable Trend Chart Tab in Admin settings for other models.`}
          </p>
        </div>
      ) : (
        <div className={`rounded-xl bg-[#12141c] border border-slate-800 p-3 sm:p-4 space-y-2.5 ${isFullscreen ? 'flex flex-col flex-1 min-h-0' : ''}`}>
          {/* Chart Title & Legend Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-black text-white tracking-tight">
                {LINE_META[activeLine].getTitle(model)}
              </h4>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                {points.length} visible cols · {weeklyTrend?.sheetName || 'Weekly Yield Report'}
              </span>
              {activeTarget !== null && (
                <span className="text-[10px] font-mono text-slate-400">
                  Target: <strong className="text-emerald-400">{activeTarget.toFixed(2)}%</strong>
                </span>
              )}
            </div>

            {/* Interactive Legend */}
            <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-rose-400 inline-block" />
                <span>Projection</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex items-center">
                  <span className="w-2.5 h-0.5 bg-blue-400 inline-block" />
                  <span className="w-2 h-2 rounded-full bg-blue-400 -ml-1 inline-block" />
                </span>
                <span className="text-white font-semibold">
                  {LINE_META[activeLine].seriesLabel}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-400/25 border border-sky-400/50 inline-block" />
                <span>Input</span>
              </span>
              {showCosFunc && (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 border-t-2 border-dashed border-amber-400 inline-block" />
                    <span>Cosmetic</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 border-t-2 border-dashed border-emerald-400 inline-block" />
                    <span>Functional</span>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Responsive Dual-Axis SVG Combo Chart */}
          <div className={`w-full overflow-x-auto ${isFullscreen ? 'flex-1 min-h-0 flex items-center' : ''}`}>
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className={`w-full min-w-[640px] select-none ${
                isFullscreen ? 'h-full max-h-[calc(100vh-250px)]' : 'h-auto'
              }`}
              preserveAspectRatio="xMidYMid meet"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id={`barGrad-${model}-${activeLine}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={barTopColor} stopOpacity={isSimpleLight ? '0.24' : '0.32'} />
                  <stop offset="100%" stopColor={barBottomColor} stopOpacity={isSimpleLight ? '0.06' : '0.14'} />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines & Right Y-axis (% Yield) */}
              {pctTicks.map((tickPct) => {
                const y = pctToY(tickPct);
                return (
                  <g key={`pct-${tickPct}`}>
                    <line
                      x1={marginLeft}
                      y1={y}
                      x2={marginLeft + plotW}
                      y2={y}
                      stroke={chartGridColor}
                      strokeDasharray={tickPct === 100 ? '0' : '3 3'}
                      strokeWidth={tickPct === 100 ? 1.2 : 1}
                    />
                    <text
                      x={marginLeft + plotW + 8}
                      y={y + 3.5}
                      textAnchor="start"
                      className="fill-slate-400 text-[10px] font-mono tabular-nums"
                    >
                      {tickPct.toFixed(2)}%
                    </text>
                  </g>
                );
              })}

              {/* Left Y-axis (Input Qty) */}
              {inputTicks.map((tickVal, idx) => {
                const y = marginTop + plotH - (idx / (inputTicks.length - 1)) * plotH;
                return (
                  <text
                    key={`inp-${idx}`}
                    x={marginLeft - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px] font-mono tabular-nums"
                  >
                    {formatAxisCount(tickVal)}
                  </text>
                );
              })}

              {/* Plot Baseline */}
              <line
                x1={marginLeft}
                y1={marginTop + plotH}
                x2={marginLeft + plotW}
                y2={marginTop + plotH}
                stroke={chartBaselineColor}
                strokeWidth="1.2"
              />

              {/* Hover Column Highlight */}
              {hoverIdx !== null && (
                <rect
                  x={marginLeft + stepW * hoverIdx}
                  y={marginTop}
                  width={stepW}
                  height={plotH}
                  fill={barTopColor}
                  fillOpacity="0.07"
                  rx="4"
                />
              )}

              {/* Input Bars + Exact Bottom Input Labels */}
              {points.map((pt, idx) => {
                const cx = xForIdx(idx);
                const barH = pt.input !== null ? inputToBarHeight(pt.input) : 0;
                const barY = marginTop + plotH - barH;
                const isCapped = pt.input !== null && pt.input > inputMax;
                const isHovered = hoverIdx === idx;
                return (
                  <g key={`bar-${pt.label}-${idx}`}>
                    {barH > 0 && (
                      <>
                        <rect
                          x={cx - barW / 2}
                          y={barY}
                          width={barW}
                          height={barH}
                          rx="3"
                          fill={`url(#barGrad-${model}-${activeLine})`}
                          stroke={barTopColor}
                          strokeOpacity={isHovered ? 0.85 : isSimpleLight ? 0.45 : 0.35}
                          strokeWidth={isHovered ? 1.4 : 0.9}
                        />
                        {isCapped && (
                          <line
                            x1={cx - barW / 2 + 2}
                            y1={barY + 1.5}
                            x2={cx + barW / 2 - 2}
                            y2={barY + 1.5}
                            stroke={barTopColor}
                            strokeWidth="2"
                            strokeDasharray="4 2"
                          />
                        )}
                      </>
                    )}
                    {/* Exact Input qty printed at bottom of bar */}
                    {pt.input !== null && (
                      <text
                        x={cx}
                        y={marginTop + plotH - 6}
                        textAnchor="middle"
                        fontSize={barInputFontSize}
                        stroke={chartHaloColor}
                        strokeWidth="3"
                        paintOrder="stroke"
                        className="fill-sky-200 font-mono font-semibold tabular-nums pointer-events-none"
                      >
                        {pt.input.toLocaleString()}
                      </text>
                    )}

                    {/* X-axis Period Label */}
                    <text
                      x={cx}
                      y={marginTop + plotH + 17}
                      textAnchor="middle"
                      className={`text-[10.5px] font-mono ${
                        isHovered ? 'fill-white font-bold' : 'fill-slate-400'
                      }`}
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}

              {/* Optional Cosmetic & Functional Series Lines */}
              {showCosFunc && cosPath && (
                <path
                  d={cosPath}
                  fill="none"
                  stroke={cosStrokeColor}
                  strokeOpacity="0.85"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
              )}
              {showCosFunc && funcPath && (
                <path
                  d={funcPath}
                  fill="none"
                  stroke={funcStrokeColor}
                  strokeOpacity="0.85"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
              )}

              {/* Projection Dashed Target Line */}
              {projPath && (
                <path
                  d={projPath}
                  fill="none"
                  stroke={projStrokeColor}
                  strokeOpacity="0.95"
                  strokeWidth="2"
                  strokeDasharray="6 4"
                />
              )}

              {/* Solid FPY Line */}
              {fpyPath && (
                <path
                  d={fpyPath}
                  fill="none"
                  stroke={fpyStrokeColor}
                  strokeWidth="2.6"
                />
              )}

              {/* Markers & Value Data Labels */}
              {points.map((pt, idx) => {
                const cx = xForIdx(idx);
                const fpyY = pt.fpy !== null ? pctToY(pt.fpy) : null;
                const projY = pt.projection !== null ? pctToY(pt.projection) : null;
                const cosY = showCosFunc && pt.cosmetic !== null ? pctToY(pt.cosmetic) : null;
                const funcY = showCosFunc && pt.functional !== null ? pctToY(pt.functional) : null;
                const isHovered = hoverIdx === idx;

                const prevProj = idx > 0 ? points[idx - 1].projection : null;
                const nextProj = idx < points.length - 1 ? points[idx + 1].projection : null;
                const showProjLabel =
                  pt.projection !== null &&
                  (points.length <= 14 ||
                    isHovered ||
                    idx === 0 ||
                    idx === points.length - 1 ||
                    pt.projection !== prevProj ||
                    pt.projection !== nextProj);

                const labelCandidates: Array<Omit<ColumnLabelItem, 'y'>> = [];
                if (funcY !== null && pt.functional !== null) {
                  labelCandidates.push({
                    key: 'func',
                    dotY: funcY,
                    text: `${pt.functional.toFixed(2)}%`,
                    className: 'fill-emerald-300 font-mono font-semibold tabular-nums pointer-events-none',
                  });
                }
                if (cosY !== null && pt.cosmetic !== null) {
                  labelCandidates.push({
                    key: 'cos',
                    dotY: cosY,
                    text: `${pt.cosmetic.toFixed(2)}%`,
                    className: 'fill-amber-300 font-mono font-semibold tabular-nums pointer-events-none',
                  });
                }
                if (fpyY !== null && pt.fpy !== null) {
                  labelCandidates.push({
                    key: 'fpy',
                    dotY: fpyY,
                    text: `${pt.fpy.toFixed(2)}%`,
                    className: 'fill-blue-300 font-mono font-bold tabular-nums pointer-events-none',
                  });
                }
                if (showProjLabel && projY !== null && pt.projection !== null) {
                  labelCandidates.push({
                    key: 'proj',
                    dotY: projY,
                    text: `${pt.projection.toFixed(2)}%`,
                    className: 'fill-rose-300 font-mono font-semibold tabular-nums pointer-events-none',
                  });
                }

                const resolvedLabels = resolveColumnLabelPositions(
                  labelCandidates,
                  marginTop + 10,
                  marginTop + plotH - 18,
                  labelFontSize + 2
                );

                return (
                  <g key={`pts-${pt.label}-${idx}`}>
                    {cosY !== null && (
                      <circle
                        cx={cx}
                        cy={cosY}
                        r={isHovered ? 3.8 : 2.6}
                        fill={cosStrokeColor}
                        stroke={chartHaloColor}
                        strokeWidth="1"
                      />
                    )}
                    {funcY !== null && (
                      <circle
                        cx={cx}
                        cy={funcY}
                        r={isHovered ? 3.8 : 2.6}
                        fill={funcStrokeColor}
                        stroke={chartHaloColor}
                        strokeWidth="1"
                      />
                    )}

                    {/* Projection Point */}
                    {projY !== null && pt.projection !== null && (
                      <circle
                        cx={cx}
                        cy={projY}
                        r={isHovered ? 3.8 : 2.5}
                        fill={projStrokeColor}
                        stroke={chartHaloColor}
                        strokeWidth="1"
                      />
                    )}

                    {/* FPY Point */}
                    {fpyY !== null && pt.fpy !== null && (
                      <circle
                        cx={cx}
                        cy={fpyY}
                        r={isHovered ? 5 : 3.8}
                        fill={fpyStrokeColor}
                        stroke={chartHaloColor}
                        strokeWidth="1.5"
                      />
                    )}

                    {/* De-conflicted Data Labels for all active lines */}
                    {resolvedLabels.map((lbl) => (
                      <text
                        key={lbl.key}
                        x={cx}
                        y={lbl.y}
                        textAnchor="middle"
                        fontSize={labelFontSize}
                        stroke={chartHaloColor}
                        strokeWidth="3.2"
                        paintOrder="stroke"
                        className={lbl.className}
                      >
                        {lbl.text}
                      </text>
                    ))}

                    {/* Transparent full-column hit target for responsive hover */}
                    <rect
                      x={marginLeft + stepW * idx}
                      y={marginTop}
                      width={stepW}
                      height={plotH + marginBottom}
                      fill="transparent"
                      className="cursor-crosshair"
                      onMouseEnter={() => setHoverIdx(idx)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
};
