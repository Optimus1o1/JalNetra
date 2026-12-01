"use client";

import React from "react";
import { Droplets, Truck, Sprout, Gauge, AlertTriangle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { OrganizationWaterSummary } from "@/lib/domain/waterLedgerTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";

interface WaterUsageSummaryProps {
  summary: OrganizationWaterSummary;
}

function formatVolKl(litres: number): string {
  const kl = litres / 1000;
  return `${kl.toLocaleString("en-IN", { maximumFractionDigits: 2 })} kL`;
}

export const WaterUsageSummary: React.FC<WaterUsageSummaryProps> = ({ summary }) => {
  const { tankerDependency, demandOffset, costAnalysis, financialsRedacted } = summary;

  const depVariant =
    tankerDependency.tankerDependencyPct === null
      ? "slate"
      : tankerDependency.tankerDependencyPct >= 50
      ? "rose"
      : tankerDependency.tankerDependencyPct >= 30
      ? "amber"
      : "emerald";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
      <GlassCard tone="elevated" className="p-4 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-medium">
            <Droplets className="w-3.5 h-3.5 text-cyan-400" />
            Recorded Supply Inflow
          </span>
          <Badge variant="cyan" size="sm">
            {tankerDependency.provenanceLabel}
          </Badge>
        </div>
        <div className="text-xl font-mono font-bold text-slate-100">
          {formatVolKl(tankerDependency.totalSupplyInflowL)}
        </div>
        <div className="text-[11px] font-mono text-slate-400">
          {tankerDependency.totalSupplyInflowL.toLocaleString("en-IN")} L across {summary.ledgerEntryCount} entries
        </div>
      </GlassCard>

      <GlassCard tone="elevated" className="p-4 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-medium">
            <Gauge className="w-3.5 h-3.5 text-sky-400" />
            Recorded Consumption
          </span>
          <Badge variant={demandOffset.totalConsumptionL > 0 ? "cyan" : "slate"} size="sm">
            {demandOffset.totalConsumptionL > 0 ? "LOGGED" : "MISSING"}
          </Badge>
        </div>
        <div className="text-xl font-mono font-bold text-slate-100">
          {formatVolKl(demandOffset.totalConsumptionL)}
        </div>
        <div className="text-[11px] font-mono text-slate-400">
          Reuse logged: {formatVolKl(demandOffset.rainwaterReuseL)}
        </div>
      </GlassCard>

      <GlassCard tone="elevated" className="p-4 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-medium">
            <Truck className="w-3.5 h-3.5 text-amber-400" />
            Tanker Dependency
          </span>
          <Badge variant={depVariant} size="sm">
            {tankerDependency.status}
          </Badge>
        </div>
        <div className="text-xl font-mono font-bold text-slate-100">
          {tankerDependency.tankerDependencyPct !== null
            ? `${tankerDependency.tankerDependencyPct.toFixed(1)}%`
            : "Insufficient Data"}
        </div>
        <div className="text-[11px] font-mono text-slate-400">
          Tanker inflow: {formatVolKl(tankerDependency.tankerVolumeL)}
        </div>
      </GlassCard>

      <GlassCard tone="elevated" className="p-4 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-medium">
            <Sprout className="w-3.5 h-3.5 text-emerald-400" />
            Rainwater Offset
          </span>
          <Badge
            variant={demandOffset.provenanceLabel === "MEASURED" ? "emerald" : "amber"}
            size="sm"
          >
            {demandOffset.provenanceLabel}
          </Badge>
        </div>
        <div className="text-xl font-mono font-bold text-emerald-300">
          {demandOffset.rainwaterDemandOffsetPct !== null
            ? `${demandOffset.rainwaterDemandOffsetPct.toFixed(1)}%`
            : "Insufficient Data"}
        </div>
        <div className="text-[11px] font-mono text-slate-400">
          Measured: {demandOffset.measuredDemandOffsetPct?.toFixed(1) ?? "0.0"}% • Est:{" "}
          {demandOffset.estimatedDemandOffsetPct?.toFixed(1) ?? "0.0"}%
        </div>
      </GlassCard>

      <GlassCard tone="elevated" className="p-4 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
            Water Expenditure
          </span>
          <Badge variant={financialsRedacted ? "slate" : "amber"} size="sm">
            {financialsRedacted ? "REDACTED" : "EXACT PAISA"}
          </Badge>
        </div>
        <div className="text-xl font-mono font-bold text-slate-100">
          {financialsRedacted ? "Restricted" : formatPaisaToInr(costAnalysis.totalWaterSpendPaisa)}
        </div>
        <div className="text-[11px] font-mono text-slate-400">
          {financialsRedacted
            ? "Financials require Manager/Admin role"
            : `Tankers: ${formatPaisaToInr(costAnalysis.tankerSpendPaisa)}`}
        </div>
      </GlassCard>
    </div>
  );
};
