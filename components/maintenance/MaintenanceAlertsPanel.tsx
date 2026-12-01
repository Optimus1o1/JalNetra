"use client";

import React from "react";
import { BellRing } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { MaintenanceAlertItem } from "@/lib/domain/maintenanceTypes";

interface MaintenanceAlertsPanelProps {
  alerts: MaintenanceAlertItem[];
}

export const MaintenanceAlertsPanel: React.FC<MaintenanceAlertsPanelProps> = ({ alerts }) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BellRing className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Maintenance &amp; Infrastructure Health Alerts
          </h3>
        </div>
        <Badge variant={alerts.length > 0 ? "amber" : "emerald"} size="sm">
          {alerts.length} ACTIVE (DEDUPLICATED)
        </Badge>
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No unresolved maintenance or operational fault alerts detected for current assets.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                alert.severity === "CRITICAL"
                  ? "border-rose-500/40 bg-rose-950/25 text-rose-100"
                  : alert.severity === "WARNING"
                  ? "border-amber-500/40 bg-amber-950/20 text-amber-100"
                  : "border-cyan-500/30 bg-cyan-950/20 text-cyan-100"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-semibold">{alert.title}</span>
                <div className="flex gap-1">
                  <Badge
                    variant={alert.alertNature === "OPERATIONAL_FAULT" ? "rose" : "slate"}
                    size="sm"
                  >
                    {alert.alertNature === "OPERATIONAL_FAULT"
                      ? "OPERATIONAL FAULT"
                      : "ADMIN REMINDER"}
                  </Badge>
                  <Badge
                    variant={
                      alert.severity === "CRITICAL"
                        ? "rose"
                        : alert.severity === "WARNING"
                        ? "amber"
                        : "cyan"
                    }
                    size="sm"
                  >
                    {alert.severity}
                  </Badge>
                </div>
              </div>
              <p className="opacity-85 leading-relaxed">{alert.triggeringCondition}</p>
              <div className="text-[11px] font-mono opacity-80">
                Action: {alert.recommendedAction}
              </div>
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  );
};
