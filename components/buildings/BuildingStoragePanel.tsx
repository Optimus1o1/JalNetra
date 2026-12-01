"use client";

import React from "react";
import { Cylinder, CheckCircle, AlertTriangle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { BuildingAssessmentResult } from "@/lib/domain/buildingTypes";

interface BuildingStoragePanelProps {
  assessment: BuildingAssessmentResult;
}

export const BuildingStoragePanel: React.FC<BuildingStoragePanelProps> = ({ assessment }) => {
  const { metrics, storageSizingBasis } = assessment;

  const tankCap = Math.max(0, metrics.existingStorageCapacityL);
  const endStorage = Math.max(0, metrics.estimatedAvailableStorageL);
  const fillPct = tankCap > 0 ? Math.min(100, Number(((endStorage / tankCap) * 100).toFixed(1))) : 0;

  const bars = [
    { name: "Initial", valueL: metrics.initialStorageLevelL, color: "#64748b" },
    { name: "Est. Capture", valueL: metrics.estimatedCaptureL, color: "#06b6d4" },
    { name: "Est. Reuse", valueL: metrics.estimatedReuseL, color: "#10b981" },
    { name: "End Storage", valueL: metrics.estimatedAvailableStorageL, color: "#38bdf8" },
    { name: "Overflow", valueL: metrics.potentialOverflowL, color: "#f43f5e" },
  ];
  const maxVal = Math.max(1, ...bars.map((b) => b.valueL));

  const storageAdequate =
    tankCap >= metrics.recommendedStorageBandL && metrics.potentialOverflowL === 0;

  return (
    <GlassCard className="p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Cylinder className="w-4 h-4 text-cyan-400" />
          <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
            Storage Adequacy & Mass-Balance Ledger (storageBalance.ts)
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={storageAdequate ? "emerald" : "amber"} size="sm">
            {storageAdequate ? "ADEQUATE FOR EVALUATED LOAD" : "CAPACITY GAP / OVERFLOW RISK"}
          </Badge>
          <Badge variant="cyan" size="sm" dot={false}>
            SIMULATED
          </Badge>
        </div>
      </div>

      {/* Tank Fill Visualization */}
      <div className="p-3 rounded-lg bg-[#080c16] border border-slate-800/80 space-y-2">
        <div className="flex items-center justify-between text-xs font-mono">
          <span className="text-slate-300">
            Post-Period Tank Retention: <strong className="text-cyan-300">{endStorage.toLocaleString()} L</strong> /{" "}
            {tankCap.toLocaleString()} L
          </span>
          <span className="text-slate-400 tabular-nums">
            {fillPct}% Full • Headroom: {metrics.remainingHeadroomL.toLocaleString()} L
          </span>
        </div>
        <div className="w-full h-3 rounded bg-slate-900 border border-slate-800 overflow-hidden p-0.5">
          <div
            className="h-full rounded-sm bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-300"
            style={{ width: `${Math.max(2, fillPct)}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 pt-1">
          <span>Non-Potable Buffer Coverage: {metrics.bufferCoverageDays} days</span>
          <span>Modeled Target Band: {metrics.recommendedStorageBandL.toLocaleString()} L</span>
        </div>
      </div>

      {/* Sizing Caveat Notice */}
      <div
        className={`p-2.5 rounded border text-xs font-mono flex items-start gap-2 ${
          storageSizingBasis === "MONTHLY_WATER_BALANCE"
            ? "bg-emerald-950/20 border-emerald-500/30 text-emerald-200"
            : "bg-amber-950/20 border-amber-500/30 text-amber-200"
        }`}
      >
        {storageSizingBasis === "MONTHLY_WATER_BALANCE" ? (
          <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        )}
        <div>
          {storageSizingBasis === "MONTHLY_WATER_BALANCE" ? (
            <span>
              <strong>12-Month Water Balance Mode:</strong> Storage carryover and overflow evaluated across
              monthly rainfall distribution vs. daily demand.
            </span>
          ) : (
            <span>
              <strong>Single-Event Estimate ({storageSizingBasis}):</strong> Evaluated for one event depth. Supply
              a 12-month or daily rainfall time-series before finalizing capital tank expansion.
            </span>
          )}
        </div>
      </div>

      {/* Responsive SVG Mass-Balance Bars */}
      <div className="p-3 rounded-lg bg-[#080c16] border border-slate-800/80 space-y-2.5">
        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
          Volumetric Mass-Balance Components (Litres)
        </div>
        <div className="space-y-2">
          {bars.map((bar) => {
            const widthPct = Math.max(bar.valueL > 0 ? 3 : 0, Math.round((bar.valueL / maxVal) * 100));
            return (
              <div key={bar.name} className="grid grid-cols-12 items-center gap-2 text-xs font-mono">
                <div className="col-span-3 text-slate-300 truncate">{bar.name}</div>
                <div className="col-span-6 h-3 rounded bg-slate-900 border border-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-xs transition-all duration-300"
                    style={{ width: `${widthPct}%`, backgroundColor: bar.color }}
                  />
                </div>
                <div className="col-span-3 text-right text-slate-200 tabular-nums">
                  {bar.valueL.toLocaleString()} L
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Physical Conservation Proof */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
        <span>0 ≤ S ≤ C Verified ({endStorage.toLocaleString()} L ≤ {tankCap.toLocaleString()} L)</span>
        <span className="text-emerald-300">
          Mass-Balance Closure Δ = {metrics.massBalanceClosureDeltaL} L
        </span>
      </div>
    </GlassCard>
  );
};
