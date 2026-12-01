"use client";

import React from "react";
import { BarChart3 } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { WaterTrendBucket, WaterTrendPeriod } from "@/lib/domain/waterLedgerTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";

interface WaterDemandAnalyticsProps {
  period: WaterTrendPeriod;
  onPeriodChange: (p: WaterTrendPeriod) => void;
  buckets: WaterTrendBucket[];
  financialsRedacted: boolean;
}

const PERIOD_OPTIONS: Array<{ value: WaterTrendPeriod; label: string }> = [
  { value: "DAILY", label: "Daily" },
  { value: "WEEKLY", label: "Weekly" },
  { value: "MONTHLY", label: "Monthly" },
  { value: "QUARTERLY", label: "Quarterly" },
  { value: "ANNUAL", label: "Annual" },
];

export const WaterDemandAnalytics: React.FC<WaterDemandAnalyticsProps> = ({
  period,
  onPeriodChange,
  buckets,
  financialsRedacted,
}) => {
  const maxVolumeL = Math.max(
    1,
    ...buckets.map((b) => Math.max(b.totalInflowL, b.totalConsumptionL, b.rainwaterReuseL))
  );

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Supply, Consumption & Rainwater Offset Trends
          </h3>
          <Badge variant="cyan" size="sm">
            {period}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onPeriodChange(opt.value)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition border ${
                period === opt.value
                  ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50"
                  : "bg-slate-900/70 text-slate-400 border-slate-800 hover:text-slate-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {buckets.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-5 text-xs text-slate-400">
          No persisted historical water ledger buckets exist for the selected period range. Log water entries over time to inspect genuine period-over-period demand, tanker dependency, and rainwater offset trends.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Lightweight SVG Bar Chart (zero external chart lib dependency) */}
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-4 overflow-x-auto">
            <svg
              viewBox={`0 0 ${Math.max(480, buckets.length * 90)} 180`}
              className="w-full h-44 min-w-[420px]"
              role="img"
              aria-label="Water supply, tanker, and rainwater reuse trend chart"
            >
              <line x1="20" y1="145" x2={Math.max(460, buckets.length * 90 - 10)} y2="145" stroke="#1e293b" strokeWidth="1" />
              {buckets.map((bucket, idx) => {
                const xBase = 32 + idx * 86;
                const scaleH = (v: number) => Math.max(2, Math.round((v / maxVolumeL) * 115));
                const inflowH = scaleH(bucket.totalInflowL);
                const tankerH = scaleH(bucket.tankerInflowL);
                const reuseH = scaleH(bucket.rainwaterReuseL);

                return (
                  <g key={bucket.bucketKey}>
                    {/* Total Inflow */}
                    <rect
                      x={xBase}
                      y={145 - inflowH}
                      width="16"
                      height={inflowH}
                      rx="3"
                      fill="#06b6d4"
                      opacity="0.85"
                    />
                    {/* Tanker Portion */}
                    <rect
                      x={xBase + 19}
                      y={145 - tankerH}
                      width="16"
                      height={tankerH}
                      rx="3"
                      fill="#f59e0b"
                      opacity="0.9"
                    />
                    {/* Rainwater Reuse */}
                    <rect
                      x={xBase + 38}
                      y={145 - reuseH}
                      width="16"
                      height={reuseH}
                      rx="3"
                      fill="#10b981"
                      opacity="0.9"
                    />
                    <text
                      x={xBase + 27}
                      y="164"
                      textAnchor="middle"
                      fill="#94a3b8"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      {bucket.bucketLabel}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="flex flex-wrap gap-4 text-[11px] font-mono text-slate-300 mt-2">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-cyan-500 inline-block" />
                Total Supply Inflow
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                Tanker Inflow
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                Rainwater Reuse
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                  <th className="py-2 pr-3">Period</th>
                  <th className="py-2 pr-3">Inflow (kL)</th>
                  <th className="py-2 pr-3">Tanker (kL)</th>
                  <th className="py-2 pr-3">Tanker Dep %</th>
                  <th className="py-2 pr-3">Reuse (kL)</th>
                  <th className="py-2 pr-3">Demand Offset %</th>
                  <th className="py-2 text-right">Tanker Spend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {buckets.map((b) => (
                  <tr key={b.bucketKey} className="hover:bg-slate-900/40">
                    <td className="py-2 pr-3 text-slate-200">{b.bucketLabel}</td>
                    <td className="py-2 pr-3 text-cyan-300">
                      {(b.totalInflowL / 1000).toFixed(2)}
                    </td>
                    <td className="py-2 pr-3 text-amber-300">
                      {(b.tankerInflowL / 1000).toFixed(2)}
                    </td>
                    <td className="py-2 pr-3 text-slate-200">
                      {b.tankerDependencyPct !== null ? `${b.tankerDependencyPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="py-2 pr-3 text-emerald-300">
                      {(b.rainwaterReuseL / 1000).toFixed(2)}
                    </td>
                    <td className="py-2 pr-3 text-emerald-300">
                      {b.rainwaterOffsetPct !== null ? `${b.rainwaterOffsetPct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="py-2 text-right text-amber-200">
                      {financialsRedacted ? "[REDACTED]" : formatPaisaToInr(b.tankerSpendPaisa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </GlassCard>
  );
};
