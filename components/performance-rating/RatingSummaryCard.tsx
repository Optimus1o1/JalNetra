"use client";

import React from "react";
import { Award, Star, AlertTriangle, ShieldAlert } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { PerformanceRatingResult } from "@/lib/domain/ratingTypes";

interface RatingSummaryCardProps {
  rating: PerformanceRatingResult;
}

export const RatingSummaryCard: React.FC<RatingSummaryCardProps> = ({ rating }) => {
  const isNotRated = rating.ratingStatus === "NOT_RATED";
  const isUnderReview = rating.ratingStatus === "UNDER_REVIEW";

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Award className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-mono uppercase tracking-wider text-cyan-300 font-semibold">
            {rating.branding}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rating.demoBanner && (
            <Badge variant="amber" size="sm">
              {rating.demoBanner}
            </Badge>
          )}
          <Badge
            variant={
              isNotRated ? "slate" : isUnderReview ? "amber" : "emerald"
            }
            size="sm"
          >
            {rating.ratingStatus}
          </Badge>
          <Badge variant="cyan" size="sm">
            {rating.methodologyVersion}
          </Badge>
        </div>
      </div>

      {isNotRated ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-5 space-y-2">
          <div className="text-base font-bold text-amber-200 tracking-wide">
            NOT RATED — INSUFFICIENT VERIFIED OPERATIONAL EVIDENCE
          </div>
          <p className="text-xs text-slate-300">
            Evidence coverage is {rating.evidenceCoverage.evidenceCoveragePct.toFixed(1)}% (
            {rating.evidenceCoverage.eligibleDimensionCount} of 5 dimensions eligible). Installed infrastructure alone does not earn operational stars.
          </p>
          {rating.evidenceCoverage.ineligibilityReasons.length > 0 && (
            <ul className="list-disc pl-4 text-xs text-amber-100/90 space-y-0.5 pt-1">
              {rating.evidenceCoverage.ineligibilityReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      ) : isUnderReview ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-base font-bold text-amber-200 tracking-wide">
              UNDER REVIEW — INCOMPLETE EVIDENCE (OVERALL STAR RATING WITHHELD)
            </div>
            <Badge variant="amber" size="sm">
              {rating.evidenceCoverage.eligibleDimensionCount} / 5 DIMENSIONS ASSESSED
            </Badge>
          </div>
          <p className="text-xs text-slate-300">
            Minimum pilot evidence was met, but an overall star rating requires all 5 scoring dimensions with verified period alignment and complete records. Missing dimension weights are not redistributed.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
              <div className="text-[11px] font-mono text-slate-400 uppercase">
                Incomplete Weighted Subtotal
              </div>
              <div className="text-xl font-mono font-bold text-amber-300 mt-0.5">
                {rating.incompleteWeightedSubtotal != null
                  ? rating.incompleteWeightedSubtotal.toFixed(1)
                  : "—"}
                <span className="text-xs text-slate-400 font-normal">
                  {" "}
                  / {rating.assessedWeightPct ?? 0} assessed pts
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
              <div className="text-[11px] font-mono text-slate-400 uppercase">
                Evidence Coverage
              </div>
              <div className="text-xl font-mono font-bold text-cyan-300 mt-0.5">
                {rating.evidenceCoverage.evidenceCoveragePct.toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3 space-y-1">
              <div className="text-[11px] font-mono text-slate-400 uppercase">
                Missing / Held Dimensions
              </div>
              <div className="font-mono text-[11px] text-amber-200">
                {rating.missingDimensions && rating.missingDimensions.length > 0
                  ? rating.missingDimensions.join(", ")
                  : "Period / Completeness review"}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
          <div className="rounded-xl border border-emerald-500/30 bg-slate-950/70 p-4 space-y-1.5">
            <div className="text-[11px] font-mono text-slate-400 uppercase">
              Provisional Star Rating
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((starIdx) => (
                <Star
                  key={starIdx}
                  className={`w-6 h-6 ${
                    rating.starRating !== null && starIdx <= rating.starRating
                      ? "text-amber-400 fill-amber-400"
                      : "text-slate-700"
                  }`}
                />
              ))}
              <span className="ml-2 text-lg font-mono font-bold text-slate-100">
                {rating.starRating}/5
              </span>
            </div>
            <div className="text-xs text-emerald-300 font-medium">{rating.starBandLabel}</div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-slate-950/70 p-4 space-y-1">
            <div className="text-[11px] font-mono text-slate-400 uppercase">
              Overall Weighted Score
            </div>
            <div className="text-3xl font-mono font-bold text-cyan-300">
              {rating.overallScore !== null ? `${rating.overallScore}` : "—"}
              <span className="text-sm text-slate-400 font-normal"> / 100</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              Evidence Coverage: {rating.evidenceCoverage.evidenceCoveragePct.toFixed(1)}%
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-slate-950/70 p-4 space-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">Scope:</span>
              <span className="font-mono text-slate-100">{rating.scopeName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Reporting Window:</span>
              <span className="font-mono text-slate-200">
                {rating.reportingPeriodStart.slice(0, 10)} → {rating.reportingPeriodEnd.slice(0, 10)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Evaluated At:</span>
              <span className="font-mono text-slate-300">
                {rating.calculatedAt.slice(0, 19).replace("T", " ")}Z
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Input Hash:</span>
              <span className="font-mono text-cyan-300">{rating.inputHash.slice(0, 12)}…</span>
            </div>
          </div>
        </div>
      )}

      {rating.societyVsBuildingAverageNote && (
        <div className="rounded-lg border border-cyan-500/20 bg-cyan-950/20 p-3 text-xs text-cyan-100 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>{rating.societyVsBuildingAverageNote}</span>
        </div>
      )}

      <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-[11px] text-amber-200 flex items-start gap-2">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <span>{rating.disclaimer}</span>
      </div>
    </GlassCard>
  );
};
