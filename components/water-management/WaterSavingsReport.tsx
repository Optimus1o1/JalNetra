"use client";

import React from "react";
import { ShieldCheck, CheckCircle2, XCircle, Scale } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type {
  WaterAccountingBalanceResult,
  WaterCostAnalysisResult,
} from "@/lib/domain/waterLedgerTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";

interface WaterSavingsReportProps {
  costAnalysis: WaterCostAnalysisResult;
  accountingBalance: WaterAccountingBalanceResult;
  financialsRedacted: boolean;
}

export const WaterSavingsReport: React.FC<WaterSavingsReportProps> = ({
  costAnalysis,
  accountingBalance,
  financialsRedacted,
}) => {
  const { eligibility } = costAnalysis;

  const preconditions = [
    {
      label: "Verified Rainwater Reuse Volume (> 0 L)",
      met: eligibility.hasVerifiedReuseVolume,
    },
    {
      label: "Recorded Tanker Rate or Explicit Benchmark Rate",
      met: eligibility.hasTankerOrBenchmarkRate,
    },
    {
      label: "Transparent Rate Provenance",
      met: eligibility.hasExplicitRateProvenance,
    },
    {
      label: "Explicit Estimated Avoidance Disclaimer",
      met: eligibility.hasEstimatedDisclaimer,
    },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <GlassCard tone="elevated" className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              {costAnalysis.avoidanceLabel}
            </h3>
          </div>
          <Badge variant={eligibility.eligible ? "emerald" : "amber"} size="sm">
            {eligibility.eligible ? "ELIGIBLE (ESTIMATED)" : "INSUFFICIENT EVIDENCE"}
          </Badge>
        </div>

        <div className="rounded-xl border border-emerald-500/20 bg-slate-950/60 p-4 space-y-1">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Estimated Tanker Cost Avoidance
          </div>
          <div className="text-2xl font-mono font-bold text-emerald-300">
            {financialsRedacted
              ? "[REDACTED]"
              : costAnalysis.estimatedTankerCostAvoidancePaisa !== null
              ? formatPaisaToInr(costAnalysis.estimatedTankerCostAvoidancePaisa)
              : "Not Computed"}
          </div>
          <div className="text-[11px] font-mono text-slate-400">
            Benchmark Rate:{" "}
            {financialsRedacted
              ? "[REDACTED]"
              : costAnalysis.avoidanceBenchmarkRatePaisaPerKl !== null
              ? `₹${(costAnalysis.avoidanceBenchmarkRatePaisaPerKl / 100).toFixed(2)}/kL (${costAnalysis.avoidanceBenchmarkSource})`
              : "UNAVAILABLE"}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Mandatory Scientific Preconditions
          </div>
          {preconditions.map((cond) => (
            <div
              key={cond.label}
              className="flex items-center gap-2 text-xs text-slate-300"
            >
              {cond.met ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              )}
              <span>{cond.label}</span>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-[11px] text-amber-200/90 leading-relaxed">
          {costAnalysis.disclaimer}
        </div>
      </GlassCard>

      <GlassCard tone="elevated" className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Water Accounting Mass Balance
            </h3>
          </div>
          <Badge variant="cyan" size="sm">
            {accountingBalance.provenanceClass}
          </Badge>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <div className="text-[11px] text-slate-400">Opening Storage</div>
            <div className="font-mono font-semibold text-slate-100 mt-0.5">
              {accountingBalance.openingStorageL.toLocaleString("en-IN")} L
            </div>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <div className="text-[11px] text-slate-400">Recorded Inflows (+)</div>
            <div className="font-mono font-semibold text-cyan-300 mt-0.5">
              +{accountingBalance.recordedInflowsL.toLocaleString("en-IN")} L
            </div>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <div className="text-[11px] text-slate-400">Recorded Outflows (-)</div>
            <div className="font-mono font-semibold text-amber-300 mt-0.5">
              -{accountingBalance.recordedOutflowsL.toLocaleString("en-IN")} L
            </div>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <div className="text-[11px] text-slate-400">Expected Closing Storage</div>
            <div className="font-mono font-semibold text-emerald-300 mt-0.5">
              {accountingBalance.expectedClosingStorageL.toLocaleString("en-IN")} L
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 space-y-1 text-xs">
          <div className="flex justify-between">
            <span className="text-slate-400">Org-Shared Asset Inflow (Deduplicated):</span>
            <span className="font-mono text-slate-200">
              {accountingBalance.sharedAssetInflowL.toLocaleString("en-IN")} L
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Building-Owned Asset Inflow:</span>
            <span className="font-mono text-slate-200">
              {accountingBalance.buildingOwnedInflowL.toLocaleString("en-IN")} L
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Unaccounted Difference:</span>
            <span className="font-mono text-amber-300">
              {accountingBalance.unaccountedDifferenceL !== null
                ? `${accountingBalance.unaccountedDifferenceL.toLocaleString("en-IN")} L`
                : "No Closing Gauge"}
            </span>
          </div>
        </div>

        {accountingBalance.notes.length > 0 && (
          <ul className="space-y-1 text-[11px] text-slate-400 list-disc pl-4">
            {accountingBalance.notes.map((n, idx) => (
              <li key={idx}>{n}</li>
            ))}
          </ul>
        )}
      </GlassCard>
    </div>
  );
};
