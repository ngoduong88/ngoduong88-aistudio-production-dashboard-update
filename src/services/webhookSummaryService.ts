import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './googleAuth';

export type WebhookSummaryType = 'line_down' | 'mil' | 'fa_result';

export interface WebhookSummarySection {
  heading: string;
  bullets: string[];
}

export interface WebhookSummaryEntry {
  id: string;
  type: WebhookSummaryType;
  sourceName: string;
  title: string;
  subtitle: string;
  bodyLines: string[];
  sections: WebhookSummarySection[];
  pendingCount: number | null;
  resumedCount: number | null;
  ongoingIssueCount: number | null;
  status: 'critical' | 'warning' | 'resolved' | 'info';
  receivedAt: string;
  rawFormat:
    | 'firestore'
    | 'google_chat_cards_v2'
    | 'google_chat_cards'
    | 'google_chat_text'
    | 'json';
}

export type WsConnectionStatus = 'connecting' | 'live' | 'reconnecting';

function stripChatMarkupToText(input: string): string {
  if (!input) return '';
  return String(input)
    .replace(/<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>(.*?)<\/a>/gi, (_m, url, label) => {
      const cleanLabel = String(label || '').replace(/<[^>]+>/g, '').trim();
      return cleanLabel ? `${cleanLabel} (${url})` : url;
    })
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_m, label, url) => {
      return `${String(label || '').trim()} (${url})`;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

export function isFaResultSummaryText(text: string): boolean {
  return /\bfa\s*result\s*summary\b/i.test(String(text || ''));
}

function splitCleanLines(text: string): string[] {
  return stripChatMarkupToText(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^show more$/i.test(l));
}

function parseLinesToSections(lines: string[]): WebhookSummarySection[] {
  const sections: WebhookSummarySection[] = [];
  let current: WebhookSummarySection = { heading: 'Overview', bullets: [] };

  for (const line of lines) {
    const clean = line.replace(/^[•\-*]\s*/, '').trim();
    if (!clean) continue;

    const isHeading =
      /^(pending line down|resumed line down|mil details|highlights|summary|models impacted|model breakdown|model totals|fa result summary)/i.test(
        clean.replace(/^[^\w]+/, '')
      ) ||
      (/^(?:[🔴🟢🟡⚠️●◆▪📱]|:[a-z0-9_+-]+:)/iu.test(line) && clean.endsWith(':')) ||
      /^(?:4CS4|CGY4|PKK4|WGO5|ASK5|KSH5)\s*:/i.test(clean);

    if (isHeading) {
      if (current.bullets.length > 0) {
        sections.push(current);
      }
      current = {
        heading: clean.replace(/:$/, ''),
        bullets: [],
      };
    } else {
      current.bullets.push(clean);
    }
  }

  if (current.bullets.length > 0) {
    sections.push(current);
  }
  return sections;
}

function normalizeFirestoreDoc(id: string, data: Record<string, any>): WebhookSummaryEntry {
  const rawType = String(data.reportType || '').toLowerCase();
  const title = stripChatMarkupToText(String(data.title || ''));
  const subtitle = stripChatMarkupToText(String(data.subtitle || ''));
  const bodyLines = splitCleanLines(String(data.bodyText || ''));
  const combinedText = [title, subtitle, ...bodyLines].join('\n');

  const hasExplicitFaTitle = isFaResultSummaryText(title);
  const hasExplicitFaBody = isFaResultSummaryText(combinedText);
  const hasExplicitMilTitle =
    /\bmil\s*(?:summary|report|details)\b|\bmain\s+issue/i.test(title) &&
    !/line\s*down|downtime\s*summary/i.test(title) &&
    !hasExplicitFaTitle;
  const hasExplicitLineDownTitle =
    /line\s*down|downtime\s*summary/i.test(title);

  const type: WebhookSummaryType =
    rawType === 'fa_result' || rawType === 'fa' || rawType === 'fa_summary' || hasExplicitFaTitle
      ? 'fa_result'
      : rawType === 'mil' || hasExplicitMilTitle
        ? 'mil'
        : rawType === 'line_down' || hasExplicitLineDownTitle
          ? 'line_down'
          : hasExplicitFaBody
            ? 'fa_result'
            : /mil\s*(?:summary|report|details)|main\s*issue/i.test(combinedText)
              ? 'mil'
              : 'line_down';

  let pendingCount: number | null =
    typeof data.pendingCount === 'number' ? data.pendingCount : null;
  let resumedCount: number | null =
    typeof data.resumedCount === 'number' ? data.resumedCount : null;
  let ongoingIssueCount: number | null =
    typeof data.ongoingIssueCount === 'number' ? data.ongoingIssueCount : null;

  if (type === 'fa_result') {
    if (ongoingIssueCount === null) {
      const m = combinedText.match(/(\d+)\s*consolidated\s*issue/i);
      if (m) {
        ongoingIssueCount = parseInt(m[1], 10);
      } else {
        const issueHeaderMatches = bodyLines.filter((l) => /^\[[A-Za-z0-9_./\s-]{2,}\]\s+\S/.test(l));
        if (issueHeaderMatches.length > 0) ongoingIssueCount = issueHeaderMatches.length;
      }
    }
    const ongoingMatches = combinedText.match(/\bstatus\s*:\s*ongoing\b/gi);
    const closedMatches = combinedText.match(/\bstatus\s*:\s*(?:closed|done|resolved)\b/gi);
    if (pendingCount === null && (ongoingMatches || closedMatches)) {
      pendingCount = ongoingMatches ? ongoingMatches.length : 0;
    }
    if (resumedCount === null && (ongoingMatches || closedMatches)) {
      resumedCount = closedMatches ? closedMatches.length : 0;
    }
  } else {
    if (pendingCount === null) {
      const m = combinedText.match(/(\d+)\s*line\(s\)\s*currently\s*pending/i);
      if (m) pendingCount = parseInt(m[1], 10);
    }
    if (resumedCount === null) {
      const m = combinedText.match(/(\d+)\s*RESUMED\s*LINE\s*DOWN/i);
      if (m) resumedCount = parseInt(m[1], 10);
    }
    if (ongoingIssueCount === null) {
      const m = combinedText.match(/(\d+)\s*(?:ongoing\s*(?:main\s*)?issue|mil\s*issue)/i);
      if (m) ongoingIssueCount = parseInt(m[1], 10);
    }
  }

  let status: WebhookSummaryEntry['status'] = 'info';
  if (['critical', 'warning', 'resolved', 'info'].includes(data.status)) {
    status = data.status;
  } else if (type === 'line_down') {
    if (pendingCount !== null && pendingCount > 0) status = 'critical';
    else if (pendingCount === 0) status = 'resolved';
    else status = 'warning';
  } else if (type === 'fa_result') {
    if (pendingCount !== null && pendingCount > 0) status = 'warning';
    else if (pendingCount === 0 && resumedCount !== null && resumedCount > 0) status = 'resolved';
    else status = ongoingIssueCount !== null && ongoingIssueCount > 0 ? 'warning' : 'info';
  } else {
    status = ongoingIssueCount !== null && ongoingIssueCount > 0 ? 'warning' : 'info';
  }

  let receivedAt = new Date().toISOString();
  if (data.createdAt instanceof Timestamp) {
    receivedAt = data.createdAt.toDate().toISOString();
  } else if (typeof data.createdAt?.toDate === 'function') {
    receivedAt = data.createdAt.toDate().toISOString();
  } else if (typeof data.createdAt === 'string') {
    receivedAt = data.createdAt;
  }

  return {
    id,
    type,
    sourceName: String(data.sourceName || 'Apps Script Bot'),
    title:
      title ||
      (type === 'line_down'
        ? 'CUMULATIVE LINE DOWNTIME SUMMARY REPORT'
        : type === 'fa_result'
          ? 'FA RESULT SUMMARY'
          : 'MIL SUMMARY REPORT'),
    subtitle,
    bodyLines,
    sections: parseLinesToSections(bodyLines),
    pendingCount,
    resumedCount,
    ongoingIssueCount,
    status,
    receivedAt,
    rawFormat: 'firestore',
  };
}

function makeReverseChronoId(prefix: string): string {
  const rev = String(9999999999999 - Date.now()).padStart(13, '0');
  const rand = Math.random().toString(36).slice(2, 6);
  return `${rev}_${prefix}_${rand}`;
}

export function useWebhookSummaries() {
  const [firestoreSummaries, setFirestoreSummaries] = useState<WebhookSummaryEntry[]>([]);
  const [wsSummaries, setWsSummaries] = useState<WebhookSummaryEntry[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [lastArrivedId, setLastArrivedId] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [useIndexFreeFallback, setUseIndexFreeFallback] = useState<boolean>(false);
  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid || null);

  const highlightTimerRef = useRef<number | null>(null);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const initialSnapshotDoneRef = useRef<boolean>(false);

  const triggerArrivalHighlight = useCallback((id: string) => {
    setLastArrivedId(id);
    setUnreadCount((c) => c + 1);
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setLastArrivedId(null);
    }, 6000);
  }, []);

  // Track Firebase auth readiness cleanly
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUid(user?.uid || null);
    });
    return () => unsub();
  }, []);

  // 1) Primary Real-Time Channel: Firebase Firestore onSnapshot (Free Tier, bypasses preview proxy!)
  useEffect(() => {
    if (!authUid) {
      setFirestoreSummaries([]);
      setSummaryError(null);
      return;
    }

    initialSnapshotDoneRef.current = false;
    setWsStatus('connecting');
    setSummaryError(null);

    const path = 'chat_summaries';
    const q = useIndexFreeFallback
      ? query(
          collection(db, path),
          where('visibility', '==', 'factory_ops'),
          limit(500)
        )
      : query(
          collection(db, path),
          where('visibility', '==', 'factory_ops'),
          orderBy('createdAt', 'desc'),
          limit(60)
        );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const docs = snapshot.docs.map((d) => normalizeFirestoreDoc(d.id, d.data()));
        docs.sort(
          (a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0)
        );

        if (!initialSnapshotDoneRef.current) {
          initialSnapshotDoneRef.current = true;
          docs.forEach((d) => knownIdsRef.current.add(d.id));
        } else {
          for (const d of docs) {
            if (!knownIdsRef.current.has(d.id)) {
              knownIdsRef.current.add(d.id);
              triggerArrivalHighlight(d.id);
              break;
            }
          }
        }

        setFirestoreSummaries(docs);
        setSummaryError(null);
        setWsStatus('live');
      },
      (error: any) => {
        if (!useIndexFreeFallback && error?.code === 'failed-precondition') {
          setUseIndexFreeFallback(true);
          return;
        }
        setWsStatus('reconnecting');
        setSummaryError(error?.message || 'Unable to sync chat summaries from Firestore.');
        if (error?.code === 'permission-denied') {
          try {
            handleFirestoreError(error, OperationType.LIST, path);
          } catch (loggedErr) {
            console.warn('[chat_summaries] Permission error:', loggedErr);
          }
        } else {
          console.warn('[chat_summaries] Snapshot listener error:', error?.code, error?.message);
        }
      }
    );

    return () => {
      unsubscribe();
    };
  }, [authUid, useIndexFreeFallback, triggerArrivalHighlight]);

  // 2) Secondary Channel: Express WebSocket /ws/summaries (if Cloud Run webhook is used)
  useEffect(() => {
    let unmounted = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const loadInitial = async () => {
      try {
        const resp = await fetch('/api/webhook/summaries', { cache: 'no-store' });
        if (!resp.ok) return;
        const data = await resp.json();
        if (!unmounted && data?.ok && Array.isArray(data.summaries)) {
          setWsSummaries(data.summaries);
        }
      } catch {
        // ignore
      }
    };

    void loadInitial();

    const connectWs = () => {
      if (unmounted || typeof window === 'undefined') return;
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      try {
        ws = new WebSocket(`${wsProto}//${window.location.host}/ws/summaries`);
      } catch {
        return;
      }

      ws.onmessage = (event) => {
        if (unmounted) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg?.event === 'summary:init' && Array.isArray(msg.summaries)) {
            setWsSummaries(msg.summaries);
          } else if (msg?.event === 'summary:received' && msg.summary) {
            const incoming: WebhookSummaryEntry = msg.summary;
            setWsSummaries((prev) => {
              const filtered = prev.filter((item) => item.id !== incoming.id);
              return [incoming, ...filtered].slice(0, 50);
            });
            triggerArrivalHighlight(incoming.id);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!unmounted) {
          reconnectTimer = window.setTimeout(connectWs, 5000);
        }
      };
    };

    connectWs();

    return () => {
      unmounted = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [triggerArrivalHighlight]);

  const summaries = useMemo(() => {
    const mergedMap = new Map<string, WebhookSummaryEntry>();
    for (const item of [...firestoreSummaries, ...wsSummaries]) {
      if (!mergedMap.has(item.id)) {
        mergedMap.set(item.id, item);
      }
    }
    return Array.from(mergedMap.values())
      .sort((a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0))
      .slice(0, 50);
  }, [firestoreSummaries, wsSummaries]);

  const latestLineDown = useMemo(
    () => summaries.find((s) => s.type === 'line_down') || null,
    [summaries]
  );

  const latestMil = useMemo(
    () => summaries.find((s) => s.type === 'mil') || null,
    [summaries]
  );

  const latestFaResult = useMemo(
    () => summaries.find((s) => s.type === 'fa_result') || null,
    [summaries]
  );

  const latestSummary = useMemo(() => summaries[0] || null, [summaries]);

  const markRead = useCallback(() => {
    setUnreadCount(0);
  }, []);

  // Write Admin Test summary directly to Firestore (validated by security rules)
  const triggerTestWebhook = useCallback(async (kind: WebhookSummaryType) => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Must be signed in with Google Admin account to send test summary.');
    }

    const docId = makeReverseChronoId(kind);
    const nowStr = new Date().toLocaleString('en-US', {
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const payload =
      kind === 'fa_result'
        ? {
            reportType: 'fa_result',
            title: 'FA RESULT SUMMARY: 7 consolidated issue(s)',
            subtitle: `Generated by Gemini AI: ${nowStr} (Past 12 hrs | 6 chat groups scanned)`,
            sourceName: 'Debugging App (Firestore Test)',
            bodyText: [
              '📱 4CS4:',
              '[SA-AOI-BATT-LASER] Scratches on the battery surface',
              '• Details: 6C190DLKY0073N',
              '• FA result: SMT process issue; status: ongoing',
              '• Reports: Open report',
              '[FATP-UDFPS] Connector pins on the UDFPS sensor cable have detached',
              '• Details: 6C210DLKY0022L',
              '• FA result: Process issue; status: ongoing',
              '• Reports: Open report',
              '[FATP-UDFPS] Foreign object on the surface of the UDFPS sensor',
              '• Details: 6C210DLKY002AS, 6C220DLKY00169',
              '• FA result: Process issue; status: ongoing',
              '• Reports: Open report',
              '[FATP-RF-CELL] CL10140 on MLB is broken',
              '• Details: 6C240DLKY002AT',
              '• FA result: Process issue; status: ongoing',
              '• Reports: Open report',
              '[FATP-BATT-VOC] Battery VOC test failure',
              '• Details: 6C230DLKY003YX',
              '• FA result: Retested pass; no leakage or physical damage found by SQE; status: closed',
              '• Reports: Open report',
              '📱 CGY4:',
              '[FATP-RF-CELL] L95105 on NFC broken',
              '• Details: 6C240DLKX003AA, 6C240DLKX003XD, 6C240DLKX003PL, 6C240DLKX0049Q, 6C240DLKX0044N',
              '• FA result: Process issue; status: ongoing',
              '• Reports: Open report',
              '[FATP-RF-WIFIBT] L95102 on NFC deformed',
              '• Details: 6C240DLKX004OO, 6C240DLKX0047Z, 6C240DLKX003ZA, 6C240DLKX0043N',
              '• FA result: Process issue; status: ongoing',
              '• Reports: Open report',
            ].join('\n'),
            ongoingIssueCount: 7,
            pendingCount: 6,
            resumedCount: 1,
            status: 'warning',
            visibility: 'factory_ops',
            createdByUid: currentUser.uid,
            createdAt: serverTimestamp(),
          }
        : kind === 'mil'
        ? {
            reportType: 'mil',
            title: 'MIL SUMMARY REPORT: 6 ongoing main issue(s) discussed',
            subtitle: `Generated by Gemini AI: ${nowStr} (Past 12 hrs cumulative | 19 chat groups scanned)`,
            sourceName: 'ShaBiChatBot (Firestore Test)',
            bodyText: [
              '• 4CS4: 3x QT 1M units (Broken components/SLB connector deform), 3x FATP-RF-CELL & RF-WIFI units (Broken C10108 / Floating coaxial cable), 3x SA-QT-1M units (SLB/CLB deform/broken), 2x WTX units (Shifted/deformed Fof foam)',
              '• CGY4: 3x FATP-QT-1M units (Tape on flam main not remove), 2x WT Fail units (Foreign object on ENCL sidekey / Misassembled FOF TSPK PSA), 1x Abnormal LED light OQC unit (Retest IQC)',
              '• PKK4: 2x DS-COMBO units (ALS window deformation), 2x RF-CELL units (Loose screw ANT4), 1x Mcam unit (Retest IQC)',
            ].join('\n'),
            ongoingIssueCount: 6,
            status: 'warning',
            visibility: 'factory_ops',
            createdByUid: currentUser.uid,
            createdAt: serverTimestamp(),
          }
        : {
            reportType: 'line_down',
            title: 'CUMULATIVE LINE DOWNTIME SUMMARY REPORT: 2 line(s) currently pending',
            subtitle: `Generated by Gemini AI: ${nowStr} (Past 24 hrs cumulative | 7 chat groups scanned)`,
            sourceName: 'ShaBiChatBot (Firestore Test)',
            bodyText: [
              '• 4CS4: 2 incident(s) - ~8h 50m (1 pending, 1 resumed)',
              '• CGY4: 8 incident(s) - ~3h 31m (1 pending, 7 resumed)',
              '• PKK4: 0 downtime',
              '🔴 PENDING LINE DOWN:',
              '[#872 - Line Down] 4CS4/FATP line 1/M08 Toein auto downtime in ~8h 25m (since 01:00 12/12). Machine stopped working; MAE moved production cover to line 2 while investigating & replacing motor. DRI Do Tung Lam, Tuan Anh (Leo)',
              '[#1616 - Line Down] CGY4/BG Line 2/ASSY-BG-CCDSCREW-BKTDOWN-AUTO downtime in ~13m (since 09:45 12/12). Have 5x remain tape bracket in position XX4 in 1 hour; MAE is investigating issue. DRI AE Yasuo, Xuan Nguyen',
              '🟢 8 RESUMED LINE DOWN:',
              '8 incident(s) resumed normally across 4CS4 (1) and CGY4 (7).',
            ].join('\n'),
            pendingCount: 2,
            resumedCount: 8,
            status: 'critical',
            visibility: 'factory_ops',
            createdByUid: currentUser.uid,
            createdAt: serverTimestamp(),
          };

    const docPath = `chat_summaries/${docId}`;
    try {
      await setDoc(doc(db, 'chat_summaries', docId), payload);
      return { ok: true, id: docId };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }, []);

  const clearSummaries = useCallback(async () => {
    const path = 'chat_summaries';
    try {
      const q = query(
        collection(db, path),
        where('visibility', '==', 'factory_ops'),
        limit(250)
      );
      const snap = await getDocs(q);
      await Promise.all(
        snap.docs.map(async (d) => {
          try {
            await deleteDoc(doc(db, path, d.id));
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, `${path}/${d.id}`);
          }
        })
      );
      await fetch('/api/webhook/summaries', { method: 'DELETE' }).catch(() => {});
      setUnreadCount(0);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }, []);

  return {
    summaries,
    latestLineDown,
    latestMil,
    latestFaResult,
    latestSummary,
    wsStatus,
    summaryError,
    lastArrivedId,
    unreadCount,
    markRead,
    triggerTestWebhook,
    clearSummaries,
  };
}
