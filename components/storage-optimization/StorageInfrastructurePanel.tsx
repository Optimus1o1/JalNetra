"use client";

import React from "react";
import { Database, AlertCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { StorageCapacitySummary } from "@/lib/domain/storageOptimizationTypes";

interface StorageInfrastructurePanelProps {
  storage: StorageCapacitySummary;
}

export const StorageInfrastructurePanel: React.FC<StorageInfrastructurePanelProps> = ({
  storage,
}) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Storage Infrastructure &amp; Ownership Boundaries
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="cyan" size="sm">
            {storage.scope}
          </Badge>
          <Badge
            variant={
              storage.utilizationStatus === "RECORDED"
                ? "emerald"
                : storage.utilizationStatus === "PARTIAL"
                ? "amber"
                : "slate"
            }
            size="sm"
          >
            TELEMETRY: {storage.utilizationStatus}
          </Badge>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Installed Total Capacity</div>
          <div className="text-sm font-mono font-bold text-slate-100 mt-0.5">
            {(storage.installedStorageCapacityL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 2,
            })}{" "}
            kL
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            {storage.installedStorageCapacityL.toLocaleString("en-IN")} L
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Building-Owned Storage</div>
          <div className="text-sm font-mono font-semibold text-cyan-300 mt-0.5">
            {(storage.buildingOwnedCapacityL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 2,
            })}{" "}
            kL
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Society-Shared Storage</div>
          <div className="text-sm font-mono font-semibold text-emerald-300 mt-0.5">
            {(storage.organizationSharedCapacityL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 2,
            })}{" "}
            kL
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Recorded Available Headroom</div>
          <div className="text-sm font-mono font-semibold text-amber-300 mt-0.5">
            {storage.availableStorageHeadroomL !== null
              ? `${(storage.availableStorageHeadroomL / 1000).toLocaleString("en-IN", {
                  maximumFractionDigits: 2,
                })} kL`
              : "MISSING DATA"}
          </div>
          <div className="text-[10px] font-mono text-slate-400">
            {storage.recordedCurrentStorageL !== null
              ? `Current: ${storage.recordedCurrentStorageL.toLocaleString("en-IN")} L (${storage.recordedStorageUtilizationPct ?? 0}%)`
              : "No tank level meter reading"}
          </div>
        </div>
      </div>

      {storage.assets.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No storage tanks or cistern assets registered for this scope yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Tank / Infrastructure</th>
                <th className="py-2 pr-3">Ownership Scope</th>
                <th className="py-2 pr-3">Installed Cap</th>
                <th className="py-2 pr-3">Recorded Level</th>
                <th className="py-2">Attribution &amp; Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {storage.assets.map((asset) => (
                <tr key={asset.id} className="hover:bg-slate-900/40">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-100">{asset.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">{asset.assetType}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      variant={
                        asset.ownershipScope === "ORGANIZATION_SHARED" ? "emerald" : "cyan"
                      }
                      size="sm"
                    >
                      {asset.ownershipScope}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-100">
                    {asset.installedCapacityL.toLocaleString("en-IN")} L
                  </td>
                  <td className="py-2.5 pr-3 font-mono">
                    {asset.recordedCurrentStorageL !== null ? (
                      <span className="text-emerald-300">
                        {asset.recordedCurrentStorageL.toLocaleString("en-IN")} L
                      </span>
                    ) : (
                      <span className="text-amber-300 flex items-center gap-1">
                        <AlertCircle className="w-3 h-3" /> MISSING DATA
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-[11px] text-slate-300">
                    <div>{asset.attributionRule}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      Status: {asset.provenance}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {storage.rechargeAssessment && (
        <div className="rounded-lg border border-cyan-500/20 bg-slate-950/60 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-cyan-300">
              Hydrogeological Recharge Suitability ({storage.rechargeAssessment.suitabilityClass}):
            </span>{" "}
            <span className="text-slate-300">
              {storage.rechargeAssessment.recommendedMethod}
            </span>
          </div>
          <Badge variant="cyan" size="sm">
            Max {storage.rechargeAssessment.maxDailyRechargeCapacityL.toLocaleString("en-IN")} L/day (SIMULATED)
          </Badge>
        </div>
      )}

      {storage.notes.length > 0 && (
        <ul className="space-y-1 text-[11px] text-slate-400 list-disc pl-4">
          {storage.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </GlassCard>
  );
};
