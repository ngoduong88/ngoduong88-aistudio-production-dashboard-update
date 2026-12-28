import { useState, useEffect, useCallback } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './googleAuth';
import {
  LiveModelYieldData,
  LiveSourceModuleData,
  ModelSheetMapping,
  SpreadsheetLinkConfig,
  YieldTriplet,
  extractSpreadsheetId,
  hasModelConfiguredChartSeries,
  isChartSeriesField,
  isNpiStage,
  isNpiYieldField,
  isThreeCellRange,
  isYieldTripletObject,
  normalizePhase,
  normalizeSpreadsheetConfig,
  parseSheetInteger,
  parseSheetPercent,
  parseWeeklyTrendJson,
  parseYieldTriplet,
  resolveEffectiveSourceUrl,
  resolvePrimaryDailyYieldKey,
  sanitizeModelDocId,
  syncLegacyMirrorFields,
} from './googleSheetsService';

export interface FirestoreModelSnapshotRecord {
  docId: string;
  model: string;
  project: string;
  phase: 'MP' | 'Proto' | 'EVT' | 'DVT' | 'PVT';
  targetYield: number;
  color: string;
  status: 'Optimal' | 'Warning' | 'Alert' | 'Locked';
  visibility: 'sheet_viewers' | 'factory_ops';
  allowedEmailsCount: number;
  allowedEmails: string[];
  dailyYield: number | null;
  cosmeticYield: number | null;
  functionYield: number | null;
  yieldCUM: number | null;
  inputQty: number | null;
  plusUnits: number | null;
  minusUnits: number | null;
  wipUnits: number | null;
  topIssueText: string;
  sources: LiveSourceModuleData[];
  rawCells: Record<string, string>;
  syncedBy: string;
  updatedAtIso: string;
}

function toFiniteNumberOrNull(v: any): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

function normalizeSnapshotDoc(
  docId: string,
  data: Record<string, any>
): FirestoreModelSnapshotRecord {
  let updatedAtIso = new Date().toISOString();
  if (data.updatedAt instanceof Timestamp) {
    updatedAtIso = data.updatedAt.toDate().toISOString();
  } else if (typeof data.updatedAt?.toDate === 'function') {
    updatedAtIso = data.updatedAt.toDate().toISOString();
  } else if (typeof data.updatedAt === 'string') {
    updatedAtIso = data.updatedAt;
  }

  const rawSources: any[] = Array.isArray(data.sources) ? data.sources : [];
  const allRawCells: Record<string, string> = {};
  const sources: LiveSourceModuleData[] = rawSources.map((src: any, idx: number) => {
    const rawCellsObj =
      src?.rawCells && typeof src.rawCells === 'object' ? src.rawCells : {};
    const sheetName = String(src?.sheetName || 'Sheet1');
    Object.entries(rawCellsObj).forEach(([cell, val]) => {
      allRawCells[`${sheetName}!${cell}`] = String(val ?? '');
    });
    const rawValues = src?.values && typeof src.values === 'object' ? src.values : {};
    const normalizedValues: Record<string, string | number | YieldTriplet | null> = {};
    Object.entries(rawValues).forEach(([k, v]) => {
      const is2dTable =
        typeof v === 'string' &&
        ((v.includes('|') && /\r?\n/.test(v)) ||
          v.split(/\r?\n|\|/).length >= 4 ||
          (v.includes('|') && v.split('|').length === 2));
      if (k !== 'topIssue' && !isChartSeriesField(k) && !isNpiYieldField(k) && !is2dTable) {
        const parsedTrip = parseYieldTriplet(v);
        if (parsedTrip) {
          normalizedValues[k] = parsedTrip;
          return;
        }
      }
      normalizedValues[k] = v as string | number | null;
    });
    return {
      sourceId: String(src?.sourceId || `src_${idx}`),
      sourceType: src?.sourceType || 'custom',
      label: String(src?.label || 'Excel Source'),
      sheetName,
      spreadsheetId: src?.spreadsheetId ? String(src.spreadsheetId) : null,
      status: 'Synced',
      values: normalizedValues,
      rawCells: rawCellsObj,
    };
  });

  const statusRaw = String(data.status || 'Optimal');
  const status: FirestoreModelSnapshotRecord['status'] =
    statusRaw === 'Optimal' || statusRaw === 'Warning' || statusRaw === 'Alert' || statusRaw === 'Locked'
      ? statusRaw
      : 'Optimal';

  return {
    docId,
    model: String(data.model || docId).toUpperCase(),
    project: String(data.project || 'P26'),
    phase: normalizePhase(data.phase),
    targetYield: typeof data.targetYield === 'number' ? data.targetYield : 98.0,
    color: typeof data.color === 'string' && data.color ? data.color : '#3b82f6',
    status,
    visibility: data.visibility === 'factory_ops' ? 'factory_ops' : 'sheet_viewers',
    allowedEmailsCount: Array.isArray(data.allowedEmails) ? data.allowedEmails.length : 0,
    allowedEmails: Array.isArray(data.allowedEmails)
      ? data.allowedEmails.map((em: unknown) => String(em || '').trim()).filter(Boolean)
      : [],
    dailyYield: toFiniteNumberOrNull(data.dailyYield),
    cosmeticYield: toFiniteNumberOrNull(data.cosmeticYield),
    functionYield: toFiniteNumberOrNull(data.functionYield),
    yieldCUM: toFiniteNumberOrNull(data.yieldCUM),
    inputQty: toFiniteNumberOrNull(data.inputQty),
    plusUnits: toFiniteNumberOrNull(data.plusUnits),
    minusUnits: toFiniteNumberOrNull(data.minusUnits),
    wipUnits: toFiniteNumberOrNull(data.wipUnits),
    topIssueText: typeof data.topIssueText === 'string' ? data.topIssueText : '',
    sources,
    rawCells: allRawCells,
    syncedBy: String(data.syncedBy || 'Apps Script Yield Bot'),
    updatedAtIso,
  };
}

