"use client";

import React from "react";
import { Wrench, ArrowUpRight, CheckCircle2 } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { BuildingRecommendationItem } from "@/lib/domain/buildingTypes";

interface BuildingRecommendationsProps {
  recommendations: BuildingRecommendationItem[];
}

export const BuildingRecommendations: React.FC<BuildingRecommendationsProps> = ({
  recommendations,
}) => {
  return (
    <GlassCard className="p-4 space-y-3">
      <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-emerald-400" />
          <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
            Recommended Engineering Improvements
          </h4>
        </div>
        <span className="text-[11px] font-mono text-slate-400">
          {recommendations.length} Action{recommendations.length === 1 ? "" : "s"}
        </span>
      </div>

      {recommendations.length === 0 ? (
        <div className="p-4 rounded-lg bg-emerald-950/20 border border-emerald-500/30 flex items-center gap-3 text-xs font-mono text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            No critical rainwater hardware or capacity gaps identified under current assessment assumptions.
          </span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {recommendations.map((rec) => {
            const badgeVariant =
              rec.priority === "HIGH" ? "rose" : rec.priority === "MEDIUM" ? "amber" : "cyan";
            return (
              <div
                key={rec.id}
                className="p-3 rounded-lg bg-[#080c16] border border-slate-800/80 flex flex-col gap-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ArrowUpRight className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-100">{rec.title}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={badgeVariant} size="sm">
                      {rec.priority}
                    </Badge>
                    <Badge variant="slate" size="sm" dot={false}>
                      {rec.category} • {rec.provenance}
                    </Badge>
                  </div>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed pl-5">{rec.rationale}</p>
              </div>
            );
          })}
        </div>
      )}
    </GlassCard>
  );
};
