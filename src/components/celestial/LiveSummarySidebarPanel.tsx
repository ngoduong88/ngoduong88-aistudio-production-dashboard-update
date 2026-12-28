import React, { useState } from 'react';
import {
  AlertTriangle,
  ClipboardList,
  FlaskConical,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Radio,
  Sparkles,
  Sliders,
  History,
} from 'lucide-react';
import {
  WebhookSummaryEntry,
  WebhookSummaryType,
  WsConnectionStatus,
} from '../../services/webhookSummaryService';
import {
  SummaryReportModal,
  cleanSummaryBodyLines,
  cleanSummaryTitle,
  formatSummaryTimeLine,
  isGeneratedFooterLine,
  parseLineDownReport,
  parseFaResultReport,
  groupFaItemsByStation,
} from './SummaryReportModal';

interface LiveSummarySidebarPanelProps {
  summaries: WebhookSummaryEntry[];
  latestLineDown: WebhookSummaryEntry | null;
  latestMil: WebhookSummaryEntry | null;
  latestFaResult: WebhookSummaryEntry | null;
  wsStatus: WsConnectionStatus;
  summaryError?: string | null;
  lastArrivedId: string | null;
  isAdminUser: boolean;
  onOpenAdminWebhook?: () => void;
  onAskCopilot?: () => void;
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const LiveSummarySidebarPanel: React.FC<LiveSummarySidebarPanelProps> = ({
  summaries,
  latestLineDown,
  latestMil,
  latestFaResult,
  wsStatus,
  summaryError = null,
  lastArrivedId,
  isAdminUser,
  onOpenAdminWebhook,
  onAskCopilot,
}) => {
  const [expandedCards, setExpandedCards] = useState<Record<WebhookSummaryType, boolean>>({
    line_down: true,
    mil: true,
    fa_result: true,
  });
  const [modalEntry, setModalEntry] = useState<WebhookSummaryEntry | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const toggleCard = (kind: WebhookSummaryType) => {
    setExpandedCards((prev) => ({
      ...prev,
      [kind]: !prev[kind],
    }));
  };

  const renderSummaryCard = (
    kind: WebhookSummaryType,
    entry: WebhookSummaryEntry | null
  ) => {
    const isLineDown = kind === 'line_down';
    const isFaResult = kind === 'fa_result';
    const isJustArrived = Boolean(entry && entry.id === lastArrivedId);
    const isExpanded = expandedCards[kind];

    const accentBorder = !entry
      ? 'border-slate-800'
      : isJustArrived
        ? isLineDown
          ? 'border-rose-500 ring-1 ring-rose-500/40'
          : isFaResult
            ? 'border-cyan-400 ring-1 ring-cyan-500/40'
            : 'border-indigo-400 ring-1 ring-indigo-500/40'
        : isLineDown
          ? entry.pendingCount && entry.pendingCount > 0
            ? 'border-rose-500/45'
            : 'border-emerald-500/35'
          : isFaResult
            ? entry.pendingCount === 0 && entry.resumedCount && entry.resumedCount > 0
              ? 'border-emerald-500/35'
              : 'border-cyan-500/40'
            : 'border-indigo-500/40';

    const parsedFaResult = isFaResult && entry ? parseFaResultReport(entry) : null;

    const statusBadge = (() => {
      if (!entry) {
        return (
          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9px] font-mono">
            Waiting
          </span>
        );
      }
      if (isLineDown) {
        if (entry.pendingCount !== null && entry.pendingCount > 0) {
          return (
            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[9px] font-bold">
              {entry.pendingCount} Pending
            </span>
          );
        }
        if (entry.pendingCount === 0) {
          return (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold">
              All Resumed
            </span>
          );
        }
        return (
          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-bold">
            Updated
          </span>
        );
      }
      if (isFaResult) {
        const ongoing = entry.pendingCount ?? parsedFaResult?.ongoingCount ?? 0;
        const closed = entry.resumedCount ?? parsedFaResult?.closedCount ?? 0;
        const total = entry.ongoingIssueCount ?? parsedFaResult?.items.length ?? 0;
        if (ongoing > 0) {
          return (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-bold tabular-nums">
              {ongoing} Ongoing
            </span>
          );
        }
        if (closed > 0 && ongoing === 0) {
          return (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold tabular-nums">
              All Closed
            </span>
          );
        }
        if (total > 0) {
          return (
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 text-[9px] font-bold tabular-nums">
              {total} Issues
            </span>
          );
        }
        return (
          <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 text-[9px] font-bold">
            Updated
          </span>
        );
      }
      if (entry.ongoingIssueCount !== null) {
        return (
          <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 text-[9px] font-bold">
            {entry.ongoingIssueCount} Issues
          </span>
        );
      }
      return (
        <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 text-[9px] font-bold">
          Updated
        </span>
      );
    })();

    const cleanedBodyLines = entry
      ? cleanSummaryBodyLines(entry.bodyLines).filter((l) => !isGeneratedFooterLine(l))
      : [];
    const timeLine = entry
      ? formatSummaryTimeLine(entry.subtitle, entry.bodyLines, entry.receivedAt)
      : '';
    const parsedLineDown = isLineDown && entry ? parseLineDownReport(entry) : null;
    const inlinePending = parsedLineDown?.pendingIncidents || [];
    const inlineFaGroups = parsedFaResult ? groupFaItemsByStation(parsedFaResult.items) : [];
    const previewLines =
      cleanedBodyLines.length > 0
        ? cleanedBodyLines.slice(0, 4)
        : entry
          ? [cleanSummaryTitle(entry.title, kind)]
          : [];

    const cardLabel = isLineDown
      ? 'Line Down Summary'
      : isFaResult
        ? 'FA Result Summary'
        : 'MIL Summary';

    return (
      <div
        className={`rounded-xl bg-[#12141c] border ${accentBorder} transition-all duration-300 overflow-hidden`}
      >
        {/* Card Header */}
        <div
          onClick={() => toggleCard(kind)}
          className={`px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
            isLineDown
              ? 'bg-rose-500/10 hover:bg-rose-500/15'
              : isFaResult
                ? 'bg-cyan-500/10 hover:bg-cyan-500/15'
                : 'bg-indigo-500/10 hover:bg-indigo-500/15'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {isLineDown ? (
              <AlertTriangle
                className={`w-3.5 h-3.5 shrink-0 ${
                  entry?.status === 'resolved'
                    ? 'text-emerald-400'
                    : entry?.pendingCount && entry.pendingCount > 0
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }`}
              />
            ) : isFaResult ? (
              <FlaskConical className="w-3.5 h-3.5 shrink-0 text-cyan-400" />
            ) : (
              <ClipboardList className="w-3.5 h-3.5 shrink-0 text-indigo-400" />
            )}
            <span className="text-[11px] font-bold text-white truncate">
              {cardLabel}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isJustArrived && (
              <span className="px-1 py-0.5 rounded bg-cyan-500 text-slate-950 text-[8px] font-black uppercase animate-pulse">
                NEW
              </span>
            )}
            {statusBadge}
            {isExpanded ? (
              <ChevronUp className="w-3 h-3 text-slate-400" />
            ) : (
              <ChevronDown className="w-3 h-3 text-slate-400" />
            )}
          </div>
        </div>

        {/* Card Body */}
        {isExpanded && (
          <div className="p-2.5 space-y-2 text-[11px]">
            {!entry ? (
              <p className="text-[10px] text-slate-500 leading-relaxed">
                {isFaResult
                  ? 'Listening only for "FA RESULT SUMMARY" updates from your debugging group.'
                  : `Listening on webhook for ${isLineDown ? 'Line Down' : 'MIL'} report from Apps Script.`}
              </p>
            ) : (
              <>
                {isLineDown && inlinePending.length > 0 ? (
                  <div className="space-y-1.5">
                    {inlinePending.map((inc, idx) => (
                      <div
                        key={`${inc.ticketId || inc.model || 'p'}-${idx}`}
                        className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2 space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 min-w-0">
                            {inc.ticketId && (
                              <span className="px-1 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[8.5px] font-mono font-bold tabular-nums shrink-0">
                                {inc.ticketId}
                              </span>
                            )}
                            {inc.model && (
                              <span className="px-1 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 text-[8.5px] font-mono font-bold shrink-0">
                                {inc.model}
                              </span>
                            )}
                            <span className="text-[10px] font-semibold text-white truncate">
                              {inc.locationParts.join(' / ') || 'Pending'}
                            </span>
                          </div>
                          {inc.duration && (
                            <span className="text-[9px] font-mono text-rose-300 font-bold shrink-0">
                              {inc.duration}
                            </span>
                          )}
                        </div>
                        {inc.descriptionParts[0] && (
                          <p className="text-[9.5px] text-slate-300 leading-snug line-clamp-2 break-words">
                            {inc.descriptionParts[0]}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : isFaResult && inlineFaGroups.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5 text-[10px] text-slate-400">
                      <span className="tabular-nums font-semibold text-slate-300">
                        {inlineFaGroups.length} station(s) · {parsedFaResult?.items.length ?? 0} issue(s)
                      </span>
                      <span className="tabular-nums">
                        <span className="text-amber-300 font-semibold">
                          {parsedFaResult?.ongoingCount ?? 0} ongoing
                        </span>
                        {' · '}
                        <span className="text-emerald-300 font-semibold">
                          {parsedFaResult?.closedCount ?? 0} closed
                        </span>
                      </span>
                    </div>
                    {inlineFaGroups.slice(0, 3).map((group) => (
                      <div
                        key={group.key}
                        className={`rounded-lg border p-2 space-y-0.5 ${
                          group.status === 'closed'
                            ? 'bg-emerald-500/10 border-emerald-500/25'
                            : 'bg-cyan-500/10 border-cyan-500/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="px-1 py-0.5 rounded bg-slate-800/80 border border-slate-700/70 text-[8.5px] font-bold text-slate-200 tabular-nums shrink-0">
                              {group.totalUnits}x
                            </span>
                            {group.model && (
                              <span className="px-1 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 text-[8.5px] font-mono font-bold shrink-0">
                                {group.model}
                              </span>
                            )}
                            {group.station && (
                              <span className="text-[9.5px] font-bold text-white truncate">
                                {group.station}
                              </span>
                            )}
                          </div>
                          <span
                            className={`px-1 py-0.5 rounded text-[8.5px] font-bold uppercase shrink-0 ${
                              group.status === 'closed'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-amber-500/20 text-amber-300'
                            }`}
                          >
                            {group.status === 'closed' ? 'closed' : 'ongoing'}
                          </span>
                        </div>
                        <p className="text-[9.5px] text-slate-300 leading-snug line-clamp-2 break-words">
                          {group.summaryHeadline}
                        </p>
                      </div>
                    ))}
                    {inlineFaGroups.length > 3 && (
                      <p className="text-[10px] text-slate-500 font-mono">
                        +{inlineFaGroups.length - 3} more station(s)...
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {previewLines.map((line, i) => (
                      <p
                        key={i}
                        className="text-[10.5px] text-slate-300 leading-snug line-clamp-2 break-words"
                      >
                        {line}
                      </p>
                    ))}
                    {cleanedBodyLines.length > 4 && (
                      <p className="text-[10px] text-slate-500 font-mono">
                        +{cleanedBodyLines.length - 4} more lines...
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between pt-0.5">
                  <button
                    type="button"
                    onClick={() => setModalEntry(entry)}
                    className="text-[10px] font-semibold text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Maximize2 className="w-2.5 h-2.5" />
                    <span>View full report</span>
                  </button>
                  {onAskCopilot && (
                    <button
                      type="button"
                      onClick={onAskCopilot}
                      className="text-[10px] font-semibold text-fuchsia-400 hover:text-fuchsia-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Sparkles className="w-2.5 h-2.5" />
                      <span>Ask AI</span>
                    </button>
                  )}
                </div>

                {timeLine && (
                  <div className="border-t border-slate-800 pt-1.5">
                    <p className="text-[9.5px] text-slate-400 leading-snug break-words tabular-nums">
                      {timeLine}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="pt-3 border-t border-slate-800 space-y-2.5">
      {/* Section Header */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <Radio
            className={`w-3.5 h-3.5 ${
              wsStatus === 'live'
                ? 'text-emerald-400 animate-pulse'
                : 'text-amber-400'
            }`}
          />
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
            Chat Group Summaries
          </span>
        </div>
        <span
          className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
            wsStatus === 'live'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
          }`}
          title="Real-time Firestore & Webhook sync status"
        >
          {wsStatus === 'live' ? 'LIVE' : 'SYNCING'}
        </span>
      </div>

      {/* 3 Dedicated Summary Cards */}
      <div className="space-y-2">
        {renderSummaryCard('line_down', latestLineDown)}
        {renderSummaryCard('mil', latestMil)}
        {renderSummaryCard('fa_result', latestFaResult)}
      </div>

      {summaryError && (
        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/35 text-[10px] text-rose-300 leading-snug break-words">
          {summaryError}
        </div>
      )}

      {/* Webhook History Toggle & Admin Shortcut */}
      <div className="flex items-center justify-between px-1 pt-0.5">
        {summaries.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="text-[10px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <History className="w-3 h-3" />
            <span>{showHistory ? 'Hide history' : `History (${summaries.length})`}</span>
          </button>
        ) : (
          <span className="text-[10px] text-slate-500">No webhook pushes yet</span>
        )}

        {isAdminUser && onOpenAdminWebhook && (
          <button
            type="button"
            onClick={onOpenAdminWebhook}
            className="text-[10px] font-semibold text-amber-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
          >
            <Sliders className="w-2.5 h-2.5" />
            <span>Webhook</span>
          </button>
        )}
      </div>

      {showHistory && summaries.length > 0 && (
        <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
          {summaries.slice(0, 10).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setModalEntry(item)}
              className="w-full text-left px-2 py-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-800 flex items-center justify-between gap-2 cursor-pointer transition-colors"
            >
              <div className="min-w-0">
                <span
                  className={`text-[9px] font-bold uppercase mr-1.5 ${
                    item.type === 'line_down'
                      ? 'text-rose-400'
                      : item.type === 'fa_result'
                        ? 'text-cyan-400'
                        : 'text-indigo-400'
                  }`}
                >
                  {item.type === 'line_down' ? 'DOWN' : item.type === 'fa_result' ? 'FA' : 'MIL'}
                </span>
                <span className="text-[10px] text-slate-200 truncate block">
                  {cleanSummaryTitle(item.title, item.type)}
                </span>
              </div>
              <span className="text-[9px] font-mono text-slate-500 shrink-0">
                {formatRelativeTime(item.receivedAt)}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Structured Full Report Modal */}
      {modalEntry && (
        <SummaryReportModal
          entry={modalEntry}
          onClose={() => setModalEntry(null)}
          onAskCopilot={onAskCopilot}
        />
      )}
    </div>
  );
};