export function mergeConfigWithFirestoreSnapshots(
  config: SpreadsheetLinkConfig,
  snapshotsByDocId: Record<string, FirestoreModelSnapshotRecord>
): LiveModelYieldData[] {
  return config.mappings.map((mapping) => {
    const docId = sanitizeModelDocId(mapping.model);
    const snap = snapshotsByDocId[docId];
    const cleanMapping = syncLegacyMirrorFields(mapping);

    if (!snap) {
      return {
        ...cleanMapping,
        dailyYield: null,
        cosmeticYield: null,
        functionYield: null,
        yieldCUM: null,
        inputQty: null,
        plusUnits: null,
        minusUnits: null,
        wipUnits: null,
        topIssueText: null,
        sourceResults: cleanMapping.sources.map((src) => ({
          sourceId: src.id,
          sourceType: src.sourceType,
          label: src.label,
          sheetName: src.sheetName,
          spreadsheetId: extractSpreadsheetId(resolveEffectiveSourceUrl(cleanMapping, src, config)),
          status: 'Unlinked',
          values: {},
          rawCells: {},
        })),
        rawCells: {},
        status: 'Locked',
        syncSource: 'none',
        errorMessage: 'Waiting for Apps Script sync or Google Sheets authorization',
      };
    }

    let dailyYield = snap.dailyYield;
    let cosmeticYield = snap.cosmeticYield;
    let functionYield = snap.functionYield;
    let yieldCUM = snap.yieldCUM;
    let fatpTargetOverride: number | null = null;

    const toPctNum = (v: unknown): number | null => {
      if (isYieldTripletObject(v)) {
        return v.total ?? v.cosmetic ?? v.function ?? null;
      }
      if (typeof v === 'number' && Number.isFinite(v)) {
        return v > 0 && v <= 1.05 ? Number((v * 100).toFixed(2)) : Number(v.toFixed(2));
      }
      if (typeof v === 'string') return parseSheetPercent(v);
      return null;
    };

    const mergedSources: LiveSourceModuleData[] = snap.sources.map((snapSrc) => {
      const cfgSrc =
        cleanMapping.sources.find((s) => s.id === snapSrc.sourceId) ||
        cleanMapping.sources.find((s) => s.sourceType === snapSrc.sourceType);
      if (!cfgSrc) return snapSrc;

      const nextValues: Record<string, string | number | YieldTriplet | null> = {
        ...(snapSrc.values || {}),
      };

      cfgSrc.fields.forEach((field) => {
        const cleanCell = field.cellRef.trim().toUpperCase().replace(/\$/g, '');
        const isChartField =
          isChartSeriesField(field.key, field.label, field.valueType) &&
          (field.cellRef.includes(',') ||
            field.key.toLowerCase().includes('chart') ||
            field.label.toLowerCase().includes('chart') ||
            (field.cellRef.includes(':') && !isThreeCellRange(cleanCell)));
        const isNpiTableField =
          !isChartField &&
          isNpiStage(cleanMapping.stage) &&
          (isNpiYieldField(field.key, field.label, field.cellRef) ||
            (typeof nextValues[field.key] === 'string' &&
              (String(nextValues[field.key]).includes('|') && /\r?\n/.test(String(nextValues[field.key])))));
        const isTripletField =
          !isChartField &&
          !isNpiTableField &&
          (field.valueType === 'yield_group' ||
            (field.key !== 'topIssue' &&
              field.valueType !== 'number' &&
              isThreeCellRange(cleanCell)));

        const rawCellVal = cleanCell
          ? snapSrc.rawCells?.[cleanCell] ??
            snapSrc.rawCells?.[field.key] ??
            snap.rawCells?.[`${snapSrc.sheetName}!${cleanCell}`] ??
            snap.rawCells?.[`${cfgSrc.sheetName}!${cleanCell}`] ??
            snap.rawCells?.[`${snapSrc.sheetName}!${field.key}`]
          : undefined;

        if (isChartField || isNpiTableField) {
          const existingVal = nextValues[field.key];
          const existingStr = typeof existingVal === 'string' ? existingVal : '';
          const shouldReplaceWithRaw =
            !existingStr ||
            typeof existingVal === 'number' ||
            (typeof rawCellVal === 'string' &&
              rawCellVal.trim().length > 0 &&
              (rawCellVal.includes('|') || /\r?\n/.test(rawCellVal)) &&
              !existingStr.includes('|') &&
              !/\r?\n/.test(existingStr));
          if (shouldReplaceWithRaw && rawCellVal !== undefined && rawCellVal !== '') {
            nextValues[field.key] = rawCellVal;
          }
          return;
        }

        if (isTripletField) {
          const existingVal = nextValues[field.key];
          const fromExisting = parseYieldTriplet(existingVal, cleanCell, false);
          const fromRawCell = parseYieldTriplet(
            rawCellVal,
            cleanCell,
            field.valueType === 'yield_group' || isThreeCellRange(cleanCell)
          );
          const resolved = fromExisting || fromRawCell;
          if (resolved) {
            nextValues[field.key] = resolved;
          }
          return;
        }

        if (
          (nextValues[field.key] === undefined ||
            nextValues[field.key] === null ||
            nextValues[field.key] === '') &&
          cleanCell &&
          !cleanCell.includes(':') &&
          !cleanCell.includes(',')
        ) {
          if (rawCellVal !== undefined && rawCellVal !== '') {
            if (field.valueType === 'percent') {
              const p = parseSheetPercent(rawCellVal);
              if (p !== null) nextValues[field.key] = p;
            } else if (field.valueType === 'number') {
              const n = parseSheetInteger(rawCellVal);
              if (n !== null) nextValues[field.key] = n;
            } else {
              nextValues[field.key] = rawCellVal;
            }
          }
        }
      });

      if (cfgSrc.sourceType === 'fatp_yield') {
        const isMatrixStr = (v: unknown) =>
          typeof v === 'string' && ((v.includes('|') && /\r?\n/.test(v)) || v.split(/\r?\n|\|/).length >= 4);

        const primaryKey = resolvePrimaryDailyYieldKey(cfgSrc.fields);
        const primaryVal = primaryKey ? nextValues[primaryKey] : undefined;
        if (isYieldTripletObject(primaryVal)) {
          if (primaryVal.total !== null) dailyYield = primaryVal.total;
          const hasSeparateCosmetic = cfgSrc.fields.some(
            (f) => f.key === 'cosmeticYield' && f.cellRef.trim().length > 0
          );
          const hasSeparateFunction = cfgSrc.fields.some(
            (f) => f.key === 'functionYield' && f.cellRef.trim().length > 0
          );
          if (!hasSeparateCosmetic || cosmeticYield === null) {
            if (primaryVal.cosmetic !== null) cosmeticYield = primaryVal.cosmetic;
          }
          if (!hasSeparateFunction || functionYield === null) {
            if (primaryVal.function !== null) functionYield = primaryVal.function;
          }
        } else if (typeof primaryVal === 'number' && dailyYield === null) {
          dailyYield = primaryVal;
        }

        const targetCandidate =
          nextValues.fatpYieldTarget ??
          Object.entries(nextValues).find(([k]) => k.toLowerCase() === 'fatpyieldtarget')?.[1];
        const parsedTarget = toPctNum(targetCandidate);
        if (parsedTarget !== null) fatpTargetOverride = parsedTarget;

        const cumCandidate =
          nextValues.fatpYieldCum ??
          nextValues.fatpCum ??
          nextValues.cumYield ??
          Object.entries(nextValues).find(
            ([k, v]) =>
              v !== null &&
              v !== undefined &&
              v !== '' &&
              !isMatrixStr(v) &&
              ['fatpyieldcum', 'fatpcum', 'cumyield', 'yieldcum'].includes(k.toLowerCase())
          )?.[1];
        if (!isMatrixStr(cumCandidate)) {
          const parsedCum = toPctNum(cumCandidate);
          if (parsedCum !== null) {
            yieldCUM = parsedCum;
          }
        }
      }

      return {
        ...snapSrc,
        values: nextValues,
      };
    });

    const effectiveTarget =
      (typeof cleanMapping.targetYield === 'number' && Number.isFinite(cleanMapping.targetYield)
        ? cleanMapping.targetYield
        : null) ??
      fatpTargetOverride ??
      snap.targetYield ??
      98.0;
    let resolvedStatus = snap.status;
    if (dailyYield !== null) {
      if (dailyYield < effectiveTarget - 1.0) resolvedStatus = 'Alert';
      else if (dailyYield < effectiveTarget) resolvedStatus = 'Warning';
      else resolvedStatus = 'Optimal';
    }

    let weeklyTrend = null;
    let weeklyTrendError: string | null = null;
    const usesChartSeries = hasModelConfiguredChartSeries(cleanMapping);
    const hasWeeklyTabCfg = Boolean(
      cleanMapping.weeklyTrendSheet && cleanMapping.weeklyTrendSheet.trim()
    );
    if (!usesChartSeries && hasWeeklyTabCfg) {
      for (const s of mergedSources) {
        if (s.values?.weeklyTrendJson) {
          const parsedTrend = parseWeeklyTrendJson(
            s.values.weeklyTrendJson,
            s.sheetName || cleanMapping.weeklyTrendSheet || 'Weekly Yield Report'
          );
          if (parsedTrend) {
            weeklyTrend = parsedTrend;
            weeklyTrendError = null;
            break;
          }
        }
        if (
          !weeklyTrendError &&
          typeof s.values?.weeklyTrendError === 'string' &&
          s.values.weeklyTrendError
        ) {
          weeklyTrendError = s.values.weeklyTrendError;
        }
      }
    }

    return {
      ...cleanMapping,
      project: snap.project || cleanMapping.project,
      stage: cleanMapping.stage || snap.phase,
      targetYield: effectiveTarget,
      color: snap.color || cleanMapping.color,
      dailyYield,
      cosmeticYield,
      functionYield,
      yieldCUM,
      inputQty: snap.inputQty,
      plusUnits: snap.plusUnits,
      minusUnits: snap.minusUnits,
      wipUnits: snap.wipUnits,
      topIssueText: snap.topIssueText || null,
      weeklyTrend,
      weeklyTrendError,
      sourceResults: mergedSources,
      rawCells: snap.rawCells,
      status: resolvedStatus,
      syncSource: 'firestore',
      lastSyncedIso: snap.updatedAtIso,
      allowedEmailsCount: snap.allowedEmailsCount,
    };
  });
}

