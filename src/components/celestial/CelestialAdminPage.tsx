import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  CheckCircle2,
  Copy,
  Check,
  RotateCcw,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Lock,
  Table2,
  Webhook,
  Play,
  Trash2,
  Radio,
  Plus,
  LayoutGrid,
  Code2,
  Download,
  FileSpreadsheet,
  Users,
  ArrowRight,
  X,
} from 'lucide-react';
import {
  CHART_SERIES_FIELD_TEMPLATES,
  CellFieldMapping,
  CellFieldType,
  DEFAULT_MODEL_MAPPINGS,
  LiveModelYieldData,
  MODEL_PHASES,
  ModelDataSourceConfig,
  ModelPhase,
  ModelSheetMapping,
  ModelSourceType,
  SOURCE_TYPE_META,
  SpreadsheetLinkConfig,
  SpreadsheetMetadata,
  cloneRichestModelTemplate,
  createSourceTemplate,
  extractSpreadsheetId,
  fetchSpreadsheetMetadata,
  findRichestModel,
  getAllUniqueSpreadsheetIds,
  isChartSeriesField,
  resolveEffectiveSourceUrl,
  syncLegacyMirrorFields,
} from '../../services/googleSheetsService';
import { generateYieldAppsScript } from '../../services/appsScriptGenerator';
import {
  FirestoreModelSnapshotRecord,
  addEmailToSnapshotAcl,
  deleteYieldSnapshotFromFirestore,
  pushTestYieldSnapshotToFirestore,
} from '../../services/firestoreYieldService';
import {
  WebhookSummaryEntry,
  WebhookSummaryType,
  WsConnectionStatus,
} from '../../services/webhookSummaryService';
import firebaseConfig from '../../../firebase-applet-config.json';
import { GoogleSignInButton } from '../GoogleSignInButton';

interface CelestialAdminPageProps {
  googleUser: FirebaseUser | null;
  googleAccessToken: string | null;
  onGoogleSignIn?: (
    forceAccountSelect?: boolean
  ) => Promise<{ user: FirebaseUser; accessToken: string } | null>;
  sheetConfig: SpreadsheetLinkConfig;
  onSaveConfig: (nextConfig: SpreadsheetLinkConfig) => Promise<void> | void;
  onSyncNow: () => Promise<void>;
  syncing: boolean;
  syncError: string | null;
  lastSyncedAt: string | null;
  syncLatencyMs?: number | null;
  liveModels?: LiveModelYieldData[];
  firestoreSnapshots?: Record<string, FirestoreModelSnapshotRecord>;
  firestoreYieldStatus?: 'idle' | 'connecting' | 'live';
  workbookMeta?: {
    p26?: SpreadsheetMetadata;
    p27?: SpreadsheetMetadata;
  };
  wsStatus?: WsConnectionStatus;
  summaryError?: string | null;
  webhookSummaryCount?: number;
  webhookSummaries?: WebhookSummaryEntry[];
  onTriggerTestWebhook?: (kind: WebhookSummaryType) => Promise<any>;
  onClearWebhooks?: () => Promise<void>;
}

type AdminSubTab = 'mapping' | 'overview' | 'apps_script' | 'chat_webhook';

const SECTION_ORDER: ModelSourceType[] = ['fatp_yield', 'fatp_wip', 'smt', 'packing', 'custom'];

const SECTION_HEADINGS: Record<ModelSourceType, string> = {
  fatp_yield: 'FATP YIELD',
  fatp_wip: 'FATP WIP',
  smt: 'SMT',
  packing: 'PACKING',
  custom: 'CUSTOM',
};

const PHASE_BADGE_STYLES: Record<ModelPhase, string> = {
  MP: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  PVT: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  DVT: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  EVT: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  Proto: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
};

const COLOR_SWATCHES = [
  '#3b82f6',
  '#f59e0b',
  '#a855f7',
  '#10b981',
  '#ec4899',
  '#06b6d4',
  '#f43f5e',
  '#84cc16',
];

interface MatrixFieldRow {
  key: string;
  label: string;
  valueType: CellFieldType;
}

interface MatrixKeyInputProps {
  value: string;
  existingKeys: string[];
  onManualEdit?: () => void;
  onCommit: (nextKey: string) => void;
  onConflict?: (msg: string | null) => void;
}

const toCamelCaseKey = (label: string): string => {
  const words = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  return words
    .map((w, idx) =>
      idx === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    )
    .join('')
    .replace(/^[^a-zA-Z_]+/, '');
};

const MatrixKeyInput: React.FC<MatrixKeyInputProps> = ({
  value,
  existingKeys,
  onManualEdit,
  onCommit,
  onConflict,
}) => {
  const [localVal, setLocalVal] = useState(value);

  useEffect(() => {
    setLocalVal(value);
  }, [value]);

  const commitValue = () => {
    const cleaned = localVal.trim().replace(/[^a-zA-Z0-9_]/g, '');
    if (!cleaned) {
      setLocalVal(value);
      onConflict?.('Field Key cannot be empty.');
      return;
    }
    if (cleaned === value) {
      setLocalVal(value);
      onConflict?.(null);
      return;
    }
    const collides = existingKeys.some((k) => k !== value && k.toLowerCase() === cleaned.toLowerCase());
    if (collides) {
      setLocalVal(value);
      onConflict?.(`Field Key "${cleaned}" already exists in this section.`);
      return;
    }
    onConflict?.(null);
    onCommit(cleaned);
  };

  return (
    <input
      type="text"
      value={localVal}
      onChange={(e) => {
        onManualEdit?.();
        setLocalVal(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''));
      }}
      onBlur={commitValue}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setLocalVal(value);
          onConflict?.(null);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      placeholder="fieldKey"
      title="Edit Field Key (press Enter or click away to apply across all models)"
      className="w-full px-2 py-1 bg-[#12141c] border border-slate-700/90 rounded text-amber-300 font-mono text-[11px] focus:outline-none focus:border-blue-500"
    />
  );
};

