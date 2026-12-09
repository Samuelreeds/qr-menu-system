'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, FileText, Info, Loader2, RotateCcw, X, XCircle } from 'lucide-react';
import { importMenuData, executeMenuImport } from '@/lib/actions';

// Rows sent to the server per request. Small enough that each request is quick,
// so the progress bar moves and no single request runs into the function time limit.
const BATCH_SIZE = 25;

type ImportMode = 'skip' | 'create_only';

type PreviewSummary = {
  total: number;
  valid: number;
  invalid: number;
  missing: string[];
  duplicates: string[];
  variantRows?: number;
  importMode: ImportMode;
};

type ResultSummary = {
  imported: number;
  skipped: number;
  failed: number;
  skipReasons: string[];
  failReasons: string[];
};

type Phase = 'select' | 'uploading' | 'preview' | 'importing' | 'stopped' | 'done';

type Toast = { id: number; kind: 'success' | 'error'; title: string; message?: string };

const emptyResult = (): ResultSummary => ({ imported: 0, skipped: 0, failed: 0, skipReasons: [], failReasons: [] });

function mergeReasons(a: string[], b: string[]) {
  const merged = [...a, ...b];
  return merged.length > 5 ? [...merged.slice(0, 5), '...and more'] : merged;
}

export default function MenuImportClient({ shopId }: { shopId: string }) {
  const [phase, setPhase] = useState<Phase>('select');
  const [importMode, setImportMode] = useState<ImportMode>('skip');
  const [preview, setPreview] = useState<PreviewSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ processed: 0, total: 0 });
  const [result, setResult] = useState<ResultSummary>(emptyResult);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastId = useRef(0);

  const busy = phase === 'uploading' || phase === 'importing';

  // Warn before leaving the page while a request is running.
  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [busy]);

  const showToast = (kind: Toast['kind'], title: string, message?: string) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev, { id, kind, title, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6000);
  };

  const reset = () => {
    setPhase('select');
    setPreview(null);
    setError(null);
    setProgress({ processed: 0, total: 0 });
    setResult(emptyResult());
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError('Please choose a CSV file first.');
      showToast('error', 'No file selected', 'Choose a CSV file to upload.');
      return;
    }

    setError(null);
    setPhase('uploading');
    const fd = new FormData();
    fd.set('shopId', shopId);
    fd.set('importMode', importMode);
    fd.set('excelFile', file);

    try {
      const res = await importMenuData(fd);
      if (res.success && res.previewSummary) {
        setPreview(res.previewSummary as PreviewSummary);
        setPhase('preview');
        showToast('success', 'File uploaded', `${res.previewSummary.total} rows checked. Review and confirm the import.`);
      } else {
        const msg = res.error || 'The file could not be read.';
        setError(msg);
        setPhase('select');
        showToast('error', 'Upload failed', msg);
      }
    } catch {
      const msg = 'Could not reach the server. Check your connection and try again.';
      setError(msg);
      setPhase('select');
      showToast('error', 'Upload failed', msg);
    }
  };

  // Imports from `startAt`, one batch per request, adding each batch's figures to `soFar`.
  const runImport = async (startAt: number, soFar: ResultSummary) => {
    if (!preview) return;
    setError(null);
    setPhase('importing');

    let offset = startAt;
    let totals = soFar;
    let total = progress.total || preview.total;

    while (true) {
      const fd = new FormData();
      fd.set('shopId', shopId);
      fd.set('importMode', preview.importMode);
      fd.set('offset', String(offset));
      fd.set('limit', String(BATCH_SIZE));

      let res: Awaited<ReturnType<typeof executeMenuImport>>;
      try {
        res = await executeMenuImport(fd);
      } catch {
        res = { success: false, error: 'Could not reach the server.' };
      }

      if (!res.success || !('summary' in res) || !res.summary) {
        const msg = (('error' in res) && res.error) || 'The import stopped unexpectedly.';
        setResult(totals);
        setError(msg);
        setPhase('stopped');
        showToast('error', 'Import failed', `${msg} ${totals.imported} product(s) were imported before it stopped.`);
        return;
      }

      const s = res.summary as ResultSummary;
      totals = {
        imported: totals.imported + s.imported,
        skipped: totals.skipped + s.skipped,
        failed: totals.failed + s.failed,
        skipReasons: mergeReasons(totals.skipReasons, s.skipReasons),
        failReasons: mergeReasons(totals.failReasons, s.failReasons),
      };
      total = res.totalRows ?? total;
      offset = res.processed ?? offset + BATCH_SIZE;
      setProgress({ processed: offset, total });
      setResult(totals);

      if (res.done || offset >= total) break;
    }

    setPhase('done');
    if (totals.failed > 0) {
      showToast('error', 'Import finished with errors', `${totals.imported} imported, ${totals.skipped} skipped, ${totals.failed} failed.`);
    } else {
      showToast('success', 'Import successful', `${totals.imported} imported${totals.skipped ? `, ${totals.skipped} skipped` : ''}.`);
    }
  };

  const percent = progress.total > 0 ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : 0;

  return (
    <>
      {/* Toasts */}
      <div className="fixed bottom-6 right-6 z-100 flex flex-col gap-3 w-[calc(100%-3rem)] max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start gap-3 p-4 rounded-2xl border shadow-lg bg-white animate-in slide-in-from-bottom-2 fade-in ${t.kind === 'success' ? 'border-green-200' : 'border-red-200'}`}
          >
            {t.kind === 'success'
              ? <CheckCircle2 size={20} className="text-green-600 shrink-0 mt-0.5" />
              : <XCircle size={20} className="text-red-600 shrink-0 mt-0.5" />}
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-bold ${t.kind === 'success' ? 'text-green-900' : 'text-red-900'}`}>{t.title}</p>
              {t.message && <p className="text-xs font-medium text-gray-600 mt-0.5">{t.message}</p>}
            </div>
            <button type="button" onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))} className="text-gray-400 hover:text-gray-600" aria-label="Dismiss">
              <X size={16} />
            </button>
          </div>
        ))}
      </div>

      {error && phase === 'select' && (
        <div className="mb-8 flex items-start gap-3 p-4 bg-red-50 border border-red-200 text-red-800 text-sm font-bold rounded-2xl">
          <XCircle size={20} className="text-red-600 shrink-0" />
          <div>
            <span className="block mb-0.5">Import Failed</span>
            <span className="font-medium text-red-700 text-xs">{error}</span>
          </div>
        </div>
      )}

      {/* Step 1: choose a file */}
      {(phase === 'select' || phase === 'uploading') && (
        <form onSubmit={handleUpload} className="space-y-8">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-gray-900">1. Select CSV File</h3>
            <div className="border-2 border-dashed border-gray-200 rounded-2xl p-8 hover:bg-gray-50 hover:border-blue-300 transition-colors flex flex-col items-center justify-center text-center relative group">
              <div className="p-4 bg-white shadow-sm border border-gray-100 rounded-full mb-3 group-hover:scale-105 transition-transform duration-200">
                <FileText size={28} className="text-blue-500" />
              </div>
              <span className="text-sm font-bold text-gray-900">Upload your data file</span>
              <p className="text-xs font-medium text-gray-500 mt-1 mb-2">.csv format only</p>
              <p className="text-[10px] font-bold text-amber-600 mb-4 bg-amber-50 px-2.5 py-1 rounded-md border border-amber-100">Save as &quot;CSV UTF-8&quot; in Excel to preserve Khmer/Chinese</p>
              <input
                ref={fileRef}
                type="file"
                name="excelFile"
                accept=".csv"
                required
                disabled={busy}
                className="block w-full max-w-xs text-sm text-gray-500 file:mr-4 file:py-2.5 file:px-5 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer mx-auto transition-colors disabled:opacity-50"
              />
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-gray-900">2. Import Strategy</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {([
                ['skip', 'Skip Duplicates', 'Products with the exact same name inside the same category will be ignored. Safe option.'],
                ['create_only', 'Create All', 'Every row will be created as a completely new product. Duplicates may occur.'],
              ] as const).map(([value, title, desc]) => (
                <label key={value} className="flex items-start gap-4 p-5 border border-gray-200 rounded-2xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/30 transition-colors [&:has(:checked)]:border-blue-500 [&:has(:checked)]:bg-blue-50/50 shadow-sm">
                  <input
                    type="radio"
                    name="importMode"
                    value={value}
                    checked={importMode === value}
                    onChange={() => setImportMode(value)}
                    disabled={busy}
                    className="mt-1 w-4 h-4 text-blue-600 border-gray-300 focus:ring-blue-500 cursor-pointer"
                  />
                  <div>
                    <span className="block text-sm font-bold text-gray-900">{title}</span>
                    <span className="block text-xs font-medium text-gray-500 mt-1 leading-relaxed">{desc}</span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={busy}
              className="w-full sm:w-auto px-8 py-3.5 bg-gray-900 text-white text-sm font-bold rounded-xl hover:bg-gray-800 transition shadow-sm flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-wait"
            >
              {phase === 'uploading'
                ? <><Loader2 size={16} className="animate-spin" /> Uploading &amp; checking...</>
                : <>Upload &amp; Preview <ArrowRight size={16} /></>}
            </button>
          </div>
        </form>
      )}

      {/* Step 2: preview and confirm */}
      {phase === 'preview' && preview && (
        <div className="border border-gray-200 rounded-2xl overflow-hidden shadow-sm bg-white">
          <div className="bg-gray-50 px-6 py-4 border-b border-gray-200 flex items-center justify-between">
            <h3 className="text-base font-bold text-gray-900">Preview Summary</h3>
            <span className="text-xs font-bold bg-blue-100 text-blue-700 px-3 py-1 rounded-full uppercase tracking-wide">Step 2 of 2</span>
          </div>
          <div className="p-6 space-y-6">
            <div className="grid grid-cols-3 gap-4">
              <Stat value={preview.total} label="Total Rows" tone="gray" />
              <Stat value={preview.valid} label="Valid Rows" tone="green" />
              <Stat value={preview.invalid} label="Invalid Rows" tone="red" />
            </div>

            {(preview.variantRows ?? 0) > 0 && (
              <p className="flex items-center gap-2 text-xs font-medium text-blue-800 bg-blue-50/60 border border-blue-100 rounded-xl p-3">
                <Info size={14} className="text-blue-500 shrink-0" />
                {preview.variantRows} product(s) have variants (e.g. Hot / Iced / Frappe), each with its own price.
              </p>
            )}

            {preview.missing?.length > 0 && (
              <ReasonList tone="red" icon={<XCircle size={14} className="text-red-500" />} title="Missing Required Fields" items={preview.missing} />
            )}

            {preview.duplicates?.length > 0 && (
              <ReasonList
                tone={preview.importMode === 'skip' ? 'amber' : 'blue'}
                icon={<Info size={14} className={preview.importMode === 'skip' ? 'text-amber-500' : 'text-blue-500'} />}
                title={preview.importMode === 'skip' ? 'Duplicates (Will be skipped)' : 'Duplicates (Will be created)'}
                items={preview.duplicates}
              />
            )}

            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-6 border-t border-gray-100">
              <button type="button" onClick={reset} className="w-full sm:w-auto px-6 py-3 bg-white border border-gray-200 text-gray-700 text-sm font-bold rounded-xl hover:bg-gray-50 transition text-center shadow-sm">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { setProgress({ processed: 0, total: preview.total }); runImport(0, emptyResult()); }}
                className="w-full sm:w-auto px-8 py-3 bg-blue-600 text-white text-sm font-bold rounded-xl hover:bg-blue-700 transition shadow-sm flex items-center justify-center gap-2"
              >
                <CheckCircle2 size={18} /> Confirm &amp; Import
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Importing / stopped / done */}
      {(phase === 'importing' || phase === 'stopped' || phase === 'done') && (
        <div className={`border rounded-2xl overflow-hidden shadow-sm bg-white ${phase === 'stopped' ? 'border-red-200' : phase === 'done' && result.failed === 0 ? 'border-green-200' : 'border-gray-200'}`}>
          <div className={`px-6 py-4 border-b flex items-center gap-3 ${phase === 'stopped' ? 'bg-red-50 border-red-200' : phase === 'done' ? (result.failed === 0 ? 'bg-green-50 border-green-200' : 'bg-amber-50 border-amber-200') : 'bg-blue-50 border-blue-100'}`}>
            {phase === 'importing' && <Loader2 size={20} className="text-blue-600 animate-spin" />}
            {phase === 'stopped' && <XCircle size={20} className="text-red-600" />}
            {phase === 'done' && (result.failed === 0 ? <CheckCircle2 size={20} className="text-green-600" /> : <Info size={20} className="text-amber-600" />)}
            <h3 className={`text-base font-bold ${phase === 'stopped' ? 'text-red-900' : phase === 'done' ? (result.failed === 0 ? 'text-green-900' : 'text-amber-900') : 'text-blue-900'}`}>
              {phase === 'importing' && 'Importing... please keep this page open'}
              {phase === 'stopped' && 'Import Stopped'}
              {phase === 'done' && (result.failed === 0 ? 'Import Completed Successfully' : 'Import Finished With Errors')}
            </h3>
          </div>

          <div className="p-6 space-y-6">
            <div>
              <div className="flex items-center justify-between text-xs font-bold text-gray-600 mb-2">
                <span>{progress.processed} of {progress.total} rows processed</span>
                <span>{percent}%</span>
              </div>
              <div className="h-3 w-full bg-gray-100 rounded-full overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <div
                  className={`h-full rounded-full transition-all duration-500 ${phase === 'stopped' ? 'bg-red-500' : phase === 'done' ? 'bg-green-500' : 'bg-blue-600'}`}
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <Stat value={result.imported} label="Imported" tone="green" />
              <Stat value={result.skipped} label="Skipped" tone="amber" />
              <Stat value={result.failed} label="Failed" tone="red" />
            </div>

            {phase === 'stopped' && error && (
              <p className="text-sm font-medium text-red-700 bg-red-50 border border-red-100 rounded-xl p-4">{error}</p>
            )}

            {result.skipReasons.length > 0 && (
              <ReasonList tone="amber" icon={<Info size={14} className="text-amber-500" />} title="Skipped Details" items={result.skipReasons} />
            )}
            {result.failReasons.length > 0 && (
              <ReasonList tone="red" icon={<XCircle size={14} className="text-red-500" />} title="Failure Details" items={result.failReasons} />
            )}

            {phase !== 'importing' && (
              <div className="pt-2 flex flex-col sm:flex-row justify-end gap-3">
                {phase === 'stopped' && (
                  <button
                    type="button"
                    onClick={() => runImport(progress.processed, result)}
                    className="px-6 py-2.5 bg-blue-600 text-white text-sm font-bold rounded-xl hover:bg-blue-700 transition flex items-center justify-center gap-2"
                  >
                    <RotateCcw size={16} /> Retry remaining rows
                  </button>
                )}
                <button type="button" onClick={reset} className="px-6 py-2.5 bg-gray-900 text-white text-sm font-bold rounded-xl hover:bg-gray-800 transition">
                  Import another file
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

const toneClasses = {
  gray: 'bg-gray-50 border-gray-200 text-gray-900 [&>p:last-child]:text-gray-500',
  green: 'bg-green-50/50 border-green-100 text-green-700 [&>p:last-child]:text-green-600',
  amber: 'bg-amber-50/50 border-amber-100 text-amber-700 [&>p:last-child]:text-amber-600',
  red: 'bg-red-50/50 border-red-100 text-red-700 [&>p:last-child]:text-red-600',
  blue: 'bg-blue-50/50 border-blue-100 text-blue-700 [&>p:last-child]:text-blue-600',
} as const;

function Stat({ value, label, tone }: { value: number; label: string; tone: keyof typeof toneClasses }) {
  return (
    <div className={`p-4 border rounded-2xl text-center ${toneClasses[tone]}`}>
      <p className="text-2xl font-extrabold">{value}</p>
      <p className="text-xs font-bold uppercase tracking-wider mt-1">{label}</p>
    </div>
  );
}

function ReasonList({ tone, icon, title, items }: { tone: 'red' | 'amber' | 'blue'; icon: React.ReactNode; title: string; items: string[] }) {
  const colors = {
    red: 'text-red-800 [&_ul]:text-red-700 [&_ul]:bg-red-50/40 [&_ul]:border-red-100',
    amber: 'text-amber-800 [&_ul]:text-amber-700 [&_ul]:bg-amber-50/40 [&_ul]:border-amber-100',
    blue: 'text-blue-800 [&_ul]:text-blue-700 [&_ul]:bg-blue-50/40 [&_ul]:border-blue-100',
  }[tone];
  return (
    <div className={colors}>
      <h4 className="text-xs font-bold uppercase tracking-wider mb-2 flex items-center gap-2">{icon} {title}</h4>
      <ul className="text-xs font-medium space-y-1.5 list-disc list-inside p-4 rounded-xl border">
        {items.map((r, i) => <li key={i}>{r}</li>)}
      </ul>
    </div>
  );
}
