import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Check,
  User,
  Users,
  Layers,
  MapPin,
  FileText,
  LayoutGrid,
  Sparkles,
  X,
  Activity,
  Wrench,
  Info,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  ExternalLink,
} from 'lucide-react';
import { WebhookSummaryEntry } from '../../services/webhookSummaryService';

interface SummaryReportModalProps {
  entry: WebhookSummaryEntry;
  onClose: () => void;
  onAskCopilot?: () => void;
}

const REDUNDANT_REPORT_HEADER_RE =
  /^\s*(?:[^\p{L}\p{N}]+\s*)*\**\s*(?:CUMULATIVE\s+LINE\s+DOWNTIME\s+SUMMARY\s+REPORT|MIL\s+SUMMARY\s+REPORT|FA\s+RESULT\s+SUMMARY)\s*:?\s*\**\s*:?\s*/iu;

const REDUNDANT_REPORT_INLINE_RE =
  /(?:[^\p{L}\p{N}\s]+\s*)?\**\s*(?:CUMULATIVE\s+LINE\s+DOWNTIME\s+SUMMARY\s+REPORT|MIL\s+SUMMARY\s+REPORT|FA\s+RESULT\s+SUMMARY)\s*:?\s*\**\s*:?\s*/giu;

export function stripRedundantSummaryPrefix(text: string): string {
  return text
    .replace(REDUNDANT_REPORT_HEADER_RE, '')
    .replace(REDUNDANT_REPORT_INLINE_RE, ' ')
    .replace(/^\s+/, '')
    .trim();
}

export function cleanSummaryBodyLines(lines: string[]): string[] {
  return lines
    .map((line) => stripRedundantSummaryPrefix(line))
    .filter((line) => line.length > 0);
}

export function cleanSummaryTitle(title: string, kind: 'line_down' | 'mil' | 'fa_result'): string {
  const stripped = stripRedundantSummaryPrefix(title);
  if (stripped.length > 0) return stripped;
  if (kind === 'fa_result') return 'FA Result Summary';
  return kind === 'line_down' ? 'Line Down Summary' : 'MIL Summary';
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && depth > 0) depth--;

    if (ch === delimiter && depth === 0) {
      const trimmed = buf.trim();
      if (trimmed) parts.push(trimmed);
      buf = '';
    } else {
      buf += ch;
    }
  }
  const last = buf.trim();
  if (last) parts.push(last);
  return parts;
}

function stripBulletPrefix(line: string): string {
  return line.replace(/^\s*[•●◆▪*\-–—]\s*/, '').trim();
}

function stripDecorators(line: string): string {
  return stripBulletPrefix(line)
    // Strip leading emojis / pictographs / symbols / variation selectors / shortcodes (e.g. 📱, 🔹, :iphone:)
    .replace(
      /^(?:[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Symbol}\uFE0F\u200D\u200B\u00A0]|:[a-z0-9_+-]+:|&#x?[0-9a-f]+;|\s)+/giu,
      ''
    )
    // Strip leading/trailing markdown emphasis/code wrappers
    .replace(/^[*_`\s]+/, '')
    .replace(/[*_`\s]+$/, '')
    .trim();
}

function normalizeModelKey(model: string): string {
  return model.trim().toUpperCase();
}

const STATION_PREFIX_RE = /^(?:QT|AOI|RF|SMT|ASSY|PACK|FG|FATP|IQC|OQC|MLB|CLB|SLB|FCAM|RCAM|MIC|WTX|BT|WIFI)-/i;

function extractStandaloneModelHeader(
  line: string,
  options?: { allowStationLike?: boolean; knownModels?: Set<string> }
): string | null {
  const rawTrimmed = line.trim();
  const hasExplicitDeviceEmoji = /[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u.test(
    rawTrimmed.slice(0, 6)
  );
  const cleaned = stripDecorators(rawTrimmed).replace(/[*_`]+/g, '').trim();
  if (!cleaned) return null;

  // Explicit bracket model header like "[4CS4]" or "[CGY4]:"
  if (cleaned.includes('[')) {
    const bracketOnly = cleaned.match(/^\[\s*([A-Za-z0-9_-]{2,14})\s*\]\s*:?\s*$/);
    if (bracketOnly && looksLikeModelCode(bracketOnly[1])) {
      const candidate = normalizeModelKey(bracketOnly[1]);
      if (
        options?.knownModels?.has(candidate) ||
        hasExplicitDeviceEmoji ||
        !STATION_PREFIX_RE.test(candidate)
      ) {
        return candidate;
      }
    }
    return null;
  }

  if (/^(?:DRI|TEAM|STATIONS?|ACTION|ACTIONS|OWNER|PIC|NOTE|NOTES|DETAIL|DETAILS|SUMMARY)\b/i.test(cleaned)) {
    return null;
  }

  const m = cleaned.match(
    /^(?:model\s*[:\-]\s*)?([A-Za-z0-9_-]{2,14})(?:\s*\([^)]*\))?\s*:?\s*$/i
  );
  if (!m || !looksLikeModelCode(m[1])) return null;

  const hasModelPrefix = /^model\s*[:\-]/i.test(cleaned);
  const candidate = normalizeModelKey(m[1]);
  const isKnown = Boolean(options?.knownModels?.has(candidate));

  if (!isKnown && !hasModelPrefix && !hasExplicitDeviceEmoji && !options?.allowStationLike) {
    if (STATION_PREFIX_RE.test(candidate)) return null;
  }

  return candidate;
}

const RESERVED_HEADING_WORDS = new Set([
  'DRI',
  'TEAM',
  'OWNER',
  'ACTION',
  'ACTIONS',
  'STATIONS',
  'STATION',
  'STATUS',
  'ISSUE',
  'ISSUES',
  'CAUSE',
  'IMPACT',
  'SUMMARY',
  'OVERVIEW',
  'NOTE',
  'NOTES',
  'UPDATE',
  'DETAILS',
  'PENDING',
  'RESUMED',
  'TOTAL',
  'TOTALS',
  'HIGHLIGHTS',
  'MODEL',
  'MODELS',
  'LINE',
  'DOWN',
  'TIME',
  'SINCE',
  'ROOT',
  'REMARK',
  'REMARKS',
  'NEXT',
  'FOLLOW',
  'CONTAINMENT',
  'GENERATED',
  'MIL',
]);

function looksLikeModelCode(token: string): boolean {
  const t = token.trim();
  if (t.length < 2 || t.length > 14) return false;
  if (RESERVED_HEADING_WORDS.has(t.toUpperCase())) return false;
  if (/^\d+[xX×]?$/.test(t)) return false;
  // Typically codes like 4CS4, CGY4, PKK4, WGO5, A25, P27, X123
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(t) && /\d/.test(t) && /[A-Za-z]/.test(t);
}

const GENERATED_FOOTER_LINE_RE =
  /^(?:[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Symbol}\uFE0F\u200D\u200B\u00A0]|:[a-z0-9_+-]+:|[*_`\s•●◆▪\-–—])*generated\s+by\s+[^:\n]{1,60}:\s*.+$/iu;

const SCAN_FOOTER_PAREN_RE =
  /\(\s*past\s+\d+\s*(?:hr|hrs|hour|hours|d|day|days|min|mins)\b[^)]*\|\s*\d+\s*chat\s*groups?\s*scanned\s*\)/i;

export function isGeneratedFooterLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return GENERATED_FOOTER_LINE_RE.test(trimmed) || SCAN_FOOTER_PAREN_RE.test(trimmed);
}

export interface SubtitleMeta {
  windowLabel: string | null;
  groupsScanned: string | null;
  generatedAt: string | null;
}

export function parseSubtitleMeta(
  subtitle: string,
  fallbackLines: string[] = []
): SubtitleMeta {
  const candidates = [
    subtitle,
    ...fallbackLines.filter((l) => isGeneratedFooterLine(l)),
  ].filter(Boolean);

  let windowLabel: string | null = null;
  let groupsScanned: string | null = null;
  let generatedAt: string | null = null;

  for (const text of candidates) {
    if (!windowLabel || !groupsScanned) {
      const parenMatch = text.match(/\(([^)]+)\)/);
      if (parenMatch) {
        const segments = parenMatch[1].split('|').map((s) => s.trim());
        for (const seg of segments) {
          if (!groupsScanned && /group/i.test(seg)) groupsScanned = seg;
          else if (!windowLabel && /hr|hour|day|past|cumulative|min/i.test(seg)) {
            windowLabel = seg;
          }
        }
      }
    }

    if (!generatedAt) {
      const genMatch = text.match(/Generated\s+by\s+[^:]+:\s*([^(]+)/i);
      if (genMatch) generatedAt = genMatch[1].trim();
    }
  }

  return { windowLabel, groupsScanned, generatedAt };
}

export function formatSummaryTimeLine(
  subtitle: string,
  bodyLines: string[] = [],
  receivedAt?: string
): string {
  const candidates = [
    (subtitle || '').trim(),
    ...bodyLines.map((l) => l.trim()).filter((l) => isGeneratedFooterLine(l)),
  ].filter(Boolean);

  const fullGeneratedLine =
    candidates.find((c) => /generated\s+by\s+/i.test(c) && /\([^)]*\|[^)]*\)/.test(c)) ||
    candidates.find((c) => /generated\s+by\s+/i.test(c)) ||
    candidates[0] ||
    '';

  if (fullGeneratedLine) {
    const cleaned = fullGeneratedLine.replace(/^\s*[•●◆▪*\-–—]\s*/, '').trim();
    if (/^🤖/.test(cleaned)) return cleaned;
    if (/generated\s+by\s+/i.test(cleaned)) {
      const strippedLead = cleaned
        .replace(
          /^(?:[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Symbol}\uFE0F\u200D\u200B\u00A0]|:[a-z0-9_+-]+:|\s)+/giu,
          ''
        )
        .trim();
      return `🤖 ${strippedLead}`;
    }
    return `🤖 ${cleaned}`;
  }

  const meta = parseSubtitleMeta(subtitle, bodyLines);
  const ts =
    meta.generatedAt ||
    (receivedAt && !Number.isNaN(new Date(receivedAt).getTime())
      ? new Date(receivedAt).toLocaleString()
      : '');
  const extras = [meta.windowLabel, meta.groupsScanned].filter(Boolean).join(' | ');
  if (!ts && !extras) return '';
  return `🤖 Updated: ${extras ? `${ts} (${extras})`.trim() : ts}`;
}

function parseDurationToMinutes(duration: string | null): number {
  if (!duration) return 0;
  let total = 0;
  const dMatch = duration.match(/(\d+)\s*d/i);
  const hMatch = duration.match(/(\d+)\s*h/i);
  const mMatch = duration.match(/(\d+)\s*m/i);
  if (dMatch) total += parseInt(dMatch[1], 10) * 1440;
  if (hMatch) total += parseInt(hMatch[1], 10) * 60;
  if (mMatch) total += parseInt(mMatch[1], 10);
  return total;
}

function formatTotalMinutes(minutes: number): string {
  if (minutes <= 0) return '0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `~${h}h ${m}m`;
  if (h > 0) return `~${h}h`;
  return `~${m}m`;
}

// ============================================================================
// LINE DOWN PARSER (Groups multi-line incidents into ONE single card)
// ============================================================================
interface LineDownModelSummary {
  model: string;
  incidents: number;
  duration: string | null;
  durationMinutes: number;
  pending: number;
  resumed: number;
  raw: string;
}

export interface LineDownIncident {
  ticketId: string | null;
  tag: string | null;
  model: string | null;
  locationParts: string[];
  duration: string | null;
  timeRange: string | null;
  descriptionParts: string[];
  dri: string | null;
  status: 'pending' | 'resumed';
  rawLines: string[];
}