export const CelestialAdminPage: React.FC<CelestialAdminPageProps> = ({
  googleUser,
  googleAccessToken,
  onGoogleSignIn,
  sheetConfig,
  onSaveConfig,
  onSyncNow,
  syncing,
  syncError,
  lastSyncedAt,
  syncLatencyMs = null,
  liveModels = [],
  firestoreSnapshots = {},
  firestoreYieldStatus = 'idle',
  wsStatus = 'connecting',
  summaryError = null,
  webhookSummaryCount = 0,
  webhookSummaries = [],
  onTriggerTestWebhook,
  onClearWebhooks,
}) => {
  const [subTab, setSubTab] = useState<AdminSubTab>('mapping');
  const [draftConfig, setDraftConfig] = useState<SpreadsheetLinkConfig>(sheetConfig);
  const [phaseFilter, setPhaseFilter] = useState<'ALL' | ModelPhase>('ALL');

  // Add model & Access Control inline drawer state
  const [showAddModel, setShowAddModel] = useState(false);
  const [showAccessControl, setShowAccessControl] = useState(false);
  const [newModelCode, setNewModelCode] = useState('');
  const [newModelProject, setNewModelProject] = useState('P26');
  const [newModelPhase, setNewModelPhase] = useState<ModelPhase>('EVT');
  const [newModelTarget, setNewModelTarget] = useState('98.0');
  const [newModelColor, setNewModelColor] = useState('#3b82f6');
  const [addModelError, setAddModelError] = useState<string | null>(null);

  // Confirm delete states (avoids window.confirm)
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<string | null>(null);
  const [confirmRemoveSection, setConfirmRemoveSection] = useState<ModelSourceType | null>(null);
  const [confirmRemoveRow, setConfirmRemoveRow] = useState<{
    sectionType: ModelSourceType;
    key: string;
    label: string;
  } | null>(null);

  useEffect(() => {
    if (!confirmRemoveRow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirmRemoveRow(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmRemoveRow]);

  // Per-section inline warning (e.g. duplicate Field Key)
  const [sectionWarnings, setSectionWarnings] = useState<Partial<Record<ModelSourceType, string>>>({});

  // Track newly added matrix rows whose Field Key should auto-update while typing Metric Label
  const [autoKeyComposites, setAutoKeyComposites] = useState<Set<string>>(() => new Set());
  const stableRowTokensRef = useRef<Map<string, string>>(new Map());

  // Extra allowed emails textarea draft
  const [extraEmailInput, setExtraEmailInput] = useState('');

  // Metadata tabs cache fetched inside Admin
  const [tabsBySpreadsheetId, setTabsBySpreadsheetId] = useState<
    Record<string, SpreadsheetMetadata>
  >({});
  const [loadingTabsKey, setLoadingTabsKey] = useState<string | null>(null);
  const [tabFetchNotice, setTabFetchNotice] = useState<string | null>(null);

  // Save / test / copy states
  const [savingConfig, setSavingConfig] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedYieldScript, setCopiedYieldScript] = useState(false);
  const [pushingTestModel, setPushingTestModel] = useState<string | null>(null);
  const [yieldScriptNotice, setYieldScriptNotice] = useState<string | null>(null);

  // Legacy Chat Webhook section state
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);
  const [copiedChatScript, setCopiedChatScript] = useState(false);
  const [testingKind, setTestingKind] = useState<WebhookSummaryType | null>(null);
  const [webhookNotice, setWebhookNotice] = useState<string | null>(null);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [inspectingAclDocId, setInspectingAclDocId] = useState<string | null>(null);
  const [aclSearchQuery, setAclSearchQuery] = useState('');
  const [aclAddEmail, setAclAddEmail] = useState('');
  const [aclBusy, setAclBusy] = useState(false);
  const [aclStatusMsg, setAclStatusMsg] = useState<string | null>(null);
  const [aclErrorMsg, setAclErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftConfig(sheetConfig);
  }, [sheetConfig]);

  const richestTemplateModel = useMemo(
    () => findRichestModel(draftConfig.mappings, newModelProject),
    [draftConfig.mappings, newModelProject]
  );

  const firstModelForTest = draftConfig.mappings[0] || null;

  const uniqueWorkbookIds = useMemo(
    () => getAllUniqueSpreadsheetIds(draftConfig),
    [draftConfig]
  );

  const generatedYieldScript = useMemo(
    () => generateYieldAppsScript(draftConfig),
    [draftConfig]
  );

  // Active Excel source sections across all models in canonical order
  const activeSections = useMemo<ModelSourceType[]>(() => {
    const present = new Set<ModelSourceType>();
    draftConfig.mappings.forEach((m) => {
      m.sources.forEach((s) => present.add(s.sourceType));
    });
    if (draftConfig.mappings.length > 0 && present.size === 0) {
      present.add('fatp_yield');
    }
    return SECTION_ORDER.filter((st) => present.has(st));
  }, [draftConfig.mappings]);

  const missingSections = useMemo<ModelSourceType[]>(
    () => SECTION_ORDER.filter((st) => !activeSections.includes(st)),
    [activeSections]
  );

  // Compute ordered metric rows for each section across all models
  const matrixRowsBySection = useMemo(() => {
    const result: Record<ModelSourceType, MatrixFieldRow[]> = {
      fatp_yield: [],
      fatp_wip: [],
      smt: [],
      packing: [],
      custom: [],
    };

    activeSections.forEach((st) => {
      const modelsWithSection = draftConfig.mappings
        .map((m) => ({
          model: m.model,
          src: m.sources.find((s) => s.sourceType === st),
        }))
        .filter((x): x is { model: string; src: ModelDataSourceConfig } => Boolean(x.src));

      // Seed row order from the model with the most fields for this section
      const sortedByCount = [...modelsWithSection].sort(
        (a, b) => b.src.fields.length - a.src.fields.length
      );

      const seenKeys = new Set<string>();
      const rows: MatrixFieldRow[] = [];

      sortedByCount.forEach(({ src }) => {
        src.fields.forEach((f) => {
          const cleanKey = f.key.trim();
          if (!cleanKey || seenKeys.has(cleanKey)) return;
          seenKeys.add(cleanKey);
          rows.push({
            key: cleanKey,
            label: f.label ?? '',
            valueType: f.valueType || 'text',
          });
        });
      });

      result[st] = rows;
    });

    return result;
  }, [activeSections, draftConfig.mappings]);

  const overviewStats = useMemo(() => {
    const phaseCounts: Record<ModelPhase, number> = {
      MP: 0,
      Proto: 0,
      EVT: 0,
      DVT: 0,
      PVT: 0,
    };
    let totalSources = 0;
    let totalMappedCells = 0;
    let linkedSources = 0;

    draftConfig.mappings.forEach((m) => {
      phaseCounts[m.stage] = (phaseCounts[m.stage] || 0) + 1;
      m.sources.forEach((s) => {
        totalSources += 1;
        const effectiveUrl = resolveEffectiveSourceUrl(m, s, draftConfig);
        if (extractSpreadsheetId(effectiveUrl)) linkedSources += 1;
        totalMappedCells += s.fields.filter((f) => f.cellRef.trim().length > 0).length;
      });
    });

    return {
      totalModels: draftConfig.mappings.length,
      phaseCounts,
      totalSources,
      linkedSources,
      totalMappedCells,
      uniqueWorkbooks: uniqueWorkbookIds.length,
      syncedSnapshots: Object.keys(firestoreSnapshots).length,
    };
  }, [draftConfig, uniqueWorkbookIds.length, firestoreSnapshots]);

  const filteredOverviewModels = useMemo(() => {
    if (phaseFilter === 'ALL') return draftConfig.mappings;
    return draftConfig.mappings.filter((m) => m.stage === phaseFilter);
  }, [draftConfig.mappings, phaseFilter]);

  const firestoreChatEndpointUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/chat_summaries`;

  const chatAppsScriptSnippet = `function pushSummaryToDashboard(chatWebhookPayload, summaryType) {
  var FIRESTORE_URL = "${firestoreChatEndpointUrl}";

  function cleanHtml(str) {
    return String(str || "")
      .replace(/<a\\s+[^>]*href=["'](https?:\\/\\/[^"']+)["'][^>]*>(.*?)<\\/a>/gi, function(_m, url, label) {
        var cleanLabel = String(label || "").replace(/<[^>]+>/g, "").trim();
        return cleanLabel ? cleanLabel + " (" + url + ")" : url;
      })
      .replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/gi, function(_m, label, url) {
        return String(label || "").trim() + " (" + url + ")";
      })
      .replace(/<br\\s*\\/?>/gi, "\\n")
      .replace(/<\\/(p|div|li|h[1-6])>/gi, "\\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\\"")
      .replace(/&#39;/gi, "'")
      .trim();
  }

  var rawType = String(summaryType || "").toLowerCase().trim();
  var hasExplicitType = rawType.length > 0 && rawType !== "fa_only";
  var faOnlyFilter = rawType === "fa_only" || rawType === "fa_result";
  var type = (rawType === "fa_result" || rawType === "fa_only" || rawType === "fa")
    ? "fa_result"
    : (rawType === "mil" || rawType === "mil_summary" || rawType === "main_issue" || rawType === "main_issue_list")
      ? "mil"
      : "line_down";

  var title = "";
  var subtitle = "";
  var lines = [];

  function extractSections(sections) {
    for (var s = 0; s < (sections || []).length; s++) {
      if (sections[s].header) lines.push(cleanHtml(sections[s].header) + ":");
      var widgets = sections[s].widgets || [];
      for (var w = 0; w < widgets.length; w++) {
        var wg = widgets[w];
        if (wg.textParagraph && wg.textParagraph.text) {
          lines.push(wg.textParagraph.text);
        } else if (wg.decoratedText) {
          var dtParts = [wg.decoratedText.topLabel, wg.decoratedText.text, wg.decoratedText.bottomLabel]
            .filter(Boolean)
            .map(cleanHtml);
          var btnUrl = wg.decoratedText.button && wg.decoratedText.button.onClick && wg.decoratedText.button.onClick.openLink
            ? wg.decoratedText.button.onClick.openLink.url
            : "";
          var dtLine = dtParts.join(" - ");
          if (btnUrl && /^https?:\\/\\//i.test(btnUrl)) {
            var btnText = (wg.decoratedText.button.text || "Open report").trim();
            dtLine = dtLine ? dtLine + " | Reports: " + btnText + " (" + btnUrl + ")" : "Reports: " + btnText + " (" + btnUrl + ")";
          }
          if (dtLine) lines.push(dtLine);
        } else if (wg.buttonList && wg.buttonList.buttons) {
          for (var b = 0; b < wg.buttonList.buttons.length; b++) {
            var btn = wg.buttonList.buttons[b];
            var bUrl = btn && btn.onClick && btn.onClick.openLink ? btn.onClick.openLink.url : "";
            if (bUrl && /^https?:\\/\\//i.test(bUrl)) {
              lines.push("• Reports: " + cleanHtml(btn.text || "Open report") + " (" + bUrl + ")");
            }
          }
        } else if (wg.keyValue) {
          var kvParts = [wg.keyValue.topLabel, wg.keyValue.content, wg.keyValue.bottomLabel]
            .filter(Boolean)
            .map(cleanHtml);
          if (kvParts.length > 0) lines.push(kvParts.join(" - "));
        }
      }
    }
  }

  function extractPayload(node) {
    if (!node) return;
    if (typeof node === "string") {
      var textLines = node.split(/\\r?\\n/);
      if (!title && textLines.length > 0) title = textLines.shift() || "";
      for (var i = 0; i < textLines.length; i++) lines.push(textLines[i]);
      return;
    }
    if (typeof node === "object") {
      if (!title && node.title) title = node.title;
      if (!subtitle && node.subtitle) subtitle = node.subtitle;
      if (node.text) lines.push(node.text);
      if (node.summaryText) lines.push(node.summaryText);
      if (node.message) extractPayload(node.message);

      var cardsV2 = node.cardsV2 || [];
      for (var i = 0; i < cardsV2.length; i++) {
        var card2 = cardsV2[i].card || cardsV2[i];
        if (!title && card2.header && card2.header.title) title = card2.header.title;
        if (!subtitle && card2.header && card2.header.subtitle) subtitle = card2.header.subtitle;
        extractSections(card2.sections);
      }

      var cardsV1 = node.cards || [];
      for (var j = 0; j < cardsV1.length; j++) {
        var card1 = cardsV1[j];
        if (!title && card1.header && card1.header.title) title = card1.header.title;
        if (!subtitle && card1.header && card1.header.subtitle) subtitle = card1.header.subtitle;
        extractSections(card1.sections);
      }
    }
  }

  extractPayload(chatWebhookPayload);

  var rawTitle = cleanHtml(title);
  var bodyText = cleanHtml(lines.join("\\n"));
  var combinedForType = (rawTitle + "\\n" + bodyText).toLowerCase();
  var isFaSummary = /\\bfa\\s*result\\s*summary\\b/i.test(rawTitle + "\\n" + bodyText);

  // Strict filter: skip all non-FA messages when called from the debugging group
  if (faOnlyFilter && !isFaSummary) {
    Logger.log("[pushSummaryToDashboard] Skipped non-FA RESULT SUMMARY message.");
    return 0;
  }

  if (!hasExplicitType && !faOnlyFilter) {
    var hasMilTitle = /\\bmil\\b|\\bmain\\s+issue\\b/i.test(rawTitle) && !/line\\s*down|downtime/i.test(rawTitle);
    var hasMilBanner = /\\bmil\\s*(?:summary|report|details)\\b|ongoing\\s*(?:main\\s*)?issue|\\bmain\\s+issue\\b/i.test(combinedForType);
    var hasLineDownBanner = /cumulative\\s+line\\s+downtime|line\\s+downtime\\s+summary|line\\(s\\)\\s+currently\\s+pending/i.test(combinedForType);
    if (isFaSummary) {
      type = "fa_result";
    } else if (hasMilTitle || (hasMilBanner && !hasLineDownBanner)) {
      type = "mil";
    }
  }

  var cleanTitle = (
    rawTitle ||
    (type === "fa_result"
      ? "FA RESULT SUMMARY"
      : type === "mil"
        ? "MIL SUMMARY REPORT"
        : "CUMULATIVE LINE DOWNTIME SUMMARY REPORT")
  ).slice(0, 300);
  if (!bodyText) bodyText = cleanTitle || "Summary updated";

  var rev = String(9999999999999 - Date.now());
  while (rev.length < 13) rev = "0" + rev;
  var rand = Math.random().toString(36).slice(2, 6);
  var docId = rev + "_" + type + "_" + rand;

  var firestoreDoc = {
    fields: {
      reportType: { stringValue: type },
      title: { stringValue: cleanTitle },
      subtitle: { stringValue: cleanHtml(subtitle).slice(0, 300) },
      sourceName: { stringValue: type === "fa_result" ? "Debugging App" : "Apps Script Bot" },
      bodyText: { stringValue: bodyText.slice(0, 20000) },
      status: { stringValue: type === "line_down" || type === "fa_result" ? "warning" : "info" },
      visibility: { stringValue: "factory_ops" },
      createdByUid: { stringValue: "apps_script" },
      createdAt: { timestampValue: new Date().toISOString() }
    }
  };

  var res = UrlFetchApp.fetch(FIRESTORE_URL + "?documentId=" + encodeURIComponent(docId), {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    payload: JSON.stringify(firestoreDoc),
    followRedirects: false,
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    Logger.log("[pushSummaryToDashboard] Firestore HTTP " + code + ": " + res.getContentText());
  }
  return code;
}

// Call this inside your Debugging App right before/after posting to your Google Chat webhook.
// Only messages containing "FA RESULT SUMMARY" are forwarded to the dashboard; all others are skipped.
function pushFaResultSummaryOnly(chatWebhookPayload) {
  return pushSummaryToDashboard(chatWebhookPayload, "fa_only");
}`;

  const persistDraftConfig = async (nextConfig: SpreadsheetLinkConfig, customMsg?: string) => {
    setSavingConfig(true);
    setSaveError(null);
    setSavedNotice(null);
    try {
      await onSaveConfig(nextConfig);
      setAutoKeyComposites(new Set());
      setSavedNotice(customMsg || 'Saved locally & published to Firestore');
      setTimeout(() => setSavedNotice(null), 3500);
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to publish config to Firestore.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAddModel = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = newModelCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!code) {
      setAddModelError('Please enter a valid model code (e.g., 4CS4, WGO5).');
      return;
    }
    if (draftConfig.mappings.some((m) => m.model.toUpperCase() === code)) {
      setAddModelError(`Model "${code}" already exists.`);
      return;
    }

    const { mapping: created, clonedFromModel } = cloneRichestModelTemplate(
      draftConfig.mappings,
      {
        model: code,
        project: newModelProject.trim() || 'P26',
        stage: newModelPhase,
        targetYield: parseFloat(newModelTarget) || 98.0,
        color: newModelColor,
        config: draftConfig,
      }
    );

    const nextConfig: SpreadsheetLinkConfig = {
      ...draftConfig,
      mappings: [...draftConfig.mappings, created],
    };
    setDraftConfig(nextConfig);
    setShowAddModel(false);
    setNewModelCode('');
    setAddModelError(null);
    setSubTab('mapping');

    await persistDraftConfig(
      nextConfig,
      clonedFromModel
        ? `Added column ${created.model} (cloned items from ${clonedFromModel}) & saved`
        : `Added column ${created.model} & saved`
    );
  };

  const handleDeleteModel = async (modelCode: string) => {
    const remaining = draftConfig.mappings.filter((m) => m.model !== modelCode);
    const nextConfig: SpreadsheetLinkConfig = {
      ...draftConfig,
      mappings: remaining,
    };
    setDraftConfig(nextConfig);
    setConfirmDeleteModel(null);
    await deleteYieldSnapshotFromFirestore(modelCode).catch(() => {});
    await persistDraftConfig(nextConfig, `Deleted model ${modelCode} & saved`);
  };

  const updateSingleModel = (
    modelCode: string,
    updater: (m: ModelSheetMapping) => ModelSheetMapping
  ) => {
    setDraftConfig((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) =>
        m.model === modelCode ? syncLegacyMirrorFields(updater(m)) : m
      ),
    }));
  };

  // Ensure a model has a source entry for `sourceType`, creating from section rows if missing
  const ensureModelSource = (
    m: ModelSheetMapping,
    sourceType: ModelSourceType,
    templateRows: MatrixFieldRow[]
  ): ModelDataSourceConfig[] => {
    if (m.sources.some((s) => s.sourceType === sourceType)) return m.sources;
    const baseSrc = createSourceTemplate(sourceType, m.model, '');
    const mergedFields: CellFieldMapping[] =
      templateRows.length > 0
        ? templateRows.map((row, idx) => ({
            id: `f_${Date.now()}_${m.model}_${idx}_${row.key}`,
            key: row.key,
            label: row.label,
            cellRef: '',
            valueType: row.valueType,
          }))
        : baseSrc.fields;
    return [
      ...m.sources,
      {
        ...baseSrc,
        fields: mergedFields,
      },
    ];
  };

  // Matrix Cell / URL / Tab updaters
  const handleMatrixUpdateSourceUrl = (
    modelCode: string,
    sourceType: ModelSourceType,
    nextUrl: string,
    templateRows: MatrixFieldRow[]
  ) => {
    updateSingleModel(modelCode, (m) => {
      const baseSources = ensureModelSource(m, sourceType, templateRows);
      return {
        ...m,
        sources: baseSources.map((s) =>
          s.sourceType === sourceType ? { ...s, spreadsheetUrl: nextUrl } : s
        ),
      };
    });
  };

  const handleMatrixUpdateTabName = (
    modelCode: string,
    sourceType: ModelSourceType,
    nextTabName: string,
    templateRows: MatrixFieldRow[]
  ) => {
    updateSingleModel(modelCode, (m) => {
      const baseSources = ensureModelSource(m, sourceType, templateRows);
      return {
        ...m,
        sources: baseSources.map((s) =>
          s.sourceType === sourceType ? { ...s, sheetName: nextTabName } : s
        ),
      };
    });
  };

  const handleApplySourceUrlToProject = (
    sourceType: ModelSourceType,
    project: string,
    url: string
  ) => {
    const cleanUrl = url.trim();
    if (!cleanUrl) return;
    const targetProject = project.toUpperCase();
    const templateRows = matrixRowsBySection[sourceType] || [];
    setDraftConfig((prev) => {
      const nextMappings = prev.mappings.map((m) => {
        if (m.project.toUpperCase() !== targetProject) return m;
        const baseSources = ensureModelSource(m, sourceType, templateRows);
        return syncLegacyMirrorFields({
          ...m,
          sources: baseSources.map((s) =>
            s.sourceType === sourceType ? { ...s, spreadsheetUrl: cleanUrl } : s
          ),
        });
      });
      return {
        ...prev,
        p26SpreadsheetUrl:
          sourceType === 'fatp_yield' && targetProject === 'P26' ? cleanUrl : prev.p26SpreadsheetUrl,
        p27SpreadsheetUrl:
          sourceType === 'fatp_yield' && targetProject === 'P27' ? cleanUrl : prev.p27SpreadsheetUrl,
        mappings: nextMappings,
      };
    });
    setSavedNotice(
      `Applied URL to all ${targetProject} (${SECTION_HEADINGS[sourceType]}) models. Click Save & Publish Config.`
    );
    setTimeout(() => setSavedNotice(null), 3500);
  };

  const handleFetchMatrixTabs = async (
    model: ModelSheetMapping,
    sourceType: ModelSourceType,
    effectiveUrl: string
  ) => {
    const sid = extractSpreadsheetId(effectiveUrl);
    if (!sid) {
      setTabFetchNotice(`Paste a valid Google Sheet URL for ${model.model} first.`);
      return;
    }
    if (!googleAccessToken) {
      setTabFetchNotice('Click "Authorize Sheets Token" at top right to fetch live tab names.');
      return;
    }

    const loadKey = `${sourceType}:${model.model}`;
    setLoadingTabsKey(loadKey);
    setTabFetchNotice(null);
    try {
      const meta = await fetchSpreadsheetMetadata(sid, googleAccessToken, true);
      setTabsBySpreadsheetId((prev) => ({ ...prev, [sid]: meta }));
      setTabFetchNotice(
        `Loaded ${meta.sheetTitles.length} tabs from "${meta.title}" (${model.model}).`
      );
    } catch (err: any) {
      setTabFetchNotice(err?.message || 'Could not load spreadsheet tabs.');
    } finally {
      setLoadingTabsKey(null);
    }
  };

  // Update Metric Label / Key / Format across ALL models in a section
  const handleMatrixUpdateFieldMeta = (
    sourceType: ModelSourceType,
    targetKey: string,
    patch: { label?: string; key?: string; valueType?: CellFieldType },
    rowTemplate: MatrixFieldRow
  ) => {
    setDraftConfig((prev) => {
      const nextMappings = prev.mappings.map((m) => {
        const hasSrc = m.sources.some((s) => s.sourceType === sourceType);
        if (!hasSrc) return m;

        const nextSources = m.sources.map((src) => {
          if (src.sourceType !== sourceType) return src;
          const hasField = src.fields.some((f) => f.key.trim() === targetKey);
          if (!hasField) {
            // Ensure consistent matrix across models that own this section
            const newField: CellFieldMapping = {
              id: `f_${Date.now()}_${m.model}_${patch.key || targetKey}`,
              key: patch.key ?? targetKey,
              label: patch.label ?? rowTemplate.label,
              cellRef: '',
              valueType: patch.valueType ?? rowTemplate.valueType,
            };
            return { ...src, fields: [...src.fields, newField] };
          }
          return {
            ...src,
            fields: src.fields.map((f) =>
              f.key.trim() === targetKey
                ? {
                    ...f,
                    label: patch.label !== undefined ? patch.label : f.label,
                    key: patch.key !== undefined ? patch.key : f.key,
                    valueType: patch.valueType !== undefined ? patch.valueType : f.valueType,
                  }
                : f
            ),
          };
        });

        return syncLegacyMirrorFields({ ...m, sources: nextSources });
      });

      return { ...prev, mappings: nextMappings };
    });
  };

  // Update Cell Reference / Expression for ONE model & ONE row in a section
  const handleMatrixUpdateCellRef = (
    modelCode: string,
    sourceType: ModelSourceType,
    rowTemplate: MatrixFieldRow,
    nextCellRef: string,
    allSectionRows: MatrixFieldRow[]
  ) => {
    const rawCell = nextCellRef;
    updateSingleModel(modelCode, (m) => {
      const baseSources = ensureModelSource(m, sourceType, allSectionRows);
      const nextSources = baseSources.map((src) => {
        if (src.sourceType !== sourceType) return src;
        const exists = src.fields.some((f) => f.key.trim() === rowTemplate.key);
        if (exists) {
          return {
            ...src,
            fields: src.fields.map((f) =>
              f.key.trim() === rowTemplate.key ? { ...f, cellRef: rawCell } : f
            ),
          };
        }
        return {
          ...src,
          fields: [
            ...src.fields,
            {
              id: `f_${Date.now()}_${m.model}_${rowTemplate.key}`,
              key: rowTemplate.key,
              label: rowTemplate.label,
              cellRef: rawCell,
              valueType: rowTemplate.valueType,
            },
          ],
        };
      });
      return { ...m, sources: nextSources };
    });
  };

  const getStableRowToken = (sectionType: ModelSourceType, key: string): string => {
    const composite = `${sectionType}::${key}`;
    const existing = stableRowTokensRef.current.get(composite);
    if (existing) return existing;
    stableRowTokensRef.current.set(composite, composite);
    return composite;
  };

  const transferStableRowToken = (
    sectionType: ModelSourceType,
    oldKey: string,
    newKey: string
  ) => {
    if (oldKey === newKey) return;
    const oldComp = `${sectionType}::${oldKey}`;
    const newComp = `${sectionType}::${newKey}`;
    const token = stableRowTokensRef.current.get(oldComp) || oldComp;
    stableRowTokensRef.current.set(newComp, token);
    stableRowTokensRef.current.delete(oldComp);
  };

  const handleMatrixLabelChange = (
    sectionType: ModelSourceType,
    row: MatrixFieldRow,
    nextLabel: string
  ) => {
    const oldComposite = `${sectionType}::${row.key}`;
    const shouldAutoKey = autoKeyComposites.has(oldComposite);

    if (!shouldAutoKey) {
      handleMatrixUpdateFieldMeta(sectionType, row.key, { label: nextLabel }, row);
      return;
    }

    const baseKey = toCamelCaseKey(nextLabel);
    if (!baseKey) {
      handleMatrixUpdateFieldMeta(sectionType, row.key, { label: nextLabel }, row);
      return;
    }

    const existingOtherKeys = new Set(
      (matrixRowsBySection[sectionType] || [])
        .filter((r) => r.key !== row.key)
        .map((r) => r.key.toLowerCase())
    );
    let uniqueKey = baseKey;
    let suffix = 2;
    while (existingOtherKeys.has(uniqueKey.toLowerCase())) {
      uniqueKey = `${baseKey}${suffix}`;
      suffix += 1;
    }

    if (uniqueKey !== row.key) {
      transferStableRowToken(sectionType, row.key, uniqueKey);
      setAutoKeyComposites((prev) => {
        const next = new Set(prev);
        next.delete(oldComposite);
        next.add(`${sectionType}::${uniqueKey}`);
        return next;
      });
    }

    handleMatrixUpdateFieldMeta(
      sectionType,
      row.key,
      { label: nextLabel, key: uniqueKey },
      row
    );
  };

  // Remove a metric row from a section across ALL models
  const handleMatrixRemoveRow = (sourceType: ModelSourceType, targetKey: string) => {
    const composite = `${sourceType}::${targetKey}`;
    stableRowTokensRef.current.delete(composite);
    setAutoKeyComposites((prev) => {
      if (!prev.has(composite)) return prev;
      const next = new Set(prev);
      next.delete(composite);
      return next;
    });
    setDraftConfig((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) =>
        syncLegacyMirrorFields({
          ...m,
          sources: m.sources.map((src) =>
            src.sourceType === sourceType
              ? { ...src, fields: src.fields.filter((f) => f.key.trim() !== targetKey) }
              : src
          ),
        })
      ),
    }));
  };

  // Add a new metric row at the bottom of a section across ALL models that have this section
  const handleMatrixAddRow = (sourceType: ModelSourceType) => {
    const existingRows = matrixRowsBySection[sourceType] || [];
    const existingKeys = new Set(existingRows.map((r) => r.key.toLowerCase()));
    let idx = existingRows.length + 1;
    let candidateKey = `${sourceType === 'fatp_yield' ? 'metric' : sourceType + 'Metric'}_${idx}`;
    while (existingKeys.has(candidateKey.toLowerCase())) {
      idx += 1;
      candidateKey = `${sourceType === 'fatp_yield' ? 'metric' : sourceType + 'Metric'}_${idx}`;
    }

    const composite = `${sourceType}::${candidateKey}`;
    stableRowTokensRef.current.set(composite, `${composite}_${Date.now()}`);
    setAutoKeyComposites((prev) => {
      const next = new Set(prev);
      next.add(composite);
      return next;
    });

    setDraftConfig((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) => {
        const hasSrc = m.sources.some((s) => s.sourceType === sourceType);
        const baseSources = hasSrc
          ? m.sources
          : [...m.sources, createSourceTemplate(sourceType, m.model, '')];
        const nextSources = baseSources.map((src) => {
          if (src.sourceType !== sourceType) return src;
          if (src.fields.some((f) => f.key.trim() === candidateKey)) return src;
          return {
            ...src,
            fields: [
              ...src.fields,
              {
                id: `f_${Date.now()}_${m.model}_${candidateKey}`,
                key: candidateKey,
                label: '',
                cellRef: '',
                valueType: 'percent' as CellFieldType,
              },
            ],
          };
        });
        return syncLegacyMirrorFields({ ...m, sources: nextSources });
      }),
    }));
  };

  // Append all missing 16 Chart Series rows (Chart Labels + FATP/CG/BG Input, Cosmetic, Function, FPY, Projection)
  const handleMatrixAddChartSeriesRows = () => {
    setDraftConfig((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) => {
        const hasSrc = m.sources.some((s) => s.sourceType === 'fatp_yield');
        const baseSources = hasSrc
          ? m.sources
          : [...m.sources, createSourceTemplate('fatp_yield', m.model, '')];
        const nextSources = baseSources.map((src) => {
          if (src.sourceType !== 'fatp_yield') return src;
          const existingKeys = new Set(src.fields.map((f) => f.key.trim().toLowerCase()));
          const existingLabels = new Set(src.fields.map((f) => f.label.trim().toLowerCase()));
          const missingFields: CellFieldMapping[] = CHART_SERIES_FIELD_TEMPLATES.filter(
            (tpl) =>
              !existingKeys.has(tpl.key.toLowerCase()) &&
              !existingLabels.has(tpl.label.toLowerCase())
          ).map((tpl) => ({
            id: `f_${Date.now()}_${m.model}_${tpl.key}`,
            key: tpl.key,
            label: tpl.label,
            cellRef: '',
            valueType: tpl.valueType,
          }));
          if (missingFields.length === 0) return src;
          return {
            ...src,
            fields: [...src.fields, ...missingFields],
          };
        });
        return syncLegacyMirrorFields({ ...m, sources: nextSources });
      }),
    }));
    setSavedNotice('Added 16 Chart Series rows to FATP Yield. Enter comma-separated cells, numbers, %, or labels.');
    setTimeout(() => setSavedNotice(null), 4500);
  };

  // Add a new Excel Source section table across all models
  const handleAddSectionAcrossModels = (sourceType: ModelSourceType) => {
    setDraftConfig((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) => {
        if (m.sources.some((s) => s.sourceType === sourceType)) return m;
        return syncLegacyMirrorFields({
          ...m,
          sources: [...m.sources, createSourceTemplate(sourceType, m.model, '')],
        });
      }),
    }));
  };

  // Remove an Excel Source section table across all models
  const handleRemoveSectionAcrossModels = (sourceType: ModelSourceType) => {
    setDraftConfig((prev) => ({
      ...prev,
      mappings: prev.mappings.map((m) =>
        syncLegacyMirrorFields({
          ...m,
          sources: m.sources.filter((s) => s.sourceType !== sourceType),
        })
      ),
    }));
    setConfirmRemoveSection(null);
  };

  const handleDownloadAppsScript = () => {
    const blob = new Blob([generatedYieldScript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SyncFactoryYieldToFirestore.gs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyShareableUrl = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.origin + window.location.pathname);
    const p26Id = extractSpreadsheetId(draftConfig.p26SpreadsheetUrl);
    const p27Id = extractSpreadsheetId(draftConfig.p27SpreadsheetUrl);
    if (p26Id) url.searchParams.set('p26', p26Id);
    if (p27Id) url.searchParams.set('p27', p27Id);
    navigator.clipboard.writeText(url.toString());
    setCopiedShareUrl(true);
    setTimeout(() => setCopiedShareUrl(false), 2500);
  };

  return (
    <div className="space-y-5">
      {/* ========================================================================= */}
      {/* ADMIN HEADER + SUB-NAVIGATION                                             */}
      {/* ========================================================================= */}
      <div className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-4 sm:p-5 shadow-lg space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-sm sm:text-base font-bold text-white whitespace-nowrap">
                  Admin Studio
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-bold whitespace-nowrap">
                  Admin Only
                </span>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded border flex items-center gap-1 font-bold whitespace-nowrap ${
                    firestoreYieldStatus === 'live'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}
                >
                  <Radio className="w-2.5 h-2.5" />
                  <span>Firestore Yield {firestoreYieldStatus === 'live' ? 'Live' : 'Connecting'}</span>
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                Signed in: <strong className="text-emerald-400 font-mono">{googleUser?.email || 'Unknown'}</strong>
                {lastSyncedAt && (
                  <span className="ml-2 text-slate-500 font-mono">
                    · OAuth synced {lastSyncedAt}
                    {syncLatencyMs !== null ? ` (${syncLatencyMs} ms)` : ''}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAddModelError(null);
                setShowAddModel((v) => !v);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shadow-xs whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Model</span>
            </button>

            <button
              type="button"
              onClick={() => void persistDraftConfig(draftConfig)}
              disabled={savingConfig}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 shadow-xs whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{savingConfig ? 'Publishing...' : 'Save & Publish Config'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyShareableUrl}
              title="Copy link chứa ?p26=...&p27=... để chia sẻ nhanh link Google Sheet mặc định"
              className="px-2.5 py-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              {copiedShareUrl ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-blue-400" />
              )}
              <span>{copiedShareUrl ? 'Copied' : 'Share Link'}</span>
            </button>

            {googleAccessToken ? (
              <button
                type="button"
                onClick={() => void onSyncNow()}
                disabled={syncing || uniqueWorkbookIds.length === 0}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'OAuth Sync'}</span>
              </button>
            ) : (
              onGoogleSignIn && (
                <GoogleSignInButton
                  onClick={() => void onGoogleSignIn(false)}
                  label="Authorize Sheets Token"
                  className="!py-1.5 !px-2.5 !rounded-lg text-xs whitespace-nowrap"
                />
              )
            )}

            <button
              type="button"
              onClick={() => setShowAccessControl((v) => !v)}
              title="Firestore Spreadsheet Data Access Control"
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                showAccessControl
                  ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                  : 'bg-[#12141c] hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              <span>Data Access Control</span>
            </button>
          </div>
        </div>

        {/* Expandable Firestore Spreadsheet Data Access Control Panel */}
        {showAccessControl && (
          <div className="p-3 rounded-xl bg-[#12141c] border border-emerald-500/35 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="font-bold text-slate-200 whitespace-nowrap">
                  Firestore Spreadsheet Data Access Control
                </span>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-[#181a24] border border-slate-800 rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setDraftConfig((prev) => ({ ...prev, accessMode: 'sheet_viewers' }))
                  }
                  className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                    draftConfig.accessMode === 'sheet_viewers'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Spreadsheet Viewers Only
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftConfig((prev) => ({ ...prev, accessMode: 'factory_ops' }))
                  }
                  className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                    draftConfig.accessMode === 'factory_ops'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  All Verified Factory Ops
                </button>
              </div>
            </div>

            {draftConfig.accessMode === 'sheet_viewers' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 shrink-0">Whitelist:</span>
                {draftConfig.extraAllowedEmails.map((em) => (
                  <span
                    key={em}
                    className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[10.5px] flex items-center gap-1"
                  >
                    <span>{em}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          extraAllowedEmails: prev.extraAllowedEmails.filter((x) => x !== em),
                        }))
                      }
                      className="text-emerald-200 hover:text-rose-300 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <div className="flex items-center gap-1">
                  <input
                    type="email"
                    value={extraEmailInput}
                    onChange={(e) => setExtraEmailInput(e.target.value)}
                    placeholder="add.user@fih-foxconn.com"
                    className="px-2 py-1 bg-[#181a24] border border-slate-700 rounded text-white font-mono text-[11px] w-44 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleaned = extraEmailInput.trim().toLowerCase();
                      if (!cleaned || !cleaned.includes('@')) return;
                      setDraftConfig((prev) => ({
                        ...prev,
                        extraAllowedEmails: Array.from(
                          new Set([...prev.extraAllowedEmails, cleaned])
                        ),
                      }));
                      setExtraEmailInput('');
                    }}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    + Add
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Sub-tab switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#12141c] border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setSubTab('mapping')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                subTab === 'mapping'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Matrix Source &amp; Cell Mapping ({activeSections.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('overview')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                subTab === 'overview'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Overview All Models ({draftConfig.mappings.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('apps_script')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                subTab === 'apps_script'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Auto-Generated Apps Script (.gs)</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('chat_webhook')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                subTab === 'chat_webhook'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Webhook className="w-3.5 h-3.5" />
              <span>Chat Summaries Bot ({webhookSummaryCount})</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {savedNotice && (
              <span className="text-emerald-400 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{savedNotice}</span>
              </span>
            )}
            {saveError && (
              <span className="text-rose-400 font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{saveError}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Add Model Drawer */}
      {showAddModel && (
        <form
          onSubmit={handleAddModel}
          className="bg-[#181a24] border-2 border-blue-500/50 rounded-2xl p-5 shadow-2xl space-y-4 text-xs"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-400" />
              <span>Add New Production Model (Appends New Matrix Column)</span>
            </h3>
            <button
              type="button"
              onClick={() => setShowAddModel(false)}
              className="text-slate-400 hover:text-white text-xs cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-300">Model Code *</label>
              <input
                type="text"
                value={newModelCode}
                onChange={(e) => setNewModelCode(e.target.value)}
                placeholder="e.g. 4CS4 or N99"
                className="w-full px-3 py-2 bg-[#12141c] border border-slate-700 rounded-lg text-white font-mono uppercase focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-300">Project</label>
              <input
                type="text"
                value={newModelProject}
                onChange={(e) => setNewModelProject(e.target.value)}
                placeholder="P26, P27, P28..."
                className="w-full px-3 py-2 bg-[#12141c] border border-slate-700 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-300">Phase *</label>
              <select
                value={newModelPhase}
                onChange={(e) => setNewModelPhase(e.target.value as ModelPhase)}
                className="w-full px-3 py-2 bg-[#12141c] border border-slate-700 rounded-lg text-white font-semibold focus:outline-none focus:border-blue-500"
              >
                {MODEL_PHASES.map((ph) => (
                  <option key={ph} value={ph}>
                    {ph}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-300">FATP Target (%)</label>
              <input
                type="number"
                step="0.01"
                value={newModelTarget}
                onChange={(e) => setNewModelTarget(e.target.value)}
                className="w-full px-3 py-2 bg-[#12141c] border border-slate-700 rounded-lg text-white font-mono focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-300">Badge Color</label>
              <div className="flex items-center gap-1.5 pt-1.5 flex-wrap">
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewModelColor(c)}
                    className={`w-6 h-6 rounded-full cursor-pointer border-2 transition-transform ${
                      newModelColor === c ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          </div>

          {addModelError && (
            <p className="text-rose-400 font-semibold text-xs">{addModelError}</p>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <span className="text-[11px] text-slate-400">
              {richestTemplateModel ? (
                <>
                  Auto-clones all sections &amp; items from richest model{' '}
                  <strong className="text-blue-300 font-mono">{richestTemplateModel.model}</strong> and appends a new column at the right of every section matrix.
                </>
              ) : (
                <>
                  Creates model column with <strong>FATP YIELD</strong> &amp; <strong>FATP WIP</strong> matrices ready for cell mapping.
                </>
              )}
            </span>
            <button
              type="submit"
              disabled={savingConfig}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {savingConfig ? 'Creating...' : 'Create Model & Add Column'}
            </button>
          </div>
        </form>
      )}

      {syncError && (
        <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{syncError}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: MATRIX SOURCE & CELL MAPPING (1 MATRIX TABLE PER SECTION)          */}
      {/* ========================================================================= */}
      {subTab === 'mapping' && (
        <div className="space-y-4">
          {/* Slim Section Adder & Reset Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {missingSections.length > 0 && (
                <>
                  <span className="text-[11px] text-slate-400 font-semibold mr-1">
                    Add Section:
                  </span>
                  {missingSections.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleAddSectionAcrossModels(st)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:brightness-110 ${SOURCE_TYPE_META[st].badgeClass}`}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{SECTION_HEADINGS[st]}</span>
                    </button>
                  ))}
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                setDraftConfig((prev) => ({
                  ...prev,
                  mappings: DEFAULT_MODEL_MAPPINGS,
                }))
              }
              className="px-2.5 py-1 rounded-lg bg-[#181a24] hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Defaults</span>
            </button>
          </div>

          {tabFetchNotice && (
            <div className="p-2.5 rounded-xl bg-blue-950/30 border border-blue-500/30 text-[11px] text-blue-200 flex items-center justify-between gap-2">
              <span>{tabFetchNotice}</span>
              <button
                type="button"
                onClick={() => setTabFetchNotice(null)}
                className="text-blue-300 hover:text-white cursor-pointer px-1"
              >
                ×
              </button>
            </div>
          )}

          {draftConfig.mappings.length === 0 ? (
            <div className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-8 text-center text-xs text-slate-400">
              No models configured. Click <strong>+ Add Model</strong> above to create your first model column.
            </div>
          ) : (
            <div className="space-y-5">
              {activeSections.map((sectionType, sectionIdx) => {
                const meta = SOURCE_TYPE_META[sectionType];
                const rows = matrixRowsBySection[sectionType] || [];
                const sectionWarning = sectionWarnings[sectionType];
                const canRemoveSection = activeSections.length > 1;
                const isPrimarySection = sectionIdx === 0;

                return (
                  <div
                    key={sectionType}
                    className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3 text-xs"
                  >
                    {/* Section Matrix Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`px-2.5 py-0.5 rounded border text-[11px] font-mono font-bold uppercase ${meta.badgeClass}`}
                        >
                          {SECTION_HEADINGS[sectionType]}
                        </span>
                        <h3 className="text-sm font-bold text-white">{meta.label}</h3>
                        <span className="text-[11px] text-slate-400 font-mono">
                          · {rows.length} items × {draftConfig.mappings.length} models
                        </span>
                      </div>

                      {canRemoveSection && (
                        <div className="flex items-center gap-2 shrink-0">
                          {confirmRemoveSection === sectionType ? (
                            <>
                              <span className="text-[11px] text-rose-300 font-semibold">
                                Remove {SECTION_HEADINGS[sectionType]} from all models?
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveSectionAcrossModels(sectionType)}
                                className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveSection(null)}
                                className="px-2 py-1 rounded bg-slate-800 text-slate-300 text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveSection(sectionType)}
                              className="px-2.5 py-1 rounded-lg bg-[#12141c] hover:bg-rose-950/50 border border-slate-700/80 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Remove Section</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {sectionWarning && (
                      <div className="p-2 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>{sectionWarning}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSectionWarnings((prev) => ({ ...prev, [sectionType]: undefined }))
                          }
                          className="text-amber-300 hover:text-white cursor-pointer px-1"
                        >
                          ×
                        </button>
                      </div>
                    )}

                    {/* Matrix Table */}
                    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#12141c]">
                      <table className="w-max min-w-full text-left border-collapse text-[11px]">
                        <thead>
                          <tr className="bg-[#1c202e] text-slate-300 border-b border-slate-800">
                            <th className="py-2.5 px-2 w-[46px] min-w-[46px] text-center font-bold md:sticky md:left-0 z-20 bg-[#1c202e] border-r border-slate-800/80">
                              Del
                            </th>
                            <th className="py-2.5 px-2.5 w-[175px] min-w-[175px] font-bold md:sticky md:left-[46px] z-20 bg-[#1c202e] border-r border-slate-800/80">
                              Metric Label
                            </th>
                            <th className="py-2.5 px-2.5 w-[135px] min-w-[135px] font-bold md:sticky md:left-[221px] z-20 bg-[#1c202e] border-r border-slate-800/80">
                              Field Key
                            </th>
                            <th className="py-2.5 px-2.5 w-[108px] min-w-[108px] font-bold md:sticky md:left-[356px] z-20 bg-[#1c202e] border-r border-slate-700">
                              Format
                            </th>

                            {draftConfig.mappings.map((m) => (
                              <th
                                key={`col-${sectionType}-${m.model}`}
                                className="py-2 px-2.5 min-w-[165px] w-[175px] border-r border-slate-800/70 last:border-r-0"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0"
                                      style={{ backgroundColor: m.color }}
                                    />
                                    <span className="font-mono font-black text-white text-xs">
                                      {m.model}
                                    </span>
                                  </div>
                                  {isPrimarySection &&
                                    (confirmDeleteModel === m.model ? (
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteModel(m.model)}
                                          className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[9.5px] font-bold cursor-pointer"
                                          title={`Confirm delete ${m.model}`}
                                        >
                                          Del
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteModel(null)}
                                          className="px-1 py-0.5 rounded bg-slate-800 text-slate-300 text-[9.5px] cursor-pointer"
                                        >
                                          ×
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteModel(m.model)}
                                        className="p-1 rounded hover:bg-rose-950/60 text-slate-500 hover:text-rose-300 cursor-pointer"
                                        title={`Delete model ${m.model}`}
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    ))}
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>

                        <tbody className="divide-y divide-slate-800/90">
                          {isPrimarySection && (
                            <>
                              {/* TOP ROW 1: Phase */}
                              <tr className="bg-[#161926]">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <span className="font-bold text-slate-200">Phase</span>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`phase-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <select
                                      value={m.stage}
                                      onChange={(e) =>
                                        updateSingleModel(m.model, (item) => ({
                                          ...item,
                                          stage: e.target.value as ModelPhase,
                                        }))
                                      }
                                      className={`w-full px-2 py-1 rounded border text-[11px] font-mono font-bold cursor-pointer bg-[#0e1017] focus:outline-none focus:border-blue-500 ${PHASE_BADGE_STYLES[m.stage]}`}
                                    >
                                      {MODEL_PHASES.map((ph) => (
                                        <option
                                          key={ph}
                                          value={ph}
                                          className="bg-[#12141c] text-white"
                                        >
                                          {ph}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 2: Project */}
                              <tr className="bg-[#161926]/85">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <span className="font-bold text-slate-200">Project</span>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`project-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <input
                                      type="text"
                                      value={m.project}
                                      onChange={(e) =>
                                        updateSingleModel(m.model, (item) => ({
                                          ...item,
                                          project: e.target.value.toUpperCase(),
                                        }))
                                      }
                                      placeholder="P26"
                                      className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-white font-mono text-[11px] font-semibold uppercase focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 3: FATP Target (%) */}
                              <tr className="bg-[#161926]/90">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <span className="font-bold text-slate-200">FATP Target (%)</span>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`fatp-target-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={Number.isFinite(m.targetYield) ? m.targetYield : ''}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        const parsed = parseFloat(raw);
                                        updateSingleModel(m.model, (item) => ({
                                          ...item,
                                          targetYield:
                                            raw === '' || !Number.isFinite(parsed) ? 0 : parsed,
                                        }));
                                      }}
                                      placeholder="98.00"
                                      className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-emerald-300 font-mono text-[11px] font-semibold focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 4: CG Target (%) */}
                              <tr className="bg-[#161926]/85">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <span className="font-bold text-slate-200">CG Target (%)</span>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`cg-target-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={
                                        typeof m.cgTargetYield === 'number' &&
                                        Number.isFinite(m.cgTargetYield)
                                          ? m.cgTargetYield
                                          : ''
                                      }
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw.trim() === '') {
                                          updateSingleModel(m.model, (item) => ({
                                            ...item,
                                            cgTargetYield: undefined,
                                          }));
                                          return;
                                        }
                                        const parsed = parseFloat(raw);
                                        if (Number.isFinite(parsed)) {
                                          updateSingleModel(m.model, (item) => ({
                                            ...item,
                                            cgTargetYield: parsed,
                                          }));
                                        }
                                      }}
                                      placeholder="Optional"
                                      className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-cyan-300 font-mono text-[11px] font-semibold focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 5: BG Target (%) */}
                              <tr className="bg-[#161926]/85">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <span className="font-bold text-slate-200">BG Target (%)</span>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`bg-target-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={
                                        typeof m.bgTargetYield === 'number' &&
                                        Number.isFinite(m.bgTargetYield)
                                          ? m.bgTargetYield
                                          : ''
                                      }
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (raw.trim() === '') {
                                          updateSingleModel(m.model, (item) => ({
                                            ...item,
                                            bgTargetYield: undefined,
                                          }));
                                          return;
                                        }
                                        const parsed = parseFloat(raw);
                                        if (Number.isFinite(parsed)) {
                                          updateSingleModel(m.model, (item) => ({
                                            ...item,
                                            bgTargetYield: parsed,
                                          }));
                                        }
                                      }}
                                      placeholder="Optional"
                                      className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-violet-300 font-mono text-[11px] font-semibold focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 6: Color Tag */}
                              <tr className="bg-[#161926]/85">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <span className="font-bold text-slate-200">Color Tag</span>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`color-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <div className="flex items-center gap-1 flex-wrap">
                                      {COLOR_SWATCHES.map((c) => (
                                        <button
                                          key={c}
                                          type="button"
                                          onClick={() =>
                                            updateSingleModel(m.model, (item) => ({
                                              ...item,
                                              color: c,
                                            }))
                                          }
                                          title={`Set ${m.model} color to ${c}`}
                                          className={`w-4 h-4 rounded-full cursor-pointer border-2 transition-transform ${
                                            m.color === c
                                              ? 'border-white scale-115'
                                              : 'border-transparent opacity-70 hover:opacity-100'
                                          }`}
                                          style={{ backgroundColor: c }}
                                        />
                                      ))}
                                    </div>
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 7: Trend Chart Tab */}
                              <tr className="bg-[#161926]/85">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <div className="font-bold text-slate-200">Trend Chart Tab</div>
                                  <p className="text-[10px] text-slate-500 font-normal">
                                    Optional tab name (or use 16 Chart Series rows below)
                                  </p>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`trend-tab-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <input
                                      type="text"
                                      value={m.weeklyTrendSheet ?? ''}
                                      onChange={(e) =>
                                        updateSingleModel(m.model, (item) => ({
                                          ...item,
                                          weeklyTrendSheet: e.target.value,
                                        }))
                                      }
                                      placeholder="Weekly Yield Report"
                                      className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-sky-300 font-mono text-[11px] font-semibold focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                ))}
                              </tr>

                              {/* TOP ROW 8: Trend Sheet URL (Optional) */}
                              <tr className="bg-[#161926]/85">
                                <td
                                  colSpan={4}
                                  className="py-1.5 px-3 md:sticky md:left-0 z-10 bg-[#161926] border-r border-slate-700"
                                >
                                  <div className="font-bold text-slate-200">Trend Sheet URL</div>
                                  <p className="text-[10px] text-slate-500 font-normal">
                                    Optional (if chart tab is in a separate file)
                                  </p>
                                </td>
                                {draftConfig.mappings.map((m) => (
                                  <td
                                    key={`trend-url-${m.model}`}
                                    className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                  >
                                    <input
                                      type="text"
                                      value={m.weeklyTrendSpreadsheetUrl ?? ''}
                                      onChange={(e) =>
                                        updateSingleModel(m.model, (item) => ({
                                          ...item,
                                          weeklyTrendSpreadsheetUrl: e.target.value,
                                        }))
                                      }
                                      placeholder="Defaults to FATP Sheet URL"
                                      className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-slate-200 font-mono text-[10.5px] focus:outline-none focus:border-blue-500"
                                    />
                                  </td>
                                ))}
                              </tr>
                            </>
                          )}

                          {/* Sheet URL */}
                          <tr className="bg-[#151824]/90">
                            <td
                              colSpan={4}
                              className="py-2.5 px-3 md:sticky md:left-0 z-10 bg-[#151824] border-r border-slate-700 align-top"
                            >
                              <div className="flex items-center gap-1.5 font-bold text-slate-200">
                                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                <span>Sheet URL</span>
                              </div>
                              <p className="text-[10px] text-slate-500 mt-0.5 font-normal">
                                Google Sheet URL or ID per model
                              </p>
                            </td>

                            {draftConfig.mappings.map((m) => {
                              const src = m.sources.find((s) => s.sourceType === sectionType);
                              const directUrl = src?.spreadsheetUrl || '';
                              const effectiveUrl = src
                                ? resolveEffectiveSourceUrl(m, src, draftConfig)
                                : '';
                              const sid = extractSpreadsheetId(effectiveUrl);
                              const inherited = !directUrl.trim() && Boolean(sid);
                              const isLoadingTabs = loadingTabsKey === `${sectionType}:${m.model}`;

                              return (
                                <td
                                  key={`url-${sectionType}-${m.model}`}
                                  className="py-2 px-2 border-r border-slate-800/70 last:border-r-0 align-top space-y-1"
                                >
                                  <input
                                    type="text"
                                    value={directUrl}
                                    onChange={(e) =>
                                      handleMatrixUpdateSourceUrl(
                                        m.model,
                                        sectionType,
                                        e.target.value,
                                        rows
                                      )
                                    }
                                    placeholder={
                                      inherited && sid
                                        ? `Inherited (${sid.slice(0, 10)}...)`
                                        : 'Paste Sheet URL / ID'
                                    }
                                    title={effectiveUrl || 'Paste Google Sheet URL or ID'}
                                    className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-white font-mono text-[10.5px] placeholder-slate-500 focus:outline-none focus:border-blue-500"
                                  />
                                  <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono">
                                    <span
                                      className={
                                        sid
                                          ? inherited
                                            ? 'text-sky-400'
                                            : 'text-emerald-400'
                                          : 'text-slate-500'
                                      }
                                    >
                                      {sid ? (inherited ? 'Inherited' : `ID: ${sid.slice(0, 8)}...`) : 'Unlinked'}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      {sid && (
                                        <button
                                          type="button"
                                          disabled={isLoadingTabs}
                                          onClick={() =>
                                            void handleFetchMatrixTabs(m, sectionType, effectiveUrl)
                                          }
                                          className="px-1.5 py-0.5 rounded bg-[#181a24] hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer disabled:opacity-40"
                                          title="Load tab names from this Google Sheet"
                                        >
                                          {isLoadingTabs ? '...' : 'Tabs'}
                                        </button>
                                      )}
                                      {sid && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleApplySourceUrlToProject(
                                              sectionType,
                                              m.project,
                                              effectiveUrl
                                            )
                                          }
                                          className="px-1.5 py-0.5 rounded bg-[#181a24] hover:bg-slate-800 border border-slate-700 text-blue-300 cursor-pointer"
                                          title={`Apply this URL to all ${m.project} models in ${SECTION_HEADINGS[sectionType]}`}
                                        >
                                          → {m.project}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              );
                            })}
                          </tr>

                          {/* ROW 2: Sheet Tab Name */}
                          <tr className="bg-[#151824]/60">
                            <td
                              colSpan={4}
                              className="py-2 px-3 md:sticky md:left-0 z-10 bg-[#151824] border-r border-slate-700 align-top"
                            >
                              <div className="font-bold text-slate-200">Sheet Tab Name</div>
                              <p className="text-[10px] text-slate-500 mt-0.5 font-normal">
                                Worksheet tab name (e.g. 4CS4, PPT)
                              </p>
                            </td>

                            {draftConfig.mappings.map((m) => {
                              const src = m.sources.find((s) => s.sourceType === sectionType);
                              const effectiveUrl = src
                                ? resolveEffectiveSourceUrl(m, src, draftConfig)
                                : '';
                              const sid = extractSpreadsheetId(effectiveUrl);
                              const detectedTabs = sid ? tabsBySpreadsheetId[sid]?.sheetTitles || [] : [];
                              const tabVal = src?.sheetName ?? '';

                              return (
                                <td
                                  key={`tab-${sectionType}-${m.model}`}
                                  className="py-2 px-2 border-r border-slate-800/70 last:border-r-0 align-top space-y-1"
                                >
                                  <input
                                    type="text"
                                    value={tabVal}
                                    onChange={(e) =>
                                      handleMatrixUpdateTabName(
                                        m.model,
                                        sectionType,
                                        e.target.value,
                                        rows
                                      )
                                    }
                                    placeholder={m.model}
                                    className="w-full px-2 py-1 bg-[#0e1017] border border-slate-700/90 rounded text-cyan-200 font-mono text-[11px] font-semibold focus:outline-none focus:border-blue-500"
                                  />
                                  {detectedTabs.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      {detectedTabs.slice(0, 5).map((t) => (
                                        <button
                                          key={t}
                                          type="button"
                                          onClick={() =>
                                            handleMatrixUpdateTabName(
                                              m.model,
                                              sectionType,
                                              t,
                                              rows
                                            )
                                          }
                                          className={`px-1 py-0.2 rounded text-[9.5px] font-mono border cursor-pointer ${
                                            tabVal === t
                                              ? 'bg-blue-600/30 border-blue-500 text-blue-200'
                                              : 'bg-[#181a24] border-slate-700 text-slate-400 hover:text-white'
                                          }`}
                                        >
                                          {t}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>

                          {/* ROWS 3+: Metric Items */}
                          {rows.map((row) => {
                            const sectionKeys = rows.map((r) => r.key);
                            const rowComposite = `${sectionType}::${row.key}`;
                            const isAutoKeyRow = autoKeyComposites.has(rowComposite);
                            return (
                              <tr
                                key={getStableRowToken(sectionType, row.key)}
                                className="hover:bg-slate-800/25 transition-colors"
                              >
                                {/* Col 1: Remove */}
                                <td className="py-1.5 px-2 text-center md:sticky md:left-0 z-10 bg-[#12141c] border-r border-slate-800/80">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmRemoveRow({
                                        sectionType,
                                        key: row.key,
                                        label: row.label || row.key,
                                      })
                                    }
                                    title={`Remove "${row.label || row.key}" (${row.key}) from all models`}
                                    className="w-6 h-6 inline-flex items-center justify-center rounded bg-[#181a24] hover:bg-rose-950/60 border border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 font-bold cursor-pointer"
                                  >
                                    ×
                                  </button>
                                </td>

                                {/* Col 2: Metric Label */}
                                <td className="py-1.5 px-2 md:sticky md:left-[46px] z-10 bg-[#12141c] border-r border-slate-800/80">
                                  <input
                                    type="text"
                                    value={row.label}
                                    onChange={(e) =>
                                      handleMatrixLabelChange(sectionType, row, e.target.value)
                                    }
                                    placeholder={
                                      isAutoKeyRow ? 'New metric label (auto Field Key)...' : 'Metric Label'
                                    }
                                    className="w-full px-2 py-1 bg-[#181a24] border border-slate-700/90 rounded text-white font-sans text-[11px] font-medium placeholder-slate-500 focus:outline-none focus:border-blue-500"
                                  />
                                </td>

                                {/* Col 3: Field Key */}
                                <td className="py-1.5 px-2 md:sticky md:left-[221px] z-10 bg-[#12141c] border-r border-slate-800/80">
                                  <MatrixKeyInput
                                    value={row.key}
                                    existingKeys={sectionKeys}
                                    onManualEdit={() => {
                                      setAutoKeyComposites((prev) => {
                                        if (!prev.has(rowComposite)) return prev;
                                        const next = new Set(prev);
                                        next.delete(rowComposite);
                                        return next;
                                      });
                                    }}
                                    onCommit={(nextKey) => {
                                      transferStableRowToken(sectionType, row.key, nextKey);
                                      handleMatrixUpdateFieldMeta(
                                        sectionType,
                                        row.key,
                                        { key: nextKey },
                                        row
                                      );
                                    }}
                                    onConflict={(msg) =>
                                      setSectionWarnings((prev) => ({
                                        ...prev,
                                        [sectionType]: msg || undefined,
                                      }))
                                    }
                                  />
                                </td>

                                {/* Col 4: Format */}
                                <td className="py-1.5 px-2 md:sticky md:left-[356px] z-10 bg-[#12141c] border-r border-slate-700">
                                  <select
                                    value={row.valueType}
                                    onChange={(e) =>
                                      handleMatrixUpdateFieldMeta(
                                        sectionType,
                                        row.key,
                                        { valueType: e.target.value as CellFieldType },
                                        row
                                      )
                                    }
                                    className="w-full px-1.5 py-1 bg-[#181a24] border border-slate-700/90 rounded text-slate-200 font-mono text-[11px] focus:outline-none focus:border-blue-500"
                                  >
                                    <option value="percent">Percent (%)</option>
                                    <option value="yield_group">Yield 3-Cell (Cos/Func/Tot)</option>
                                    <option value="number">Number</option>
                                    <option value="text">Text</option>
                                    <option value="range">Range</option>
                                  </select>
                                </td>

                                {/* Col 5..N: Model Cell / Range Inputs */}
                                {draftConfig.mappings.map((m) => {
                                  const src = m.sources.find((s) => s.sourceType === sectionType);
                                  const field = src?.fields.find((f) => f.key.trim() === row.key);
                                  const cellValue = field?.cellRef ?? '';
                                  const isChartRow = isChartSeriesField(row.key, row.label);
                                  const chartTpl = isChartRow
                                    ? CHART_SERIES_FIELD_TEMPLATES.find(
                                        (t) =>
                                          t.key.toLowerCase() === row.key.toLowerCase() ||
                                          t.label.toLowerCase() === row.label.trim().toLowerCase()
                                      )
                                    : undefined;
                                  const preserveCase =
                                    isChartRow ||
                                    row.valueType === 'text' ||
                                    cellValue.includes(',') ||
                                    cellValue.includes(' ');

                                  return (
                                    <td
                                      key={`cell-${sectionType}-${row.key}-${m.model}`}
                                      className="py-1.5 px-2 border-r border-slate-800/70 last:border-r-0"
                                    >
                                      <input
                                        type="text"
                                        value={cellValue}
                                        onChange={(e) =>
                                          handleMatrixUpdateCellRef(
                                            m.model,
                                            sectionType,
                                            row,
                                            e.target.value,
                                            rows
                                          )
                                        }
                                        title={
                                          isChartRow
                                            ? 'Comma-separated items: pure number (619) = fixed number, % (96.5%) = fixed %, cell/range (E3, HJ3:HO3) = read from sheet, text (PVT Cum) = fixed label.'
                                            : undefined
                                        }
                                        placeholder={
                                          chartTpl?.placeholder ||
                                          (isChartRow
                                            ? 'e.g. PVT Cum, C5:E5, HJ5:HO5, 96.5%'
                                            : row.valueType === 'yield_group'
                                            ? 'e.g. BW66:BW68'
                                            : row.valueType === 'range'
                                            ? 'e.g. B8:DF69'
                                            : 'e.g. BW69')
                                        }
                                        className={`w-full px-2 py-1 bg-[#181a24] border border-slate-700/90 rounded text-emerald-300 font-mono text-[11px] font-bold placeholder-slate-600 focus:outline-none focus:border-blue-500 ${
                                          preserveCase ? '' : 'uppercase'
                                        }`}
                                      />
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Section Footer: + Add Item Button */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleMatrixAddRow(sectionType)}
                          className="px-3 py-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700 text-blue-300 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Item ({SECTION_HEADINGS[sectionType]})</span>
                        </button>

                        {sectionType === 'fatp_yield' &&
                          CHART_SERIES_FIELD_TEMPLATES.some(
                            (tpl) =>
                              !rows.some(
                                (r) =>
                                  r.key.toLowerCase() === tpl.key.toLowerCase() ||
                                  r.label.trim().toLowerCase() === tpl.label.toLowerCase()
                              )
                          ) && (
                            <button
                              type="button"
                              onClick={handleMatrixAddChartSeriesRows}
                              className="px-3 py-1.5 rounded-lg bg-cyan-950/50 hover:bg-cyan-900/60 border border-cyan-500/40 text-cyan-300 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                              title="Adds Chart Labels + 15 FATP/CG/BG chart series rows for the Yield vs Target slider"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add 16 Chart Series Rows</span>
                            </button>
                          )}
                      </div>

                      <span className="text-[10.5px] text-slate-500">
                        {sectionType === 'fatp_yield'
                          ? 'Chart syntax: 619 = fixed number · 96.5% = fixed % · E3 or HJ3:HO3 = sheet cell/range · PVT Cum = label.'
                          : `Editing Metric Label, Field Key, Format or clicking × updates all models in ${SECTION_HEADINGS[sectionType]}.`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Save Footer Bar */}
          <div className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <span className="text-[11px] text-slate-400">
              All matrix edits immediately update your generated Apps Script code. Click{' '}
              <strong className="text-slate-200">Save &amp; Publish Config</strong> so all users and environments receive the updates.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSubTab('apps_script')}
                className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-bold cursor-pointer flex items-center gap-1.5"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Open Generated Apps Script</span>
              </button>
              <button
                type="button"
                onClick={() => void persistDraftConfig(draftConfig)}
                disabled={savingConfig}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {savingConfig ? 'Saving...' : 'Save & Publish Config'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: OVERVIEW ALL MODELS                                                */}
      {/* ========================================================================= */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Total Configured Models
              </span>
              <div className="text-2xl font-black text-white mt-1 font-mono">
                {overviewStats.totalModels}
              </div>
              <div className="flex flex-wrap gap-1 mt-2">
                {MODEL_PHASES.map((ph) =>
                  overviewStats.phaseCounts[ph] > 0 ? (
                    <span
                      key={ph}
                      className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded border font-bold ${PHASE_BADGE_STYLES[ph]}`}
                    >
                      {ph}: {overviewStats.phaseCounts[ph]}
                    </span>
                  ) : null
                )}
              </div>
            </div>

            <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Excel / Google Sheet Sources
              </span>
              <div className="text-2xl font-black text-blue-400 mt-1 font-mono">
                {overviewStats.linkedSources}
                <span className="text-sm text-slate-500 font-normal">
                  {' '}/ {overviewStats.totalSources} sources
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                {overviewStats.uniqueWorkbooks} unique workbook ID(s) linked
              </p>
            </div>

            <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Total Mapped Cells &amp; Ranges
              </span>
              <div className="text-2xl font-black text-purple-400 mt-1 font-mono">
                {overviewStats.totalMappedCells}
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                Across Yield, WIP, SMT, Packing &amp; Custom
              </p>
            </div>

            <div className="bg-[#181a24] border border-slate-700/60 rounded-xl p-4">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Firestore Live Snapshots
              </span>
              <div className="text-2xl font-black text-emerald-400 mt-1 font-mono">
                {overviewStats.syncedSnapshots}
                <span className="text-sm text-slate-500 font-normal">
                  {' '}/ {overviewStats.totalModels}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                Access mode:{' '}
                <strong className="text-slate-200">
                  {draftConfig.accessMode === 'sheet_viewers' ? 'Spreadsheet ACL' : 'Factory Ops'}
                </strong>
              </p>
            </div>
          </div>

          {/* Filter & Overview Table */}
          <div className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-5 shadow-xl space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-blue-400" />
                  <span>Overview All Models · Phase &amp; Multi-Source Status</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Manage model phase, target yield, or open the Matrix editor.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-[#12141c] border border-slate-800 rounded-xl">
                {(['ALL', ...MODEL_PHASES] as const).map((ph) => (
                  <button
                    key={ph}
                    type="button"
                    onClick={() => setPhaseFilter(ph)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                      phaseFilter === ph
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {ph === 'ALL' ? 'All Phases' : ph}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#12141c]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#1c202e] text-slate-300 border-b border-slate-800 text-[11px]">
                    <th className="py-2.5 px-3">Model / Project</th>
                    <th className="py-2.5 px-3">Phase</th>
                    <th className="py-2.5 px-3">Target</th>
                    <th className="py-2.5 px-3">Configured Excel Sources</th>
                    <th className="py-2.5 px-3">Live Synced Telemetry</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredOverviewModels.map((m) => {
                    const liveItem = liveModels.find((lm) => lm.model === m.model);
                    const fsSnap = firestoreSnapshots[m.model];
                    const isDeleting = confirmDeleteModel === m.model;

                    return (
                      <tr key={m.model} className="hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: m.color }}
                            />
                            <div>
                              <div className="font-black text-white font-mono text-sm">
                                {m.model}
                              </div>
                              <div className="text-[10.5px] text-slate-400 font-mono">
                                Project {m.project}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <select
                            value={m.stage}
                            onChange={(e) => {
                              const nextPhase = e.target.value as ModelPhase;
                              setDraftConfig((prev) => ({
                                ...prev,
                                mappings: prev.mappings.map((item) =>
                                  item.model === m.model
                                    ? syncLegacyMirrorFields({ ...item, stage: nextPhase })
                                    : item
                                ),
                              }));
                            }}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-mono font-bold cursor-pointer bg-[#12141c] ${PHASE_BADGE_STYLES[m.stage]}`}
                          >
                            {MODEL_PHASES.map((ph) => (
                              <option key={ph} value={ph} className="bg-[#12141c] text-white">
                                {ph}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-3 px-3 font-mono text-slate-200">
                          <div className="font-bold text-[11.5px]">
                            FATP: {liveItem?.targetYield ?? m.targetYield}%
                          </div>
                          {(typeof m.cgTargetYield === 'number' && Number.isFinite(m.cgTargetYield)) ||
                          (typeof m.bgTargetYield === 'number' && Number.isFinite(m.bgTargetYield)) ? (
                            <div className="text-[10px] text-slate-400 space-x-2">
                              {typeof m.cgTargetYield === 'number' &&
                                Number.isFinite(m.cgTargetYield) && (
                                  <span>CG: {m.cgTargetYield}%</span>
                                )}
                              {typeof m.bgTargetYield === 'number' &&
                                Number.isFinite(m.bgTargetYield) && (
                                  <span>BG: {m.bgTargetYield}%</span>
                                )}
                            </div>
                          ) : null}
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex flex-wrap gap-1.5">
                            {m.sources.map((src) => {
                              const sid = extractSpreadsheetId(
                                resolveEffectiveSourceUrl(m, src, draftConfig)
                              );
                              const mappedCount = src.fields.filter(
                                (f) => f.cellRef.trim().length > 0
                              ).length;
                              const meta = SOURCE_TYPE_META[src.sourceType];
                              return (
                                <span
                                  key={src.id}
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-mono flex items-center gap-1 ${meta.badgeClass}`}
                                  title={`${src.label} · Tab: ${src.sheetName} · ${mappedCount} mapped cell(s)`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      sid ? 'bg-emerald-400' : 'bg-slate-500'
                                    }`}
                                  />
                                  <span>{meta.shortLabel}</span>
                                  <span className="opacity-75">({mappedCount})</span>
                                </span>
                              );
                            })}
                          </div>
                        </td>

                        <td className="py-3 px-3 font-mono text-[11px]">
                          {fsSnap || (liveItem && liveItem.status !== 'Locked') ? (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-emerald-400 font-bold">
                                  FPY:{' '}
                                  {(fsSnap?.dailyYield ?? liveItem?.dailyYield) !== null
                                    ? `${fsSnap?.dailyYield ?? liveItem?.dailyYield}%`
                                    : '--'}
                                </span>
                                <span className="text-amber-300">
                                  WIP: {fsSnap?.wipUnits ?? liveItem?.wipUnits ?? '--'}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                                {fsSnap ? (
                                  <>
                                    <span>
                                      Firestore · {new Date(fsSnap.updatedAtIso).toLocaleTimeString()} ·
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInspectingAclDocId(fsSnap.docId);
                                        setAclSearchQuery('');
                                      }}
                                      className="text-blue-400 hover:text-blue-300 underline decoration-dotted cursor-pointer font-semibold"
                                      title="Click to inspect exact allowedEmails saved in Firestore"
                                    >
                                      {fsSnap.visibility === 'factory_ops'
                                        ? 'All Verified'
                                        : `${fsSnap.allowedEmailsCount} ACL`}
                                    </button>
                                  </>
                                ) : (
                                  <span>Live via OAuth</span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[10.5px] text-slate-500 flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              <span>Not synced yet</span>
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setSubTab('mapping')}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <span>Edit in Matrix</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>

                            {isDeleting ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteModel(m.model)}
                                  className="px-2 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10.5px] cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteModel(null)}
                                  className="px-2 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-[10.5px] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteModel(m.model)}
                                className="p-1.5 rounded-lg bg-[#181a24] hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 cursor-pointer"
                                title={`Delete model ${m.model}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-[11px] text-slate-400">
              <span>
                Phase updates &amp; new models automatically update your generated Apps Script code.
              </span>
              <button
                type="button"
                onClick={() => setSubTab('apps_script')}
                className="text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>View Auto-Generated Apps Script (.gs) →</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: ALWAYS AUTO-GENERATED GOOGLE APPS SCRIPT (.GS)                     */}
      {/* ========================================================================= */}
      {subTab === 'apps_script' && (
        <div className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-5 shadow-xl space-y-4 text-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Code2 className="w-4 h-4 text-emerald-400" />
                <span>Auto-Generated Yield &amp; WIP Apps Script (.gs)</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Always synchronized with your Admin Models ({draftConfig.mappings.length}), Phases, Multi-Source Excel URLs, Cell Coordinates, and{' '}
                <strong>{draftConfig.accessMode === 'sheet_viewers' ? 'Spreadsheet Viewer ACL' : 'Factory Ops'}</strong> policy.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {firstModelForTest && (
                <button
                  type="button"
                  disabled={pushingTestModel !== null}
                  onClick={async () => {
                    const target = firstModelForTest;
                    setPushingTestModel(target.model);
                    setYieldScriptNotice(null);
                    try {
                      await pushTestYieldSnapshotToFirestore(target, draftConfig);
                      setYieldScriptNotice(
                        `Pushed sample Firestore snapshot for ${target.model} (${target.stage}). Open Statistic dashboard to verify live update!`
                      );
                    } catch (err: any) {
                      setYieldScriptNotice(`Test push failed: ${err?.message || 'Error'}`);
                    } finally {
                      setPushingTestModel(null);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/40 text-purple-200 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {pushingTestModel
                      ? 'Pushing...'
                      : `Push Test Snapshot (${firstModelForTest.model})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDownloadAppsScript}
                className="px-3 py-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-blue-400" />
                <span>Download .gs</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(generatedYieldScript);
                  setCopiedYieldScript(true);
                  setTimeout(() => setCopiedYieldScript(false), 2500);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                {copiedYieldScript ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedYieldScript ? 'Copied Full Script' : 'Copy Full Script'}</span>
              </button>
            </div>
          </div>

          {yieldScriptNotice && (
            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{yieldScriptNotice}</span>
            </div>
          )}

          {/* Setup Guide */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
            <div className="p-3 rounded-xl bg-[#12141c] border border-slate-800 space-y-1">
              <div className="font-bold text-white flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] flex items-center justify-center font-bold">
                  1
                </span>
                <span>Separate Apps Script Project</span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Paste this into a standalone Google Apps Script project (separate from your MIL &amp; Line Down script) so triggers stay 100% independent.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[#12141c] border border-slate-800 space-y-1">
              <div className="font-bold text-white flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-amber-600 text-white text-[10px] flex items-center justify-center font-bold">
                  2
                </span>
                <span>appsscript.json OAuth Scopes</span>
              </div>
              <p className="text-slate-400 font-mono text-[10px] leading-relaxed">
                Ensure <code className="text-amber-300">spreadsheets.readonly</code>,{' '}
                <code className="text-amber-300">datastore</code> &amp;{' '}
                <code className="text-amber-300">script.external_request</code> are enabled.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[#12141c] border border-slate-800 space-y-1">
              <div className="font-bold text-white flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center font-bold">
                  3
                </span>
                <span>Zero-Prompt Live Sync</span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Run <code className="text-emerald-300">installIndependentYieldTrigger()</code> once. All viewers receive live updates with zero Authorize popups.
              </p>
            </div>
          </div>

          {/* Code Block */}
          <pre className="p-4 rounded-xl bg-[#0e1017] border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-[520px] leading-relaxed">
            {generatedYieldScript}
          </pre>

          {/* Live Firestore Yield Documents Inspector */}
          <div className="space-y-2 pt-2 border-t border-slate-800">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
              Live Yield Documents Currently in Firestore `yield_snapshots` ({Object.keys(firestoreSnapshots).length})
            </span>
            {Object.keys(firestoreSnapshots).length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No documents pushed to <code className="text-slate-300">yield_snapshots</code> yet. Click <strong>Push Test Snapshot</strong> above or run <code className="text-emerald-300">syncFactoryYieldToFirestore()</code> in Apps Script.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#12141c]">
                <table className="w-full text-left text-[11px] font-mono">
                  <thead>
                    <tr className="bg-[#1c202e] text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 px-2.5">Model</th>
                      <th className="py-1.5 px-2.5">Phase</th>
                      <th className="py-1.5 px-2.5">Daily FPY</th>
                      <th className="py-1.5 px-2.5">WIP</th>
                      <th className="py-1.5 px-2.5">Sources</th>
                      <th className="py-1.5 px-2.5">Viewer ACL</th>
                      <th className="py-1.5 px-2.5">Synced By</th>
                      <th className="py-1.5 px-2.5">Updated At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {Object.values(firestoreSnapshots).map((snap) => {
                      const liveMatch = liveModels.find((m) => m.model === snap.model);
                      const displayDailyYield = liveMatch?.dailyYield ?? snap.dailyYield;
                      return (
                      <tr key={snap.docId} className="hover:bg-slate-800/30">
                        <td className="py-1.5 px-2.5 font-bold text-white">{snap.model}</td>
                        <td className="py-1.5 px-2.5 text-blue-300">{snap.phase}</td>
                        <td className="py-1.5 px-2.5 text-emerald-400 font-bold">
                          {displayDailyYield !== null ? `${displayDailyYield}%` : '--'}
                        </td>
                        <td className="py-1.5 px-2.5 text-amber-300">
                          {snap.wipUnits ?? '--'}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-300">{snap.sources.length}</td>
                        <td className="py-1.5 px-2.5 text-slate-300">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectingAclDocId(snap.docId);
                              setAclSearchQuery('');
                            }}
                            className="text-blue-400 hover:text-blue-300 underline decoration-dotted cursor-pointer"
                            title="Click to inspect exact allowedEmails saved in Firestore"
                          >
                            {snap.visibility === 'factory_ops'
                              ? 'All Verified'
                              : `${snap.allowedEmailsCount} emails`}
                          </button>
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-400">{snap.syncedBy}</td>
                        <td className="py-1.5 px-2.5 text-slate-400">
                          {new Date(snap.updatedAtIso).toLocaleTimeString()}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: CHAT SUMMARIES WEBHOOK (LINE DOWN & MIL)                           */}
      {/* ========================================================================= */}
      {subTab === 'chat_webhook' && (
        <div className="bg-[#181a24] border border-slate-700/60 rounded-2xl p-5 shadow-xl space-y-4 text-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Webhook className="w-4 h-4 text-rose-400" />
                <span>Line Down &amp; MIL Chat Summaries -&gt; Firestore (Independent Script)</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-1">
                Kept completely separate from the Yield/WIP sync script so your existing MIL and Line Down triggers keep running untouched.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`px-2 py-1 rounded-lg border text-[10px] font-mono flex items-center gap-1.5 ${
                  wsStatus === 'live'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                }`}
              >
                <Radio className="w-3 h-3" />
                <span>Firestore {wsStatus === 'live' ? 'Live' : 'Syncing'}</span>
              </span>
              <span className="px-2 py-1 rounded-lg bg-[#12141c] border border-slate-800 text-[10px] font-mono text-slate-300">
                {webhookSummaryCount} stored
              </span>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#12141c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 block">
                Firestore REST Collection Endpoint (`chat_summaries`)
              </span>
              <code className="text-[11px] font-mono text-emerald-300 break-all">
                {firestoreChatEndpointUrl}
              </code>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(firestoreChatEndpointUrl);
                setCopiedWebhookUrl(true);
                setTimeout(() => setCopiedWebhookUrl(false), 2000);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#1c202e] hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copiedWebhookUrl ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-blue-400" />
              )}
              <span>{copiedWebhookUrl ? 'Copied URL' : 'Copy Firestore URL'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {onTriggerTestWebhook && (
                <>
                  <button
                    type="button"
                    disabled={testingKind !== null}
                    onClick={async () => {
                      setTestingKind('line_down');
                      setWebhookNotice(null);
                      setWebhookError(null);
                      try {
                        await onTriggerTestWebhook('line_down');
                        setWebhookNotice('Pushed test Line Down Summary live to left panel.');
                      } catch (err: any) {
                        setWebhookError(err?.message || 'Failed to push test Line Down Summary.');
                      } finally {
                        setTestingKind(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>
                      {testingKind === 'line_down' ? 'Pushing...' : 'Test Line Down Webhook'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={testingKind !== null}
                    onClick={async () => {
                      setTestingKind('mil');
                      setWebhookNotice(null);
                      setWebhookError(null);
                      try {
                        await onTriggerTestWebhook('mil');
                        setWebhookNotice('Pushed test MIL Summary live to left panel.');
                      } catch (err: any) {
                        setWebhookError(err?.message || 'Failed to push test MIL Summary.');
                      } finally {
                        setTestingKind(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{testingKind === 'mil' ? 'Pushing...' : 'Test MIL Webhook'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={testingKind !== null}
                    onClick={async () => {
                      setTestingKind('fa_result');
                      setWebhookNotice(null);
                      setWebhookError(null);
                      try {
                        await onTriggerTestWebhook('fa_result');
                        setWebhookNotice('Pushed test FA Result Summary live to left panel.');
                      } catch (err: any) {
                        setWebhookError(err?.message || 'Failed to push test FA Result Summary.');
                      } finally {
                        setTestingKind(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>
                      {testingKind === 'fa_result' ? 'Pushing...' : 'Test FA Result Webhook'}
                    </span>
                  </button>
                </>
              )}

              {onClearWebhooks && webhookSummaryCount > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    setWebhookNotice(null);
                    setWebhookError(null);
                    try {
                      await onClearWebhooks();
                      setWebhookNotice('Cleared chat summary feed.');
                    } catch (err: any) {
                      setWebhookError(err?.message || 'Failed to clear chat summary feed.');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#12141c] hover:bg-slate-800 border border-slate-700 text-slate-400 hover:text-rose-300 font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Feed</span>
                </button>
              )}
            </div>

            {webhookNotice && (
              <span className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{webhookNotice}</span>
              </span>
            )}
          </div>

          {(webhookError || summaryError) && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span className="break-words">{webhookError || summaryError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                Existing Chat Summary Helper (`pushSummaryToDashboard`)
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(chatAppsScriptSnippet);
                  setCopiedChatScript(true);
                  setTimeout(() => setCopiedChatScript(false), 2000);
                }}
                className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer font-semibold"
              >
                {copiedChatScript ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedChatScript ? 'Copied Script' : 'Copy Chat Snippet'}</span>
              </button>
            </div>
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/30 p-3 text-[11px] text-cyan-200 leading-relaxed">
              <strong className="font-bold">FA Result Summary (strict filter):</strong> Google Chat Incoming Webhook URLs (<code className="text-cyan-300">messages?key=...&amp;token=...</code>) are <strong>send-only</strong> and cannot read messages back. In your Debugging App script, call <code className="text-cyan-300">pushFaResultSummaryOnly(payload)</code> so only messages containing <strong>&quot;FA RESULT SUMMARY&quot;</strong> are pushed to the dashboard and all other debugging messages are skipped.
            </div>
            <pre className="p-3 rounded-xl bg-[#0e1017] border border-slate-800 text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
              {chatAppsScriptSnippet}
            </pre>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
              Recent Documents in Firestore `chat_summaries` ({webhookSummaries.length})
            </span>
            {webhookSummaries.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No documents found in <code className="text-slate-300">chat_summaries</code> yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#12141c]">
                <table className="w-full text-left text-[11px] font-mono">
                  <thead>
                    <tr className="bg-[#1c202e] text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 px-2.5">Type</th>
                      <th className="py-1.5 px-2.5">Source</th>
                      <th className="py-1.5 px-2.5">Received At</th>
                      <th className="py-1.5 px-2.5">Title</th>
                      <th className="py-1.5 px-2.5">Doc ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {webhookSummaries.slice(0, 6).map((item) => (
                      <tr key={item.id} className="hover:bg-slate-800/30">
                        <td className="py-1.5 px-2.5 font-bold uppercase text-white">{item.type}</td>
                        <td className="py-1.5 px-2.5 text-emerald-300">{item.sourceName}</td>
                        <td className="py-1.5 px-2.5 text-slate-300">
                          {new Date(item.receivedAt).toLocaleTimeString()}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-200 max-w-[260px] truncate">
                          {item.title}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-500">{item.id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Confirmation Modal for Removing a Matrix Metric Item */}
      {confirmRemoveRow && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setConfirmRemoveRow(null)}
        >
          <div
            className="w-full max-w-md bg-[#181a24] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-800 bg-[#1c202e] flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white">Confirm Item Removal</h3>
                <p className="text-[11px] text-slate-400">
                  This action removes the metric from all {draftConfig.mappings.length} models.
                </p>
              </div>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-300 leading-relaxed">
                Are you sure you want to remove this metric item from{' '}
                <strong className="text-white">
                  {SECTION_HEADINGS[confirmRemoveRow.sectionType]}
                </strong>
                ?
              </p>

              <div className="rounded-xl bg-[#12141c] border border-slate-800 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">Label</span>
                  <span className="font-bold text-white truncate">{confirmRemoveRow.label}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">Field Key</span>
                  <span className="font-mono font-semibold text-amber-300 truncate">
                    {confirmRemoveRow.key}
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-slate-400">
                Remember: changes only apply live after you click <strong className="text-slate-200">Save Config</strong>.
              </p>
            </div>

            <div className="px-5 py-3 border-t border-slate-800 bg-[#1c202e] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveRow(null)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  handleMatrixRemoveRow(confirmRemoveRow.sectionType, confirmRemoveRow.key);
                  setConfirmRemoveRow(null);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Item</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Inline ACL Inspector Modal (Admin Only) */}
      {inspectingAclDocId && (() => {
        const snap = Object.values(firestoreSnapshots).find(
          (s) => s.docId === inspectingAclDocId
        );
        if (!snap) return null;
        const q = aclSearchQuery.trim().toLowerCase();
        const filteredEmails = q
          ? snap.allowedEmails.filter((em) => em.toLowerCase().includes(q))
          : snap.allowedEmails;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setInspectingAclDocId(null);
            }}
          >
            <div className="w-full max-w-lg rounded-2xl bg-[#181a24] border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
              <div className="px-5 py-3.5 border-b border-slate-800 bg-[#1c202e] flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-blue-400" />
                    <span>Firestore ACL — {snap.model} ({snap.project})</span>
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Visibility:{' '}
                    <span className="font-mono text-emerald-300">{snap.visibility}</span>
                    {' · '}
                    {snap.allowedEmails.length} email(s) stored in Firestore
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectingAclDocId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  aria-label="Close ACL modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto flex-1">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="email"
                      value={aclAddEmail}
                      onChange={(e) => {
                        setAclAddEmail(e.target.value);
                        setAclStatusMsg(null);
                        setAclErrorMsg(null);
                      }}
                      placeholder="Grant access: user@fih-foxconn.com"
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#12141c] border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      disabled={aclBusy || !aclAddEmail.trim()}
                      onClick={async () => {
                        const target = aclAddEmail.trim().toLowerCase();
                        setAclBusy(true);
                        setAclStatusMsg(null);
                        setAclErrorMsg(null);
                        try {
                          await addEmailToSnapshotAcl(snap.docId, snap.allowedEmails, target);
                          setDraftConfig((prev) => ({
                            ...prev,
                            extraAllowedEmails: Array.from(
                              new Set([...(prev.extraAllowedEmails || []), target])
                            ),
                          }));
                          setAclAddEmail('');
                          setAclStatusMsg(
                            `Added ${target} to ${snap.model} now. Click Save & Publish Config and re-copy Apps Script so future syncs keep it.`
                          );
                        } catch (err: any) {
                          setAclErrorMsg(err?.message || 'Could not update ACL.');
                        } finally {
                          setAclBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      {aclBusy ? 'Adding...' : '+ Add Now'}
                    </button>
                  </div>
                  {aclStatusMsg && (
                    <p className="text-[11px] text-emerald-300">{aclStatusMsg}</p>
                  )}
                  {aclErrorMsg && (
                    <p className="text-[11px] text-rose-400">{aclErrorMsg}</p>
                  )}
                </div>

                <input
                  type="text"
                  value={aclSearchQuery}
                  onChange={(e) => setAclSearchQuery(e.target.value)}
                  placeholder="Search email (e.g. trangdx or huongnt01)..."
                  className="w-full px-3 py-2 rounded-lg bg-[#12141c] border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                />

                {filteredEmails.length === 0 ? (
                  <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-300">
                    {q
                      ? `No match for "${aclSearchQuery.trim()}" in ${snap.model}'s allowedEmails.`
                      : 'allowedEmails is empty in Firestore for this model.'}
                  </div>
                ) : (
                  <div className="rounded-xl bg-[#12141c] border border-slate-800 divide-y divide-slate-800/80 max-h-72 overflow-y-auto">
                    {filteredEmails.map((em) => (
                      <div
                        key={em}
                        className="px-3 py-1.5 text-[11px] font-mono text-slate-200 flex items-center justify-between"
                      >
                        <span className="truncate">{em}</span>
                        {em !== em.toLowerCase() && (
                          <span className="text-[10px] text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded shrink-0 ml-2">
                            UPPERCASE
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="px-5 py-2.5 border-t border-slate-800 bg-[#1c202e] flex justify-end">
                <button
                  type="button"
                  onClick={() => setInspectingAclDocId(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
