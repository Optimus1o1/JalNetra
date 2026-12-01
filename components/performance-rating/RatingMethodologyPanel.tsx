"use client";

import React from "react";
import { BookOpen } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { getRatingMethodology } from "@/lib/domain/ratingMethodology";

interface RatingMethodologyPanelProps {
  methodologyVersion: string;
}

export const RatingMethodologyPanel: React.FC<RatingMethodologyPanelProps> = ({
  methodologyVersion,
}) => {
  const methodology = getRatingMethodology(methodologyVersion);

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Rating Methodology &amp; Pilot Weighting Reference
          </h3>
        </div>
        <Badge variant="cyan" size="sm">
          {methodology.methodologyVersion}
        </Badge>
      </div>

      <p className="text-xs text-slate-300">{methodology.statusNote}</p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="space-y-2">
          <div className="font-mono text-[11px] uppercase text-slate-400">
            Dimension Weights (Pilot Total: 100%)
          </div>
          {methodology.weights.map((w) => (
            <div
              key={w.key}
              className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 space-y-1"
            >
              <div className="flex justify-between font-semibold text-slate-100">
                <span>{w.label}</span>
                <span className="font-mono text-cyan-300">{w.weightPct}%</span>
              </div>
              <p className="text-[11px] text-slate-400">{w.weightRationale}</p>
            </div>
          ))}
        </div>

        <div className="space-y-3">
          <div className="space-y-2">
            <div className="font-mono text-[11px] uppercase text-slate-400">
              Provisional Pilot Star Bands
            </div>
            <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 space-y-1.5 font-mono">
              {methodology.bands.map((b) => (
                <div key={b.stars} className="flex justify-between text-[11px]">
                  <span className="text-amber-300">{b.stars} ★</span>
                  <span className="text-slate-200">
                    {b.minScore}–{b.maxScore}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 space-y-1.5 text-[11px] text-slate-300">
            <div className="font-semibold text-slate-100">Unassessed Weight &amp; Rounding Rules</div>
            <p>{methodology.unassessedDimensionPolicy}</p>
            <p className="text-slate-400">{methodology.roundingRule}</p>
          </div>
        </div>
      </div>
    </GlassCard>
  );
};
