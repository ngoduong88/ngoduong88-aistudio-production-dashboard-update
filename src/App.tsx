import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { ProductionHeader } from './components/ProductionHeader';
import { SimpleChartsDashboard } from './components/SimpleChartsDashboard';
import { ShopFloorDisplay } from './components/ShopFloorDisplay';
import { ProductionKPIStrip } from './components/ProductionKPIStrip';
import { LineStatusGrid } from './components/LineStatusGrid';
import { ProductionCharts } from './components/ProductionCharts';
import { SpreadsheetTableView } from './components/SpreadsheetTableView';
import { ProductionChatbot } from './components/ProductionChatbot';
import { UploadSpreadsheetModal } from './components/UploadSpreadsheetModal';
import { ShareWebsiteModal } from './components/ShareWebsiteModal';
import { CompanyAccessGate } from './components/CompanyAccessGate';
import {
  CelestialProductionDashboard,
  clearOAuthSyncCache,
} from './components/CelestialProductionDashboard';
import { INITIAL_PRODUCTION_RECORDS } from './data/sampleProductionData';
import { ProductionRecord, ProductionKPIs, DashboardTemplate } from './types';
import { exportRecordsToExcel, exportRecordsToCsv } from './utils/spreadsheetHelper';
import { MessageSquare, Upload, FileSpreadsheet } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  initAuth,
  googleSignIn,
  logoutGoogle,
  clearCachedAccessToken,
} from './services/googleAuth';
import { clearSpreadsheetMetadataCache } from './services/googleSheetsService';
import type { CopilotLiveContext } from './utils/copilotContext';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [rememberedEmail, setRememberedEmail] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const manualSignInCompletedRef = React.useRef(false);

  useEffect(() => {
    let active = true;
    if (typeof window !== 'undefined') {
      localStorage.removeItem('fih_auth_session');
    }
    const unsubscribe = initAuth(
      (user, token) => {
        if (!active) return;
        setGoogleUser(user);
        setGoogleAccessToken(token);
        setRememberedEmail(user.email || null);
        setSessionExpired(false);
        setAuthReady(true);
      },
      () => {
        if (!active) return;
        setGoogleUser(null);
        setGoogleAccessToken(null);
        setRememberedEmail(null);
        setSessionExpired(false);
        setAuthReady(true);
      },
      (user) => {
        // Persisted Firebase user detected without an in-memory Sheets access token:
        // keep them logged into the dashboard immediately (Firestore stays live)
        // without flagging an expired session for viewers who only need Firestore data.
        manualSignInCompletedRef.current = false;
        setGoogleUser(user);
        setGoogleAccessToken(null);
        setRememberedEmail(user.email || null);
        setSessionExpired(false);
        setAuthReady(true);
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const authenticatedUser = googleUser?.email || null;
  const isAdminUser = (authenticatedUser || '').toLowerCase() === 'duongnv2@fih-foxconn.com';

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('theme_preference');
      if (saved) return saved === 'dark';
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });

  const [records, setRecords] = useState<ProductionRecord[]>(() => {
    const saved = localStorage.getItem('fih_production_records');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return INITIAL_PRODUCTION_RECORDS;
      }
    }
    return INITIAL_PRODUCTION_RECORDS;
  });

  const VALID_TEMPLATES: DashboardTemplate[] = [
    'celestial_dark',
    'simple_charts',
    'shop_floor',
    'full_table',
  ];

  // Restore user's previously selected template (fallback to Celestial Dark on first visit)
  const [currentTemplate, setCurrentTemplate] = useState<DashboardTemplate>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('fih_selected_template') as DashboardTemplate | null;
      if (saved && VALID_TEMPLATES.includes(saved)) {
        return saved;
      }
    }
    return 'celestial_dark';
  });
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [pendingChatPrompt, setPendingChatPrompt] = useState<string | null>(null);
  const [copilotLiveContext, setCopilotLiveContext] = useState<CopilotLiveContext | null>(null);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [selectedLineFilter, setSelectedLineFilter] = useState('all');
  const [activeShiftFilter, setActiveShiftFilter] = useState('all');
  const [showTableDrawer, setShowTableDrawer] = useState(false);

  const handleOpenChat = useCallback((initialPrompt?: string) => {
    if (typeof initialPrompt === 'string' && initialPrompt.trim()) {
      setPendingChatPrompt(initialPrompt.trim());
    }
    setIsChatOpen(true);
  }, []);

  useEffect(() => {
    localStorage.setItem('fih_selected_template', currentTemplate);
  }, [currentTemplate]);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme_preference', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme_preference', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('fih_production_records', JSON.stringify(records));
  }, [records]);

  const toggleTheme = () => {
    setDarkMode((prev) => !prev);
  };

  // Compute executive KPIs
  const kpis: ProductionKPIs = useMemo(() => {
    let totalTarget = 0;
    let totalActual = 0;
    let totalPassed = 0;
    let totalDefects = 0;
    let totalDowntimeMinutes = 0;
    let oeeSum = 0;

    records.forEach((r) => {
      totalTarget += r.targetUnits;
      totalActual += r.actualUnits;
      totalPassed += r.passedUnits;
      totalDefects += r.defectUnits;
      totalDowntimeMinutes += r.downtimeMinutes;
      oeeSum += r.oee;
    });

    const fleetYieldRate = totalActual > 0 ? Number(((totalPassed / totalActual) * 100).toFixed(2)) : 100;
    const averageOEE = records.length > 0 ? Number((oeeSum / records.length).toFixed(1)) : 85;
    const activeLinesCount = new Set(records.map((r) => r.lineId)).size;

    return {
      totalTarget,
      totalActual,
      totalPassed,
      totalDefects,
      fleetYieldRate,
      averageOEE,
      totalDowntimeMinutes,
      activeLinesCount,
    };
  }, [records]);

  const handleResetDefaults = () => {
    setRecords(INITIAL_PRODUCTION_RECORDS);
  };

  const activeEmailRef = React.useRef<string | null>(null);
  activeEmailRef.current = googleUser?.email || rememberedEmail || null;

  const handleGoogleSignIn = useCallback(async (forceAccountSelect = false) => {
    const result = await googleSignIn(forceAccountSelect, null, true);
    if (result && result.accessToken) {
      manualSignInCompletedRef.current = true;
      setGoogleUser(result.user);
      setGoogleAccessToken(result.accessToken);
      setRememberedEmail(result.user.email || null);
      setSessionExpired(false);
      return { user: result.user, accessToken: result.accessToken };
    }
    return null;
  }, []);

  const handleSilentTokenRefresh = useCallback(async (): Promise<string | null> => {
    // GIS OAuth token clients always open a popup and fail when called outside a user gesture;
    // clear the expired token so the UI shows an inline click-to-reauthorize action instead.
    clearCachedAccessToken();
    setGoogleAccessToken(null);
    setSessionExpired(true);
    return null;
  }, []);

  const handleSignOut = async () => {
    localStorage.removeItem('fih_auth_session');
    clearSpreadsheetMetadataCache();
    clearOAuthSyncCache();
    try {
      await logoutGoogle();
    } catch {
      // ignore if not signed into firebase
    }
    setGoogleUser(null);
    setGoogleAccessToken(null);
    setRememberedEmail(null);
    setSessionExpired(false);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0e1017] flex items-center justify-center text-xs text-slate-400">
        Verifying Google authorization...
      </div>
    );
  }

  // Require Google sign-in + Sheets authorization only for first-time or signed-out visitors;
  // returning logged-in users stay inside the dashboard while Firestore stays live and Sheets OAuth renews silently.
  if (!googleUser) {
    return (
      <CompanyAccessGate
        rememberedEmail={rememberedEmail}
        sessionExpired={sessionExpired}
        onGoogleAuthenticate={(user, accessToken) => {
          manualSignInCompletedRef.current = true;
          setGoogleUser(user);
          setGoogleAccessToken(accessToken);
          setRememberedEmail(user.email || null);
          setSessionExpired(false);
        }}
      />
    );
  }

  // 1. Templates: Celestial Dark (unchanged), Simple Light, & Detailed Grid (unified font & sizing)
  if (
    currentTemplate === 'celestial_dark' ||
    currentTemplate === 'simple_charts' ||
    currentTemplate === 'full_table'
  ) {
    const isLight = currentTemplate === 'simple_charts' || currentTemplate === 'full_table';
    const themeVariant =
      currentTemplate === 'full_table'
        ? 'detailed_grid'
        : currentTemplate === 'simple_charts'
          ? 'simple_light'
          : 'celestial_dark';
    return (
      <div className={`min-h-screen ${isLight ? 'bg-[#f8fafc] text-slate-900' : 'bg-[#13151b] text-slate-200'}`}>
        <CelestialProductionDashboard
          key="live-dashboard"
          records={records}
          kpis={kpis}
          onOpenChat={handleOpenChat}
          onCopilotContextChange={setCopilotLiveContext}
          onOpenUpload={() => setIsUploadModalOpen(true)}
          onOpenShare={() => setIsShareModalOpen(true)}
          onExportExcel={() => exportRecordsToExcel(records)}
          onExportCsv={() => exportRecordsToCsv(records)}
          authenticatedUser={authenticatedUser}
          onSignOut={handleSignOut}
          onChangeTemplate={setCurrentTemplate}
          onUpdateRecords={setRecords}
          googleUser={googleUser}
          googleAccessToken={googleAccessToken}
          onGoogleSignIn={handleGoogleSignIn}
          onSilentRefreshToken={handleSilentTokenRefresh}
          themeVariant={themeVariant}
        />

        {/* Floating or Docked AI Copilot Chatbot */}
        <ProductionChatbot
          records={records}
          kpis={kpis}
          activeLineFilter={selectedLineFilter}
          activeShiftFilter={activeShiftFilter}
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          googleAccessToken={googleAccessToken}
          liveContext={copilotLiveContext}
          initialPrompt={pendingChatPrompt}
          onConsumeInitialPrompt={() => setPendingChatPrompt(null)}
          isLightTheme={isLight}
          isAdminUser={isAdminUser}
          userEmail={authenticatedUser}
        />

        {/* Upload Spreadsheet Modal */}
        <UploadSpreadsheetModal
          isOpen={isUploadModalOpen}
          onClose={() => setIsUploadModalOpen(false)}
          onImportSuccess={(newRecords) => setRecords(newRecords)}
          googleAccessToken={googleAccessToken}
        />

        {/* Share Website Modal */}
        <ShareWebsiteModal
          isOpen={isShareModalOpen}
          onClose={() => setIsShareModalOpen(false)}
        />

        {/* Floating Trigger button when Copilot is closed */}
        {!isChatOpen && (
          <button
            type="button"
            onClick={() => setIsChatOpen(true)}
            className="fixed bottom-6 right-6 z-40 px-4 py-3 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 text-white rounded-full font-bold text-xs shadow-[0_10px_25px_-5px_rgba(59,130,246,0.6)] flex items-center gap-2.5 transition-all cursor-pointer hover:scale-105 border-2 border-white/30 ring-4 ring-blue-500/25"
          >
            <MessageSquare className="w-4 h-4 text-white" />
            <span>Ask me</span>
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse ring-2 ring-emerald-300/40" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors selection:bg-blue-600 selection:text-white">
      {/* Top Bar Header with Template Selector */}
      <ProductionHeader
        darkMode={darkMode}
        onToggleTheme={toggleTheme}
        onOpenUploadModal={() => setIsUploadModalOpen(true)}
        onOpenShareModal={() => setIsShareModalOpen(true)}
        onToggleChatbot={() => setIsChatOpen(!isChatOpen)}
        isChatOpen={isChatOpen}
        currentTemplate={currentTemplate}
        onChangeTemplate={setCurrentTemplate}
        onExportExcel={() => exportRecordsToExcel(records)}
        onExportCsv={() => exportRecordsToCsv(records)}
        authenticatedUser={authenticatedUser}
        onSignOut={handleSignOut}
      />

      <main className="max-w-7xl mx-auto px-6 py-6 md:py-8 space-y-8">
        {/* Subheader Title & Fast Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
              <span>FIH Manufacturing Operations</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{currentTemplate.replace('_', ' ')} Template</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight mt-0.5">
              {currentTemplate === 'shop_floor' && 'Shop-Floor Plant Display & Live Status'}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsUploadModalOpen(true)}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Import Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => setIsChatOpen(true)}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Ask me</span>
            </button>
          </div>
        </div>

        {/* 2. Template: Shop Floor Big Screen TV */}
        {currentTemplate === 'shop_floor' && (
          <ShopFloorDisplay records={records} kpis={kpis} />
        )}
      </main>

      {/* Floating or Docked AI Copilot Chatbot */}
      <ProductionChatbot
        records={records}
        kpis={kpis}
        activeLineFilter={selectedLineFilter}
        activeShiftFilter={activeShiftFilter}
        isOpen={isChatOpen}
        onClose={() => setIsChatOpen(false)}
        googleAccessToken={googleAccessToken}
        liveContext={copilotLiveContext}
        initialPrompt={pendingChatPrompt}
        onConsumeInitialPrompt={() => setPendingChatPrompt(null)}
        isLightTheme={!darkMode}
        isAdminUser={isAdminUser}
        userEmail={authenticatedUser}
      />

      {/* Upload Spreadsheet Modal */}
      <UploadSpreadsheetModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onImportSuccess={(newRecords) => setRecords(newRecords)}
        googleAccessToken={googleAccessToken}
      />

      {/* Share Website Modal (Root level, overflow-safe) */}
      <ShareWebsiteModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
      />

      {/* Floating Trigger button when Copilot is closed */}
      {!isChatOpen && (
        <button
          type="button"
          onClick={() => setIsChatOpen(true)}
          className="fixed bottom-6 right-6 z-40 px-4 py-3 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 hover:from-blue-600 hover:to-purple-700 text-white rounded-full font-bold text-xs shadow-[0_10px_25px_-5px_rgba(59,130,246,0.6)] flex items-center gap-2.5 transition-all cursor-pointer hover:scale-105 border-2 border-white/30 ring-4 ring-blue-500/25"
        >
          <MessageSquare className="w-4 h-4 text-white" />
          <span>Ask me</span>
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse ring-2 ring-emerald-300/40" />
        </button>
      )}

      {/* Quiet Footer */}
      <footer className="mt-16 py-8 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-500 text-xs">
        <div className="max-w-7xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="font-medium text-slate-700 dark:text-slate-300">
            FIH Production Line Intelligence
          </p>
          <p className="font-mono text-[11px] text-slate-400">
            Realtime Manufacturing Analytics · Bilingual EN/VI Copilot
          </p>
        </div>
      </footer>
    </div>
  );
}
