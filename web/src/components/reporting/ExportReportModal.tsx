import { useDialog } from "../../hooks/useDialog";
import React from "react";
import {
  getHealthReportCsvUrl,
  getComparisonReportCsvUrl,
  getCriticalPathReportCsvUrl,
  getExecutiveReportHtmlUrl,
} from "../../api";

interface ExportReportModalProps {
  projectId: string;
  projectName: string;
  uploadId?: string;
  baselineId?: string;
  isOpen: boolean;
  onClose: () => void;
}

export function ExportReportModal({
  projectId,
  projectName,
  uploadId,
  baselineId,
  isOpen,
  onClose,
}: ExportReportModalProps) {
  const dialogRef = useDialog(isOpen, onClose);

  if (!isOpen) return null;

  const healthCsvUrl = getHealthReportCsvUrl(projectId, uploadId);
  const comparisonCsvUrl = getComparisonReportCsvUrl(projectId, uploadId, baselineId);
  const criticalPathCsvUrl = getCriticalPathReportCsvUrl(projectId, uploadId);
  const executiveHtmlUrl = getExecutiveReportHtmlUrl(projectId, uploadId, baselineId);

  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Export reports" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Executive Audit & Reports Export</h3>
            <p className="text-xs text-slate-500 mt-0.5">{projectName}</p>
          </div>
          <button
            aria-label="Close dialog"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 rounded-lg p-1.5 hover:bg-slate-100 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4">
          <p className="text-xs text-slate-600">
            Export deterministic audit ledgers and printable executive briefings formatted to industry standards.
          </p>

          <div className="space-y-3">
            {/* Executive Printable Dossier */}
            <a
              href={executiveHtmlUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-start gap-4 p-4 rounded-lg border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 hover:border-indigo-300 transition-colors group"
            >
              <div className="p-2.5 rounded-lg bg-indigo-600 text-white shadow-sm">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-indigo-900 group-hover:text-indigo-700 flex items-center gap-1.5">
                  <span>Executive Audit Dossier (Printable)</span>
                  <span className="text-[10px] bg-indigo-200/80 text-indigo-800 px-1.5 py-0.5 rounded font-mono uppercase">HTML / PDF</span>
                </div>
                <p className="text-xs text-indigo-700/80 mt-1">
                  Full color executive summary with DCMA indicators, KPI tiles, and print-optimized CSS.
                </p>
              </div>
            </a>

            {/* Health Audit CSV */}
            <a
              href={healthCsvUrl}
              download
              className="flex items-start gap-4 p-4 rounded-lg border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors group"
            >
              <div className="p-2.5 rounded-lg bg-emerald-600 text-white shadow-sm">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-slate-800 group-hover:text-indigo-600 flex items-center gap-1.5">
                  <span>Schedule Health Audit Ledger</span>
                  <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-mono">RFC 4180 CSV</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  All 10 health indicators, severity levels, defect counts, evaluated totals, and diagnostic rationales.
                </p>
              </div>
            </a>

            {/* Baseline Comparison CSV */}
            <a
              href={comparisonCsvUrl}
              download
              className="flex items-start gap-4 p-4 rounded-lg border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors group"
            >
              <div className="p-2.5 rounded-lg bg-amber-600 text-white shadow-sm">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-slate-800 group-hover:text-indigo-600 flex items-center gap-1.5">
                  <span>Baseline Comparison Ledger</span>
                  <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-mono">RFC 4180 CSV</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Activity-by-activity start/finish dates, variance days, duration delta, and critical path migration.
                </p>
              </div>
            </a>

            {/* Critical Path & Float Schedule CSV */}
            <a
              href={criticalPathCsvUrl}
              download
              className="flex items-start gap-4 p-4 rounded-lg border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors group"
            >
              <div className="p-2.5 rounded-lg bg-rose-600 text-white shadow-sm">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-slate-800 group-hover:text-indigo-600 flex items-center gap-1.5">
                  <span>Critical Path & Float Schedule</span>
                  <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-mono">RFC 4180 CSV</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Early/late schedules, total float, free float, and topological logic counts.
                </p>
              </div>
            </a>
          </div>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
