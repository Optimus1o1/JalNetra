"use client";

import React from "react";
import { Activity } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { ConsumptionBreakdownRow } from "@/lib/domain/waterLedgerTypes";

interface WaterConsumptionBreakdownProps {
  rows: ConsumptionBreakdownRow[];
}

export const WaterConsumptionBreakdown: React.FC<WaterConsumptionBreakdownProps> = ({ rows }) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Water Demand & Reuse Breakdown
          </h3>
        </div>
        <Badge variant="emerald" size="sm">
          END-USE LEDGER
        </Badge>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No recorded consumption or rainwater reuse demand logs yet. Log metered building demand or reuse loops to inspect category shares.
        </div>
      ) : (
        <div className="space-y-2.5">
          {rows.map((row) => (
            <div
              key={row.usageCategory}
              className="rounded-lg border border-slate-800/70 bg-slate-950/50 p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-100">{row.label}</span>
                  {row.usageCategory === "UNSPECIFIED" && (
                    <Badge variant="slate" size="sm">
                      NO SUB-METER
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2.5 font-mono">
                  <span className="text-slate-200">
                    {(row.volumeL / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} kL
                  </span>
                  <span className="text-emerald-300 font-semibold">
                    {row.sharePct.toFixed(1)}%
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500/80"
                  style={{ width: `${Math.min(100, row.sharePct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  );
};
