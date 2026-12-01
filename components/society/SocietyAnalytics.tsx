"use client";

import React from "react";
import { BarChart3, Clock } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { SocietyDashboardSummary } from "@/lib/domain/societyTypes";

interface SocietyAnalyticsProps {
  dashboard: SocietyDashboardSummary;
}

export const SocietyAnalytics: React.FC<SocietyAnalyticsProps> = ({ dashboard }) => {
  const { buildingSummaries, storageBreakdown, dataCoverage } = dashboard;

  const maxHarvestL = Math.max(
    1,
    ...buildingSummaries.map((b) => b.latestAssessment?.metrics.estimatedCaptureL ?? 0),
    ...buildingSummaries.map((b) => b.latestAssessment?.metrics.potentialOverflowL ?? 0)
  );

  const storageSeries = [
    ...buildingSummaries.map((b) => ({
      id: b.building.id,
      label: b.building.name,
      capacityL: b.effectiveStorageCapacityL,
      isShared: false,
    })),
    ...(storageBreakdown.organizationSharedStorageCapacityL > 0
      ? [
          {
            id: "shared-org-storage",
            label: "Shared Common Storage",
            capacityL: storageBreakdown.organizationSharedStorageCapacityL,
            isShared: true,
          },
        ]
      : []),
  ];

  const maxStorageL = Math.max(1, ...storageSeries.map((s) => s.capacityL));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 1. Building-Wise Harvesting Potential & Overflow */}
        <GlassCard className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-400" />
              <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
                Building-Wise Est. Capture vs. Overflow
              </h4>
            </div>
            <Badge variant="cyan" size="sm" dot={false}>
              SIMULATED
            </Badge>
          </div>

          {dataCoverage.buildingsWithAssessment === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-slate-400">
              No saved assessments across portfolio buildings yet. Run a Building Assessment to populate capture analytics.
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              {buildingSummaries.map((item) => {
                const capL = item.latestAssessment?.metrics.estimatedCaptureL ?? 0;
                const ovfL = item.latestAssessment?.metrics.potentialOverflowL ?? 0;
                const capW = Math.round((capL / maxHarvestL) * 100);
                const ovfW = Math.round((ovfL / maxHarvestL) * 100);

                return (
                  <div key={item.building.id} className="space-y-1 text-xs font-mono">
                    <div className="flex items-center justify-between text-slate-300">
                      <span className="truncate max-w-[55%]">{item.building.name}</span>
                      <span className="text-[11px] tabular-nums">
                        {item.latestAssessment ? (
                          <>
                            <span className="text-cyan-300">{capL.toLocaleString()} L</span>
                            {ovfL > 0 && (
                              <span className="text-rose-300 ml-2">
                                (Ovf {ovfL.toLocaleString()} L)
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-amber-300">UNASSESSED</span>
                        )}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded bg-slate-900 border border-slate-800 overflow-hidden flex gap-0.5">
                      {item.latestAssessment && (
                        <>
                          <div
                            className="h-full bg-cyan-500"
                            style={{ width: `${Math.max(capL > 0 ? 3 : 0, capW)}%` }}
                          />
                          {ovfL > 0 && (
                            <div
                              className="h-full bg-rose-500"
                              style={{ width: `${Math.max(2, ovfW)}%` }}
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        {/* 2. Storage Infrastructure Distribution (Building vs Shared) */}
        <GlassCard className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
              Storage Distribution (Building vs. Shared)
            </h4>
            <Badge variant="emerald" size="sm" dot={false}>
              DEDUPLICATED
            </Badge>
          </div>

          {storageSeries.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-slate-400">
              No storage tanks registered yet.
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              {storageSeries.map((s) => {
                const w = Math.round((s.capacityL / maxStorageL) * 100);
                return (
                  <div key={s.id} className="space-y-1 text-xs font-mono">
                    <div className="flex items-center justify-between">
                      <span className={s.isShared ? "text-cyan-300 font-semibold" : "text-slate-300"}>
                        {s.label}
                      </span>
                      <span className="text-slate-200 tabular-nums">
                        {s.capacityL.toLocaleString()} L
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded bg-slate-900 border border-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${s.isShared ? "bg-cyan-400" : "bg-emerald-500"}`}
                        style={{ width: `${Math.max(s.capacityL > 0 ? 3 : 0, w)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      </div>

      {/* 3. Infrastructure Readiness Distribution + Honest Time-Series Empty State */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard className="p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
              Preliminary Hardware Readiness Coverage
            </h4>
            <Badge variant="slate" size="sm" dot={false}>
              CHECKLIST INVENTORY
            </Badge>
          </div>

          <div className="space-y-2.5">
            {buildingSummaries.map((item) => {
              const pct = Math.round(
                (item.infrastructureChecklistCount / Math.max(1, item.infrastructureChecklistTotal)) * 100
              );
              return (
                <div key={item.building.id} className="grid grid-cols-12 items-center gap-2 text-xs font-mono">
                  <span className="col-span-5 text-slate-300 truncate">{item.building.name}</span>
                  <div className="col-span-5 h-2.5 rounded bg-slate-900 border border-slate-800 overflow-hidden">
                    <div
                      className={`h-full ${
                        pct >= 80 ? "bg-emerald-400" : pct >= 60 ? "bg-amber-400" : "bg-rose-400"
                      }`}
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                  <span className="col-span-2 text-right text-slate-200 tabular-nums">
                    {item.infrastructureChecklistCount}/{item.infrastructureChecklistTotal}
                  </span>
                </div>
              );
            })}
          </div>
        </GlassCard>

        <GlassCard tone="dark" className="p-4 flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
                Historical Observed Flows & Metered Series
              </h4>
            </div>
            <Badge variant="amber" size="sm" dot={false}>
              INSUFFICIENT_EVIDENCE
            </Badge>
          </div>

          <div className="p-4 rounded-lg bg-[#070b14] border border-slate-800/80 text-xs font-mono text-slate-300 space-y-1.5">
            <div className="font-bold text-amber-300">DATA NOT AVAILABLE</div>
            <p className="text-slate-400 font-sans leading-relaxed">
              No historical time-series water ledger or continuous meter telemetry exists for this society yet. JALNETRA does not fabricate historical rainwater or tanker trends during Checkpoint 2 (ledger tracking unlocks in Checkpoint 3).
            </p>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
