"use client";

import React, { useState } from "react";
import { FileText, RotateCcw } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { WaterLedgerEntryRecord } from "@/lib/domain/waterLedgerTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";

interface WaterLedgerProps {
  entries: WaterLedgerEntryRecord[];
  totalCount: number;
  page: number;
  pageSize: number;
  financialsRedacted: boolean;
  canPostCorrection: boolean;
  onPageChange: (nextPage: number) => void;
  onPostCorrection: (
    targetEntryId: string,
    payload: { volumeDelta: number; volumeUnit: "L" | "KL"; reason: string; costDeltaInr?: number | null }
  ) => Promise<boolean>;
}

export const WaterLedger: React.FC<WaterLedgerProps> = ({
  entries,
  totalCount,
  page,
  pageSize,
  financialsRedacted,
  canPostCorrection,
  onPageChange,
  onPostCorrection,
}) => {
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [volumeDelta, setVolumeDelta] = useState<string>("-1000");
  const [costDeltaInr, setCostDeltaInr] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const submitCorrection = async (e: React.FormEvent, entryId: string) => {
    e.preventDefault();
    const numVol = Number(volumeDelta);
    if (!Number.isFinite(numVol) || numVol === 0 || reason.trim().length < 5) return;
    setBusy(true);
    const ok = await onPostCorrection(entryId, {
      volumeDelta: numVol,
      volumeUnit: "L",
      reason: reason.trim(),
      costDeltaInr: costDeltaInr.trim() ? Number(costDeltaInr) : null,
    });
    setBusy(false);
    if (ok) {
      setCorrectingId(null);
      setReason("");
      setCostDeltaInr("");
    }
  };

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Immutable Water Transaction Ledger
          </h3>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
          <span>
            {totalCount} record{totalCount === 1 ? "" : "s"}
          </span>
          <Badge variant="slate" size="sm">
            Page {page} / {totalPages}
          </Badge>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No water ledger transactions found matching your filter.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Category / Type</th>
                <th className="py-2 pr-3">Source & Scope</th>
                <th className="py-2 pr-3">Volume</th>
                <th className="py-2 pr-3">Cost</th>
                <th className="py-2 pr-3">Provenance</th>
                <th className="py-2 text-right">Audit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {entries.map((entry) => (
                <React.Fragment key={entry.id}>
                  <tr className="hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3 font-mono text-slate-300 whitespace-nowrap">
                      {entry.entryDate.slice(0, 10)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge
                        variant={
                          entry.category === "TANKER"
                            ? "amber"
                            : entry.category === "RAINWATER_REUSE" ||
                              entry.category === "RAINWATER_CAPTURE"
                            ? "emerald"
                            : entry.transactionType === "CORRECTION"
                            ? "rose"
                            : "cyan"
                        }
                        size="sm"
                      >
                        {entry.category}
                      </Badge>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {entry.transactionType}
                        {entry.usageCategory ? ` • ${entry.usageCategory}` : ""}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="text-slate-100 font-medium">{entry.sourceLabel}</div>
                      <div className="text-[11px] text-slate-400">
                        {entry.buildingName ?? "Organization Shared Scope"}
                        {entry.meterRef ? ` • Meter: ${entry.meterRef}` : ""}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-slate-100">
                      {entry.volumeL.toLocaleString("en-IN")} L
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-200">
                      {financialsRedacted || entry.isRedactedFinancials
                        ? "[REDACTED]"
                        : entry.costPaisa != null
                        ? formatPaisaToInr(entry.costPaisa)
                        : "—"}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge
                        variant={entry.provenanceClass === "MEASURED" ? "emerald" : "slate"}
                        size="sm"
                      >
                        {entry.provenanceClass}
                      </Badge>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {entry.qualityState}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      {canPostCorrection && entry.transactionType !== "CORRECTION" && (
                        <button
                          type="button"
                          onClick={() =>
                            setCorrectingId(correctingId === entry.id ? null : entry.id)
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 border border-slate-800 hover:border-cyan-500/40 text-[11px] text-slate-300"
                          title="Append immutable reversal/adjustment row"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Correct
                        </button>
                      )}
                    </td>
                  </tr>

                  {correctingId === entry.id && (
                    <tr className="bg-slate-950/90">
                      <td colSpan={7} className="p-3">
                        <form
                          onSubmit={(e) => submitCorrection(e, entry.id)}
                          className="flex flex-wrap items-end gap-3 text-xs"
                        >
                          <label className="space-y-1">
                            <span className="text-slate-300 block">Volume Delta (L)</span>
                            <input
                              type="number"
                              step="0.001"
                              value={volumeDelta}
                              onChange={(e) => setVolumeDelta(e.target.value)}
                              required
                              className="w-32 rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100 font-mono"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-slate-300 block">Cost Delta (INR, opt)</span>
                            <input
                              type="number"
                              step="0.01"
                              placeholder="e.g. -650"
                              value={costDeltaInr}
                              onChange={(e) => setCostDeltaInr(e.target.value)}
                              className="w-32 rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100 font-mono"
                            />
                          </label>
                          <label className="flex-1 min-w-[200px] space-y-1">
                            <span className="text-slate-300 block">Audit Correction Reason *</span>
                            <input
                              type="text"
                              minLength={5}
                              placeholder="Reason for adjustment (min 5 chars)"
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                              required
                              className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-slate-100"
                            />
                          </label>
                          <div className="flex gap-2">
                            <Button type="submit" size="sm" variant="primary" disabled={busy}>
                              {busy ? "Posting..." : "Append Correction"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setCorrectingId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            Previous
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </GlassCard>
  );
};
