import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  ScanEye,
  ShieldCheck,
  FolderOpen,
  Image as ImageIcon,
  Upload,
  Loader2,
  CheckCircle2,
  XCircle,
  HelpCircle,
  AlertTriangle,
  ExternalLink,
  Download,
  KeyRound,
} from 'lucide-react';
import { authorizeAdminDriveAccess } from '../services/googleAuth';

export interface AoiInspectionResultItem {
  id: string;
  name: string;
  webViewLink?: string;
  verdict: 'OK' | 'NG' | 'UNCERTAIN' | 'ERROR';
  confidence: number;
  defectCategory: string;
  summary: string;
  details: string;
  areaChecked: string;
  errorMessage?: string;
}

interface LocalUploadedImage {
  name: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
}

interface AoiInspectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  isLightTheme?: boolean;
  userEmail?: string | null;
  googleAccessToken?: string | null;
}

const STORAGE_KEY = 'fih_aoi_inspection_draft';

function readFileAsBase64(file: File): Promise<LocalUploadedImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      resolve({
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        base64,
        sizeBytes: file.size,
      });
    };
    reader.onerror = () => reject(new Error(`Failed to read file ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function escapeCsvCell(value: string | number): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const AoiInspectionModal: React.FC<AoiInspectionModalProps> = ({
  isOpen,
  onClose,
  isLightTheme = false,
  userEmail = null,
  googleAccessToken = null,
}) => {
  const loadDraft = () => {
    if (typeof window === 'undefined') return {};
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
      return {};
    }
  };

  const initialDraft = loadDraft();
  const [okImageUrl, setOkImageUrl] = useState<string>(initialDraft.okImageUrl || '');
  const [ngImageUrl, setNgImageUrl] = useState<string>(initialDraft.ngImageUrl || '');
  const [folderUrl, setFolderUrl] = useState<string>(initialDraft.folderUrl || '');
  const [inspectionArea, setInspectionArea] = useState<string>(initialDraft.inspectionArea || '');
  const [maxImages, setMaxImages] = useState<number>(6);
  const [language, setLanguage] = useState<'vi' | 'en'>('vi');

  // Optional local uploads for instant testing without Drive OAuth
  const [okUpload, setOkUpload] = useState<LocalUploadedImage | null>(null);
  const [ngUpload, setNgUpload] = useState<LocalUploadedImage | null>(null);
  const [targetUploads, setTargetUploads] = useState<LocalUploadedImage[]>([]);

  const [driveToken, setDriveToken] = useState<string | null>(null);
  const [authorizingDrive, setAuthorizingDrive] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<AoiInspectionResultItem[]>([]);
  const [metaSummary, setMetaSummary] = useState<{
    totalFound: number;
    inspected: number;
    modelUsed: string;
    durationMs: number;
  } | null>(null);

  const okFileRef = useRef<HTMLInputElement | null>(null);
  const ngFileRef = useRef<HTMLInputElement | null>(null);
  const targetFilesRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ okImageUrl, ngImageUrl, folderUrl, inspectionArea })
    );
  }, [okImageUrl, ngImageUrl, folderUrl, inspectionArea]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, running, onClose]);

  if (!isOpen) return null;

  const isLight = isLightTheme;
  const effectiveToken = driveToken || null;

  const handleAuthorizeDrive = async () => {
    setErrorMsg(null);
    setAuthorizingDrive(true);
    try {
      const token = await authorizeAdminDriveAccess(userEmail);
      setDriveToken(token);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not authorize Google Drive access.');
    } finally {
      setAuthorizingDrive(false);
    }
  };

  const handleOkFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg('OK reference image must be smaller than 6 MB.');
      return;
    }
    try {
      const parsed = await readFileAsBase64(file);
      setOkUpload(parsed);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load OK image.');
    }
    e.target.value = '';
  };

  const handleNgFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg('NG reference image must be smaller than 6 MB.');
      return;
    }
    try {
      const parsed = await readFileAsBase64(file);
      setNgUpload(parsed);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load NG image.');
    }
    e.target.value = '';
  };

  const handleTargetFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 12);
    if (files.length === 0) return;
    try {
      const loaded: LocalUploadedImage[] = [];
      for (const f of files) {
        if (f.size > 6 * 1024 * 1024) continue;
        loaded.push(await readFileAsBase64(f));
      }
      setTargetUploads(loaded);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load target images.');
    }
    e.target.value = '';
  };

  const handleRunInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!okUpload && !okImageUrl.trim()) {
      setErrorMsg(
        language === 'vi'
          ? 'Vui lòng dán link ảnh mẫu OK hoặc upload file ảnh OK.'
          : 'Please provide an OK reference image link or upload a file.'
      );
      return;
    }
    if (targetUploads.length === 0 && !folderUrl.trim()) {
      setErrorMsg(
        language === 'vi'
          ? 'Vui lòng dán link Drive folder chứa ảnh cần kiểm tra hoặc upload ảnh.'
          : 'Please provide a Google Drive folder link or upload target images.'
      );
      return;
    }
    if (!inspectionArea.trim()) {
      setErrorMsg(
        language === 'vi'
          ? 'Vui lòng mô tả vùng / tiêu chí cần kiểm tra (vd: USB connector, U2301...).'
          : 'Please describe the area and inspection criteria.'
      );
      return;
    }

    setRunning(true);
    setResults([]);
    setMetaSummary(null);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const bearer = effectiveToken || googleAccessToken;
      if (bearer) {
        headers['Authorization'] = `Bearer ${bearer}`;
      }

      const res = await fetch('/api/aoi/inspect', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          adminEmail: userEmail || '',
          okImageUrl: okUpload ? '' : okImageUrl.trim(),
          okImageData: okUpload
            ? { mimeType: okUpload.mimeType, base64: okUpload.base64, name: okUpload.name }
            : null,
          ngImageUrl: ngUpload ? '' : ngImageUrl.trim(),
          ngImageData: ngUpload
            ? { mimeType: ngUpload.mimeType, base64: ngUpload.base64, name: ngUpload.name }
            : null,
          folderUrl: targetUploads.length > 0 ? '' : folderUrl.trim(),
          targetImagesData: targetUploads.map((t) => ({
            name: t.name,
            mimeType: t.mimeType,
            base64: t.base64,
          })),
          inspectionArea: inspectionArea.trim(),
          maxImages,
          language,
        }),
      });

      const bodyText = await res.text();
      let data: any = {};
      try {
        data = bodyText ? JSON.parse(bodyText) : {};
      } catch {
        throw new Error('AOI server endpoint returned invalid response. Restart server and retry.');
      }

      if (!res.ok) {
        throw new Error(data.error || `Inspection failed (HTTP ${res.status})`);
      }

      setResults(Array.isArray(data.results) ? data.results : []);
      setMetaSummary({
        totalFound: data.totalFound ?? (data.results?.length || 0),
        inspected: data.inspected ?? (data.results?.length || 0),
        modelUsed: data.model || 'gemini-3.5-flash-lite',
        durationMs: data.durationMs || 0,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unexpected error during AOI inspection.');
    } finally {
      setRunning(false);
    }
  };

  const handleExportCsv = () => {
    if (results.length === 0) return;
    const headers = [
      'File Name',
      'Verdict',
      'Confidence (%)',
      'Defect Category',
      'Area Checked',
      'Summary',
      'Details',
      'Drive Link',
    ];
    const rows = results.map((r) => [
      escapeCsvCell(r.name),
      escapeCsvCell(r.verdict),
      escapeCsvCell(r.confidence),
      escapeCsvCell(r.defectCategory),
      escapeCsvCell(r.areaChecked),
      escapeCsvCell(r.summary),
      escapeCsvCell(r.details),
      escapeCsvCell(r.webViewLink || ''),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aoi-inspection-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const countOk = results.filter((r) => r.verdict === 'OK').length;
  const countNg = results.filter((r) => r.verdict === 'NG').length;
  const countOther = results.length - countOk - countNg;

  const inputCls = isLight
    ? 'w-full px-3 py-2 text-xs rounded-lg bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20'
    : 'w-full px-3 py-2 text-xs rounded-lg bg-[#121622] border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-400/20';

  const labelCls = `text-[11px] font-semibold flex items-center gap-1.5 ${
    isLight ? 'text-slate-700' : 'text-slate-200'
  }`;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div
        className={`w-full max-w-5xl max-h-[92vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#1a1f2e] border-slate-700 text-slate-100'
        }`}
      >
        {/* Header */}
        <div
          className={`px-5 py-3.5 border-b flex items-center justify-between gap-3 ${
            isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#22283a] border-slate-700'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                isLight
                  ? 'bg-amber-50 border-amber-200 text-amber-600'
                  : 'bg-amber-500/15 border-amber-400/30 text-amber-300'
              }`}
            >
              <ScanEye className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold flex items-center gap-2 truncate">
                <span>AOI Inspection</span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-semibold border ${
                    isLight
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                  }`}
                >
                  <ShieldCheck className="w-2.5 h-2.5" />
                  Admin Only · Test
                </span>
              </h2>
              <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                Compare target AOI pictures in a Google Drive folder against an OK reference image.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAuthorizeDrive}
              disabled={authorizingDrive || running}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                effectiveToken
                  ? isLight
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                  : isLight
                    ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    : 'bg-[#151926] border-slate-600 text-slate-200 hover:border-blue-400'
              }`}
            >
              {authorizingDrive ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <KeyRound className="w-3.5 h-3.5" />
              )}
              <span>{effectiveToken ? 'Drive Authorized' : 'Authorize Drive'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={running}
              className={`p-1.5 rounded-lg cursor-pointer ${
                isLight
                  ? 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900'
                  : 'text-slate-400 hover:bg-slate-700/60 hover:text-white'
              }`}
              aria-label="Close AOI Inspection"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <form onSubmit={handleRunInspection} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* OK Reference Image */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={labelCls}>
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
                    <span>OK Reference AOI Picture *</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => okFileRef.current?.click()}
                    className={`text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      isLight ? 'text-blue-600 hover:text-blue-700' : 'text-blue-400 hover:text-blue-300'
                    }`}
                  >
                    <Upload className="w-3 h-3" />
                    <span>{okUpload ? 'Change file' : 'Or upload file'}</span>
                  </button>
                  <input
                    ref={okFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleOkFileChange}
                    className="hidden"
                  />
                </div>
                {okUpload ? (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      isLight
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    }`}
                  >
                    <span className="truncate font-mono">{okUpload.name}</span>
                    <button
                      type="button"
                      onClick={() => setOkUpload(null)}
                      className="text-[10px] underline shrink-0 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={okImageUrl}
                    onChange={(e) => setOkImageUrl(e.target.value)}
                    placeholder="https://drive.google.com/file/d/.../view"
                    className={inputCls}
                  />
                )}
              </div>

              {/* Target Drive Folder */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={labelCls}>
                    <FolderOpen className="w-3.5 h-3.5 text-blue-500" />
                    <span>Drive Folder to Inspect *</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => targetFilesRef.current?.click()}
                    className={`text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      isLight ? 'text-blue-600 hover:text-blue-700' : 'text-blue-400 hover:text-blue-300'
                    }`}
                  >
                    <Upload className="w-3 h-3" />
                    <span>
                      {targetUploads.length > 0
                        ? `${targetUploads.length} files selected`
                        : 'Or upload batch'}
                    </span>
                  </button>
                  <input
                    ref={targetFilesRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleTargetFilesChange}
                    className="hidden"
                  />
                </div>
                {targetUploads.length > 0 ? (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      isLight
                        ? 'bg-blue-50 border-blue-200 text-blue-800'
                        : 'bg-blue-500/10 border-blue-500/30 text-blue-200'
                    }`}
                  >
                    <span className="truncate font-mono">
                      {targetUploads.length} local image(s): {targetUploads.map((f) => f.name).join(', ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTargetUploads([])}
                      className="text-[10px] underline shrink-0 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={folderUrl}
                    onChange={(e) => setFolderUrl(e.target.value)}
                    placeholder="https://drive.google.com/drive/folders/..."
                    className={inputCls}
                  />
                )}
              </div>
            </div>

            {/* Optional NG Reference + Batch Controls */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-6 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={labelCls}>
                    <ImageIcon className="w-3.5 h-3.5 text-rose-500" />
                    <span>NG Reference Picture (Optional)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => ngFileRef.current?.click()}
                    className={`text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      isLight ? 'text-blue-600 hover:text-blue-700' : 'text-blue-400 hover:text-blue-300'
                    }`}
                  >
                    <Upload className="w-3 h-3" />
                    <span>{ngUpload ? 'Change file' : 'Or upload'}</span>
                  </button>
                  <input
                    ref={ngFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleNgFileChange}
                    className="hidden"
                  />
                </div>
                {ngUpload ? (
                  <div
                    className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      isLight
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    }`}
                  >
                    <span className="truncate font-mono">{ngUpload.name}</span>
                    <button
                      type="button"
                      onClick={() => setNgUpload(null)}
                      className="text-[10px] underline shrink-0 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={ngImageUrl}
                    onChange={(e) => setNgImageUrl(e.target.value)}
                    placeholder="Optional Drive link of known NG sample"
                    className={inputCls}
                  />
                )}
              </div>

              <div className="md:col-span-3 space-y-1.5">
                <label className={labelCls}>Max images / run</label>
                <select
                  value={maxImages}
                  onChange={(e) => setMaxImages(Number(e.target.value))}
                  className={inputCls}
                >
                  {[3, 6, 10, 12, 15].map((n) => (
                    <option key={n} value={n}>
                      {n} images
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3 space-y-1.5">
                <label className={labelCls}>Report language</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'vi' | 'en')}
                  className={inputCls}
                >
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>

            {/* Area & Criteria */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className={labelCls}>
                  <span>Area &amp; Defect Criteria to Inspect *</span>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setInspectionArea(
                      'Kiểm tra khu vực connector USB / IC U2301: phát hiện thiếu linh kiện, lệch vị trí, ngược chiều, cầu thiếc hoặc dị vật. Bỏ qua background và watermark.'
                    )
                  }
                  className={`text-[10.5px] font-medium underline cursor-pointer ${
                    isLight ? 'text-blue-600' : 'text-blue-400'
                  }`}
                >
                  Insert example
                </button>
              </div>
              <textarea
                rows={3}
                value={inspectionArea}
                onChange={(e) => setInspectionArea(e.target.value)}
                placeholder="Mô tả vùng cần kiểm tra (vd: USB connector, U2301, flex cable...) và các lỗi cần bắt (thiếu linh kiện, lệch, cầu thiếc, trầy xước...)."
                className={`${inputCls} resize-none`}
              />
            </div>

            {errorMsg && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                  isLight
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : 'bg-rose-950/40 border-rose-800 text-rose-300'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                Note: For private Drive folders, click <strong>Authorize Drive</strong> first (or upload images directly to test).
              </p>
              <button
                type="submit"
                disabled={running}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm transition-colors"
              >
                {running ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Inspecting AOI images...</span>
                  </>
                ) : (
                  <>
                    <ScanEye className="w-4 h-4" />
                    <span>Run AOI Inspection</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Results */}
          {results.length > 0 && (
            <div className="space-y-3 pt-4 border-t border-slate-500/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span
                    className={`px-2.5 py-1 rounded-lg border ${
                      isLight ? 'bg-slate-100 border-slate-200' : 'bg-[#121622] border-slate-700'
                    }`}
                  >
                    Total: {results.length}
                    {metaSummary && metaSummary.totalFound > metaSummary.inspected
                      ? ` / ${metaSummary.totalFound}`
                      : ''}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg border bg-emerald-500/15 border-emerald-500/35 text-emerald-500">
                    OK: {countOk}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg border bg-rose-500/15 border-rose-500/35 text-rose-500">
                    NG: {countNg}
                  </span>
                  {countOther > 0 && (
                    <span className="px-2.5 py-1 rounded-lg border bg-amber-500/15 border-amber-500/35 text-amber-500">
                      Uncertain/Error: {countOther}
                    </span>
                  )}
                  {metaSummary && (
                    <span className={`text-[10.5px] font-mono ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                      {metaSummary.modelUsed} · {(metaSummary.durationMs / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                    isLight
                      ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                      : 'bg-[#121622] border-slate-700 text-slate-200 hover:border-blue-400'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>

              <div
                className={`overflow-x-auto rounded-xl border ${
                  isLight ? 'border-slate-200 bg-white' : 'border-slate-700 bg-[#121622]'
                }`}
              >
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr
                      className={`border-b text-[11px] uppercase tracking-wider ${
                        isLight
                          ? 'bg-slate-100 border-slate-200 text-slate-600'
                          : 'bg-[#1f2536] border-slate-700 text-slate-300'
                      }`}
                    >
                      <th className="py-2 px-3">Image</th>
                      <th className="py-2 px-3">Verdict</th>
                      <th className="py-2 px-3">Conf.</th>
                      <th className="py-2 px-3">Category</th>
                      <th className="py-2 px-3">Inspection Finding</th>
                    </tr>
                  </thead>
                  <tbody
                    className={
                      isLight ? 'divide-y divide-slate-100' : 'divide-y divide-slate-800'
                    }
                  >
                    {results.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 align-top font-mono text-[11px] max-w-[180px]">
                          <div className="truncate font-semibold" title={r.name}>
                            {r.name}
                          </div>
                          {r.webViewLink && (
                            <a
                              href={r.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[10px] text-blue-500 hover:underline mt-0.5"
                            >
                              <span>Open Drive</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top whitespace-nowrap">
                          {r.verdict === 'OK' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold text-[11px] bg-emerald-500/15 text-emerald-500 border border-emerald-500/35">
                              <CheckCircle2 className="w-3 h-3" /> OK
                            </span>
                          )}
                          {r.verdict === 'NG' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold text-[11px] bg-rose-500/15 text-rose-500 border border-rose-500/35">
                              <XCircle className="w-3 h-3" /> NG
                            </span>
                          )}
                          {(r.verdict === 'UNCERTAIN' || r.verdict === 'ERROR') && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold text-[11px] bg-amber-500/15 text-amber-500 border border-amber-500/35">
                              <HelpCircle className="w-3 h-3" /> {r.verdict}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top font-mono whitespace-nowrap">
                          {r.verdict === 'ERROR' ? '—' : `${r.confidence}%`}
                        </td>
                        <td className="py-2.5 px-3 align-top text-[11px] font-medium whitespace-nowrap">
                          {r.defectCategory || '—'}
                        </td>
                        <td className="py-2.5 px-3 align-top text-[11.5px] leading-relaxed">
                          {r.errorMessage ? (
                            <span className="text-rose-400">{r.errorMessage}</span>
                          ) : (
                            <>
                              <p className="font-semibold">{r.summary}</p>
                              {r.details && (
                                <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                                  {r.details}
                                </p>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
