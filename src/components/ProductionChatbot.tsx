import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Send,
  Bot,
  User,
  Sparkles,
  X,
  Minimize2,
  Maximize2,
  RefreshCw,
  AlertCircle,
  Zap,
  Copy,
  Check,
  Database,
  Lock,
  ScanEye,
} from 'lucide-react';
import { ChatMessage, ProductionRecord, ProductionKPIs } from '../types';
import type { CopilotLiveContext } from '../utils/copilotContext';
import { AoiInspectionModal } from './AoiInspectionModal';

export type CopilotLanguagePref = 'auto' | 'vi' | 'en';

interface ProductionChatbotProps {
  records: ProductionRecord[];
  kpis: ProductionKPIs;
  activeLineFilter: string;
  activeShiftFilter: string;
  isOpen: boolean;
  onClose: () => void;
  googleAccessToken?: string | null;
  liveContext?: CopilotLiveContext | null;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
  isLightTheme?: boolean;
  isAdminUser?: boolean;
  userEmail?: string | null;
}

function buildGreetingMessage(
  liveContext: CopilotLiveContext | null | undefined,
  langPref: CopilotLanguagePref
): ChatMessage {
  const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (!liveContext) {
    return {
      id: 'msg-0',
      role: 'model',
      content:
        langPref === 'en'
          ? `Hello! I'm **Ask me** — your live production assistant.\n\nAsk me in **English** or **Tiếng Việt** about live yields, top issues, root-cause categories, Line Down & MIL summaries, or the 2027 working calendar.`
          : `Xin chào! Tôi là **Ask me** — trợ lý dữ liệu sản xuất trực tiếp.\n\nBạn có thể hỏi bằng **Tiếng Việt** hoặc **English** về yield, top issues, số lượng *Process issue*, báo cáo Line Down & MIL mới nhất hoặc lịch làm việc 2027.`,
      timestamp,
    };
  }

  const unlockedNames = liveContext.models.filter((m) => !m.locked).map((m) => m.model);
  const lockedNames = liveContext.models.filter((m) => m.locked).map((m) => m.model);
  const failNames = liveContext.models.filter((m) => !m.locked && m.hasFailureRows).map((m) => m.model);
  const sampleModel = failNames[0] || unlockedNames[0] || '4CS4';

  const statusLinesVi = [
    `- **Model mở khóa**: ${unlockedNames.length ? `**${unlockedNames.join(', ')}**` : '*Chưa có model nào được cấp quyền*'}${lockedNames.length ? ` (Khóa: ${lockedNames.join(', ')})` : ''}`,
    `- **Dữ liệu lỗi chi tiết**: ${failNames.length ? `**${failNames.join(', ')}** (${liveContext.counts.totalFailureRowsIndexed.toLocaleString()} dòng)` : '*Chưa tải bảng failure rows trong phiên này — chỉ có Yield / Top Issue / Chat summary*'}`,
    `- **Line Down & MIL**: **${liveContext.counts.chatSummariesCount}** bản tóm tắt mới nhất`,
  ];

  const statusLinesEn = [
    `- **Unlocked Models**: ${unlockedNames.length ? `**${unlockedNames.join(', ')}**` : '*None unlocked for this account*'}${lockedNames.length ? ` (Locked: ${lockedNames.join(', ')})` : ''}`,
    `- **Failure Row Data**: ${failNames.length ? `**${failNames.join(', ')}** (${liveContext.counts.totalFailureRowsIndexed.toLocaleString()} rows indexed)` : '*No raw failure tables loaded in this session — Yield / Top Issue / Chat summaries only*'}`,
    `- **Line Down & MIL**: **${liveContext.counts.chatSummariesCount}** live summaries loaded`,
  ];

  const content =
    langPref === 'en'
      ? `Hello! I'm **Ask me** (English & Tiếng Việt).\n\n### Live Data Connected\n${statusLinesEn.join('\n')}\n\nTry asking: **"Top 10 issues for ${sampleModel}"**, **"How many ${sampleModel} issues today are Process issue?"**, or **"Summarize latest Line Down & MIL"**.`
      : `Xin chào! Tôi là **Ask me** — hỗ trợ song ngữ **Tiếng Việt & English** dựa trực tiếp trên dữ liệu hiện có của bạn.\n\n### Dữ liệu đang kết nối\n${statusLinesVi.join('\n')}\n\nThử hỏi nhanh: **"Top 10 issues của ${sampleModel} là gì?"**, **"Có bao nhiêu issues ${sampleModel} hôm nay là Process issue?"**, hoặc **"Compare FATP yield across models"**.`;

  return {
    id: 'msg-0',
    role: 'model',
    content,
    timestamp,
  };
}