export async function loadSharedYieldConfigFromFirestore(
  isAdminUser: boolean
): Promise<Partial<SpreadsheetLinkConfig> | null> {
  if (!auth.currentUser) return null;
  try {
    const configSnap = await getDoc(doc(db, 'app_configs', 'yield_config'));
    if (!configSnap.exists()) return null;
    const data = configSnap.data();

    let extraAllowedEmails: string[] = [];
    if (isAdminUser) {
      try {
        const privSnap = await getDoc(doc(db, 'admin_private', 'yield_access'));
        if (privSnap.exists() && Array.isArray(privSnap.data()?.extraAllowedEmails)) {
          extraAllowedEmails = privSnap.data().extraAllowedEmails;
        }
      } catch {
        // Ignore if not yet initialized
      }
    }

    return normalizeSpreadsheetConfig({
      ...data,
      extraAllowedEmails,
    });
  } catch (err) {
    console.warn('Could not read shared yield_config:', err);
    return null;
  }
}

export function subscribeSharedYieldConfigFromFirestore(
  isAdminUser: boolean,
  onConfig: (cfg: Partial<SpreadsheetLinkConfig>) => void
): () => void {
  if (!auth.currentUser) return () => {};
  const configRef = doc(db, 'app_configs', 'yield_config');
  return onSnapshot(
    configRef,
    async (configSnap) => {
      if (!configSnap.exists()) return;
      const data = configSnap.data();
      let extraAllowedEmails: string[] = [];
      if (isAdminUser) {
        try {
          const privSnap = await getDoc(doc(db, 'admin_private', 'yield_access'));
          if (privSnap.exists() && Array.isArray(privSnap.data()?.extraAllowedEmails)) {
            extraAllowedEmails = privSnap.data().extraAllowedEmails;
          }
        } catch {
          // Ignore if not yet initialized
        }
      }
      onConfig(
        normalizeSpreadsheetConfig({
          ...data,
          extraAllowedEmails,
        })
      );
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, 'app_configs/yield_config');
    }
  );
}