export interface ParsedLineDownReport {
  modelSummaries: LineDownModelSummary[];
  pendingIncidents: LineDownIncident[];
  resumedIncidents: LineDownIncident[];
  resumedSummaryText: string[];
  resumedByModel: Array<{ model: string; count: number }>;
  otherNotes: string[];
  totalIncidents: number;
  totalDurationLabel: string | null;
  models: string[];
}

export function classifyLineDownDescriptions(
  parts: string[],
  status: 'pending' | 'resumed'
): Array<{ label: 'Cause' | 'Action' | 'Note'; text: string }> {
  const EXPLICIT_CAUSE_RE = /^(?:root\s*cause|cause|issue|problem|reason|symptom)\s*:\s*(.+)$/i;
  const EXPLICIT_ACTION_RE =
    /^(?:action(?:s|\s*taken)?|next\s*action(?:s)?|fix(?:ed)?|solution|containment|update|recovery|follow[\s-]*up|countermeasure)\s*:\s*(.+)$/i;
  const ACTION_VERB_RE =
    /^(?:(?:MAE|TE|ME|IE|FAE|PE|AE|OP|TPM|EE|QC|QA|SQE|MSQE|SMT|PD|MFG|ENG|Team)\b[^.;]{0,20}\b)?(?:fixed|fix|repaired|repair|replaced|replace|adjusted|adjust|calibrated|calibrate|cleaned|clean|reset|restarted|restart|rebooted|swapped|swap|re-?aligned|re-?seated|re-?worked|re-?tested|re-?flash(?:ed)?|verified|verify|confirmed|confirm|checked|check|investigating|investigate|monitoring|monitor|training|train|escalated|escalate|called|waiting|pending|informed|requested|contacted|working|troubleshooting|checking|debugging|analyzing|isolating|sorted|changed|tightened|removed|installed|updated|restored|resumed|resolved|recovered|closed)\b/i;

  const classified: Array<{ label: 'Cause' | 'Action' | 'Note'; text: string }> = [];
  let sawCause = false;

  parts.forEach((rawPart, idx) => {
    const text = rawPart.trim();
    if (!text) return;

    const explicitCause = text.match(EXPLICIT_CAUSE_RE);
    if (explicitCause) {
      sawCause = true;
      classified.push({ label: 'Cause', text: explicitCause[1].trim() });
      return;
    }

    const explicitAction = text.match(EXPLICIT_ACTION_RE);
    if (explicitAction) {
      classified.push({ label: 'Action', text: explicitAction[1].trim() });
      return;
    }

    if (ACTION_VERB_RE.test(text)) {
      classified.push({ label: 'Action', text });
      return;
    }

    if (!sawCause && idx === 0) {
      sawCause = true;
      classified.push({ label: 'Cause', text });
      return;
    }

    if (sawCause) {
      classified.push({ label: 'Action', text });
      return;
    }

    classified.push({ label: status === 'resumed' ? 'Action' : 'Note', text });
  });

  return classified;
}

const DURATION_TOKEN_RE =
  /(~?\s*\d+\s*d(?:\s*\d+\s*h)?(?:\s*\d+\s*m)?|~?\s*\d+\s*h(?:\s*\d+\s*m)?|~?\s*\d+\s*m)/i;

const TIME_RANGE_PAREN_RE =
  /\(\s*(since\s+[^)]+|\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}[^)]*|\d{1,2}\/\d{1,2}[^)]*)\s*\)/i;

