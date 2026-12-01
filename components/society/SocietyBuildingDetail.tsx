"use client";

import React from "react";
import { GitCompare, AlertTriangle, CheckCircle2, Building2 } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { BUILDING_CATEGORY_LABELS, type BuildingRecord } from "@/lib/domain/buildingTypes";
import { compareSocietyBuildings } from "@/lib/domain/societyAggregation";
import type { SocietyBuildingSummaryItem } from "@/lib/domain/societyTypes";

interface SocietyBuildingDetailProps {
  selectedItem: SocietyBuildingSummaryItem | null;
  compareItems: SocietyBuildingSummaryItem[];
  isDemoMode: boolean;
  onNavigateToAssessment: (building: BuildingRecord) => void;
}

export const SocietyBuildingDetail: React.FC<SocietyBuildingDetailProps> = ({
  selectedItem,
  compareItems,
  isDemoMode,
  onNavigateToAssessment,
}) => {
  const comparison = compareSocietyBuildings(
    compareItems,
    isDemoMode ? "DEMONSTRATION" : "SIMULATED"
  );

  return (
    <div className="space-y-4">
      {/* Individual Building Detail Inspector */}
      {selectedItem && (
        <GlassCard tone="elevated" className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-cyan-400" />
              <div>
                <h4 className="text-sm font-semibold text-slate-100">
                  {selectedItem.building.name}
                </h4>
                <p className="text-xs font-mono text-slate-400">
                  {BUILDING_CATEGORY_LABELS[selectedItem.building.category]} •{" "}
                  {selectedItem.building.locationAddress}
                </p>
              </div>
            </div>

            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => onNavigateToAssessment(selectedItem.building)}
            >
              Open in Building Assessment
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400">ROOFTOP AREA</div>
              <div className="text-sm font-bold text-slate-100 mt-0.5 tabular-nums">
                {selectedItem.building.roofAreaSqM.toLocaleString()} m²
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400">BUILDING STORAGE</div>
              <div className="text-sm font-bold text-slate-100 mt-0.5 tabular-nums">
                {selectedItem.effectiveStorageCapacityL.toLocaleString()} L
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400">LATEST EST. CAPTURE</div>
              <div className="text-sm font-bold text-cyan-300 mt-0.5 tabular-nums">
                {selectedItem.latestAssessment
                  ? `${selectedItem.latestAssessment.metrics.estimatedCaptureL.toLocaleString()} L`
                  : "DATA NOT AVAILABLE"}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400">DEMAND OFFSET</div>
              <div className="text-sm font-bold text-emerald-300 mt-0.5 tabular-nums">
                {selectedItem.latestAssessment
                  ? `${selectedItem.latestAssessment.metrics.freshwaterDemandOffsetPct}%`
                  : "DATA NOT AVAILABLE"}
              </div>
            </div>
          </div>

          {selectedItem.buildingOwnedAssets.length > 0 && (
            <div className="text-xs font-mono text-slate-300 pt-1">
              Building-Owned Assets:{" "}
              {selectedItem.buildingOwnedAssets.map((a) => `${a.name} (${a.assetType})`).join(", ")}
            </div>
          )}
        </GlassCard>
      )}

      {/* Multi-Building Side-by-Side Comparison */}
      <GlassCard className="p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
          <div className="flex items-center gap-2">
            <GitCompare className="w-4 h-4 text-emerald-400" />
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
              Building Portfolio Comparison ({compareItems.length} Selected)
            </h4>
          </div>
          <Badge variant={comparison.comparable ? "emerald" : "amber"} size="sm">
            {comparison.comparable ? (
              <>
                <CheckCircle2 className="w-3 h-3" />
                <span>COMPATIBLE PERIODS ({comparison.provenance})</span>
              </>
            ) : (
              <span>CHECK COMPARABILITY</span>
            )}
          </Badge>
        </div>

        {comparison.comparabilityWarnings.length > 0 && (
          <div className="p-2.5 rounded bg-amber-950/25 border border-amber-500/35 text-xs font-mono text-amber-200 space-y-1">
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Comparability Safeguard</span>
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {comparison.comparabilityWarnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {comparison.entries.length >= 2 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] text-slate-400 uppercase">
                  <th className="py-2 pr-3">Building</th>
                  <th className="py-2 pr-3">Roof Area</th>
                  <th className="py-2 pr-3">Est. Capture</th>
                  <th className="py-2 pr-3">Storage Cap.</th>
                  <th className="py-2 pr-3">Demand Offset</th>
                  <th className="py-2 pr-3">Readiness</th>
                  <th className="py-2">Assessment Basis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {comparison.entries.map((entry) => (
                  <tr key={entry.buildingId}>
                    <td className="py-2 pr-3 font-semibold text-slate-100">{entry.buildingName}</td>
                    <td className="py-2 pr-3 tabular-nums text-slate-200">
                      {entry.roofAreaSqM.toLocaleString()} m²
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-cyan-300">
                      {entry.estimatedCaptureL !== null
                        ? `${entry.estimatedCaptureL.toLocaleString()} L`
                        : "DATA NOT AVAILABLE"}
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-slate-200">
                      {entry.storageCapacityL.toLocaleString()} L
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-emerald-300">
                      {entry.demandOffsetPct !== null
                        ? `${entry.demandOffsetPct}%`
                        : "DATA NOT AVAILABLE"}
                    </td>
                    <td className="py-2 pr-3 tabular-nums text-slate-300">
                      {entry.infrastructureChecklistCount}/{entry.infrastructureChecklistTotal} RWH
                    </td>
                    <td className="py-2 text-[11px] text-slate-400">
                      {entry.rainfallInputMode
                        ? `${entry.rainfallInputMode} (${entry.rainfallMm}mm, v${entry.calculationVersion})`
                        : "NO ASSESSMENT"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  );
};