export async function saveYieldConfigToFirestore(config: SpreadsheetLinkConfig): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in as Admin to publish config.');

  const normalized = normalizeSpreadsheetConfig(config);
  // Strip any personal emails from public shared app_configs/yield_config (PII isolation)
  const publicPayload = {
    version: 2,
    accessMode: normalized.accessMode,
    p26SpreadsheetUrl: String(normalized.p26SpreadsheetUrl || '').slice(0, 500),
    p27SpreadsheetUrl: String(normalized.p27SpreadsheetUrl || '').slice(0, 500),
    mappings: normalized.mappings.slice(0, 60).map((m) => ({
      model: m.model.slice(0, 60),
      fullName: m.fullName.slice(0, 120),
      project: m.project.slice(0, 60),
      stage: m.stage,
      targetYield: Number(m.targetYield) || 98.0,
      ...(typeof m.cgTargetYield === 'number' && Number.isFinite(m.cgTargetYield)
        ? { cgTargetYield: Number(m.cgTargetYield) }
        : {}),
      ...(typeof m.bgTargetYield === 'number' && Number.isFinite(m.bgTargetYield)
        ? { bgTargetYield: Number(m.bgTargetYield) }
        : {}),
      ...(typeof m.weeklyTrendSheet === 'string' && m.weeklyTrendSheet.trim()
        ? { weeklyTrendSheet: m.weeklyTrendSheet.trim().slice(0, 120) }
        : {}),
      ...(typeof m.weeklyTrendSpreadsheetUrl === 'string' && m.weeklyTrendSpreadsheetUrl.trim()
        ? { weeklyTrendSpreadsheetUrl: m.weeklyTrendSpreadsheetUrl.trim().slice(0, 500) }
        : {}),
      color: String(m.color || '#3b82f6').slice(0, 32),
      sheetName: String(m.sheetName || m.model).slice(0, 120),
      dailyYieldCell: String(m.dailyYieldCell || '').slice(0, 40),
      cosmeticCell: String(m.cosmeticCell || '').slice(0, 40),
      functionCell: String(m.functionCell || '').slice(0, 40),
      cumYieldCell: String(m.cumYieldCell || '').slice(0, 40),
      inputCell: String(m.inputCell || '').slice(0, 40),
      plusCell: String(m.plusCell || '').slice(0, 40),
      minusCell: String(m.minusCell || '').slice(0, 40),
      wipCell: String(m.wipCell || '').slice(0, 40),
      sources: m.sources.slice(0, 12).map((s) => ({
        id: String(s.id).slice(0, 80),
        sourceType: s.sourceType,
        label: String(s.label).slice(0, 120),
        spreadsheetUrl: String(s.spreadsheetUrl || '').slice(0, 500),
        sheetName: String(s.sheetName || '').slice(0, 120),
        fields: s.fields.slice(0, 80).map((f) => ({
          id: String(f.id).slice(0, 80),
          key: String(f.key).slice(0, 60),
          label: String(f.label).slice(0, 80),
          cellRef: String(f.cellRef || '').slice(0, 400),
          valueType: f.valueType,
        })),
      })),
    })),
    updatedByUid: user.uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'app_configs', 'yield_config'), publicPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'app_configs/yield_config');
  }

  // Isolate extraAllowedEmails in admin_private/yield_access
  try {
    const cleanEmails = Array.from(
      new Set(
        (normalized.extraAllowedEmails || [])
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
      )
    ).slice(0, 100);

    await setDoc(doc(db, 'admin_private', 'yield_access'), {
      extraAllowedEmails: cleanEmails,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'admin_private/yield_access');
  }
}

