"use client";

import React from "react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { SocietyMetricValue } from "@/lib/domain/societyTypes";

interface SocietyMetricCardProps {
  title: string;
  metric: SocietyMetricValue<number>;
  icon: React.ReactNode;
}

export const SocietyMetricCard: React.FC<SocietyMetricCardProps> = ({
  title,
  metric,
  icon,
}) => {
  const isAvailable = metric.value !== null && metric.value !== undefined;

  const provVariant =
    metric.provenance === "MEASURED"
      ? "emerald"
      : metric.provenance === "DEMONSTRATION"
      ? "amber"
      : metric.provenance === "SIMULATED"
      ? "cyan"
      : "slate";

  const qualVariant =
    metric.quality === "VALID"
      ? "emerald"
      : metric.quality === "ESTIMATED"
      ? "amber"
      : "rose";

  const formattedVal = isAvailable
    ? typeof metric.value === "number"
      ? metric.value.toLocaleString()
      : String(metric.value)
    : "DATA NOT AVAILABLE";

  return (
    <GlassCard className="p-3.5 flex flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-300">
          {title}
        </span>
        <span className="text-slate-400 shrink-0">{icon}</span>
      </div>

      <div>
        {isAvailable ? (
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl sm:text-2xl font-bold font-mono text-slate-100 tabular-nums">
              {formattedVal}
            </span>
            <span className="text-xs font-mono text-slate-400">{metric.unit}</span>
          </div>
        ) : (
          <div className="text-xs font-mono font-bold text-amber-300 tracking-wide py-1">
            DATA NOT AVAILABLE
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={provVariant} size="sm" dot={false}>
            {metric.provenance}
          </Badge>
          <Badge variant={qualVariant} size="sm" dot={false}>
            {metric.quality}
          </Badge>
        </div>
        <div
          className="text-[10px] font-mono text-slate-400 truncate"
          title={`${metric.dataSource} | Period: ${metric.period}`}
        >
          {metric.dataSource} • {metric.period}
        </div>
      </div>
    </GlassCard>
  );
};
