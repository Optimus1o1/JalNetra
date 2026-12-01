"use client";

import React from "react";
import { Layers } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { SourceDistributionRow, WaterSourceCategory } from "@/lib/domain/waterLedgerTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";

interface WaterSourceBreakdownProps {
  rows: SourceDistributionRow[];
  financialsRedacted: boolean;
}

const BAR_COLORS: Record<WaterSourceCategory, string> = {
  MUNICIPAL: "bg-cyan-500",
  TANKER: "bg-amber-500",
  RAINWATER_CAPTURE: "bg-emerald-500",
  RAINWATER_REUSE: "bg-teal-400",
  BOREWELL: "bg-indigo-400",
  GROUNDWATER_EXTRACTION: "bg-violet-400",
  RECYCLED_STP: "bg-sky-400",
  CORRECTION: "bg-slate-400",
};

export const WaterSourceBreakdown: React.FC<WaterSourceBreakdownProps> = ({
  rows,
  financialsRedacted,
}) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Water-Source Supply Distribution
          </h3>
        </div>
        <Badge variant="cyan" size="sm">
          RECORDED INFLOWS ONLY
        </Badge>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No recorded supply inflows available for this scope or period. Modeled harvesting potential is excluded from ledger supply totals.
        </div>
      ) : (
        <div className="space-y-3">
          {/* Stacked Proportional Bar */}
          <div className="h-3 w-full rounded-full bg-slate-900 overflow-hidden flex border border-slate-800">
            {rows.map((r) => (
              <div
                key={r.category}
                style={{ width: `${Math.max(2, r.sharePct)}%` }}
                className={`${BAR_COLORS[r.category] ?? "bg-slate-500"} transition-all`}
                title={`${r.label}: ${r.sharePct.toFixed(1)}%`}
              />
            ))}
          </div>

          <div className="space-y-2.5 pt-1">
            {rows.map((row) => (
              <div
                key={row.category}
                className="rounded-lg border border-slate-800/70 bg-slate-950/50 p-3 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block w-2.5 h-2.5 rounded-full ${
                        BAR_COLORS[row.category] ?? "bg-slate-500"
                      }`}
                    />
                    <span className="font-medium text-slate-100">{row.label}</span>
                    <span className="text-[11px] font-mono text-slate-400">
                      ({row.entryCount} {row.entryCount === 1 ? "entry" : "entries"})
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono">
                    <span className="text-slate-200">
                      {(row.volumeL / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} kL
                    </span>
                    <Badge variant={row.category === "TANKER" ? "amber" : "cyan"} size="sm">
                      {row.sharePct.toFixed(1)}%
                    </Badge>
                    {!financialsRedacted && BigInt(row.spendPaisa) > BigInt(0) && (
                      <span className="text-amber-300 text-[11px]">
                        {formatPaisaToInr(row.spendPaisa)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${BAR_COLORS[row.category] ?? "bg-slate-500"}`}
                    style={{ width: `${Math.min(100, row.sharePct)}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {Object.entries(row.provenanceBreakdown).map(([prov, count]) => (
                    <span
                      key={prov}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800"
                    >
                      {prov}: {count}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </GlassCard>
  );
};
