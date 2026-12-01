"use client";

import React from "react";
import { Truck, Lock, AlertCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { WaterCostAnalysisResult, WaterLedgerEntryRecord } from "@/lib/domain/waterLedgerTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";

interface TankerPurchaseTrackerProps {
  entries: WaterLedgerEntryRecord[];
  costAnalysis: WaterCostAnalysisResult;
  financialsRedacted: boolean;
}

export const TankerPurchaseTracker: React.FC<TankerPurchaseTrackerProps> = ({
  entries,
  costAnalysis,
  financialsRedacted,
}) => {
  const tankerEntries = entries.filter((e) => e.category === "TANKER");

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Truck className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Tanker Procurement & Cost Tracker
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="amber" size="sm">
            {costAnalysis.tankerDeliveriesCount} DELIVERIES
          </Badge>
          {financialsRedacted && (
            <Badge variant="slate" size="sm">
              <Lock className="w-3 h-3 mr-1 inline" />
              BILLING MASKED
            </Badge>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Delivered Tanker Vol</div>
          <div className="text-sm font-mono font-semibold text-slate-100 mt-1">
            {(costAnalysis.tankerTotalVolumeL / 1000).toLocaleString("en-IN", {
              maximumFractionDigits: 2,
            })}{" "}
            kL
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Tanker Expenditure</div>
          <div className="text-sm font-mono font-semibold text-amber-300 mt-1">
            {financialsRedacted ? "[REDACTED]" : formatPaisaToInr(costAnalysis.tankerSpendPaisa)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Avg Effective Rate</div>
          <div className="text-sm font-mono font-semibold text-slate-100 mt-1">
            {financialsRedacted
              ? "[REDACTED]"
              : costAnalysis.averageTankerRateInrPerKl !== null
              ? `₹${costAnalysis.averageTankerRateInrPerKl.toFixed(2)} / kL`
              : "N/A"}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Municipal Spend</div>
          <div className="text-sm font-mono font-semibold text-cyan-300 mt-1">
            {financialsRedacted ? "[REDACTED]" : formatPaisaToInr(costAnalysis.municipalSpendPaisa)}
          </div>
        </div>
      </div>

      {tankerEntries.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No tanker purchases recorded in the current view.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Lot / Description</th>
                <th className="py-2 pr-3">Delivered vs Capacity</th>
                <th className="py-2 pr-3">Supplier & Invoice</th>
                <th className="py-2 text-right">Cost (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {tankerEntries.map((entry) => {
                const anomaly =
                  entry.tankerCapacityL != null && entry.volumeL > entry.tankerCapacityL;
                return (
                  <tr key={entry.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3 font-mono text-slate-300 whitespace-nowrap">
                      {entry.entryDate.slice(0, 10)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="text-slate-100 font-medium">{entry.sourceLabel}</div>
                      {entry.buildingName && (
                        <div className="text-[11px] text-slate-400">{entry.buildingName}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">
                      <span className="text-slate-100">
                        {entry.volumeL.toLocaleString("en-IN")} L
                      </span>
                      {entry.tankerCapacityL != null && (
                        <span className="text-slate-400 text-[11px] block">
                          Cap: {entry.tankerCapacityL.toLocaleString("en-IN")} L
                          {anomaly && (
                            <span className="text-amber-400 inline-flex items-center gap-0.5 ml-1">
                              <AlertCircle className="w-3 h-3" /> Exceeded
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">
                      {financialsRedacted ? (
                        <span className="font-mono text-slate-500">[REDACTED]</span>
                      ) : (
                        <>
                          <div>{entry.supplierRef ?? "Unspecified supplier"}</div>
                          {entry.supportingRef && (
                            <div className="text-[11px] font-mono text-slate-400">
                              Ref: {entry.supportingRef}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2.5 text-right font-mono text-amber-300 font-semibold">
                      {financialsRedacted ? "[REDACTED]" : formatPaisaToInr(entry.costPaisa)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
};
