import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  ProductionRecord,
  ProductionKPIs,
  DashboardTemplate
} from '../types';
import {
  Calendar,
  Download,
  Info,
  Search,
  LayoutDashboard,
  Box,
  Layers,
  Cpu,
  FileSpreadsheet,
  FileText,
  BarChart3,
  Table as TableIcon,
  Bell,
  User,
  ChevronRight,
  ChevronDown,
  ArrowUpRight,
  ShieldCheck,
  CheckCircle2,
  TrendingUp,
  Activity,
  Sliders,
  Sparkles,
  Zap,
  Clock,
  Radio,
  Share2,
  Upload,
  LogOut,
  FolderKanban,
  CheckSquare,
  Image,
  LifeBuoy,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  AlertTriangle,
  ClipboardList
} from 'lucide-react';

import { CelestialWidgetsPage } from './celestial/CelestialWidgetsPage';
import { CelestialLinesPage } from './celestial/CelestialLinesPage';
import { CelestialChartsPage } from './celestial/CelestialChartsPage';
import { CelestialCalendarPage } from './celestial/CelestialCalendarPage';
import { CelestialKanbanPage } from './celestial/CelestialKanbanPage';
import { CelestialGalleryPage } from './celestial/CelestialGalleryPage';
import { CelestialTicketsPage } from './celestial/CelestialTicketsPage';
import { CelestialEmployeePage } from './celestial/CelestialEmployeePage';
import { CelestialDocumentationPage } from './celestial/CelestialDocumentationPage';
import { CelestialTablesPage } from './celestial/CelestialTablesPage';
import { CelestialSmartFactoryDashboard, SyncStatus } from './celestial/CelestialSmartFactoryDashboard';
import { CelestialAdminPage } from './celestial/CelestialAdminPage';
import { LiveSummarySidebarPanel } from './celestial/LiveSummarySidebarPanel';
import { SimpleThemePopover } from './celestial/SimpleThemePopover';
import {
  SimpleThemePrefs,
  computeSimpleThemeCssVars,
  loadSimpleThemePrefs,
  saveSimpleThemePrefs,
} from './celestial/simpleThemeConfig';
import { useWebhookSummaries } from '../services/webhookSummaryService';
import {
  LiveModelYieldData,
  SpreadsheetLinkConfig,
  SpreadsheetMetadata,
  getAllUniqueSpreadsheetIds,
  loadSpreadsheetConfig,
  sanitizeModelDocId,
  saveSpreadsheetConfig,
  syncAllSourcesWithOAuth,
} from '../services/googleSheetsService';
import {
  subscribeSharedYieldConfigFromFirestore,
  mergeConfigWithFirestoreSnapshots,
  saveYieldConfigToFirestore,
  useFirestoreYieldSnapshots,
} from '../services/firestoreYieldService';
import {
  loadFailureDataCache,
  saveFailureDataCache,
} from '../utils/failureAdjustment';
import {
  buildCopilotLiveContext,
  type CopilotLiveContext,
} from '../utils/copilotContext';

import type { User as FirebaseUser } from 'firebase/auth';

const ADMIN_EMAIL = 'duongnv2@fih-foxconn.com';

export type CelestialPage =
  | 'dashboard'
  | 'widgets'
  | 'smt_lines'
  | 'charts'
  | 'tables'
  | 'calendar'
  | 'kanban'
  | 'gallery'
  | 'tickets'
  | 'employee'
  | 'docs'
  | 'admin';

const AUTO_SYNC_INTERVAL_MS = 60_000;
const MIN_AUTO_REFETCH_MS = 55_000;
const QUOTA_BACKOFF_MS = 60_000;

interface CachedOAuthSync {
  key: string;
  token: string;
  syncedAtMs: number;
  lastSyncedAt: string;
  syncLatencyMs: number;
  liveModels: LiveModelYieldData[];
  workbookMeta: {
    p26?: SpreadsheetMetadata;
    p27?: SpreadsheetMetadata;
  };
}

let cachedOAuthSync: CachedOAuthSync | null = null;
let inFlightOAuthSync: {
  key: string;
  token: string;
  promise: Promise<Awaited<ReturnType<typeof syncAllSourcesWithOAuth>>>;
} | null = null;
let quotaBackoffUntilMs = 0;

export function clearOAuthSyncCache(): void {
  cachedOAuthSync = null;
  inFlightOAuthSync = null;
  quotaBackoffUntilMs = 0;
}

function buildSheetConfigKey(cfg: SpreadsheetLinkConfig): string {
  return JSON.stringify({
    p26SpreadsheetUrl: cfg.p26SpreadsheetUrl || '',
    p27SpreadsheetUrl: cfg.p27SpreadsheetUrl || '',
    mappings: cfg.mappings || [],
  });
}

function isQuotaError(msg?: string | null): boolean {
  if (!msg) return false;
  const lower = msg.toLowerCase();
  return (
    lower.includes('quota exceeded') ||
    lower.includes('read requests per minute') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('429')
  );
}

interface CelestialProductionDashboardProps {
  records: ProductionRecord[];
  kpis: ProductionKPIs;
  onOpenChat: (initialPrompt?: string) => void;
  onCopilotContextChange?: (ctx: CopilotLiveContext) => void;
  onOpenUpload: () => void;
  onOpenShare: () => void;
  onExportExcel: () => void;
  onExportCsv: () => void;
  authenticatedUser: string | null;
  onSignOut: () => void;
  onChangeTemplate: (t: DashboardTemplate) => void;
  onUpdateRecords?: (records: ProductionRecord[]) => void;
  googleUser?: FirebaseUser | null;
  googleAccessToken?: string | null;
  onGoogleSignIn?: (
    forceAccountSelect?: boolean
  ) => Promise<{ user: FirebaseUser; accessToken: string } | null>;
  onSilentRefreshToken?: () => Promise<string | null>;
  themeVariant?: 'celestial_dark' | 'simple_light' | 'detailed_grid';
}