function renderFormattedContent(text: string, isLight: boolean) {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let tableRows: string[][] = [];
  let inTable = false;

  const formatInline = (str: string) => {
    const parts: React.ReactNode[] = [];
    const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(str)) !== null) {
      if (match.index > lastIndex) {
        parts.push(str.substring(lastIndex, match.index));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**')) {
        parts.push(
          <strong key={match.index} className={isLight ? 'font-semibold text-slate-900' : 'font-semibold text-white'}>
            {token.slice(2, -2)}
          </strong>
        );
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parts.push(
          <code
            key={match.index}
            className={
              isLight
                ? 'px-1 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[10.5px] border border-blue-200'
                : 'px-1 py-0.5 rounded bg-blue-950/60 text-blue-300 font-mono text-[10.5px] border border-blue-800/40'
            }
          >
            {token.slice(1, -1)}
          </code>
        );
      } else if (token.startsWith('*') && token.endsWith('*')) {
        parts.push(
          <em key={match.index} className={isLight ? 'italic text-slate-600' : 'italic text-slate-300'}>
            {token.slice(1, -1)}
          </em>
        );
      }
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < str.length) {
      parts.push(str.substring(lastIndex));
    }
    return parts.length ? parts : str;
  };

  const flushTable = (key: string) => {
    if (tableRows.length === 0) return null;
    const headerRow = tableRows[0];
    const dataRows = tableRows
      .slice(1)
      .filter((r) => !r.every((c) => /^[:\-\s]+$/.test(c)));

    const tableEl = (
      <div
        key={key}
        className={`my-2 overflow-x-auto rounded-lg border ${
          isLight ? 'border-slate-200 bg-white' : 'border-slate-600/60 bg-[#1a1f2e]'
        }`}
      >
        <table className="w-full text-left text-[10.5px] border-collapse">
          <thead>
            <tr
              className={
                isLight
                  ? 'bg-slate-100 text-slate-700 border-b border-slate-200'
                  : 'bg-[#2a3147] text-slate-200 border-b border-slate-600/60'
              }
            >
              {headerRow.map((h, i) => (
                <th key={i} className="py-1.5 px-2 font-semibold whitespace-nowrap">
                  {formatInline(h.trim())}
                </th>
              ))}
            </tr>
          </thead>
          <tbody
            className={
              isLight ? 'divide-y divide-slate-100 text-slate-700' : 'divide-y divide-slate-700/50 text-slate-200'
            }
          >
            {dataRows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className={isLight ? 'hover:bg-slate-50 transition-colors' : 'hover:bg-slate-700/25 transition-colors'}
              >
                {row.map((col, cIdx) => (
                  <td key={cIdx} className="py-1.5 px-2 align-top">
                    {formatInline(col.trim())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableRows = [];
    inTable = false;
    return tableEl;
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trim();

    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      inTable = true;
      const cells = trimmed.split('|').slice(1, -1);
      tableRows.push(cells);
      continue;
    } else if (inTable) {
      const tbl = flushTable(`tbl-${idx}`);
      if (tbl) elements.push(tbl);
    }

    if (trimmed === '---') {
      elements.push(
        <hr key={idx} className={`my-2 ${isLight ? 'border-slate-200' : 'border-slate-700/60'}`} />
      );
    } else if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
      const headingText = trimmed.replace(/^#{2,3}\s+/, '');
      elements.push(
        <h4
          key={idx}
          className={`font-bold mt-2 mb-1 text-[11.5px] ${
            isLight ? 'text-slate-900' : 'text-slate-100'
          }`}
        >
          {formatInline(headingText)}
        </h4>
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      elements.push(
        <div key={idx} className="flex items-start gap-1.5 my-0.5">
          <span className={isLight ? 'text-blue-600 mt-0.5' : 'text-blue-400 mt-0.5'}>•</span>
          <span className="leading-relaxed">{formatInline(trimmed.slice(2))}</span>
        </div>
      );
    } else if (/^\d+\.\s/.test(trimmed)) {
      elements.push(
        <div key={idx} className="flex items-start gap-1.5 my-0.5">
          <span
            className={`font-mono text-[10px] mt-0.5 font-bold ${
              isLight ? 'text-indigo-600' : 'text-indigo-400'
            }`}
          >
            {trimmed.match(/^\d+\./)?.[0]}
          </span>
          <span className="leading-relaxed">{formatInline(trimmed.replace(/^\d+\.\s*/, ''))}</span>
        </div>
      );
    } else if (trimmed === '') {
      elements.push(<div key={idx} className="h-1" />);
    } else {
      elements.push(
        <div key={idx} className="leading-relaxed">
          {formatInline(line)}
        </div>
      );
    }
  }

  if (inTable) {
    const tbl = flushTable('tbl-end');
    if (tbl) elements.push(tbl);
  }

  return elements;
}

export const ProductionChatbot: React.FC<ProductionChatbotProps> = ({
  records,
  kpis,
  activeLineFilter,
  activeShiftFilter,
  isOpen,
  onClose,
  googleAccessToken = null,
  liveContext = null,
  initialPrompt = null,
  onConsumeInitialPrompt,
  isLightTheme = false,
  isAdminUser = false,
  userEmail = null,
}) => {
  const [langPref, setLangPref] = useState<CopilotLanguagePref>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fih_copilot_lang');
      if (saved === 'auto' || saved === 'vi' || saved === 'en') return saved;
    }
    return 'auto';
  });
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    buildGreetingMessage(liveContext, 'auto'),
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isAoiModalOpen, setIsAoiModalOpen] = useState(false);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const hasInteractedRef = useRef(false);

  // Refresh initial greeting automatically when liveContext updates BEFORE the user chats
  useEffect(() => {
    if (!hasInteractedRef.current) {
      setMessages([buildGreetingMessage(liveContext, langPref)]);
    }
  }, [liveContext?.counts.unlockedModels, liveContext?.counts.modelsWithFailureRows, liveContext?.counts.chatSummariesCount, langPref]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('fih_copilot_lang', langPref);
    }
  }, [langPref]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen]);

  const sampleModel = useMemo(() => {
    if (!liveContext) return '4CS4';
    const withFail = liveContext.models.find((m) => !m.locked && m.hasFailureRows);
    if (withFail) return withFail.model;
    const unlocked = liveContext.models.find((m) => !m.locked);
    if (unlocked) return unlocked.model;
    return '4CS4';
  }, [liveContext]);

  const suggestedChips = useMemo(() => {
    if (langPref === 'en') {
      return [
        { label: `Top 10 issues (${sampleModel})`, prompt: `What are the top 10 issues for ${sampleModel}?` },
        { label: `Process issues (${sampleModel})`, prompt: `How many ${sampleModel} issues today are Process issue?` },
        { label: 'Compare FATP yield', prompt: 'Compare FATP yield and targets across all unlocked models.' },
        { label: 'Line Down & MIL summary', prompt: 'Summarize the latest Line Down and MIL chat summaries.' },
        { label: '2027 Holiday Schedule', prompt: 'List the major holidays and inventory days in the 2027 working calendar.' },
        { label: '⚡ Test', prompt: 'Test' },
      ];
    }
    return [
      { label: `Top 10 issues ${sampleModel}`, prompt: `Top 10 issues của ${sampleModel} là gì?` },
      { label: `Process issue ${sampleModel}`, prompt: `Có bao nhiêu issues ${sampleModel} hôm nay là Process issue?` },
      { label: 'Compare FATP yield', prompt: 'Compare FATP yield and target gap across all unlocked models.' },
      { label: 'Tóm tắt Line Down & MIL', prompt: 'Tóm tắt báo cáo Line Down và MIL mới nhất giúp tôi.' },
      { label: 'Lịch nghỉ 2027', prompt: 'Tổng hợp các ngày nghỉ lễ và kiểm kê năm 2027.' },
      { label: '⚡ Test', prompt: 'Test' },
    ];
  }, [langPref, sampleModel]);

  const handleSendMessage = async (textToSend?: string) => {
    const prompt = (textToSend ?? input).trim();
    if (!prompt || loading) return;

    hasInteractedRef.current = true;
    setErrorNotice(null);

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: prompt,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!textToSend) setInput('');
    setLoading(true);

    const clientStartTime = performance.now();

    try {
      const productionContext = {
        kpis,
        activeFilters: {
          line: activeLineFilter,
          shift: activeShiftFilter,
        },
        recordsCount: records.length,
        linesSummary: records.slice(0, 20).map((r) => ({
          lineId: r.lineId,
          station: r.station,
          shift: r.shift,
          target: r.targetUnits,
          actual: r.actualUnits,
          passed: r.passedUnits,
          defects: r.defectUnits,
          yieldRatePct: r.yieldRate,
          downtimeMin: r.downtimeMinutes,
          downtimeReason: r.downtimeReason,
          topDefect: r.topDefectCode,
          oeePct: r.oee,
          status: r.status,
        })),
      };

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (googleAccessToken) {
        headers['Authorization'] = `Bearer ${googleAccessToken}`;
      }

      const response = await fetch('/api/production/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: prompt,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          liveContext: liveContext || null,
          productionContext,
          languagePreference: langPref,
        }),
      });

      const clientElapsedMs = Math.round((performance.now() - clientStartTime) * 100) / 100;
      const responseBody = await response.text();
      let data: { reply?: string; latencyMs?: number; error?: string } = {};
      try {
        data = responseBody ? JSON.parse(responseBody) : {};
      } catch {
        const contentType = response.headers.get('content-type') || 'unknown';
        throw new Error(
          responseBody.trimStart().startsWith('<!doctype') || responseBody.trimStart().startsWith('<')
            ? 'The AI chat API returned HTML instead of JSON. Please restart the server so /api/production/chat is active.'
            : `Invalid API response (${contentType}).`
        );
      }

      if (!response.ok) {
        throw new Error(data.error || `Server error (${response.status})`);
      }

      const botMsg: ChatMessage = {
        id: `bot-${Date.now()}`,
        role: 'model',
        content: data.reply || 'No response content returned.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        latencyMs: data.latencyMs ?? clientElapsedMs,
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (err: any) {
      console.error('Chat error:', err);
      const errText = err?.message || 'Unable to reach AI Copilot server.';
      setErrorNotice(errText);
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'model',
          content:
            langPref === 'en'
              ? `Could not complete the request: **${errText}**`
              : `Không thể xử lý yêu cầu lúc này: **${errText}**`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  // Auto-send incoming initialPrompt (e.g., from "Analyze 4CS4" or summary "Ask AI" button)
  useEffect(() => {
    if (isOpen && initialPrompt && initialPrompt.trim() && !loading) {
      const promptToRun = initialPrompt.trim();
      onConsumeInitialPrompt?.();
      void handleSendMessage(promptToRun);
    }
  }, [isOpen, initialPrompt]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const clearChat = () => {
    hasInteractedRef.current = false;
    setMessages([buildGreetingMessage(liveContext, langPref)]);
    setErrorNotice(null);
  };

  if (!isOpen) return null;

  const isLight = isLightTheme;
  const counts = liveContext?.counts;
  const hasFailures = (counts?.modelsWithFailureRows ?? 0) > 0;
  const unlockedCount = counts?.unlockedModels ?? 0;
  const totalModels = counts?.totalConfiguredModels ?? 0;

  return (
    <aside
      className={`fixed z-50 transition-all duration-200 flex flex-col rounded-2xl overflow-hidden border shadow-2xl ${
        isExpanded
          ? 'inset-4 md:inset-8'
          : 'bottom-4 right-4 sm:right-6 w-[94vw] sm:w-[500px] h-[680px] max-h-[90vh]'
      } ${
        isLight
          ? 'bg-white text-slate-900 border-slate-200 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.28)]'
          : 'bg-[#1a1f2e] text-slate-100 border-slate-600/70 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] ring-1 ring-white/10'
      }`}
    >
      {/* Header */}
      <div
        className={`px-4 py-3 flex items-center justify-between gap-2 border-b ${
          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#23293c] border-slate-600/60'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
              isLight
                ? 'bg-blue-600 text-white border-blue-500 shadow-xs'
                : 'bg-blue-500/20 text-blue-300 border-blue-400/40'
            }`}
          >
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3
              className={`text-xs font-bold tracking-tight flex items-center gap-1.5 truncate ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}
            >
              <span>Ask me</span>
              <span
                className={`text-[9.5px] px-1.5 py-0.5 rounded font-semibold border inline-flex items-center gap-1 ${
                  hasFailures
                    ? isLight
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                    : unlockedCount > 0
                      ? isLight
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                      : isLight
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                }`}
              >
                {unlockedCount > 0 ? (
                  <Database className="w-2.5 h-2.5" />
                ) : (
                  <Lock className="w-2.5 h-2.5" />
                )}
                {counts
                  ? hasFailures
                    ? `${unlockedCount}/${totalModels} · Live Failures`
                    : unlockedCount > 0
                      ? `${unlockedCount}/${totalModels} · Yield Only`
                      : `0/${totalModels} Unlocked`
                  : 'EN / VI'}
              </span>
            </h3>
            <p className={`text-[10px] truncate ${isLight ? 'text-slate-500' : 'text-slate-300'}`}>
              {counts
                ? hasFailures
                  ? `${counts.totalFailureRowsIndexed.toLocaleString()} failure rows · ${counts.chatSummariesCount} chat summaries`
                  : `${counts.chatSummariesCount} chat summaries · Ask in EN or Tiếng Việt`
                : 'Bilingual English & Tiếng Việt Analytics'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Language Switch */}
          <div
            className={`flex items-center rounded-lg p-0.5 border text-[10px] font-semibold mr-1 ${
              isLight ? 'bg-slate-200/70 border-slate-300/70' : 'bg-[#171b28] border-slate-600/60'
            }`}
            title="Response language"
          >
            {(['auto', 'vi', 'en'] as CopilotLanguagePref[]).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setLangPref(opt)}
                className={`px-1.5 py-0.5 rounded-md transition-colors cursor-pointer uppercase ${
                  langPref === opt
                    ? isLight
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'bg-blue-600 text-white'
                    : isLight
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt === 'auto' ? 'Auto' : opt}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={clearChat}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              isLight
                ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
            title="Reset conversation"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              isLight
                ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
            title={isExpanded ? 'Collapse' : 'Expand'}
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              isLight
                ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/50'
            }`}
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Suggested Bilingual Quick Prompt Chips */}
      <div
        className={`px-3 py-2 border-b flex items-center gap-1.5 overflow-x-auto text-[11px] ${
          isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-[#1e2436] border-slate-600/50'
        }`}
      >
        <Sparkles className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-blue-600' : 'text-blue-400'}`} />
        {suggestedChips.map((chip, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => handleSendMessage(chip.prompt)}
            disabled={loading}
            className={`whitespace-nowrap px-2.5 py-1 rounded-lg border font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-50 text-[10.5px] ${
              isLight
                ? 'bg-white border-slate-200 hover:border-blue-400 text-slate-700 hover:text-blue-700 shadow-2xs'
                : 'bg-[#2a3147] border-slate-600/60 hover:border-blue-400 text-slate-200 hover:text-white'
            }`}
          >
            {chip.label}
          </button>
        ))}
        {isAdminUser && (
          <button
            type="button"
            onClick={() => setIsAoiModalOpen(true)}
            className={`whitespace-nowrap px-2.5 py-1 rounded-lg border font-semibold transition-colors cursor-pointer shrink-0 inline-flex items-center gap-1 text-[10.5px] ${
              isLight
                ? 'bg-amber-50 border-amber-300 hover:bg-amber-100 text-amber-800 shadow-2xs'
                : 'bg-amber-500/15 border-amber-400/40 hover:bg-amber-500/25 text-amber-200'
            }`}
            title="Admin only: Test AOI image inspection from Google Drive"
          >
            <ScanEye className="w-3 h-3" />
            <span>AOI inspection</span>
          </button>
        )}
      </div>

      {/* Messages Scroll Area */}
      <div
        className={`flex-1 p-3.5 overflow-y-auto space-y-3 text-xs ${
          isLight ? 'bg-[#f8fafc]' : 'bg-[#141824]'
        }`}
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div key={msg.id} className={`flex gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}>
              {!isUser && (
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border ${
                    isLight
                      ? 'bg-blue-50 text-blue-600 border-blue-200'
                      : 'bg-blue-500/20 text-blue-300 border-blue-400/30'
                  }`}
                >
                  <Bot className="w-3.5 h-3.5" />
                </div>
              )}

              <div
                className={`max-w-[90%] rounded-xl px-3 py-2.5 leading-relaxed space-y-2 ${
                  isUser
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                    : isLight
                      ? 'bg-white text-slate-800 border border-slate-200 shadow-2xs'
                      : 'bg-[#22283a] text-slate-100 border border-slate-600/60 shadow-sm'
                }`}
              >
                <div className="text-[11.5px] space-y-1">
                  {isUser ? msg.content : renderFormattedContent(msg.content, isLight)}
                </div>

                <div
                  className={`flex items-center justify-between pt-1.5 border-t text-[10px] ${
                    isUser
                      ? 'border-white/20 text-blue-100'
                      : isLight
                        ? 'border-slate-100 text-slate-400'
                        : 'border-slate-700/40 text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {!isUser && msg.latencyMs !== undefined && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono font-medium border ${
                          isLight
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        }`}
                      >
                        <Zap className="w-2.5 h-2.5" />
                        {(msg.latencyMs / 1000 >= 1
                          ? `${(msg.latencyMs / 1000).toFixed(1)}s`
                          : `${msg.latencyMs}ms`)}
                      </span>
                    )}
                    {!isUser && (
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className={`inline-flex items-center gap-1 px-1 py-0.5 rounded transition-colors cursor-pointer ${
                          isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-slate-700/50 text-slate-400'
                        }`}
                        title="Copy answer"
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-2.5 h-2.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-2.5 h-2.5" />
                        )}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}
                  </div>
                  <span>{msg.timestamp}</span>
                </div>
              </div>

              {isUser && (
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                    isLight ? 'bg-slate-200 text-slate-600' : 'bg-slate-700 text-slate-200'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div
            className={`flex gap-2 items-center text-xs pl-1 ${
              isLight ? 'text-slate-600' : 'text-slate-300'
            }`}
          >
            <div
              className={`w-6 h-6 rounded-lg flex items-center justify-center animate-pulse ${
                isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-500/20 text-blue-300'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-500 animate-ping" />
              <span>
                {langPref === 'en'
                  ? 'Analyzing live dashboard data...'
                  : 'Đang phân tích dữ liệu trực tiếp...'}
              </span>
            </div>
          </div>
        )}

        {errorNotice && (
          <div
            className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
              isLight
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : 'bg-rose-950/40 border-rose-800 text-rose-300'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorNotice}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className={`p-2.5 border-t flex items-center gap-2 ${
          isLight ? 'bg-white border-slate-200' : 'bg-[#202638] border-slate-600/60'
        }`}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            langPref === 'en'
              ? `Ask about ${sampleModel} top issues, Process issue count, yield...`
              : `Hỏi bằng tiếng Việt hoặc English (vd: Top 10 issues ${sampleModel}...)`
          }
          disabled={loading}
          className={`flex-1 px-3.5 py-2 text-xs rounded-xl border focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-50 ${
            isLight
              ? 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-blue-500'
              : 'bg-[#141824] border-slate-600/70 text-white placeholder-slate-400 focus:border-blue-400'
          }`}
        />
        <button
          type="submit"
          disabled={!input.trim() || loading}
          className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-40 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-sm"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{langPref === 'vi' ? 'Gửi' : 'Ask'}</span>
        </button>
      </form>

      {isAdminUser && (
        <AoiInspectionModal
          isOpen={isAoiModalOpen}
          onClose={() => setIsAoiModalOpen(false)}
          isLightTheme={isLight}
          userEmail={userEmail}
          googleAccessToken={googleAccessToken}
        />
      )}
    </aside>
  );
};
