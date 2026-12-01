"use client";

import React from "react";
import { History } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { RatingSnapshotSummaryRecord } from "@/lib/repositories/performanceRatingRepository";

interface RatingHistoryPanelProps {
  history: RatingSnapshotSummaryRecord[];
}

export const RatingHistoryPanel: React.FC<RatingHistoryPanelProps> = ({ history }) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Immutable Historical Rating Snapshots
          </h3>
        </div>
        <Badge variant="slate" size="sm">
          {history.length} SNAPSHOTS
        </Badge>
      </div>

      {history.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No persisted performance rating snapshots recorded yet for this entity. Trigger a persisted evaluation when PostgreSQL is connected to create a versioned snapshot.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Calculated At</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Score / Stars</th>
                <th className="py-2 pr-3">Methodology</th>
                <th className="py-2">Input Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="py-2 pr-3 text-slate-200">{h.calculatedAt.slice(0, 19)}Z</td>
                  <td className="py-2 pr-3">
                    <Badge
                      variant={
                        h.ratingStatus === "RATED"
                          ? "emerald"
                          : h.ratingStatus === "UNDER_REVIEW"
                          ? "amber"
                          : "slate"
                      }
                      size="sm"
                    >
                      {h.ratingStatus}
                    </Badge>
                  </td>
                  <td className="py-2 pr-3 text-cyan-300">
                    {h.overallScore !== null
                      ? `${h.overallScore}/100 (${h.starRating}★)`
                      : "NOT RATED"}
                  </td>
                  <td className="py-2 pr-3 text-slate-300">{h.methodologyVersion}</td>
                  <td className="py-2 text-slate-400">{h.inputHash.slice(0, 12)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
};