export const CelestialProductionDashboard: React.FC<CelestialProductionDashboardProps> = ({
  records,
  kpis,
  onOpenChat,
  onCopilotContextChange,
  onOpenUpload,
  onOpenShare,
  onExportExcel,
  onExportCsv,
  onSignOut,
  onChangeTemplate,
  onUpdateRecords,
  googleUser = null,
  googleAccessToken = null,
  onGoogleSignIn,
  onSilentRefreshToken,
  themeVariant = 'celestial_dark',
}) => {
  const isSimpleLight = themeVariant === 'simple_light';
  const isDetailedGrid = themeVariant === 'detailed_grid';
  const isLightVariant = isSimpleLight || isDetailedGrid;
  const [simpleThemePrefs, setSimpleThemePrefs] = useState<SimpleThemePrefs>(() =>
    loadSimpleThemePrefs()
  );
  const handleUpdateSimpleThemePrefs = useCallback((next: SimpleThemePrefs) => {
    setSimpleThemePrefs(next);
    saveSimpleThemePrefs(next);
  }, []);
  const [currentPage, setCurrentPage] = useState<CelestialPage>('dashboard');
  const [activeNavTab, setActiveNavTab] = useState<'calendar' | 'statistic' | 'employee' | 'help' | 'admin'>('statistic');
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [ecomRange, setEcomRange] = useState<'day' | 'week' | 'month'>('month');
  const [salesRange, setSalesRange] = useState<'month' | 'shift'>('month');
  const [dateFilterOpen, setDateFilterOpen] = useState(false);
  const [selectedDateRange, setSelectedDateRange] = useState('Last 7 days');
  const [selectedLineDetail, setSelectedLineDetail] = useState<string | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem('fih_sidebar_open');
    return saved === null ? true : saved === 'true';
  });
  const [isDashMenuExpanded, setIsDashMenuExpanded] = useState(false);

  const {
    summaries: webhookSummaries,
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
  } = useWebhookSummaries();

  const toggleSidebar = useCallback(() => {
    setIsSidebarOpen((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('fih_sidebar_open', String(next));
      }
      if (next) {
        markRead();
      }
      return next;
    });
  }, [markRead]);

  useEffect(() => {
    if (isSidebarOpen && unreadCount > 0) {
      markRead();
    }
  }, [isSidebarOpen, unreadCount, markRead]);

  // Derive identity & Admin access strictly from the live Google Sign-In account
  const signedInGoogleEmail = googleUser?.email?.trim().toLowerCase() || '';
  const isAdminUser = signedInGoogleEmail === ADMIN_EMAIL;
  const displayUserName = googleUser?.displayName || googleUser?.email || 'Not Signed In';
  const displayUserEmail = googleUser?.email || 'Sign in with Google';
  const userInitials = useMemo(() => {
    const src = (googleUser?.displayName || googleUser?.email || 'G').trim();
    const parts = src.split(/[\s@._-]+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return src.slice(0, 2).toUpperCase();
  }, [googleUser]);

  // If user switches to a non-admin Google account while viewing Admin, redirect cleanly
  useEffect(() => {
    if (currentPage === 'admin' && !isAdminUser) {
      setCurrentPage('dashboard');
      setActiveNavTab('statistic');
    }
  }, [currentPage, isAdminUser]);

  // Shared Google Sheets config & live sync state
  const [sheetConfig, setSheetConfig] = useState<SpreadsheetLinkConfig>(() => loadSpreadsheetConfig());
  const sheetConfigKey = useMemo(() => buildSheetConfigKey(sheetConfig), [sheetConfig]);
  const initialCacheHit =
    cachedOAuthSync &&
    googleAccessToken &&
    cachedOAuthSync.key === sheetConfigKey
      ? cachedOAuthSync
      : null;

  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => {
    if (!googleAccessToken) return 'needs_google_auth';
    if (initialCacheHit) return 'synced';
    return 'needs_sheet_links';
  });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(
    () => initialCacheHit?.lastSyncedAt ?? null
  );
  const [syncLatencyMs, setSyncLatencyMs] = useState<number | null>(
    () => initialCacheHit?.syncLatencyMs ?? null
  );
  const [workbookMeta, setWorkbookMeta] = useState<{
    p26?: SpreadsheetMetadata;
    p27?: SpreadsheetMetadata;
  }>(() => initialCacheHit?.workbookMeta ?? {});
  const [oauthLiveModels, setOauthLiveModels] = useState<LiveModelYieldData[] | null>(
    () => initialCacheHit?.liveModels ?? null
  );

  const modelDocIdsKey = useMemo(() => {
    const ids = Array.from(
      new Set(
        (sheetConfig.mappings || [])
          .map((m) => sanitizeModelDocId(m.model))
          .filter(Boolean)
      )
    ).sort();
    return ids.join(',');
  }, [sheetConfig.mappings]);

  const { snapshotsByDocId: firestoreSnapshots, firestoreYieldStatus } =
    useFirestoreYieldSnapshots(googleUser, isAdminUser, modelDocIdsKey);

  // Live-subscribe to shared Admin yield_config from Firestore once user signs in
  useEffect(() => {
    if (!googleUser?.uid || !googleUser?.emailVerified) return;
    const unsub = subscribeSharedYieldConfigFromFirestore(isAdminUser, (sharedCfg) => {
      if (Array.isArray(sharedCfg.mappings) && sharedCfg.mappings.length > 0) {
        setSheetConfig((prev) => {
          const next: SpreadsheetLinkConfig = {
            ...prev,
            ...sharedCfg,
            extraAllowedEmails: sharedCfg.extraAllowedEmails?.length
              ? sharedCfg.extraAllowedEmails
              : prev.extraAllowedEmails,
          };
          const sameKey = buildSheetConfigKey(next) === buildSheetConfigKey(prev);
          const sameEmails =
            JSON.stringify(next.extraAllowedEmails || []) ===
            JSON.stringify(prev.extraAllowedEmails || []);
          return sameKey && sameEmails ? prev : next;
        });
      }
    });
    return () => unsub();
  }, [googleUser?.uid, googleUser?.emailVerified, isAdminUser]);

  const linkedWorkbookIds = useMemo(() => getAllUniqueSpreadsheetIds(sheetConfig), [sheetConfig]);
  const hasLinkedSheets = linkedWorkbookIds.length > 0;

  const silentRefreshAttemptRef = useRef<number>(0);
  const sheetConfigRef = useRef<SpreadsheetLinkConfig>(sheetConfig);
  sheetConfigRef.current = sheetConfig;
  const onSilentRefreshTokenRef = useRef(onSilentRefreshToken);
  onSilentRefreshTokenRef.current = onSilentRefreshToken;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const performLiveSync = useCallback(
    async (force = false) => {
      if (!googleAccessToken) {
        setOauthLiveModels(null);
        setWorkbookMeta({});
        setSyncStatus('needs_google_auth');
        setSyncError(null);
        return;
      }

      if (!hasLinkedSheets) {
        setOauthLiveModels(null);
        setWorkbookMeta({});
        setSyncStatus('needs_sheet_links');
        setSyncError(null);
        return;
      }

      const now = Date.now();
      const cacheMatchesKey = cachedOAuthSync && cachedOAuthSync.key === sheetConfigKey;

      // Reuse cached data on non-forced syncs (template switches, remounts, visibility flips)
      if (!force && cacheMatchesKey && cachedOAuthSync) {
        setWorkbookMeta(cachedOAuthSync.workbookMeta);
        setOauthLiveModels(cachedOAuthSync.liveModels);
        setSyncLatencyMs(cachedOAuthSync.syncLatencyMs);
        setLastSyncedAt(cachedOAuthSync.lastSyncedAt);
        setSyncStatus('synced');

        if (now - cachedOAuthSync.syncedAtMs < MIN_AUTO_REFETCH_MS) {
          return;
        }
      }

      // Honor quota backoff window for automatic syncs while keeping existing data visible
      if (!force && now < quotaBackoffUntilMs) {
        if (cacheMatchesKey && cachedOAuthSync) {
          setWorkbookMeta(cachedOAuthSync.workbookMeta);
          setOauthLiveModels(cachedOAuthSync.liveModels);
          setSyncLatencyMs(cachedOAuthSync.syncLatencyMs);
          setLastSyncedAt(cachedOAuthSync.lastSyncedAt);
          setSyncStatus('synced');
        }
        return;
      }

      setSyncStatus('syncing');
      if (force) {
        setSyncError(null);
      }

      let syncPromise: Promise<Awaited<ReturnType<typeof syncAllSourcesWithOAuth>>>;
      if (
        inFlightOAuthSync &&
        inFlightOAuthSync.key === sheetConfigKey &&
        inFlightOAuthSync.token === googleAccessToken
      ) {
        syncPromise = inFlightOAuthSync.promise;
      } else {
        syncPromise = syncAllSourcesWithOAuth(sheetConfigRef.current, googleAccessToken);
        inFlightOAuthSync = {
          key: sheetConfigKey,
          token: googleAccessToken,
          promise: syncPromise,
        };
        void syncPromise.finally(() => {
          if (inFlightOAuthSync && inFlightOAuthSync.promise === syncPromise) {
            inFlightOAuthSync = null;
          }
        });
      }

      const res = await syncPromise;
      if (!isMountedRef.current) return;

      const metaValues = Object.values(res.workbookMetaById);
      const nextMeta = {
        p26: metaValues[0],
        p27: metaValues[1],
      };

      const quotaHit = isQuotaError(res.otherError);
      if (quotaHit) {
        quotaBackoffUntilMs = Date.now() + QUOTA_BACKOFF_MS;
      }

      const lastSilentAttemptRef = silentRefreshAttemptRef.current;
      if (res.unauthorizedError) {
        const refreshFn = onSilentRefreshTokenRef.current;
        if (refreshFn && Date.now() - lastSilentAttemptRef > 30000) {
          silentRefreshAttemptRef.current = Date.now();
          const refreshed = await refreshFn();
          if (refreshed) {
            return;
          }
        }
        if (!isMountedRef.current) return;
        setSyncStatus('needs_google_auth');
        setSyncError(res.unauthorizedError);
        return;
      }

      if (res.anySuccess) {
        quotaBackoffUntilMs = 0;
        const timeStr = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        cachedOAuthSync = {
          key: sheetConfigKey,
          token: googleAccessToken,
          syncedAtMs: Date.now(),
          lastSyncedAt: timeStr,
          syncLatencyMs: res.syncLatencyMs,
          liveModels: res.liveModels,
          workbookMeta: nextMeta,
        };
        setWorkbookMeta(nextMeta);
        setOauthLiveModels(res.liveModels);
        saveFailureDataCache(res.liveModels);
        setSyncStatus('synced');
        setSyncLatencyMs(res.syncLatencyMs);
        setLastSyncedAt(timeStr);
        setSyncError(res.accessDeniedError || res.otherError || null);
        return;
      }

      // Preserve previously cached models when a refresh fails (especially on quota errors)
      if (cachedOAuthSync && cachedOAuthSync.key === sheetConfigKey) {
        setWorkbookMeta(cachedOAuthSync.workbookMeta);
        setOauthLiveModels(cachedOAuthSync.liveModels);
        setSyncLatencyMs(cachedOAuthSync.syncLatencyMs);
        setLastSyncedAt(cachedOAuthSync.lastSyncedAt);
        setSyncStatus('synced');
        setSyncError(res.accessDeniedError || res.otherError || null);
        return;
      }

      setWorkbookMeta(nextMeta);
      setOauthLiveModels(res.liveModels);

      if (res.accessDeniedError) {
        setSyncStatus('access_denied');
        setSyncError(res.accessDeniedError);
        return;
      }

      if (res.otherError) {
        setSyncStatus('error');
        setSyncError(res.otherError);
      }
    },
    [googleAccessToken, hasLinkedSheets, sheetConfigKey]
  );

  const handleManualSyncNow = useCallback(() => performLiveSync(true), [performLiveSync]);

  useEffect(() => {
    void performLiveSync(false);
  }, [performLiveSync]);

  // Auto-sync Google Sheets every 60 seconds while tab is active for live factory telemetry
  useEffect(() => {
    if (!googleAccessToken || !hasLinkedSheets) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void performLiveSync(false);
      }
    }, AUTO_SYNC_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void performLiveSync(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [googleAccessToken, hasLinkedSheets, performLiveSync]);

  // Merge real-time Firestore yield_snapshots (live for all allowed users!) with OAuth direct sync
  const liveModels = useMemo<LiveModelYieldData[]>(() => {
    const fsMerged = mergeConfigWithFirestoreSnapshots(sheetConfig, firestoreSnapshots);
    const cachedFailureByModel = loadFailureDataCache();

    if (!oauthLiveModels) {
      return fsMerged.map((fsModel) => {
        const cachedFd = cachedFailureByModel[fsModel.model];
        if (!cachedFd || fsModel.failureData) return fsModel;
        return { ...fsModel, failureData: cachedFd };
      });
    }

    return fsMerged.map((fsModel) => {
      const oauthMatch = oauthLiveModels.find((om) => om.model === fsModel.model);
      const cachedFd = cachedFailureByModel[fsModel.model] ?? null;
      if (!oauthMatch || oauthMatch.status === 'Locked') {
        if (!cachedFd || fsModel.failureData) return fsModel;
        return { ...fsModel, failureData: cachedFd };
      }
      if (fsModel.syncSource !== 'firestore' || fsModel.status === 'Locked') {
        return {
          ...oauthMatch,
          failureData: oauthMatch.failureData ?? cachedFd,
        };
      }

      // Overlay any freshly synced OAuth field values (e.g. newly added fatpYieldCum/cgYieldCum/bgYieldCum)
      // on top of the Firestore snapshot so Admin edits show immediately without waiting for .gs re-paste.
      const mergedSourceResults = fsModel.sourceResults.map((fsSrc) => {
        const oauthSrc =
          oauthMatch.sourceResults.find((os) => os.sourceId === fsSrc.sourceId) ||
          oauthMatch.sourceResults.find((os) => os.sourceType === fsSrc.sourceType);
        if (!oauthSrc || oauthSrc.status !== 'Synced') return fsSrc;

        const mergedValues = { ...fsSrc.values };
        Object.entries(oauthSrc.values || {}).forEach(([k, v]) => {
          if (v !== null && v !== undefined && v !== '') {
            mergedValues[k] = v;
          }
        });

        return {
          ...fsSrc,
          values: mergedValues,
          rawCells: { ...fsSrc.rawCells, ...oauthSrc.rawCells },
        };
      });

      oauthMatch.sourceResults.forEach((oauthSrc) => {
        if (
          oauthSrc.status === 'Synced' &&
          !mergedSourceResults.some(
            (s) => s.sourceId === oauthSrc.sourceId || s.sourceType === oauthSrc.sourceType
          )
        ) {
          mergedSourceResults.push(oauthSrc);
        }
      });

      return {
        ...fsModel,
        dailyYield: oauthMatch.dailyYield ?? fsModel.dailyYield,
        cosmeticYield: oauthMatch.cosmeticYield ?? fsModel.cosmeticYield,
        functionYield: oauthMatch.functionYield ?? fsModel.functionYield,
        yieldCUM: oauthMatch.yieldCUM ?? fsModel.yieldCUM,
        inputQty: oauthMatch.inputQty ?? fsModel.inputQty,
        plusUnits: oauthMatch.plusUnits ?? fsModel.plusUnits,
        minusUnits: oauthMatch.minusUnits ?? fsModel.minusUnits,
        wipUnits: oauthMatch.wipUnits ?? fsModel.wipUnits,
        topIssueText: oauthMatch.topIssueText || fsModel.topIssueText,
        weeklyTrend: oauthMatch.weeklyTrend ?? fsModel.weeklyTrend ?? null,
        weeklyTrendError:
          (oauthMatch.weeklyTrend || fsModel.weeklyTrend)
            ? null
            : oauthMatch.weeklyTrendError ?? fsModel.weeklyTrendError ?? null,
        failureData: oauthMatch.failureData ?? fsModel.failureData ?? cachedFd,
        sourceResults: mergedSourceResults,
        rawCells: { ...fsModel.rawCells, ...oauthMatch.rawCells },
      };
    });
  }, [sheetConfig, firestoreSnapshots, oauthLiveModels]);

  // Publish live, ACL-filtered dashboard context (yields + failure rows + chat summaries) to Copilot AI
  const copilotLiveContext = useMemo<CopilotLiveContext>(
    () =>
      buildCopilotLiveContext({
        liveModels,
        webhookSummaries,
        userEmail: googleUser?.email || null,
        records,
        kpis,
      }),
    [liveModels, webhookSummaries, googleUser?.email, records, kpis]
  );

  useEffect(() => {
    onCopilotContextChange?.(copilotLiveContext);
  }, [copilotLiveContext, onCopilotContextChange]);

  const effectiveLastSyncedAt = useMemo(() => {
    if (lastSyncedAt) return lastSyncedAt;
    const latestFsIso = Object.values(firestoreSnapshots)
      .map((s) => Date.parse(s.updatedAtIso))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => b - a)[0];
    if (latestFsIso) {
      return new Date(latestFsIso).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
    return null;
  }, [lastSyncedAt, firestoreSnapshots]);

  const handleSaveSheetConfig = async (nextConfig: SpreadsheetLinkConfig) => {
    saveSpreadsheetConfig(nextConfig);
    setSheetConfig(nextConfig);
    await saveYieldConfigToFirestore(nextConfig);
  };

  // Compute live data mapped to template sections
  const linesSummary = useMemo(() => {
    const map = new Map<string, {
      lineId: string;
      lineName: string;
      station: string;
      totalTarget: number;
      totalActual: number;
      totalPassed: number;
      totalDefects: number;
      yieldRate: number;
      downtimeMin: number;
      status: string;
      shift: string;
    }>();

    records.forEach((r) => {
      const existing = map.get(r.lineId) || {
        lineId: r.lineId,
        lineName: r.lineName,
        station: r.station,
        totalTarget: 0,
        totalActual: 0,
        totalPassed: 0,
        totalDefects: 0,
        yieldRate: 0,
        downtimeMin: 0,
        status: r.status,
        shift: r.shift,
      };

      existing.totalTarget += r.targetUnits;
      existing.totalActual += r.actualUnits;
      existing.totalPassed += r.passedUnits;
      existing.totalDefects += r.defectUnits;
      existing.downtimeMin += r.downtimeMinutes;
      existing.yieldRate = existing.totalActual > 0
        ? Number(((existing.totalPassed / existing.totalActual) * 100).toFixed(1))
        : 100;
      map.set(r.lineId, existing);
    });

    return Array.from(map.values());
  }, [records]);

  // Filtered lines based on sidebar search
  const filteredLines = useMemo(() => {
    if (!sidebarSearch.trim()) return linesSummary;
    const q = sidebarSearch.toLowerCase();
    return linesSummary.filter(l =>
      l.lineId.toLowerCase().includes(q) ||
      l.lineName.toLowerCase().includes(q) ||
      l.station.toLowerCase().includes(q)
    );
  }, [linesSummary, sidebarSearch]);

  const scoreYield = Math.round(kpis.fleetYieldRate || 75);

  return (
    <div
      className={`min-h-screen bg-[#0e1017] text-slate-200 font-sans selection:bg-rose-500/40 selection:text-white flex flex-col antialiased ${
        isLightVariant ? 'simple-theme' : ''
      } ${isDetailedGrid ? 'detailed-grid-theme' : ''}`}
      style={isLightVariant ? computeSimpleThemeCssVars(simpleThemePrefs) : undefined}
    >
      {/* 1. TOP NAVIGATION BAR */}
      <header className="h-16 bg-[#181a24] border-b border-slate-800 px-4 sm:px-6 flex items-center justify-between z-30 sticky top-0">
        {/* Left: Sidebar Show/Hide Toggle + Brand */}
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={toggleSidebar}
            className="relative p-2 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={isSidebarOpen ? 'Hide Left Panel' : 'Show Left Panel & Summaries'}
          >
            {isSidebarOpen ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
            {!isSidebarOpen && unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-[9px] font-bold text-white flex items-center justify-center animate-pulse">
                {unreadCount}
              </span>
            )}
          </button>

          <div className="flex items-center gap-2">
            <span className="text-lg font-bold tracking-tight text-white flex items-baseline gap-1.5">
              <span>FIH</span>
              <span className="text-xs tracking-wide text-slate-400 font-medium">
                G-Projects
              </span>
            </span>
          </div>

          {/* Center Nav tabs */}
          <nav className="hidden lg:flex items-center gap-8 pl-8 text-xs font-medium text-slate-400">
            <button
              type="button"
              onClick={() => { setActiveNavTab('calendar'); setCurrentPage('calendar'); }}
              className={`hover:text-white transition-colors cursor-pointer pb-5 pt-5 relative ${
                activeNavTab === 'calendar' ? 'text-white font-semibold' : ''
              }`}
            >
              Calendar
              {activeNavTab === 'calendar' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#e11d48] shadow-[0_0_8px_#e11d48] simple-nav-underline" />
              )}
            </button>
            <button
              type="button"
              onClick={() => { setActiveNavTab('statistic'); setCurrentPage('dashboard'); }}
              className={`hover:text-white transition-colors cursor-pointer pb-5 pt-5 relative ${
                activeNavTab === 'statistic' ? 'text-white font-semibold' : ''
              }`}
            >
              Statistic
              {activeNavTab === 'statistic' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#e11d48] shadow-[0_0_8px_#e11d48] simple-nav-underline" />
              )}
            </button>
            <button
              type="button"
              onClick={() => { setActiveNavTab('employee'); setCurrentPage('employee'); }}
              className={`hover:text-white transition-colors cursor-pointer pb-5 pt-5 relative ${
                activeNavTab === 'employee' ? 'text-white font-semibold' : ''
              }`}
            >
              Employee
              {activeNavTab === 'employee' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#e11d48] shadow-[0_0_8px_#e11d48] simple-nav-underline" />
              )}
            </button>
            <button
              type="button"
              onClick={() => { setActiveNavTab('help'); setCurrentPage('docs'); }}
              className={`hover:text-white transition-colors cursor-pointer pb-5 pt-5 relative ${
                activeNavTab === 'help' ? 'text-white font-semibold' : ''
              }`}
            >
              Help
              {activeNavTab === 'help' && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#e11d48] shadow-[0_0_8px_#e11d48] simple-nav-underline" />
              )}
            </button>
            {isAdminUser && (
              <button
                type="button"
                onClick={() => { setActiveNavTab('admin'); setCurrentPage('admin'); }}
                className={`hover:text-white transition-colors cursor-pointer pb-5 pt-5 relative flex items-center gap-1.5 ${
                  activeNavTab === 'admin' ? 'text-amber-300 font-semibold' : ''
                }`}
              >
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                <span>Admin</span>
                {activeNavTab === 'admin' && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
                )}
              </button>
            )}
          </nav>
        </div>

        {/* Right Utility Icons & Profile */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          {/* Google Sheets OAuth Quick Status / Switcher (Admins or active Sheets sessions) */}
          {onGoogleSignIn && (isAdminUser || Boolean(googleAccessToken)) ? (
            <button
              type="button"
              onClick={() => void onGoogleSignIn(Boolean(googleAccessToken))}
              className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer ${
                googleAccessToken
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
              }`}
              title={
                googleAccessToken
                  ? `Connected to Google Sheets as ${googleUser?.email || 'Google Account'} (Click to switch account)`
                  : `Authorize Google Sheets API as ${googleUser?.email || 'Google Account'}`
              }
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span className="max-w-[140px] truncate">
                {googleAccessToken ? googleUser?.email || 'Sheets Connected' : 'Connect Google Sheets'}
              </span>
            </button>
          ) : googleUser ? (
            <div
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              title={`Signed in as ${googleUser.email || 'Google Account'} (Live Firestore view)`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span className="max-w-[140px] truncate">
                {googleUser.email || 'Live View'}
              </span>
            </div>
          ) : null}

          {/* Bell Icon with Badge */}
          <button
            type="button"
            onClick={() => setCurrentPage('tickets')}
            className="relative p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            title="Line Alarms & Trouble Tickets"
          >
            <Bell className="w-4 h-4" />
            <span className="absolute top-1 right-1 w-3.5 h-3.5 rounded-full bg-rose-500 text-[8.5px] font-bold text-white flex items-center justify-center">
              2
            </span>
          </button>

          {/* Font & Color Customizer (Simple Light & Detailed Grid modes) */}
          {isLightVariant && (
            <SimpleThemePopover
              prefs={simpleThemePrefs}
              onChange={handleUpdateSimpleThemePrefs}
            />
          )}

          {/* Template Switcher Dropdown */}
          <div className="relative">
            {(() => {
              const currentTemplateLabel = isDetailedGrid
                ? 'Light Modern'
                : isSimpleLight
                  ? 'Light Classic'
                  : 'Dark Classic';
              const CurrentIcon = isDetailedGrid
                ? TableIcon
                : isSimpleLight
                  ? BarChart3
                  : CheckCircle2;
              return (
                <button
                  type="button"
                  onClick={() => setShowTemplateMenu(!showTemplateMenu)}
                  className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#12141c] hover:bg-slate-800 border border-slate-700/80 rounded-lg text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                  title="Switch dashboard template"
                >
                  <CurrentIcon
                    className={`w-3.5 h-3.5 shrink-0 ${isLightVariant ? '' : 'text-rose-400'}`}
                    style={isLightVariant ? { color: simpleThemePrefs.accentColor } : undefined}
                  />
                  <span>{currentTemplateLabel}</span>
                  <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
                </button>
              );
            })()}

            {showTemplateMenu && (
              <div className="absolute right-0 mt-2 w-48 bg-[#181a24] border border-slate-700 rounded-xl shadow-2xl py-1 z-50 text-xs">
                <button
                  type="button"
                  onClick={() => { onChangeTemplate('celestial_dark'); setShowTemplateMenu(false); }}
                  className={`w-full text-left px-3 py-2 flex items-center gap-2 cursor-pointer ${
                    !isLightVariant
                      ? 'text-white bg-rose-500/15 font-medium'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${!isLightVariant ? 'text-rose-400' : 'text-slate-500'}`} />
                  <span>Dark Classic</span>
                </button>
                <button
                  type="button"
                  onClick={() => { onChangeTemplate('simple_charts'); setShowTemplateMenu(false); }}
                  className={`w-full text-left px-3 py-2 flex items-center gap-2 cursor-pointer ${
                    isSimpleLight
                      ? 'font-medium simple-accent-chip'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <BarChart3
                    className={`w-3.5 h-3.5 shrink-0 ${isSimpleLight ? '' : 'text-slate-500'}`}
                    style={isSimpleLight ? { color: simpleThemePrefs.accentColor } : undefined}
                  />
                  <span>Light Classic</span>
                </button>
                <button
                  type="button"
                  onClick={() => { onChangeTemplate('full_table'); setShowTemplateMenu(false); }}
                  className={`w-full text-left px-3 py-2 flex items-center gap-2 cursor-pointer ${
                    isDetailedGrid
                      ? 'font-medium simple-accent-chip'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <TableIcon
                    className={`w-3.5 h-3.5 shrink-0 ${isDetailedGrid ? '' : 'text-slate-500'}`}
                    style={isDetailedGrid ? { color: simpleThemePrefs.accentColor } : undefined}
                  />
                  <span>Light Modern</span>
                </button>
                <button
                  type="button"
                  onClick={() => { onChangeTemplate('shop_floor'); setShowTemplateMenu(false); }}
                  className="w-full text-left px-3 py-2 text-slate-300 hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                  <span>Shop-Floor TV</span>
                </button>
              </div>
            )}
          </div>

          {/* Share Button */}
          <button
            type="button"
            onClick={onOpenShare}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 rounded-lg text-rose-300 transition-colors cursor-pointer"
            title="Share Dashboard"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Share</span>
          </button>

          {/* User Profile Pill (Strictly from Signed-In Google Account) */}
          <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
            {googleUser?.photoURL ? (
              <img
                src={googleUser.photoURL}
                alt={displayUserName}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full border border-slate-700 object-cover"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 border border-slate-700 flex items-center justify-center text-xs font-semibold text-white uppercase">
                {userInitials}
              </div>
            )}
            <div className="hidden xl:flex flex-col text-left">
              <span className="text-xs font-medium text-white leading-tight max-w-[180px] truncate">
                {displayUserName}
              </span>
              <span className="text-[10px] text-slate-400 max-w-[180px] truncate">
                {displayUserEmail}
              </span>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="p-1 text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* 2. BODY LAYOUT: COLLAPSIBLE LEFT SIDEBAR + MAIN CONTENT */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Mobile backdrop when sidebar is open */}
        {isSidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-20 md:hidden"
            onClick={toggleSidebar}
          />
        )}

        {/* COLLAPSIBLE LEFT SIDEBAR (Navigation + Live Apps Script Summaries) */}
        {isSidebarOpen && (
          <aside className="fixed md:static inset-y-16 left-0 z-20 w-80 bg-[#181a24] border-r border-slate-800 flex flex-col shrink-0 overflow-y-auto shadow-2xl md:shadow-none">
            {/* Search Box */}
            <div className="p-3 border-b border-slate-800 flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={sidebarSearch}
                  onChange={(e) => setSidebarSearch(e.target.value)}
                  placeholder="Type to search..."
                  className="w-full bg-[#12141c] border border-slate-800 rounded-md px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-blue-500 pr-7"
                />
                <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-2 pointer-events-none" />
              </div>
              <button
                type="button"
                onClick={toggleSidebar}
                className="md:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                title="Close Sidebar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Menu + Live Summary Feed */}
            <div className="p-3 space-y-4 text-xs text-slate-400">
              {/* Collapsible Compact Dash Menu */}
              <div>
                <button
                  type="button"
                  onClick={() => setIsDashMenuExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-1 mb-1.5 text-[10px] uppercase font-bold tracking-wider text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  <span>Dash menu</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      isDashMenuExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isDashMenuExpanded && (
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setCurrentPage('dashboard')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'dashboard'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <LayoutDashboard className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span className="truncate text-[11px]">Dashboard</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('widgets')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'widgets'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <span className="truncate text-[11px]">Widgets</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('smt_lines')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'smt_lines'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Box className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate text-[11px]">SMT Lines</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('charts')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'charts'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span className="truncate text-[11px]">Charts & OEE</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('tables')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'tables'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate text-[11px]">Sheet Grid</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('calendar')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'calendar'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span className="truncate text-[11px]">Calendar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('kanban')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'kanban'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <FolderKanban className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                      <span className="truncate text-[11px]">Kanban</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCurrentPage('tickets')}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'tickets'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <CheckSquare className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span className="truncate text-[11px]">Tickets</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenChat()}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium hover:bg-slate-800/50 text-slate-300 hover:text-white transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                      <span className="truncate text-[11px]">AI Copilot</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => { setActiveNavTab('help'); setCurrentPage('docs'); }}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                        currentPage === 'docs'
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'hover:bg-slate-800/50 text-slate-300 hover:text-white'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate text-[11px]">Docs</span>
                    </button>

                    {isAdminUser && (
                      <button
                        type="button"
                        onClick={() => { setActiveNavTab('admin'); setCurrentPage('admin'); }}
                        className={`col-span-2 flex items-center justify-between px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                          currentPage === 'admin'
                            ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                            : 'hover:bg-slate-800/50 text-amber-300/90 hover:text-amber-200 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Sliders className="w-3.5 h-3.5 text-amber-400" />
                          <span className="text-[11px]">Admin · Sheets & Webhook</span>
                        </div>
                        <span className="px-1.5 py-0.5 text-[8px] font-bold rounded bg-amber-500/20 text-amber-300 uppercase">
                          Admin
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* LIVE APPS SCRIPT SUMMARY FRAME (Line Down + MIL + FA Result) */}
              <LiveSummarySidebarPanel
                summaries={webhookSummaries}
                latestLineDown={latestLineDown}
                latestMil={latestMil}
                latestFaResult={latestFaResult}
                wsStatus={wsStatus}
                summaryError={summaryError}
                lastArrivedId={lastArrivedId}
                isAdminUser={isAdminUser}
                onOpenAdminWebhook={() => {
                  setActiveNavTab('admin');
                  setCurrentPage('admin');
                }}
                onAskCopilot={onOpenChat}
              />

              {/* Category Section at bottom */}
              <div className="pt-2 border-t border-slate-800/80">
                <p className="text-[10px] uppercase font-bold tracking-wider text-slate-500 px-1 mb-2">
                  Category
                </p>
                <div className="space-y-1.5 px-1 text-[11px]">
                  <div className="flex items-center gap-2 text-slate-400">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    <span>#SMT_SurfaceMount</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    <span>#DIP_Assembly</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-400">
                    <span className="w-2 h-2 rounded-full bg-blue-500" />
                    <span>#Quality_Audit</span>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* MAIN DASHBOARD CONTENT */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 space-y-6">
          {/* Child Pages Router */}
          {currentPage === 'widgets' && (
            <CelestialWidgetsPage
              records={records}
              kpis={kpis}
              onAskCopilot={(q) => onOpenChat(q)}
            />
          )}

          {currentPage === 'smt_lines' && (
            <CelestialLinesPage
              records={records}
              kpis={kpis}
              onAskCopilot={(q) => onOpenChat(q)}
            />
          )}

          {currentPage === 'charts' && (
            <CelestialChartsPage
              records={records}
              kpis={kpis}
              onAskCopilot={(q) => onOpenChat(q)}
              onExportCsv={onExportCsv}
            />
          )}

          {currentPage === 'tables' && (
            <CelestialTablesPage
              records={records}
              onUpdateRecords={onUpdateRecords || (() => {})}
              onExportExcel={onExportExcel}
              onExportCsv={onExportCsv}
              onOpenFileUpload={onOpenUpload}
            />
          )}

          {currentPage === 'calendar' && <CelestialCalendarPage />}

          {currentPage === 'kanban' && <CelestialKanbanPage />}

          {currentPage === 'gallery' && (
            <CelestialGalleryPage onAskCopilot={(q) => onOpenChat(q)} />
          )}

          {currentPage === 'tickets' && <CelestialTicketsPage />}

          {currentPage === 'employee' && <CelestialEmployeePage />}

          {currentPage === 'docs' && <CelestialDocumentationPage />}

          {currentPage === 'admin' && isAdminUser && (
            <CelestialAdminPage
              googleUser={googleUser}
              googleAccessToken={googleAccessToken}
              onGoogleSignIn={onGoogleSignIn}
              sheetConfig={sheetConfig}
              onSaveConfig={handleSaveSheetConfig}
              onSyncNow={handleManualSyncNow}
              syncing={syncStatus === 'syncing'}
              syncError={syncError}
              lastSyncedAt={effectiveLastSyncedAt}
              syncLatencyMs={syncLatencyMs}
              liveModels={liveModels}
              firestoreSnapshots={firestoreSnapshots}
              firestoreYieldStatus={firestoreYieldStatus}
              workbookMeta={workbookMeta}
              wsStatus={wsStatus}
              summaryError={summaryError}
              webhookSummaryCount={webhookSummaries.length}
              webhookSummaries={webhookSummaries}
              onTriggerTestWebhook={triggerTestWebhook}
              onClearWebhooks={clearSummaries}
            />
          )}

          {/* Primary Main Dashboard View */}
          {currentPage === 'dashboard' && (
            <CelestialSmartFactoryDashboard
              records={records}
              kpis={kpis}
              onOpenChat={onOpenChat}
              selectedDateRange={selectedDateRange}
              googleUser={googleUser}
              googleAccessToken={googleAccessToken}
              onGoogleSignIn={onGoogleSignIn}
              liveModels={liveModels}
              syncStatus={syncStatus}
              syncError={syncError}
              workbookMeta={workbookMeta}
              lastSyncedAt={effectiveLastSyncedAt}
              syncLatencyMs={syncLatencyMs}
              hasLinkedSheets={hasLinkedSheets}
              onSyncNow={handleManualSyncNow}
              isAdminUser={isAdminUser}
              onOpenAdminTab={() => {
                setActiveNavTab('admin');
                setCurrentPage('admin');
              }}
              themeVariant={themeVariant}
              accentColor={simpleThemePrefs.accentColor}
            />
          )}

          {/* ========================================================================= */}
          {/* FOOTER                                                                    */}
          {/* ========================================================================= */}
          <footer className="pt-6 pb-2 text-[11px] text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2 border-t border-slate-800/80">
            <p>
              Copyright © 2026 <strong className="text-slate-300">FIH Foxconn Smart Operations</strong>. All rights reserved.
            </p>
            <p className="flex items-center gap-1">
              <span>Hand-crafted for Smart Factory</span>
            </p>
          </footer>
        </main>
      </div>

      {/* Live Incoming Webhook Push Notification Banner */}
      {lastArrivedId && latestSummary && latestSummary.id === lastArrivedId && (
        <div className="fixed bottom-6 left-6 z-40 max-w-sm bg-[#181a24] border border-cyan-500/50 shadow-2xl rounded-xl p-3 flex items-start gap-3 animate-bounce">
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
            latestSummary.type === 'line_down'
              ? 'bg-rose-500/20 text-rose-400'
              : latestSummary.type === 'fa_result'
                ? 'bg-cyan-500/15 text-cyan-400'
                : 'bg-indigo-500/20 text-indigo-400'
          }`}>
            {latestSummary.type === 'line_down' ? (
              <AlertTriangle className="w-4 h-4" />
            ) : (
              <ClipboardList className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase text-cyan-300 tracking-wider">
                Live Webhook Received
              </span>
              {!isSidebarOpen && (
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="text-[10px] font-semibold text-amber-300 hover:text-amber-200 underline cursor-pointer"
                >
                  Open Panel
                </button>
              )}
            </div>
            <p className="text-xs font-bold text-white truncate">{latestSummary.title}</p>
            {latestSummary.bodyLines[0] && (
              <p className="text-[11px] text-slate-300 truncate">{latestSummary.bodyLines[0]}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