function isLineDownIncidentStart(line: string): boolean {
  const s = stripBulletPrefix(line);
  if (/^\[#?[A-Za-z0-9_-]+(?:\s*[-–—]\s*[^\]]+)?\]/.test(s)) return true;
  if (/^#\d{2,6}\b/.test(s)) return true;
  if (/^[A-Za-z0-9_-]{2,12}\/[^/\n]+(?:\/[^/\n]+)?\s+(?:downtime|down)\b/i.test(s)) {
    return true;
  }
  return false;
}

function parseLineDownHeader(
  line: string,
  defaultStatus: 'pending' | 'resumed',
  fallbackModel: string | null
): LineDownIncident {
  let remaining = stripBulletPrefix(line);
  let ticketId: string | null = null;
  let tag: string | null = null;
  let status: 'pending' | 'resumed' = defaultStatus;

  // Extract [#1688 - Resumed] / [#872 - Line Down] / [#872]
  const bracketMatch = remaining.match(/^\[#?([A-Za-z0-9_-]+)\s*(?:[-–—]\s*([^\]]+))?\]\s*/);
  if (bracketMatch) {
    ticketId = `#${bracketMatch[1].replace(/^#/, '')}`;
    tag = bracketMatch[2]?.trim() || null;
    if (tag) {
      if (/resum|recover|closed|done|resolved/i.test(tag)) status = 'resumed';
      else if (/pending|down|open/i.test(tag)) status = 'pending';
    }
    remaining = remaining.slice(bracketMatch[0].length).trim();
  } else {
    const hashMatch = remaining.match(/^#(\d{2,6})\s*(?:[-–—:]\s*)?/);
    if (hashMatch) {
      ticketId = `#${hashMatch[1]}`;
      remaining = remaining.slice(hashMatch[0].length).trim();
    }
  }

  // Extract inline DRI if present on same line
  let dri: string | null = null;
  const driMatch = remaining.match(/(?:^|[.;,\s])(?:DRI(?:\s*\/\s*Team)?|Owner)\s*:?\s+(.+?)\s*\.?\s*$/i);
  if (driMatch) {
    dri = driMatch[1].trim();
    remaining = remaining.slice(0, driMatch.index).trim();
    remaining = remaining.replace(/[.,;]+$/, '').trim();
  }

  // Extract time range like (02:35 - 02:55 12/23) or (since 01:00 12/12)
  let timeRange: string | null = null;
  const trMatch = remaining.match(TIME_RANGE_PAREN_RE);
  if (trMatch) {
    timeRange = trMatch[1].trim();
    remaining = (remaining.slice(0, trMatch.index) + ' ' + remaining.slice((trMatch.index || 0) + trMatch[0].length))
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Extract model + location + duration + trailing description
  let model: string | null = fallbackModel ? normalizeModelKey(fallbackModel) : null;
  let locationParts: string[] = [];
  let duration: string | null = null;

  const downtimeMatch = remaining.match(
    /^(.+?)\s+(?:downtime|down)(?:\s+(?:in|for))?\s+(~?\s*(?:\d+\s*d\s*)?(?:\d+\s*h\s*)?(?:\d+\s*m)?)\s*[.:–—-]?\s*(.*)$/i
  );

  if (downtimeMatch) {
    const locTokens = downtimeMatch[1]
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    if (locTokens.length > 0) {
      if (looksLikeModelCode(locTokens[0])) {
        model = normalizeModelKey(locTokens[0]);
        locationParts = locTokens.slice(1);
      } else {
        locationParts = locTokens;
      }
    }
    duration = downtimeMatch[2].replace(/\s+/g, ' ').trim() || null;
    remaining = downtimeMatch[3].trim();
  } else {
    // Handle "CGY4/FG Line 2/PACK-WIC 3 - 20m" or "CGY4/FG Line 2/PACK-WIC 3 20m"
    const locLeadMatch = remaining.match(/^([A-Za-z0-9_-]{2,14})\/([^.\n]+?)(?:\s*[-–—|]\s*(~?\d+\s*[dhm][^.\n]*))?(?:\.\s*(.*))?$/);
    if (locLeadMatch && looksLikeModelCode(locLeadMatch[1])) {
      model = normalizeModelKey(locLeadMatch[1]);
      let locChunk = locLeadMatch[2].trim();
      const durInLoc = locChunk.match(
        new RegExp(`\\s*(?:[-–—|]\\s*|\\bdowntime\\b\\s*(?:in|for)?\\s*|\\bfor\\b\\s*)${DURATION_TOKEN_RE.source}\\s*$`, 'i')
      );
      if (durInLoc) {
        duration = durInLoc[1].replace(/\s+/g, ' ').trim();
        locChunk = locChunk.slice(0, durInLoc.index).trim();
      } else if (locLeadMatch[3]) {
        const dm = locLeadMatch[3].match(DURATION_TOKEN_RE);
        if (dm) duration = dm[1].replace(/\s+/g, ' ').trim();
      }
      locationParts = locChunk
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
      remaining = (locLeadMatch[4] || '').trim();
    } else {
      const dm = remaining.match(DURATION_TOKEN_RE);
      if (dm) duration = dm[1].replace(/\s+/g, ' ').trim();
    }
  }

  // Strip stray leading/trailing punctuation
  const descriptionParts = remaining
    .split(/\s*;\s*/)
    .map((p) => p.replace(/^[.,:;\s-]+|[.,:;\s-]+$/g, '').trim())
    .filter(Boolean);

  return {
    ticketId,
    tag,
    model,
    locationParts,
    duration,
    timeRange,
    descriptionParts,
    dri,
    status,
    rawLines: [line],
  };
}

function appendContinuationLineToIncident(inc: LineDownIncident, line: string): void {
  const cleaned = stripBulletPrefix(line);
  if (!cleaned || isGeneratedFooterLine(cleaned)) return;
  inc.rawLines.push(line);

  let remaining = cleaned;

  // Check standalone time range line e.g. "(02:35 - 02:55 12/23)"
  const pureRangeMatch = remaining.match(/^\(\s*([^)]+)\s*\)$/);
  if (pureRangeMatch && !inc.timeRange && /(\d{1,2}:\d{2}|since|\d{1,2}\/\d{1,2})/i.test(pureRangeMatch[1])) {
    inc.timeRange = pureRangeMatch[1].trim();
    return;
  }

  // Extract inline time range if incident doesn't have one yet
  if (!inc.timeRange) {
    const trMatch = remaining.match(TIME_RANGE_PAREN_RE);
    if (trMatch) {
      inc.timeRange = trMatch[1].trim();
      remaining = (remaining.slice(0, trMatch.index) + ' ' + remaining.slice((trMatch.index || 0) + trMatch[0].length))
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  // Extract duration if still missing
  if (!inc.duration) {
    const dm = remaining.match(new RegExp(`(?:downtime|down|duration)\\s*:?\\s*(?:in|for)?\\s*${DURATION_TOKEN_RE.source}`, 'i'));
    if (dm) {
      inc.duration = dm[1].replace(/\s+/g, ' ').trim();
    }
  }

  // Extract DRI line or suffix
  const standaloneDri = remaining.match(/^(?:DRI(?:\s*\/\s*Team)?|Owner)\s*:?\s+(.+)$/i);
  if (standaloneDri) {
    inc.dri = inc.dri ? `${inc.dri}, ${standaloneDri[1].trim()}` : standaloneDri[1].trim();
    return;
  }

  const inlineDri = remaining.match(/(?:^|[.;,\s])(?:DRI(?:\s*\/\s*Team)?|Owner)\s*:?\s+(.+?)\s*\.?\s*$/i);
  if (inlineDri) {
    const found = inlineDri[1].trim();
    inc.dri = inc.dri ? `${inc.dri}, ${found}` : found;
    remaining = remaining.slice(0, inlineDri.index).replace(/[.,;]+$/, '').trim();
  }

  if (!remaining) return;

  // Check if line carries a model tag if incident is missing one
  if (!inc.model) {
    const modelLead = remaining.match(/^([A-Za-z0-9_-]{2,12})\s*\/\s*/);
    if (modelLead && looksLikeModelCode(modelLead[1])) {
      inc.model = normalizeModelKey(modelLead[1]);
    }
  }

  const parts = remaining
    .split(/\s*;\s*/)
    .map((p) => p.replace(/^\.+|\.+$/g, '').trim())
    .filter(Boolean);
  inc.descriptionParts.push(...parts);
}

function parseLineDownModelSummaryLine(line: string): LineDownModelSummary | null {
  const s = stripDecorators(line).replace(/^([A-Za-z0-9_-]{2,14})[*_`]*\s*:\s*[*_`]+/, '$1: ');
  // "PKK4: 0 downtime" / "PKK4 - No downtime" / "PKK4: 0 incident(s)"
  const zeroMatch = s.match(/^([A-Za-z0-9_-]{2,14})\s*[:\-–—]\s*(?:0\s*(?:downtime|incident|issue)|no\s+downtime|none)/i);
  if (zeroMatch && looksLikeModelCode(zeroMatch[1])) {
    return {
      model: normalizeModelKey(zeroMatch[1]),
      incidents: 0,
      duration: null,
      durationMinutes: 0,
      pending: 0,
      resumed: 0,
      raw: s,
    };
  }

  // "4CS4: 2 incident(s) - ~8h 50m (1 pending, 1 resumed)"
  const modelMatch = s.match(/^([A-Za-z0-9_-]{2,14})\s*[:\-–—]\s*(\d+)\s*incident(?:\(s\)|s)?\b(.*)$/i);
  if (modelMatch && looksLikeModelCode(modelMatch[1])) {
    const tail = modelMatch[3] || '';
    const pMatch = tail.match(/(\d+)\s*pending/i);
    const rMatch = tail.match(/(\d+)\s*resumed/i);
    const dm = tail.match(DURATION_TOKEN_RE);
    const duration = dm ? dm[1].replace(/\s+/g, ' ').trim() : null;
    return {
      model: normalizeModelKey(modelMatch[1]),
      incidents: parseInt(modelMatch[2], 10),
      duration,
      durationMinutes: parseDurationToMinutes(duration),
      pending: pMatch ? parseInt(pMatch[1], 10) : 0,
      resumed: rMatch ? parseInt(rMatch[1], 10) : 0,
      raw: s,
    };
  }

  // "4CS4: 1 pending, 2 resumed (~3h 10m)"
  const altMatch = s.match(/^([A-Za-z0-9_-]{2,14})\s*[:\-–—]\s*(.+)$/);
  if (altMatch && looksLikeModelCode(altMatch[1]) && /\b(pending|resumed)\b/i.test(altMatch[2])) {
    const tail = altMatch[2];
    const pMatch = tail.match(/(\d+)\s*pending/i);
    const rMatch = tail.match(/(\d+)\s*resumed/i);
    const pending = pMatch ? parseInt(pMatch[1], 10) : 0;
    const resumed = rMatch ? parseInt(rMatch[1], 10) : 0;
    const dm = tail.match(DURATION_TOKEN_RE);
    const duration = dm ? dm[1].replace(/\s+/g, ' ').trim() : null;
    return {
      model: normalizeModelKey(altMatch[1]),
      incidents: pending + resumed,
      duration,
      durationMinutes: parseDurationToMinutes(duration),
      pending,
      resumed,
      raw: s,
    };
  }

  return null;
}

export function parseLineDownReport(entry: WebhookSummaryEntry): ParsedLineDownReport {
  const modelSummaries: LineDownModelSummary[] = [];
  const pendingIncidents: LineDownIncident[] = [];
  const resumedIncidents: LineDownIncident[] = [];
  const resumedSummaryText: string[] = [];
  const resumedByModel: Array<{ model: string; count: number }> = [];
  const otherNotes: string[] = [];

  const rawLines =
    entry.bodyLines.length > 0
      ? cleanSummaryBodyLines(entry.bodyLines)
      : entry.sections.flatMap((s) => [s.heading, ...cleanSummaryBodyLines(s.bullets)]);

  let section: 'overview' | 'pending' | 'resumed' = 'overview';
  let currentIncident: LineDownIncident | null = null;
  let currentModelCtx: string | null = null;

  const commitCurrentIncident = () => {
    if (!currentIncident) return;
    if (currentIncident.status === 'resumed') {
      resumedIncidents.push(currentIncident);
    } else {
      pendingIncidents.push(currentIncident);
    }
    currentIncident = null;
  };

  for (const rawLine of rawLines) {
    const stripped = stripBulletPrefix(rawLine);
    if (!stripped || isGeneratedFooterLine(stripped)) continue;

    // Detect explicit section headers
    const plainHeading = stripped.replace(/^[^\p{L}\p{N}]+/gu, '').replace(/:$/, '').trim();
    if (/^(?:\d+\s+)?pending\s+line\s+down/i.test(plainHeading) || /^currently\s+pending/i.test(plainHeading)) {
      commitCurrentIncident();
      section = 'pending';
      currentModelCtx = null;
      continue;
    }
    if (/^(?:\d+\s+)?resumed\s+line\s+down/i.test(plainHeading) || /^recovered\s+line/i.test(plainHeading)) {
      commitCurrentIncident();
      section = 'resumed';
      currentModelCtx = null;
      continue;
    }
    if (/^(?:model\s*(?:breakdown|totals|summary)|summary\s+by\s+model|overview)$/i.test(plainHeading)) {
      commitCurrentIncident();
      section = 'overview';
      currentModelCtx = null;
      continue;
    }

    // Detect resumed summary sentence e.g. "8 incident(s) resumed normally across 4CS4 (1) and CGY4 (7)."
    if (/resumed\s+normally\s+across/i.test(stripped)) {
      commitCurrentIncident();
      resumedSummaryText.push(stripped);
      const pairMatches = stripped.matchAll(/([A-Za-z0-9_-]{2,14})\s*\((\d+)\)/g);
      for (const pm of pairMatches) {
        if (looksLikeModelCode(pm[1])) {
          resumedByModel.push({
            model: normalizeModelKey(pm[1]),
            count: parseInt(pm[2], 10),
          });
        }
      }
      continue;
    }

    // Detect model summary line (e.g. "4CS4: 2 incident(s) - ~8h 50m (1 pending, 1 resumed)")
    const modelSum = parseLineDownModelSummaryLine(stripped);
    if (modelSum) {
      commitCurrentIncident();
      const existing = modelSummaries.find((m) => m.model === modelSum.model);
      if (!existing) {
        modelSummaries.push(modelSum);
      }
      // Do NOT leak overview model summary lines onto subsequent unrelated incidents
      currentModelCtx = section === 'overview' ? null : modelSum.model;
      continue;
    }

    // Standalone model heading inside pending/resumed sections e.g. "📱 4CS4:" or "[4CS4]" or "**CGY4:**"
    const standaloneModel = extractStandaloneModelHeader(rawLine);
    if (standaloneModel) {
      commitCurrentIncident();
      currentModelCtx = standaloneModel;
      continue;
    }

    // Start of a new incident card
    if (isLineDownIncidentStart(rawLine)) {
      commitCurrentIncident();
      currentIncident = parseLineDownHeader(
        rawLine,
        section === 'resumed' ? 'resumed' : 'pending',
        currentModelCtx
      );
      continue;
    }

    // Merge continuation line into the currently open incident card (FIXES split card bug!)
    if (currentIncident) {
      appendContinuationLineToIncident(currentIncident, rawLine);
      continue;
    }

    if (section === 'resumed') {
      resumedSummaryText.push(stripped);
    } else {
      otherNotes.push(stripped);
    }
  }

  commitCurrentIncident();

  // Compute model list from ALL sources (uppercase normalized) so 4CS4 / PKK4 / CGY4 all appear reliably
  const modelSet = new Set<string>();
  modelSummaries.forEach((m) => modelSet.add(normalizeModelKey(m.model)));
  pendingIncidents.forEach((i) => {
    if (i.model) modelSet.add(normalizeModelKey(i.model));
  });
  resumedIncidents.forEach((i) => {
    if (i.model) modelSet.add(normalizeModelKey(i.model));
  });
  resumedByModel.forEach((r) => modelSet.add(normalizeModelKey(r.model)));

  // If a model appeared in incidents or resumedByModel without a summary card, synthesize one so every model is consistent
  for (const model of Array.from(modelSet)) {
    if (!modelSummaries.some((m) => m.model === model)) {
      const pCount = pendingIncidents.filter((i) => i.model === model).length;
      const rIncCount = resumedIncidents.filter((i) => i.model === model).length;
      const rSumCount = resumedByModel.find((r) => r.model === model)?.count || 0;
      const rCount = Math.max(rIncCount, rSumCount);
      const mins = [...pendingIncidents, ...resumedIncidents]
        .filter((i) => i.model === model)
        .reduce((sum, i) => sum + parseDurationToMinutes(i.duration), 0);

      modelSummaries.push({
        model,
        incidents: pCount + rCount,
        duration: mins > 0 ? formatTotalMinutes(mins) : null,
        durationMinutes: mins,
        pending: pCount,
        resumed: rCount,
        raw: '',
      });
    }
  }

  // Sort models deterministically (most pending/incidents first, alphabetical tie-break)
  modelSummaries.sort((a, b) => {
    if (b.pending !== a.pending) return b.pending - a.pending;
    if (b.incidents !== a.incidents) return b.incidents - a.incidents;
    return a.model.localeCompare(b.model);
  });

  const totalIncidents =
    modelSummaries.length > 0
      ? modelSummaries.reduce((sum, m) => sum + m.incidents, 0)
      : pendingIncidents.length + (entry.resumedCount ?? resumedIncidents.length);

  const totalMins = modelSummaries.reduce((sum, m) => sum + m.durationMinutes, 0);
  const totalDurationLabel = totalMins > 0 ? formatTotalMinutes(totalMins) : null;

  return {
    modelSummaries,
    pendingIncidents,
    resumedIncidents,
    resumedSummaryText,
    resumedByModel,
    otherNotes,
    totalIncidents,
    totalDurationLabel,
    models: modelSummaries.map((m) => m.model),
  };
}

// ============================================================================
// MIL PARSER (Supports rich multi-line [STATION] blocks + compact format)
// ============================================================================
interface MilActionLine {
  station: string | null;
  text: string;
}

interface MilDetailTag {
  label: string;
  value: string;
}

interface MilIssueCard {
  id: string;
  model: string | null;
  stationTag: string | null;
  qty: number | null;
  headline: string;
  actions: MilActionLine[];
  details: MilDetailTag[];
  driList: string[];
  rawLines: string[];
  hasDetail: boolean;
}

interface ParsedMilReport {
  issues: MilIssueCard[];
  otherNotes: string[];
  totalUnits: number;
  models: string[];
}

function splitDriOwners(raw: string): string[] {
  return splitTopLevel(raw, ',')
    .map((s) => s.replace(/[.;]+$/, '').trim())
    .filter(Boolean);
}

function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/\bwi[\s\-/]*fi\b/g, 'wifi')
    .replace(/\bco[\s\-/]*axial\b/g, 'coaxial')
    .replace(/\bre[\s\-/]*(flash|test|work|align|seat)\b/g, 're$1')
    .replace(/\bo[\s\-/]*ring\b/g, 'oring')
    .replace(/\b(qt|rf|ds|aoi|sa)[\s\-/]+([a-z0-9]+)\b/g, '$1$2')
    .replace(/\bunits?\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MATCH_STOPWORDS = new Set([
  'with',
  'and',
  'the',
  'for',
  'from',
  'unit',
  'units',
  'on',
  'in',
  'of',
  'to',
  'at',
  'fail',
  'fails',
  'failed',
  'failure',
  'failures',
  'issue',
  'issues',
  'final',
  'station',
  'line',
  'not',
  'was',
  'were',
  'are',
  'is',
  'has',
  'have',
]);

function getMatchTokens(s: string): Set<string> {
  return new Set(
    normalizeMatchText(s)
      .split(' ')
      .filter((tok) => tok.length >= 2 && !MATCH_STOPWORDS.has(tok))
  );
}

function computeMilMatchScore(summary: MilIssueCard, detail: MilIssueCard): number {
  const sNorm = normalizeMatchText(summary.headline);
  const dNorm = normalizeMatchText(detail.headline);
  const sStationNorm = detail.stationTag ? normalizeMatchText(detail.stationTag) : '';
  const sumStationNorm = summary.stationTag ? normalizeMatchText(summary.stationTag) : '';

  const sTok = getMatchTokens(summary.headline);
  const dTok = getMatchTokens(detail.headline);
  const actionCorpusText = detail.actions.map((a) => `${a.station || ''} ${a.text}`).join(' ');
  const detailCorpusText = [
    detail.headline,
    detail.stationTag || '',
    actionCorpusText,
    ...detail.details.map((d) => d.value),
  ].join(' ');
  const corpusTok = getMatchTokens(detailCorpusText);
  const corpusNorm = normalizeMatchText(detailCorpusText);

  let score = 0;

  // 1. Headline ↔ Headline matching
  if (sNorm && dNorm) {
    if (sNorm === dNorm) {
      score = 100;
    } else if (sNorm.includes(dNorm) || dNorm.includes(sNorm)) {
      score = 80;
    } else if (sTok.size > 0 && dTok.size > 0) {
      let overlap = 0;
      sTok.forEach((t) => {
        if (dTok.has(t)) overlap++;
      });
      const ratio = overlap / Math.min(sTok.size, dTok.size);
      if (ratio >= 0.5) {
        score = Math.round(ratio * 70);
      }
    }
  }

  // 2. Summary headline ↔ Full detail corpus (headline + [STATION] + action station & text + notes)
  //    Matches cases like "Wifi-BT units with floating coaxial cable" ↔ "[Line 1, O2] Wi-Fi/BT Fail" + "confirmed Coaxial cable on MLB was floating"
  if (sTok.size > 0 && corpusTok.size > 0) {
    let corpusOverlap = 0;
    sTok.forEach((t) => {
      if (corpusTok.has(t) || (t.length >= 4 && corpusNorm.includes(t))) {
        corpusOverlap++;
      }
    });
    const corpusRatio = corpusOverlap / sTok.size;
    if (corpusRatio >= 0.6 && corpusOverlap >= 2) {
      score = Math.max(score, Math.round(corpusRatio * 85));
    } else if (corpusRatio >= 0.4 && corpusOverlap >= 2) {
      score = Math.max(score, Math.round(corpusRatio * 70));
    } else if (corpusOverlap >= 1 && sTok.size === 1) {
      score = Math.max(score, 60);
    }
  }

  // 3. Detail [STATION] ↔ Summary headline matching (e.g. [AOI-BBG] vs "AOI-BBG failures")
  if (sStationNorm && sNorm) {
    if (sNorm.includes(sStationNorm) || sStationNorm.includes(sNorm)) {
      score = Math.max(score, 85);
    } else {
      const stTok = getMatchTokens(detail.stationTag || '');
      let stOverlap = 0;
      stTok.forEach((t) => {
        if (sTok.has(t)) stOverlap++;
      });
      if (stTok.size > 0 && stOverlap / stTok.size >= 0.5) {
        score = Math.max(score, 75);
      }
    }
  }

  // 4. Summary stationTag ↔ Detail stationTag matching
  if (sumStationNorm && sStationNorm && sumStationNorm === sStationNorm) {
    score = Math.max(score, 80);
  }

  // 5. Quantity agreement bonus / mismatch penalty
  if (summary.qty !== null && detail.qty !== null) {
    if (summary.qty === detail.qty) {
      if (score > 0) {
        score += 25;
      } else if (sTok.size > 0 && corpusTok.size > 0) {
        // Strong tie-breaker when same qty & same model share at least 1 distinctive keyword
        let shared = 0;
        sTok.forEach((t) => {
          if (corpusTok.has(t) || (t.length >= 4 && corpusNorm.includes(t))) shared++;
        });
        if (shared >= 1) {
          score = 60;
        }
      }
    } else if (score > 0) {
      score -= 20;
    }
  }

  return score;
}

function isMilBlockStart(line: string): boolean {
  const s = stripBulletPrefix(line).replace(/^[*_]+\s*/, '');
  // e.g. "[QT-1M] 7x Units with Rainbow Sensor broken" or "[AOI-BBG] * 16x Units with..."
  if (/^\[[^\]]+\]\s*/.test(s) && !/^\[(?:model|summary|mil)\]/i.test(s)) return true;
  // e.g. "7x Units with ..."
  if (/^\d+\s*[xX×]\s+/.test(s)) return true;
  return false;
}

function parseCompactMilSummaryItem(rawItem: string, model: string, id: string): MilIssueCard {
  let text = stripBulletPrefix(rawItem);
  let qty: number | null = null;

  const qtyMatch = text.match(/^(\d+)\s*[xX×]\s+/);
  if (qtyMatch) {
    qty = parseInt(qtyMatch[1], 10);
    text = text.slice(qtyMatch[0].length).trim();
  }

  const actions: MilActionLine[] = [];
  const details: MilDetailTag[] = [];
  let headline = text;
  let stationTag: string | null = null;

  const parenMatches = Array.from(text.matchAll(/\(([^)]+)\)/g));
  if (parenMatches.length > 0) {
    headline = text.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    for (const pm of parenMatches) {
      const inner = pm[1].trim();
      if (/^(?:retest|replace|rework|sort|investigat|check|verify|monitor|clean|hold|escalat)/i.test(inner)) {
        actions.push({ station: null, text: inner });
      } else {
        inner
          .split(/\s*\/\s*|\s*;\s*/)
          .map((d) => d.trim())
          .filter(Boolean)
          .forEach((d) => details.push({ label: 'Issue', value: d }));
      }
    }
    // In compact format "3x QT 1M units (Broken components)", "QT 1M" is station
    if (/units?\b\.?$/i.test(headline) && headline.split(/\s+/).length <= 4) {
      stationTag = headline.replace(/\bunits?\b\.?$/i, '').trim() || null;
      if (details.length > 0) {
        headline = details.map((d) => d.value).join(' · ');
        details.length = 0;
      }
    }
  }

  headline = headline.replace(/[,:;\-]+$/, '').trim();

  return {
    id,
    model,
    stationTag,
    qty,
    headline: headline || text,
    actions,
    details,
    driList: [],
    rawLines: [rawItem],
    hasDetail: actions.length > 0 || details.length > 0,
  };
}

function parseMilReport(entry: WebhookSummaryEntry): ParsedMilReport {
  const summaryItems: MilIssueCard[] = [];
  const detailBlocks: MilIssueCard[] = [];
  const otherNotes: string[] = [];

  const rawLines =
    entry.bodyLines.length > 0
      ? cleanSummaryBodyLines(entry.bodyLines)
      : entry.sections.flatMap((s) => cleanSummaryBodyLines(s.bullets));

  // Separate explicit detail-section model heading from top summary lines so PKK4 NEVER leaks onto all blocks!
  let currentDetailModel: string | null = null;
  let currentIssue: MilIssueCard | null = null;
  let inActionsBlock = false;
  let idCounter = 0;
  const nextId = (prefix: string) => `${prefix}-${++idCounter}`;

  const commitIssue = () => {
    if (!currentIssue) return;
    currentIssue.hasDetail =
      currentIssue.actions.length > 0 ||
      currentIssue.details.length > 0 ||
      currentIssue.driList.length > 0;
    detailBlocks.push(currentIssue);
    currentIssue = null;
    inActionsBlock = false;
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    const stripped = stripBulletPrefix(trimmed);
    const decorated = stripDecorators(trimmed).replace(
      /^([A-Za-z0-9_-]{2,14})[*_`]*\s*:\s*[*_`]*/,
      '$1: '
    );
    if (!stripped || isGeneratedFooterLine(stripped)) continue;

    // Skip generic section headers like "Details:", "MIL Details:", "Summary:"
    const plainSectionHeader = decorated.replace(/:$/, '').trim();
    if (
      /^(?:mil\s+details?|detailed?\s+(?:actions?|breakdown|issues?|report)|action\s+plan|summary\s+by\s+model|model\s+breakdown|overview)$/i.test(
        plainSectionHeader
      )
    ) {
      commitIssue();
      inActionsBlock = false;
      continue;
    }

    // 1. Compact one-line model summary e.g. "4CS4: 16x Units with Spring 3 failures, 7x ..."
    //    or "📱 *4CS4:* 16x Units with..."
    //    NEVER sets currentDetailModel so subsequent [STATION] detail blocks don't inherit the last model!
    const compactModelMatch = decorated.match(/^([A-Za-z0-9_-]{2,14})\s*[:\-–—]\s*(\d+\s*[xX×]\s+.+)$/);
    if (compactModelMatch && looksLikeModelCode(compactModelMatch[1])) {
      commitIssue();
      currentDetailModel = null;
      const model = normalizeModelKey(compactModelMatch[1]);
      const rawItems = splitTopLevel(compactModelMatch[2], ',');
      rawItems.forEach((it) =>
        summaryItems.push(parseCompactMilSummaryItem(it, model, nextId('sum')))
      );
      continue;
    }

    // 2. Standalone model header e.g. "📱 CGY4:", "📱 PKK4:", "**4CS4:**", "Model: CGY4"
    //    Ignore station-like tokens when currently inside an actions block.
    const knownModelsSet = new Set(
      summaryItems.map((s) => s.model).filter((m): m is string => Boolean(m))
    );
    const detectedModelHeader = extractStandaloneModelHeader(trimmed, {
      knownModels: knownModelsSet,
    });
    if (
      detectedModelHeader &&
      (!inActionsBlock ||
        knownModelsSet.has(detectedModelHeader) ||
        /[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u.test(trimmed.slice(0, 6)))
    ) {
      commitIssue();
      currentDetailModel = detectedModelHeader;
      continue;
    }

    // 3. New rich MIL detail block header: "[AOI-BBG] * 16x Units with Spring 3 failures"
    if (isMilBlockStart(trimmed)) {
      commitIssue();
      let remaining = stripped.replace(/^[*_]+\s*/, '');
      let stationTag: string | null = null;
      let qty: number | null = null;

      const tagMatch = remaining.match(/^\[([^\]]+)\]\s*/);
      if (tagMatch) {
        stationTag = tagMatch[1].trim();
        remaining = remaining.slice(tagMatch[0].length).trim();
      }

      // Strip stray markdown asterisks/bullets between [STATION] and "16x ..."
      remaining = remaining.replace(/^[*_•●◆▪\-\s]+/, '').replace(/[*_]+$/, '').trim();

      const qtyMatch = remaining.match(/^(\d+)\s*[xX×]\s+/);
      if (qtyMatch) {
        qty = parseInt(qtyMatch[1], 10);
        remaining = remaining.slice(qtyMatch[0].length).trim();
      }

      remaining = remaining.replace(/^[*_]+|[*_]+$/g, '').trim();

      currentIssue = {
        id: nextId('det'),
        model: currentDetailModel,
        stationTag,
        qty,
        headline: remaining || stationTag || stripped,
        actions: [],
        details: [],
        driList: [],
        rawLines: [trimmed],
        hasDetail: false,
      };
      inActionsBlock = false;
      continue;
    }

    // 4. Inside an open MIL detail block: parse Stations & Team Actions, Details, and DRI / Team
    if (currentIssue) {
      currentIssue.rawLines.push(trimmed);

      if (/^(?:stations?\s*(?:&|and)\s*(?:team\s*)?actions?|team\s*actions?|actions?\s*taken|next\s*actions?)\s*:?\s*$/i.test(stripped)) {
        inActionsBlock = true;
        continue;
      }

      const driMatch = stripped.match(/^(?:DRI(?:\s*\/\s*Team)?|Team\s*\/\s*DRI|Owner(?:s)?|PIC)\s*:?\s+(.+)$/i);
      if (driMatch) {
        inActionsBlock = false;
        currentIssue.driList.push(...splitDriOwners(driMatch[1]));
        continue;
      }

      const kvMatch = stripped.match(
        /^(Root\s*Cause|Cause|Status|Impact|Detail|Details|Note|Notes|Remark|Remarks|Containment|Action|Update|Model|Line|Station|Qty|Quantity)\s*:\s*(.+)$/i
      );
      if (kvMatch) {
        const label = kvMatch[1].trim();
        const value = kvMatch[2].trim();
        if (/^model$/i.test(label) && looksLikeModelCode(value)) {
          currentIssue.model = normalizeModelKey(value);
          continue;
        }
        if (/^action|update|containment$/i.test(label)) {
          currentIssue.actions.push({ station: null, text: `${label}: ${value}` });
          continue;
        }
        currentIssue.details.push({ label, value });
        inActionsBlock = false;
        continue;
      }

      const stationActionMatch = stripped.match(/^([A-Za-z0-9][A-Za-z0-9_\s./-]{1,24})\s*:\s*(.+)$/);
      if (inActionsBlock || (stationActionMatch && /^[\-\*]\s*/.test(trimmed))) {
        if (stationActionMatch) {
          currentIssue.actions.push({
            station: stationActionMatch[1].trim(),
            text: stationActionMatch[2].trim(),
          });
        } else {
          currentIssue.actions.push({ station: null, text: stripped });
        }
        continue;
      }

      if (stationActionMatch && !/^http/i.test(stationActionMatch[1])) {
        currentIssue.actions.push({
          station: stationActionMatch[1].trim(),
          text: stationActionMatch[2].trim(),
        });
      } else {
        currentIssue.details.push({ label: 'Detail', value: stripped });
      }
      continue;
    }

    // 5. Fallback for standalone model-colon prose line e.g. "📱 4CS4: Some summary text"
    const anyModelColon = decorated.match(/^([A-Za-z0-9_-]{2,14})\s*:\s*(.+)$/);
    if (anyModelColon && looksLikeModelCode(anyModelColon[1])) {
      const model = normalizeModelKey(anyModelColon[1]);
      summaryItems.push({
        id: nextId('sum'),
        model,
        stationTag: null,
        qty: null,
        headline: anyModelColon[2].trim(),
        actions: [],
        details: [],
        driList: [],
        rawLines: [trimmed],
        hasDetail: false,
      });
      continue;
    }

    // Standalone DRI line outside a block
    const strayDri = stripped.match(/^(?:DRI(?:\s*\/\s*Team)?|Owner(?:s)?)\s*:?\s+(.+)$/i);
    if (strayDri && detailBlocks.length > 0) {
      detailBlocks[detailBlocks.length - 1].driList.push(...splitDriOwners(strayDri[1]));
      continue;
    }

    otherNotes.push(stripped);
  }

  commitIssue();

  // Promote header-only multi-line summary items (no [STATION] tag and no actions/DRI) so they merge with later detail blocks
  const trueDetailBlocks: MilIssueCard[] = [];
  for (const blk of detailBlocks) {
    if (!blk.stationTag && !blk.hasDetail && blk.model) {
      summaryItems.push(blk);
    } else {
      trueDetailBlocks.push(blk);
    }
  }

  // Merge each detailBlock directly onto its true matching summaryItem (preserving each summary item's real model!)
  const matchedSummaryIds = new Set<string>();
  const unmatchedDetails: MilIssueCard[] = [];

  for (const det of trueDetailBlocks) {
    let bestIdx = -1;
    let bestScore = 0;

    for (let i = 0; i < summaryItems.length; i++) {
      const sum = summaryItems[i];
      if (matchedSummaryIds.has(sum.id)) continue;
      if (det.model && sum.model && det.model !== sum.model) continue;

      const score = computeMilMatchScore(sum, det);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestScore >= 40) {
      const target = summaryItems[bestIdx];
      matchedSummaryIds.add(target.id);
      if (!target.model && det.model) {
        target.model = det.model;
      }
      target.stationTag = det.stationTag || target.stationTag;

      // Preserve the richer detail headline (e.g. "Units with Spring 3 failures") when summary only named the station ("AOI-BBG failures")
      const sumNorm = normalizeMatchText(target.headline);
      const detNorm = normalizeMatchText(det.headline);
      const extraHeadline =
        det.headline &&
        detNorm &&
        detNorm !== sumNorm &&
        !sumNorm.includes(detNorm)
          ? [{ label: 'Issue', value: det.headline }]
          : [];

      target.actions = [...target.actions, ...det.actions];
      target.details = [...extraHeadline, ...target.details, ...det.details];
      target.driList = Array.from(new Set([...target.driList, ...det.driList]));
      target.rawLines = [...target.rawLines, ...det.rawLines];
      target.hasDetail =
        target.actions.length > 0 || target.details.length > 0 || target.driList.length > 0;
    } else {
      unmatchedDetails.push(det);
    }
  }

  const issues = [...summaryItems, ...unmatchedDetails];
  const totalUnits = issues.reduce((sum, it) => sum + (it.qty ?? 1), 0);
  const modelSet = new Set<string>();
  issues.forEach((it) => {
    if (it.model) modelSet.add(normalizeModelKey(it.model));
  });

  return {
    issues,
    otherNotes,
    totalUnits,
    models: Array.from(modelSet),
  };
}

export interface FaResultItem {
  id: string;
  model: string | null;
  station: string | null;
  description: string;
  sns: string[];
  faResult: string;
  status: 'ongoing' | 'closed' | 'unknown';
  reportLabel: string | null;
  reportUrl: string | null;
}

export interface ParsedFaResultReport {
  items: FaResultItem[];
  models: string[];
  ongoingCount: number;
  closedCount: number;
  otherNotes: string[];
}

export interface FaStationGroup {
  key: string;
  model: string | null;
  station: string | null;
  totalUnits: number;
  ongoingCount: number;
  closedCount: number;
  status: 'ongoing' | 'closed' | 'unknown';
  summaryHeadline: string;
  items: FaResultItem[];
}

function formatCountedDescriptionList(
  entries: Array<{ description: string; count: number }>
): string {
  const parts = entries.map((e) => `${e.count}x ${e.description}`);
  if (parts.length <= 1) return parts[0] || '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export function groupFaItemsByStation(items: FaResultItem[]): FaStationGroup[] {
  const map = new Map<string, FaResultItem[]>();
  const order: string[] = [];

  for (const item of items) {
    const modelKey = (item.model || '').trim().toUpperCase() || '__NO_MODEL__';
    const stationKey = (item.station || '').trim().toUpperCase() || '__GENERAL__';
    const groupKey = `${modelKey}||${stationKey}`;
    const bucket = map.get(groupKey);
    if (bucket) {
      bucket.push(item);
    } else {
      map.set(groupKey, [item]);
      order.push(groupKey);
    }
  }

  return order.map((key) => {
    const groupItems = map.get(key) || [];
    const first = groupItems[0];

    // Merge counts for identical failure descriptions within the same model+station
    const descBuckets = new Map<string, { description: string; count: number }>();
    for (const it of groupItems) {
      const unitCount = Math.max(1, it.sns.length);
      const normDesc = it.description.trim().toLowerCase().replace(/\s+/g, ' ');
      const existing = descBuckets.get(normDesc);
      if (existing) {
        existing.count += unitCount;
      } else {
        descBuckets.set(normDesc, { description: it.description.trim(), count: unitCount });
      }
    }

    const sortedDescriptions = Array.from(descBuckets.values()).sort((a, b) =>
      b.count !== a.count ? b.count - a.count : a.description.localeCompare(b.description)
    );

    const totalUnits = groupItems.reduce((sum, it) => sum + Math.max(1, it.sns.length), 0);
    const ongoingCount = groupItems.filter((it) => it.status === 'ongoing').length;
    const closedCount = groupItems.filter((it) => it.status === 'closed').length;
    const status: FaStationGroup['status'] =
      ongoingCount > 0 ? 'ongoing' : closedCount > 0 ? 'closed' : 'unknown';

    return {
      key,
      model: first?.model || null,
      station: first?.station || null,
      totalUnits,
      ongoingCount,
      closedCount,
      status,
      summaryHeadline: formatCountedDescriptionList(sortedDescriptions),
      items: groupItems,
    };
  });
}

function extractSafeHttpUrl(text: string): { label: string | null; url: string | null } {
  const mdMatch = text.match(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/i);
  if (mdMatch) {
    return {
      label: mdMatch[1].trim() || 'Open report',
      url: mdMatch[2].trim(),
    };
  }
  const parenMatch = text.match(/^(.*?)\s*\((https?:\/\/[^\s)]+)\)\s*$/i);
  if (parenMatch) {
    return {
      label: parenMatch[1].trim() || 'Open report',
      url: parenMatch[2].trim(),
    };
  }
  const rawUrlMatch = text.match(/(https?:\/\/[^\s)]+)/i);
  if (rawUrlMatch) {
    return {
      label: text.replace(rawUrlMatch[1], '').replace(/[:\-–—()]+/g, ' ').trim() || 'Open report',
      url: rawUrlMatch[1].trim(),
    };
  }
  return {
    label: text.trim() || null,
    url: null,
  };
}

export function parseFaResultReport(entry: WebhookSummaryEntry): ParsedFaResultReport {
  const items: FaResultItem[] = [];
  const otherNotes: string[] = [];
  const modelSet = new Set<string>();
  let currentModel: string | null = null;
  let currentItem: FaResultItem | null = null;

  const flushCurrent = () => {
    if (!currentItem) return;
    items.push(currentItem);
    if (currentItem.model) modelSet.add(currentItem.model);
    currentItem = null;
  };

  const lines = entry.bodyLines
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !isGeneratedFooterLine(l));

  for (const rawLine of lines) {
    const cleaned = stripDecorators(rawLine);
    if (!cleaned) continue;

    // Skip repeated "FA RESULT SUMMARY: X consolidated issue(s)" banner line
    if (/^fa\s*result\s*summary\b/i.test(cleaned)) continue;

    // Check standalone model header (e.g. "📱 4CS4:" or "CGY4:")
    const maybeModel = extractStandaloneModelHeader(rawLine);
    if (maybeModel) {
      flushCurrent();
      currentModel = maybeModel;
      modelSet.add(maybeModel);
      continue;
    }

    // Issue headline: "[STATION] Failure description"
    const issueMatch = cleaned.match(/^\[([^\]]{2,40})\]\s+(.+)$/);
    if (issueMatch) {
      flushCurrent();
      currentItem = {
        id: `fa-${items.length}-${issueMatch[1].trim()}`,
        model: currentModel,
        station: issueMatch[1].trim(),
        description: issueMatch[2].trim(),
        sns: [],
        faResult: '',
        status: 'unknown',
        reportLabel: null,
        reportUrl: null,
      };
      continue;
    }

    if (currentItem) {
      const detailsMatch = cleaned.match(/^details?\s*:\s*(.+)$/i);
      if (detailsMatch) {
        const snTokens = detailsMatch[1]
          .split(/[,\n;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        currentItem.sns.push(...snTokens);
        continue;
      }

      const faMatch = cleaned.match(/^fa\s*(?:result|analysis)?\s*:\s*(.+)$/i);
      if (faMatch) {
        const fullFa = faMatch[1].trim();
        const statusMatch = fullFa.match(/;?\s*\bstatus\s*:\s*(ongoing|closed|done|resolved)\b/i);
        if (statusMatch) {
          const st = statusMatch[1].toLowerCase();
          currentItem.status = st === 'ongoing' ? 'ongoing' : 'closed';
          currentItem.faResult = fullFa.replace(statusMatch[0], '').replace(/[;\s]+$/, '').trim();
        } else {
          currentItem.faResult = fullFa;
        }
        continue;
      }

      const reportsMatch = cleaned.match(/^reports?\s*:\s*(.+)$/i);
      if (reportsMatch) {
        const parsedLink = extractSafeHttpUrl(reportsMatch[1]);
        currentItem.reportLabel = parsedLink.label;
        currentItem.reportUrl = parsedLink.url;
        continue;
      }

      // Continuation of comma-separated SN list (e.g. wrapped line)
      if (
        currentItem.sns.length > 0 &&
        !currentItem.faResult &&
        /^[A-Z0-9,\s-]{6,}$/i.test(cleaned)
      ) {
        currentItem.sns.push(
          ...cleaned
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        );
        continue;
      }

      // Continuation of FA result text
      if (currentItem.faResult && !currentItem.reportLabel) {
        const statusMatch = cleaned.match(/;?\s*\bstatus\s*:\s*(ongoing|closed|done|resolved)\b/i);
        if (statusMatch) {
          const st = statusMatch[1].toLowerCase();
          currentItem.status = st === 'ongoing' ? 'ongoing' : 'closed';
          const rem = cleaned.replace(statusMatch[0], '').replace(/[;\s]+$/, '').trim();
          if (rem) currentItem.faResult += ` ${rem}`;
        } else {
          currentItem.faResult += ` ${cleaned}`;
        }
        continue;
      }
    }

    otherNotes.push(cleaned);
  }

  flushCurrent();

  const ongoingCount = items.filter((it) => it.status === 'ongoing').length;
  const closedCount = items.filter((it) => it.status === 'closed').length;

  return {
    items,
    models: Array.from(modelSet),
    ongoingCount,
    closedCount,
    otherNotes,
  };
}

// ============================================================================
// COMPONENT
// ============================================================================
export const SummaryReportModal: React.FC<SummaryReportModalProps> = ({
  entry,
  onClose,
  onAskCopilot,
}) => {
  const [viewMode, setViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [selectedModel, setSelectedModel] = useState<string>('ALL');
  const [faStatusFilter, setFaStatusFilter] = useState<'ALL' | 'ongoing' | 'closed'>('ALL');
  const [expandedMilIds, setExpandedMilIds] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);

  const isLineDown = entry.type === 'line_down';
  const isFaResult = entry.type === 'fa_result';

  const toggleMilIssue = (id: string) => {
    setExpandedMilIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setSelectedModel('ALL');
    setFaStatusFilter('ALL');
    setViewMode('formatted');
    setExpandedMilIds(new Set());
  }, [entry.id]);

  const timeLine = useMemo(
    () => formatSummaryTimeLine(entry.subtitle, entry.bodyLines, entry.receivedAt),
    [entry.subtitle, entry.bodyLines, entry.receivedAt]
  );

  const lineDownData = useMemo(
    () => (isLineDown ? parseLineDownReport(entry) : null),
    [entry, isLineDown]
  );

  const milData = useMemo(
    () => (!isLineDown && !isFaResult ? parseMilReport(entry) : null),
    [entry, isLineDown, isFaResult]
  );

  const faResultData = useMemo(
    () => (isFaResult ? parseFaResultReport(entry) : null),
    [entry, isFaResult]
  );

  const availableModels = isLineDown
    ? lineDownData?.models || []
    : isFaResult
      ? faResultData?.models || []
      : milData?.models || [];

  const rawText = useMemo(() => {
    const header = cleanSummaryTitle(entry.title, entry.type);
    const lines = cleanSummaryBodyLines(entry.bodyLines).filter(
      (l) => !isGeneratedFooterLine(l)
    );
    return [header, timeLine, '', ...lines].filter(Boolean).join('\n');
  }, [entry, timeLine]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  // Strict model-filtered lists (never leak unrelated models!)
  const filteredLineDownSummaries = useMemo(() => {
    if (!lineDownData) return [];
    if (selectedModel === 'ALL') return lineDownData.modelSummaries;
    return lineDownData.modelSummaries.filter((m) => m.model === selectedModel);
  }, [lineDownData, selectedModel]);

  const filteredPending = useMemo(() => {
    if (!lineDownData) return [];
    if (selectedModel === 'ALL') return lineDownData.pendingIncidents;
    return lineDownData.pendingIncidents.filter((i) => i.model === selectedModel);
  }, [lineDownData, selectedModel]);

  const filteredResumed = useMemo(() => {
    if (!lineDownData) return [];
    if (selectedModel === 'ALL') return lineDownData.resumedIncidents;
    return lineDownData.resumedIncidents.filter((i) => i.model === selectedModel);
  }, [lineDownData, selectedModel]);

  const filteredMilIssues = useMemo(() => {
    if (!milData) return [];
    if (selectedModel === 'ALL') return milData.issues;
    return milData.issues.filter((it) => it.model === selectedModel);
  }, [milData, selectedModel]);

  const filteredFaItems = useMemo(() => {
    if (!faResultData) return [];
    return faResultData.items.filter((it) => {
      if (selectedModel !== 'ALL' && it.model !== selectedModel) return false;
      if (faStatusFilter !== 'ALL' && it.status !== faStatusFilter) return false;
      return true;
    });
  }, [faResultData, selectedModel, faStatusFilter]);

  const groupedFaStations = useMemo(
    () => groupFaItemsByStation(filteredFaItems),
    [filteredFaItems]
  );

  const selectedModelSummary = useMemo(() => {
    if (!lineDownData || selectedModel === 'ALL') return null;
    return lineDownData.modelSummaries.find((m) => m.model === selectedModel) || null;
  }, [lineDownData, selectedModel]);

  const renderIncidentCard = (inc: LineDownIncident, idx: number) => {
    const isPending = inc.status === 'pending';
    const labeledDescriptions = classifyLineDownDescriptions(inc.descriptionParts, inc.status);
    return (
      <div
        key={`${inc.ticketId || 'inc'}-${idx}`}
        className={`rounded-xl bg-[#12141c] border p-3.5 space-y-2.5 transition-colors ${
          isPending
            ? 'border-rose-500/40 hover:border-rose-500/60'
            : 'border-emerald-500/35 hover:border-emerald-500/55'
        }`}
      >
        {/* Unified Single-Tag Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {inc.ticketId && (
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums border ${
                  isPending
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                }`}
              >
                {inc.ticketId}
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase border ${
                isPending
                  ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                  : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
              }`}
            >
              {isPending ? 'Pending' : 'Resumed'}
            </span>
            {inc.model && (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                {inc.model}
              </span>
            )}
            {inc.locationParts.length > 0 && (
              <span className="flex items-center gap-1 text-[11.5px] font-semibold text-slate-200 min-w-0">
                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="break-words">{inc.locationParts.join(' › ')}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            {inc.duration && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums border ${
                  isPending
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                }`}
              >
                <Clock className="w-3 h-3" />
                <span>{inc.duration}</span>
              </span>
            )}
            {inc.timeRange && (
              <span className="px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-slate-800/80 text-slate-300 border border-slate-700/60 tabular-nums">
                {inc.timeRange}
              </span>
            )}
          </div>
        </div>

        {/* Structured Cause & Action rows inside the SAME card */}
        {labeledDescriptions.length > 0 && (
          <div className="space-y-1.5 pl-3 border-l-2 border-slate-700/70">
            {labeledDescriptions.map((item, pIdx) => (
              <div key={pIdx} className="flex items-start gap-2 text-[12.5px] leading-relaxed">
                <span
                  className={`inline-flex items-center justify-center min-w-[54px] px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border shrink-0 mt-0.5 ${
                    item.label === 'Cause'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      : item.label === 'Action'
                        ? isPending
                          ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700/70'
                  }`}
                >
                  {item.label}
                </span>
                <p className="text-slate-200 break-words min-w-0">{item.text}</p>
              </div>
            ))}
          </div>
        )}

        {/* DRI Footer */}
        {inc.dri && (
          <div className="pt-0.5 flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-800/70 border border-slate-700/60 text-[11.5px] text-slate-200 font-medium">
              <User className="w-3 h-3 text-cyan-400 shrink-0" />
              <span className="text-slate-400">DRI:</span>
              <span>{inc.dri}</span>
            </span>
          </div>
        )}
      </div>
    );
  };

  const renderMilIssueCard = (issue: MilIssueCard) => {
    const isExpanded = expandedMilIds.has(issue.id);
    const qtyTone =
      issue.qty !== null && issue.qty >= 5
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
        : issue.qty !== null && issue.qty >= 2
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
          : 'bg-slate-800/80 text-slate-300 border-slate-700/70';

    return (
      <div
        key={issue.id}
        className={`rounded-xl bg-[#12141c] border overflow-hidden transition-colors ${
          isExpanded
            ? 'border-indigo-500/55 ring-1 ring-indigo-500/20'
            : 'border-slate-800 hover:border-slate-700'
        }`}
      >
        {/* Collapsible Summary Row (Default: details hidden) */}
        <button
          type="button"
          onClick={() => toggleMilIssue(issue.id)}
          className="w-full text-left px-3.5 py-3 flex items-center justify-between gap-2.5 cursor-pointer hover:bg-slate-800/35 transition-colors"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            {issue.qty !== null && (
              <span
                className={`inline-flex items-center justify-center min-w-[40px] px-2 py-0.5 rounded-md text-[11.5px] font-extrabold border tabular-nums shrink-0 ${qtyTone}`}
              >
                {issue.qty}x
              </span>
            )}
            {issue.model && (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shrink-0">
                {issue.model}
              </span>
            )}
            <span className="text-[13px] font-bold text-white leading-snug break-words min-w-0">
              {issue.headline}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {issue.stationTag && (
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                {issue.stationTag}
              </span>
            )}
            {Array.from(
              new Set(
                issue.actions
                  .map((a) => a.station?.trim())
                  .filter(
                    (st): st is string =>
                      Boolean(st) &&
                      normalizeMatchText(st || '') !==
                        normalizeMatchText(issue.stationTag || '')
                  )
              )
            )
              .slice(0, 2)
              .map((st) => (
                <span
                  key={st}
                  className="hidden md:inline-flex px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                >
                  {st}
                </span>
              ))}
            {issue.hasDetail && (
              <span className="text-[10.5px] font-semibold text-slate-400">
                {isExpanded ? 'Hide' : 'Details'}
              </span>
            )}
            {isExpanded ? (
              <ChevronDown className="w-4 h-4 text-indigo-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </div>
        </button>

        {/* Inline Expanded Detail Panel */}
        {isExpanded && (
          <div className="px-4 pb-4 pt-3 border-t border-slate-800/80 bg-[#151824] space-y-3">
            {/* Show station tag on mobile inside expanded view */}
            {issue.stationTag && (
              <div className="flex items-center gap-1.5 sm:hidden">
                <span className="text-[11px] text-slate-400 font-semibold">Station:</span>
                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  {issue.stationTag}
                </span>
              </div>
            )}

            {/* Stations & Team Actions */}
            {issue.actions.length > 0 && (
              <div className="rounded-lg bg-slate-800/40 border border-slate-700/50 p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Stations & Team Actions</span>
                </div>
                <div className="space-y-1.5">
                  {issue.actions.map((act, aIdx) => (
                    <div
                      key={aIdx}
                      className="flex flex-col sm:flex-row sm:items-start gap-1.5 text-[12.5px] text-slate-200 leading-relaxed"
                    >
                      {act.station && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-bold text-indigo-300 shrink-0 self-start">
                          {act.station}
                        </span>
                      )}
                      <span className="break-words">{act.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Extra Structured Details (Root Cause / Status / Impact / Notes) */}
            {issue.details.length > 0 && (
              <div className="space-y-1.5 pl-3 border-l-2 border-slate-700/70">
                {issue.details.map((det, dIdx) => (
                  <div
                    key={dIdx}
                    className="text-[12.5px] text-slate-200 leading-relaxed flex items-start gap-1.5"
                  >
                    <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span className="break-words">
                      {det.label !== 'Detail' && det.label !== 'Issue' && (
                        <strong className="text-slate-300 mr-1">{det.label}:</strong>
                      )}
                      {det.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* DRI / Team Badges */}
            {issue.driList.length > 0 && (
              <div className="pt-2 flex items-center gap-1.5 flex-wrap border-t border-slate-800/80">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 mr-0.5">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  <span>DRI / Team:</span>
                </span>
                {issue.driList.map((person, pIdx) => (
                  <span
                    key={pIdx}
                    className="px-2 py-0.5 rounded-md bg-slate-800/70 border border-slate-700/60 text-[11.5px] font-medium text-slate-200"
                  >
                    {person}
                  </span>
                ))}
              </div>
            )}

            {!issue.hasDetail && (
              <p className="text-[12px] text-slate-400 italic">
                No additional action details included for this issue in the report.
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] bg-[#181a24] border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Accent Strip */}
        <div
          className={`h-1 w-full shrink-0 ${
            isLineDown
              ? entry.pendingCount && entry.pendingCount > 0
                ? 'bg-gradient-to-r from-rose-500 via-amber-500 to-rose-400'
                : 'bg-gradient-to-r from-emerald-500 to-teal-400'
              : isFaResult
                ? 'bg-gradient-to-r from-cyan-500 via-sky-500 to-emerald-400'
                : 'bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-400'
          }`}
        />

        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-800 bg-[#1c202e] shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wide border ${
                    isLineDown
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      : isFaResult
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                        : 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                  }`}
                >
                  {isLineDown ? (
                    <AlertTriangle className="w-3 h-3" />
                  ) : isFaResult ? (
                    <FlaskConical className="w-3 h-3" />
                  ) : (
                    <ClipboardList className="w-3 h-3" />
                  )}
                  <span>
                    {isLineDown
                      ? 'Line Down Summary'
                      : isFaResult
                        ? 'FA Result Summary'
                        : 'MIL Summary'}
                  </span>
                </span>
              </div>

              <h3 className="text-[15px] sm:text-base font-bold text-white leading-snug">
                {cleanSummaryTitle(entry.title, entry.type)}
              </h3>

              {timeLine && (
                <p className="text-[11.5px] text-slate-400 leading-snug tabular-nums break-words">
                  {timeLine}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center p-0.5 rounded-lg bg-[#12141c] border border-slate-700/70">
                <button
                  type="button"
                  onClick={() => setViewMode('formatted')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    viewMode === 'formatted'
                      ? 'bg-slate-700/80 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3 h-3" />
                  <span className="hidden sm:inline">Structured</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('raw')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    viewMode === 'raw'
                      ? 'bg-slate-700/80 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  <span className="hidden sm:inline">Raw</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopy}
                title="Copy report text"
                className="p-1.5 rounded-lg bg-[#12141c] border border-slate-700/70 text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
              >
                {copied ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={onClose}
                title="Close (Esc)"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {viewMode === 'raw' ? (
            <div className="rounded-xl bg-[#12141c] border border-slate-800 p-4">
              <pre className="whitespace-pre-wrap break-words text-[12.5px] text-slate-200 leading-relaxed font-sans">
                {rawText}
              </pre>
            </div>
          ) : (
            <>
              {/* 1. KPI Summary Strip */}
              {isLineDown && lineDownData && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-xl bg-[#12141c] border border-rose-500/35 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                      <span>Pending</span>
                    </div>
                    <div className="text-xl font-extrabold text-rose-300 tabular-nums mt-0.5">
                      {entry.pendingCount ?? lineDownData.pendingIncidents.length}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-emerald-500/35 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Resumed</span>
                    </div>
                    <div className="text-xl font-extrabold text-emerald-300 tabular-nums mt-0.5">
                      {entry.resumedCount ?? lineDownData.resumedIncidents.length}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-amber-400" />
                      <span>Total Incidents</span>
                    </div>
                    <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                      {lineDownData.totalIncidents}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Total Downtime</span>
                    </div>
                    <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                      {lineDownData.totalDurationLabel || '--'}
                    </div>
                  </div>
                </div>
              )}

              {isFaResult && faResultData && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-xl bg-[#12141c] border border-cyan-500/35 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Consolidated</span>
                    </div>
                    <div className="text-xl font-extrabold text-cyan-300 tabular-nums mt-0.5">
                      {entry.ongoingIssueCount ?? faResultData.items.length}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-amber-500/35 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-amber-400" />
                      <span>Ongoing</span>
                    </div>
                    <div className="text-xl font-extrabold text-amber-300 tabular-nums mt-0.5">
                      {entry.pendingCount ?? faResultData.ongoingCount}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-emerald-500/35 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Closed</span>
                    </div>
                    <div className="text-xl font-extrabold text-emerald-300 tabular-nums mt-0.5">
                      {entry.resumedCount ?? faResultData.closedCount}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Stations</span>
                    </div>
                    <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                      {groupFaItemsByStation(faResultData.items).length || '--'}
                    </div>
                  </div>
                </div>
              )}

              {!isLineDown && !isFaResult && milData && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-xl bg-[#12141c] border border-indigo-500/35 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <ClipboardList className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Ongoing Issues</span>
                    </div>
                    <div className="text-xl font-extrabold text-indigo-300 tabular-nums mt-0.5">
                      {entry.ongoingIssueCount ?? milData.issues.length}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Models Affected</span>
                    </div>
                    <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                      {milData.models.length || '--'}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-amber-400" />
                      <span>Issue Cards</span>
                    </div>
                    <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                      {milData.issues.length}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#12141c] border border-slate-800 px-3.5 py-2.5">
                    <div className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                      <span>Impacted Units</span>
                    </div>
                    <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                      {milData.totalUnits}
                    </div>
                  </div>
                </div>
              )}

              {/* 2. Model Filter Bar (+ Status Filter for FA / Expand-Collapse All for MIL) */}
              {(availableModels.length > 1 ||
                (isFaResult && (faResultData?.items.length ?? 0) > 0) ||
                (!isLineDown && !isFaResult && filteredMilIssues.length > 0)) && (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {availableModels.length > 1 && (() => {
                      const allCount = isLineDown
                        ? lineDownData?.totalIncidents ?? 0
                        : isFaResult
                          ? faResultData?.items.length ?? 0
                          : milData?.issues.length ?? 0;
                      const getModelCount = (model: string): number => {
                        if (isLineDown) {
                          return (
                            lineDownData?.modelSummaries.find((m) => m.model === model)
                              ?.incidents ?? 0
                          );
                        }
                        if (isFaResult) {
                          return (
                            faResultData?.items.filter((it) => it.model === model).length ?? 0
                          );
                        }
                        return (
                          milData?.issues.filter((it) => it.model === model).length ?? 0
                        );
                      };

                      return (
                        <>
                          <span className="text-[11px] font-semibold text-slate-400 mr-1">Filter model:</span>
                          <button
                            type="button"
                            onClick={() => setSelectedModel('ALL')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors tabular-nums ${
                              selectedModel === 'ALL'
                                ? 'bg-blue-600 text-white border-blue-500'
                                : 'bg-[#12141c] text-slate-300 border-slate-700/80 hover:bg-slate-800'
                            }`}
                          >
                            All ({allCount})
                          </button>
                          {availableModels.map((model) => (
                            <button
                              key={model}
                              type="button"
                              onClick={() => setSelectedModel(model)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors tabular-nums ${
                                selectedModel === model
                                  ? 'bg-blue-600 text-white border-blue-500'
                                  : 'bg-[#12141c] text-slate-300 border-slate-700/80 hover:bg-slate-800'
                              }`}
                            >
                              {model} ({getModelCount(model)})
                            </button>
                          ))}
                        </>
                      );
                    })()}
                  </div>

                  {isFaResult && (faResultData?.items.length ?? 0) > 0 && (
                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <div className="flex items-center gap-1">
                        {(['ALL', 'ongoing', 'closed'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setFaStatusFilter(st)}
                            className={`px-2 py-1 rounded-lg text-[10.5px] font-bold uppercase border cursor-pointer transition-colors ${
                              faStatusFilter === st
                                ? st === 'ongoing'
                                  ? 'bg-amber-600 text-white border-amber-500'
                                  : st === 'closed'
                                    ? 'bg-emerald-600 text-white border-emerald-500'
                                    : 'bg-cyan-600 text-white border-cyan-500'
                                : 'bg-[#12141c] text-slate-300 border-slate-700/80 hover:bg-slate-800'
                            }`}
                          >
                            {st === 'ALL' ? 'All status' : st}
                          </button>
                        ))}
                      </div>
                      {groupedFaStations.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const allOpen = groupedFaStations.every((g) => expandedMilIds.has(g.key));
                            if (allOpen) {
                              setExpandedMilIds(new Set());
                            } else {
                              setExpandedMilIds(new Set(groupedFaStations.map((g) => g.key)));
                            }
                          }}
                          className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer shrink-0"
                        >
                          {groupedFaStations.every((g) => expandedMilIds.has(g.key))
                            ? 'Collapse all'
                            : 'Expand all'}
                        </button>
                      )}
                    </div>
                  )}

                  {!isLineDown && !isFaResult && filteredMilIssues.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allOpen = filteredMilIssues.every((it) => expandedMilIds.has(it.id));
                        if (allOpen) {
                          setExpandedMilIds(new Set());
                        } else {
                          setExpandedMilIds(new Set(filteredMilIssues.map((it) => it.id)));
                        }
                      }}
                      className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer shrink-0"
                    >
                      {filteredMilIssues.every((it) => expandedMilIds.has(it.id))
                        ? 'Collapse all'
                        : 'Expand all'}
                    </button>
                  )}
                </div>
              )}

              {/* 3. LINE DOWN BODY */}
              {isLineDown && lineDownData && (
                <div className="space-y-4">
                  {/* Model Breakdown Cards */}
                  {filteredLineDownSummaries.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-[11.5px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Model Breakdown</span>
                      </h4>
                      <div
                        className={`grid gap-2.5 ${
                          filteredLineDownSummaries.length === 1
                            ? 'grid-cols-1'
                            : 'grid-cols-1 sm:grid-cols-3'
                        }`}
                      >
                        {filteredLineDownSummaries.map((m) => (
                          <button
                            key={m.model}
                            type="button"
                            onClick={() =>
                              setSelectedModel((prev) => (prev === m.model ? 'ALL' : m.model))
                            }
                            className={`text-left rounded-xl bg-[#12141c] border p-3 flex flex-col justify-between gap-2 cursor-pointer transition-all ${
                              selectedModel === m.model
                                ? 'ring-1 ring-blue-500/50 border-blue-500/60'
                                : m.pending > 0
                                  ? 'border-rose-500/40 hover:border-rose-500/60'
                                  : m.incidents > 0
                                    ? 'border-amber-500/35 hover:border-amber-500/55'
                                    : 'border-emerald-500/30 hover:border-emerald-500/50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    m.pending > 0
                                      ? 'bg-rose-400'
                                      : m.incidents > 0
                                        ? 'bg-amber-400'
                                        : 'bg-emerald-400'
                                  }`}
                                />
                                <span className="text-[13px] font-bold text-white">{m.model}</span>
                              </div>
                              <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                                {m.duration || '0m'}
                              </span>
                            </div>

                            {m.incidents === 0 ? (
                              <div className="text-[11.5px] text-emerald-300 font-medium flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>No downtime</span>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-1.5 flex-wrap text-[11px]">
                                <span className="text-slate-400 font-medium tabular-nums">
                                  {m.incidents} incident{m.incidents > 1 ? 's' : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  {m.pending > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-bold tabular-nums">
                                      {m.pending} pending
                                    </span>
                                  )}
                                  {m.resumed > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold tabular-nums">
                                      {m.resumed} resumed
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Pending Line Down Incidents */}
                  {filteredPending.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-[11.5px] font-bold text-rose-300 uppercase tracking-wider flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                        <span>Pending Line Down ({filteredPending.length})</span>
                      </h4>
                      <div className="space-y-2.5">
                        {filteredPending.map((inc, idx) => renderIncidentCard(inc, idx))}
                      </div>
                    </div>
                  )}

                  {/* Resumed Line Down */}
                  {(filteredResumed.length > 0 ||
                    (selectedModel === 'ALL' && lineDownData.resumedSummaryText.length > 0)) && (
                    <div className="space-y-2">
                      <h4 className="text-[11.5px] font-bold text-emerald-300 uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>
                          Resumed Line Down (
                          {selectedModel === 'ALL'
                            ? entry.resumedCount ?? filteredResumed.length
                            : filteredResumed.length || selectedModelSummary?.resumed || 0}
                          )
                        </span>
                      </h4>

                      {selectedModel === 'ALL' && lineDownData.resumedSummaryText.length > 0 && (
                        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="space-y-0.5">
                            {lineDownData.resumedSummaryText.map((txt, i) => (
                              <p key={i} className="text-[12.5px] text-emerald-200 font-medium leading-relaxed">
                                {txt}
                              </p>
                            ))}
                          </div>
                          {lineDownData.resumedByModel.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                              {lineDownData.resumedByModel.map((rm) => (
                                <span
                                  key={rm.model}
                                  className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-bold text-emerald-300 tabular-nums"
                                >
                                  {rm.model}: {rm.count}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {filteredResumed.length > 0 && (
                        <div className="space-y-2.5">
                          {filteredResumed.map((inc, idx) => renderIncidentCard(inc, idx))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Clean Empty State when filtering to a model with no individual incident lines (e.g. PKK4: 0 downtime) */}
                  {selectedModel !== 'ALL' &&
                    filteredPending.length === 0 &&
                    filteredResumed.length === 0 && (
                      <div className="rounded-xl bg-[#12141c] border border-slate-800 p-4 text-center space-y-1">
                        <CheckCircle2 className="w-5 h-5 text-emerald-400 mx-auto" />
                        <p className="text-[12.5px] font-semibold text-white">
                          {selectedModelSummary?.incidents === 0
                            ? `${selectedModel}: No line downtime recorded in this period.`
                            : `No detailed incident lines listed for ${selectedModel} in this report.`}
                        </p>
                        <p className="text-[11.5px] text-slate-400">
                          {selectedModelSummary?.raw
                            ? selectedModelSummary.raw
                            : 'Switch to "Raw" view to inspect the exact source message.'}
                        </p>
                      </div>
                    )}

                  {/* Other Unparsed Notes (shown under All) */}
                  {selectedModel === 'ALL' && lineDownData.otherNotes.length > 0 && (
                    <div className="rounded-xl bg-[#12141c] border border-slate-800 p-3.5 space-y-1.5">
                      <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        Additional Notes
                      </h4>
                      <ul className="space-y-1 text-[12px] text-slate-200">
                        {lineDownData.otherNotes.map((note, idx) => (
                          <li key={idx} className="leading-relaxed flex items-start gap-2">
                            <span className="text-slate-500 mt-0.5">•</span>
                            <span className="break-words">{note}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* 4. FA RESULT SUMMARY BODY (Grouped by Model + Station) */}
              {isFaResult && faResultData && (
                <div className="space-y-3">
                  {groupedFaStations.length > 0 ? (
                    <div className="space-y-2.5">
                      {groupedFaStations.map((group) => {
                        const isExpanded = expandedMilIds.has(group.key);
                        const isAllClosed = group.status === 'closed';
                        const qtyTone =
                          group.totalUnits >= 4
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                            : group.totalUnits >= 2
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                              : 'bg-slate-800/80 text-slate-300 border-slate-700/70';

                        return (
                          <div
                            key={group.key}
                            className={`rounded-xl bg-[#12141c] border overflow-hidden transition-colors ${
                              isExpanded
                                ? isAllClosed
                                  ? 'border-emerald-500/55 ring-1 ring-emerald-500/20'
                                  : 'border-cyan-500/55 ring-1 ring-cyan-500/20'
                                : isAllClosed
                                  ? 'border-emerald-500/35 hover:border-emerald-500/55'
                                  : 'border-cyan-500/35 hover:border-cyan-500/55'
                            }`}
                          >
                            {/* Compact Collapsible Station Row */}
                            <button
                              type="button"
                              onClick={() => toggleMilIssue(group.key)}
                              className="w-full text-left px-3.5 py-3 flex items-start sm:items-center justify-between gap-2.5 cursor-pointer hover:bg-slate-800/35 transition-colors"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                <span
                                  className={`inline-flex items-center justify-center min-w-[38px] px-2 py-0.5 rounded-md text-[11px] font-extrabold border tabular-nums shrink-0 ${qtyTone}`}
                                >
                                  {group.totalUnits}x
                                </span>
                                {group.model && (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
                                    {group.model}
                                  </span>
                                )}
                                {group.station && (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35 shrink-0">
                                    {group.station}
                                  </span>
                                )}
                                <span className="text-[12.5px] font-bold text-white leading-snug break-words min-w-0">
                                  {group.summaryHeadline}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {group.ongoingCount > 0 && group.closedCount > 0 ? (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35 tabular-nums">
                                    {group.ongoingCount} ongoing · {group.closedCount} closed
                                  </span>
                                ) : (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase border ${
                                      isAllClosed
                                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                        : group.status === 'ongoing'
                                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                                          : 'bg-slate-800/80 text-slate-300 border-slate-700'
                                    }`}
                                  >
                                    {isAllClosed
                                      ? 'Closed'
                                      : group.status === 'ongoing'
                                        ? 'Ongoing'
                                        : 'Updated'}
                                  </span>
                                )}
                                <span className="hidden sm:inline text-[10.5px] font-semibold text-slate-400">
                                  {isExpanded ? 'Hide' : 'Details'}
                                </span>
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4 text-cyan-400 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                )}
                              </div>
                            </button>

                            {/* Expanded Sub-Items Breakdown */}
                            {isExpanded && (
                              <div className="px-4 pb-3.5 pt-2.5 border-t border-slate-800/80 bg-[#151824] space-y-2.5">
                                {group.items.map((item) => {
                                  const isClosed = item.status === 'closed';
                                  const count = Math.max(1, item.sns.length);
                                  return (
                                    <div
                                      key={item.id}
                                      className={`rounded-lg border p-3 space-y-1.5 bg-[#12141c] ${
                                        isClosed
                                          ? 'border-emerald-500/30'
                                          : 'border-slate-700/70'
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                          <span className="px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-[10.5px] font-extrabold text-slate-200 tabular-nums shrink-0">
                                            {count}x
                                          </span>
                                          <span className="text-[12.5px] font-semibold text-white leading-snug break-words">
                                            {item.description}
                                          </span>
                                        </div>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase border shrink-0 ${
                                            isClosed
                                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                              : item.status === 'ongoing'
                                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                                                : 'bg-slate-800/80 text-slate-300 border-slate-700'
                                          }`}
                                        >
                                          {isClosed
                                            ? 'Closed'
                                            : item.status === 'ongoing'
                                              ? 'Ongoing'
                                              : 'Updated'}
                                        </span>
                                      </div>

                                      {item.sns.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                          <span className="text-slate-400 font-semibold">SN:</span>
                                          {item.sns.map((sn, sIdx) => (
                                            <span
                                              key={`${sn}-${sIdx}`}
                                              className="px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700/70 text-slate-200 font-mono tabular-nums"
                                            >
                                              {sn}
                                            </span>
                                          ))}
                                        </div>
                                      )}

                                      {item.faResult && (
                                        <div className="pl-2.5 border-l-2 border-cyan-500/40 text-[12px] leading-relaxed text-slate-200">
                                          <span className="text-slate-400 font-semibold mr-1">
                                            FA result:
                                          </span>
                                          <span className="break-words">{item.faResult}</span>
                                        </div>
                                      )}

                                      {item.reportUrl ? (
                                        <div className="pt-0.5">
                                          <a
                                            href={item.reportUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-blue-400 hover:text-blue-300 underline"
                                          >
                                            <ExternalLink className="w-3 h-3" />
                                            <span>{item.reportLabel || 'Open report'}</span>
                                          </a>
                                        </div>
                                      ) : item.reportLabel ? (
                                        <div className="text-[11px] text-slate-500 italic">
                                          No report URL attached in source message
                                        </div>
                                      ) : null}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[#12141c] border border-slate-800 p-4 text-[12.5px] text-slate-300 text-center">
                      No FA issues match the selected filter.
                    </div>
                  )}

                  {selectedModel === 'ALL' && faResultData.otherNotes.length > 0 && (
                    <div className="rounded-xl bg-[#12141c] border border-slate-800 p-3.5 space-y-1.5">
                      <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        Additional Notes
                      </h4>
                      <ul className="space-y-1.5 text-[12.5px] text-slate-200">
                        {faResultData.otherNotes.map((note, idx) => (
                          <li key={idx} className="leading-relaxed flex items-start gap-2">
                            <span className="text-cyan-400 mt-0.5">•</span>
                            <span className="break-words">{note}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* 5. MIL SUMMARY BODY */}
              {!isLineDown && !isFaResult && milData && (
                <div className="space-y-3">
                  {filteredMilIssues.length > 0 ? (
                    <div className="space-y-2">
                      {filteredMilIssues.map((issue) => renderMilIssueCard(issue))}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[#12141c] border border-slate-800 p-4 text-[12.5px] text-slate-300">
                      {cleanSummaryTitle(entry.title, entry.type)}
                    </div>
                  )}

                  {selectedModel === 'ALL' && milData.otherNotes.length > 0 && (
                    <div className="rounded-xl bg-[#12141c] border border-slate-800 p-3.5 space-y-1.5">
                      <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        Additional Notes
                      </h4>
                      <ul className="space-y-1.5 text-[12.5px] text-slate-200">
                        {milData.otherNotes.map((note, idx) => (
                          <li key={idx} className="leading-relaxed flex items-start gap-2">
                            <span className="text-indigo-400 mt-0.5">•</span>
                            <span className="break-words">{note}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-800 bg-[#1c202e] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-400 truncate">
            Source: <strong className="text-slate-200">{entry.sourceName || 'Apps Script Bot'}</strong>
          </span>

          <div className="flex items-center gap-2 shrink-0">
            {onAskCopilot && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAskCopilot();
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ask AI</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11.5px] font-semibold cursor-pointer transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
