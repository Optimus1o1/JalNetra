"use client";

import React from "react";
import { Droplets, ShieldAlert } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { DemandMatchingResult } from "@/lib/domain/storageOptimizationTypes";

interface DemandMatchingPanelProps {
  demandMatching: DemandMatchingResult;
}

export const DemandMatchingPanel: React.FC<DemandMatchingPanelProps> = ({
  demandMatching,
}) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Droplets className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Non-Potable Demand Matching &amp; Allocation
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            variant={
              demandMatching.demandProvenance === "RECORDED"
                ? "emerald"
                : demandMatching.demandProvenance === "MISSING DATA"
                ? "rose"
                : "amber"
            }
            size="sm"
          >
            DEMAND: {demandMatching.demandProvenance}
          </Badge>
          <Badge variant="slate" size="sm">
            {demandMatching.periodDays} DAYS
          </Badge>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Eligible Demand</div>
          <div className="font-mono font-semibold text-slate-100 mt-0.5">
            {(demandMatching.eligibleNonPotableDemandL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 1,
            })}{" "}
            kL
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Available Rainwater</div>
          <div className="font-mono font-semibold text-cyan-300 mt-0.5">
            {(demandMatching.availableRainwaterL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 1,
            })}{" "}
            kL
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Allocated Reuse</div>
          <div className="font-mono font-semibold text-emerald-300 mt-0.5">
            {(demandMatching.allocatedReuseL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 1,
            })}{" "}
            kL
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Remaining Unmet</div>
          <div className="font-mono font-semibold text-amber-300 mt-0.5">
            {(demandMatching.remainingUnmetDemandL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 1,
            })}{" "}
            kL
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Unused / Residual</div>
          <div className="font-mono font-semibold text-slate-200 mt-0.5">
            {(demandMatching.unusedRainwaterL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 1,
            })}{" "}
            kL
          </div>
        </div>
      </div>

      {demandMatching.categories.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          Insufficient non-potable demand evidence for category breakdown.
        </div>
      ) : (
        <div className="space-y-2">
          {demandMatching.categories.map((cat) => {
            const pct =
              cat.periodDemandL > 0
                ? Math.min(100, Math.round((cat.allocatedReuseL / cat.periodDemandL) * 1000) / 10)
                : 0;
            return (
              <div
                key={cat.category}
                className="rounded-lg border border-slate-800/70 bg-slate-950/50 p-3 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-100">{cat.label}</span>
                    {!cat.eligible && (
                      <Badge variant="rose" size="sm">
                        QUALITY RESTRICTED
                      </Badge>
                    )}
                    <Badge variant="slate" size="sm">
                      {cat.demandProvenance}
                    </Badge>
                  </div>
                  <div className="font-mono text-slate-300">
                    Allocated:{" "}
                    <span className="text-emerald-300">
                      {(cat.allocatedReuseL / 1000).toFixed(1)} kL
                    </span>{" "}
                    / {(cat.periodDemandL / 1000).toFixed(1)} kL ({pct}%)
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      cat.eligible ? "bg-emerald-500" : "bg-slate-600"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {cat.ineligibilityReason && (
                  <div className="text-[11px] text-rose-300">{cat.ineligibilityReason}</div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-[11px] text-amber-200 flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
        <span>{demandMatching.potableExclusionNote}</span>
      </div>
    </GlassCard>
  );
};