export async function pushTestYieldSnapshotToFirestore(
  mapping: ModelSheetMapping,
  config: SpreadsheetLinkConfig
): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in as Admin.');

  const docId = sanitizeModelDocId(mapping.model);
  const dailyYield = Number((mapping.targetYield + 0.35).toFixed(2));
  const allowedEmails = Array.from(
    new Set(
      [
        user.email?.toLowerCase() || 'duongnv2@fih-foxconn.com',
        ...(config.extraAllowedEmails || []),
      ]
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  ).slice(0, 180);

  const sampleTop5 = [
    { station: 'FATP-RF-WIFIBT', failRate: 0.12, yieldRate: 99.88, defectQty: 8, inputQty: 6468, retestPassRate: 0.11, ntfRate: 0.05 },
    { station: 'SA-AIRLK-1PT', failRate: 0.12, yieldRate: 99.88, defectQty: 8, inputQty: 6563, retestPassRate: 0.41, ntfRate: 0.12 },
    { station: 'FATP-USB', failRate: 0.11, yieldRate: 99.89, defectQty: 7, inputQty: 6349, retestPassRate: 0.18, ntfRate: 0.12 },
    { station: 'SA-REFLASH', failRate: 0.08, yieldRate: 99.92, defectQty: 5, inputQty: 6477, retestPassRate: 0.15, ntfRate: 0.08 },
    { station: 'CQDM', failRate: 0.08, yieldRate: 99.92, defectQty: 5, inputQty: 6614, retestPassRate: 0.05, ntfRate: 0.03 },
  ];
  const sampleTop5Json = JSON.stringify(sampleTop5);

  const sourcesPayload = mapping.sources.map((src) => {
    const values: Record<string, any> = {};
    const rawCells: Record<string, string> = {};
    src.fields.forEach((f) => {
      const ref = f.cellRef.trim().toUpperCase() || f.key;
      if (f.key === 'topIssue') {
        values[f.key] = sampleTop5Json;
        rawCells[ref] = sampleTop5Json;
      } else if (
        f.valueType === 'yield_group' ||
        ((f.valueType === 'percent' || f.valueType === 'range') && isThreeCellRange(f.cellRef))
      ) {
        const cosVal = Number((mapping.targetYield + 0.45).toFixed(2));
        const funcVal = Number((mapping.targetYield + 0.2).toFixed(2));
        const totVal = f.key === 'dailyYield' ? dailyYield : Number((mapping.targetYield + 0.12).toFixed(2));
        values[f.key] = { cosmetic: cosVal, function: funcVal, total: totVal };
        rawCells[ref] = `${cosVal}%\n${funcVal}%\n${totVal}%`;
      } else if (f.valueType === 'percent') {
        const val = f.key === 'dailyYield' ? dailyYield : Number((mapping.targetYield + 0.1).toFixed(2));
        values[f.key] = val;
        rawCells[ref] = `${val}%`;
      } else if (f.valueType === 'number') {
        const val = src.sourceType === 'fatp_wip' ? 142 : 1250;
        values[f.key] = val;
        rawCells[ref] = String(val);
      } else {
        const txt = `Sample ${f.label} (${mapping.model})`;
        values[f.key] = txt;
        rawCells[ref] = txt;
      }
    });

    return {
      sourceId: src.id,
      sourceType: src.sourceType,
      label: src.label,
      sheetName: src.sheetName,
      spreadsheetId: extractSpreadsheetId(resolveEffectiveSourceUrl(mapping, src, config)) || 'test-sheet',
      values,
      rawCells,
    };
  });

  const payload = {
    model: mapping.model.slice(0, 60),
    project: mapping.project.slice(0, 60),
    phase: mapping.stage,
    targetYield: Number(mapping.targetYield) || 98.0,
    color: String(mapping.color || '#3b82f6').slice(0, 32),
    status: 'Optimal',
    visibility: config.accessMode,
    allowedEmails,
    dailyYield,
    cosmeticYield: Number((mapping.targetYield + 0.45).toFixed(2)),
    functionYield: Number((mapping.targetYield + 0.2).toFixed(2)),
    yieldCUM: Number((mapping.targetYield - 0.15).toFixed(2)),
    inputQty: 1850,
    plusUnits: 1828,
    minusUnits: 22,
    wipUnits: 142,
    topIssueText: sampleTop5Json,
    sources: sourcesPayload,
    syncedBy: 'Admin Test Push',
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'yield_snapshots', docId), payload);
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `yield_snapshots/${docId}`);
  }
}

