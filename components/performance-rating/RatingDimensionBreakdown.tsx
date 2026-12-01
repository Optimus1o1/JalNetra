"use client";

import React from "react";
import { Layers } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { DimensionScoreResult } from "@/lib/domain/ratingTypes";

interface RatingDimensionBreakdownProps {
  dimensions: DimensionScoreResult[];
}

export const RatingDimensionBreakdown: React.FC<RatingDimensionBreakdownProps> = ({
  dimensions,
}) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            5-Dimension Provisional Score Breakdown
          </h3>
        </div>
        <Badge variant="cyan" size="sm">
          NO SILENT WEIGHT REDISTRIBUTION
        </Badge>
      </div>

      <div className="space-y-3">
        {dimensions.map((dim) => {
          const isScored = dim.score !== null;
          return (
            <div
              key={dim.key}
              className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-4 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-100">{dim.label}</span>
                  <Badge variant="slate" size="sm">
                    Weight: {dim.weightPct}%
                  </Badge>
                  <Badge
                    variant={
                      dim.status === "ELIGIBLE_SCORED"
                        ? "emerald"
                        : dim.status === "UNDER_REVIEW"
                        ? "amber"
                        : "rose"
                    }
                    size="sm"
                  >
                    {dim.status}
                  </Badge>
                </div>

                <div className="font-mono text-right">
                  {isScored ? (
                    <span className="text-sm font-bold text-cyan-300">
                      {dim.score}/100{" "}
                      <span className="text-[11px] text-slate-400 font-normal">
                        (+{dim.weightedContribution?.toFixed(1)} pts)
                      </span>
                    </span>
                  ) : (
                    <span className="text-amber-300">EXCLUDED (0 pts)</span>
                  )}
                </div>
              </div>

              <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    isScored ? "bg-emerald-500" : "bg-slate-700"
                  }`}
                  style={{ width: `${dim.score ?? 0}%` }}
                />
              </div>

              {dim.positiveContributors.length > 0 && (
                <ul className="text-emerald-200/90 list-disc pl-4 space-y-0.5">
                  {dim.positiveContributors.map((p, idx) => (
                    <li key={idx}>{p}</li>
                  ))}
                </ul>
              )}

              {dim.negativeContributors.length > 0 && (
                <ul className="text-amber-200/90 list-disc pl-4 space-y-0.5">
                  {dim.negativeContributors.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400">
                <span>Provenance: {dim.provenanceSummary}</span>
                {dim.verificationStatus && (
                  <Badge
                    variant={
                      dim.verificationStatus === "INDEPENDENTLY_VERIFIED"
                        ? "cyan"
                        : dim.verificationStatus === "SELF_REPORTED_UNVERIFIED"
                        ? "amber"
                        : "slate"
                    }
                    size="sm"
                  >
                    {dim.verificationStatus}
                  </Badge>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </GlassCard>
  );
};
