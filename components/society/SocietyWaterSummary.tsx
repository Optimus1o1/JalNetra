"use client";

import React from "react";
import {
  Building2,
  Maximize2,
  Droplets,
  Cylinder,
  Database,
  Waves,
  Gauge,
  Percent,
  Share2,
  AlertTriangle,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import type { SocietyDashboardSummary } from "@/lib/domain/societyTypes";
import { SocietyMetricCard } from "./SocietyMetricCard";

interface SocietyWaterSummaryProps {
  dashboard: SocietyDashboardSummary;
}

export const SocietyWaterSummary: React.FC<SocietyWaterSummaryProps> = ({ dashboard }) => {
  const { kpis, dataCoverage, periodComparability, comparabilityWarnings } = dashboard;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-300">
            Consolidated Society Water & Rainwater KPIs
          </h3>
          <p className="text-[11px] font-mono text-slate-400">
            Coverage: {dataCoverage.buildingsWithAssessment}/{dataCoverage.buildingsTotal} assessed •{" "}
            {dataCoverage.buildingsWithCurrentStorage}/{dataCoverage.buildingsTotal} storage levels reported •{" "}
            {dataCoverage.buildingsWithMeasuredCapture}/{dataCoverage.buildingsTotal} metered
          </p>
        </div>
        <span className="text-[11px] font-mono text-slate-400">
          Agg Engine v{dashboard.calculationVersion}
        </span>
      </div>

      {comparabilityWarnings.length > 0 && (
        <GlassCard
          tone={periodComparability === "MIXED_ASSESSMENT_PERIODS" ? "danger" : "elevated"}
          className="p-3 space-y-1 text-xs font-mono text-amber-200"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Assessment Period Comparability Notice ({periodComparability})</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
            {comparabilityWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </GlassCard>
      )}

      {/* 9 Required KPI Cards — Never mix measured vs simulated into one unqualified value */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <SocietyMetricCard
          title="1. Total Registered Buildings"
          metric={kpis.totalRegisteredBuildings}
          icon={<Building2 className="w-4 h-4 text-cyan-400" />}
        />
        <SocietyMetricCard
          title="2. Total Rooftop Area"
          metric={kpis.totalRooftopAreaSqM}
          icon={<Maximize2 className="w-4 h-4 text-sky-400" />}
        />
        <SocietyMetricCard
          title="3. Aggregate Est. Harvesting Potential"
          metric={kpis.aggregateHarvestingPotentialL}
          icon={<Droplets className="w-4 h-4 text-cyan-400" />}
        />
        <SocietyMetricCard
          title="4. Total Installed Storage (Deduplicated)"
          metric={kpis.totalInstalledStorageCapacityL}
          icon={<Cylinder className="w-4 h-4 text-emerald-400" />}
        />
        <SocietyMetricCard
          title="5. Current Available Storage"
          metric={kpis.currentAvailableStorageL}
          icon={<Database className="w-4 h-4 text-sky-400" />}
        />
        <SocietyMetricCard
          title="6. Estimated Rainwater Overflow"
          metric={kpis.estimatedRainwaterOverflowL}
          icon={<Waves className="w-4 h-4 text-rose-400" />}
        />
        <SocietyMetricCard
          title="7. Measured Rainwater Collection"
          metric={kpis.measuredRainwaterCollectionL}
          icon={<Gauge className="w-4 h-4 text-emerald-400" />}
        />
        <SocietyMetricCard
          title="8. Est. Freshwater Demand Offset"
          metric={kpis.estimatedFreshwaterDemandOffsetPct}
          icon={<Percent className="w-4 h-4 text-emerald-400" />}
        />
        <SocietyMetricCard
          title="9. Shared Infrastructure Assets"
          metric={kpis.sharedInfrastructureCount}
          icon={<Share2 className="w-4 h-4 text-amber-400" />}
        />
      </div>
    </div>
  );
};