export async function deleteYieldSnapshotFromFirestore(modelCode: string): Promise<void> {
  const docId = sanitizeModelDocId(modelCode);
  try {
    await deleteDoc(doc(db, 'yield_snapshots', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `yield_snapshots/${docId}`);
  }
}

export async function addEmailToSnapshotAcl(
  docId: string,
  currentEmails: string[],
  rawEmail: string
): Promise<string[]> {
  const cleaned = rawEmail.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@') || cleaned.length > 120) {
    throw new Error('Please enter a valid email address.');
  }
  const merged = Array.from(
    new Set([...currentEmails.map((e) => e.trim().toLowerCase()).filter(Boolean), cleaned])
  );
  if (merged.length > 200) {
    throw new Error('ACL limit reached (200 emails per model in firestore.rules).');
  }
  try {
    await updateDoc(doc(db, 'yield_snapshots', docId), {
      allowedEmails: merged,
      updatedAt: serverTimestamp(),
    });
    return merged;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `yield_snapshots/${docId}`);
  }
}

export function useFirestoreYieldSnapshots(
  googleUser: FirebaseUser | null,
  isAdminUser: boolean,
  modelDocIdsKey = ''
) {
  const [snapshotsByDocId, setSnapshotsByDocId] = useState<
    Record<string, FirestoreModelSnapshotRecord>
  >({});
  const [firestoreYieldStatus, setFirestoreYieldStatus] = useState<'idle' | 'connecting' | 'live'>('idle');

  const userUid = googleUser?.uid || null;
  const userEmailLower = googleUser?.email?.trim().toLowerCase() || '';

  useEffect(() => {
    if (!userUid || !googleUser?.emailVerified) {
      setSnapshotsByDocId({});
      setFirestoreYieldStatus('idle');
      return;
    }

    setFirestoreYieldStatus('connecting');
    const colPath = 'yield_snapshots';

    if (isAdminUser) {
      const qAll = query(collection(db, colPath), limit(60));
      const unsub = onSnapshot(
        qAll,
        (snap) => {
          const next: Record<string, FirestoreModelSnapshotRecord> = {};
          snap.docs.forEach((d) => {
            next[d.id] = normalizeSnapshotDoc(d.id, d.data());
          });
          setSnapshotsByDocId(next);
          setFirestoreYieldStatus('live');
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, colPath);
        }
      );
      return () => unsub();
    }

    // Standard verified viewer: subscribe per known model document ID instead of a
    // collection list query so Firestore Security Rules evaluate `allow get` on each
    // model individually. This prevents the entire dashboard from failing with
    // `permission-denied` when a query cannot statically prove `visibility` + `allowedEmails`,
    // and lets authorized models (e.g. P26) load live even when others (e.g. P27) are locked.
    const docIds = modelDocIdsKey
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id))
      .slice(0, 60);

    if (docIds.length === 0) {
      setSnapshotsByDocId({});
      setFirestoreYieldStatus('live');
      return;
    }

    const bucket: Record<string, FirestoreModelSnapshotRecord> = {};
    let settledCount = 0;
    const settledSet = new Set<string>();
    const markSettled = (id: string) => {
      if (!settledSet.has(id)) {
        settledSet.add(id);
        settledCount += 1;
      }
      setSnapshotsByDocId({ ...bucket });
      if (settledCount >= docIds.length) {
        setFirestoreYieldStatus('live');
      }
    };

    const unsubscribers = docIds.map((docId) =>
      onSnapshot(
        doc(db, colPath, docId),
        (snap) => {
          if (snap.exists()) {
            bucket[snap.id] = normalizeSnapshotDoc(snap.id, snap.data());
          } else {
            console.warn(`[YieldACL] Document not found: ${colPath}/${docId}`);
            delete bucket[docId];
          }
          markSettled(docId);
        },
        (err: any) => {
          // A user may legitimately lack access to some models (e.g. P27) while having
          // access to others (e.g. P26). Keep only unauthorized models locked cleanly.
          delete bucket[docId];
          if (err?.code === 'permission-denied') {
            console.warn(
              `[YieldACL] Denied ${colPath}/${docId} for ${userEmailLower} (check model allowedEmails / visibility / Whitelist)`
            );
            markSettled(docId);
            return;
          }
          console.error(`Firestore Error (${colPath}/${docId}):`, err);
          markSettled(docId);
        }
      )
    );

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [userUid, userEmailLower, googleUser?.emailVerified, isAdminUser, modelDocIdsKey]);

  const clearOrphanSnapshot = useCallback(async (modelCode: string) => {
    await deleteYieldSnapshotFromFirestore(modelCode);
  }, []);

  return {
    snapshotsByDocId,
    firestoreYieldStatus,
    clearOrphanSnapshot,
  };
}
