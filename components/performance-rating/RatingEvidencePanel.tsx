"use client";

import React from "react";
import { FileCheck2, CheckCircle2, XCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { EvidenceCoverageReport } from "@/lib/domain/ratingTypes";

interface RatingEvidencePanelProps {
  coverage: EvidenceCoverageReport;
  limitations: string[];
}

export const RatingEvidencePanel: React.FC<RatingEvidencePanelProps> = ({
  coverage,
  limitations,
}) => {
  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCheck2 className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Operational Evidence Eligibility &amp; Provenance Coverage
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={coverage.meetsMinimumEvidenceRequirements ? "emerald" : "amber"} size="sm">
            COVERAGE: {coverage.evidenceCoveragePct.toFixed(1)}%
          </Badge>
          <Badge variant={coverage.reportingPeriodCompatible ? "cyan" : "rose"} size="sm">
            {coverage.reportingPeriodCompatible ? "PERIOD ALIGNED" : "PERIOD MISMATCH"}
          </Badge>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Eligible Fields</div>
          <div className="font-mono font-semibold text-emerald-300 mt-0.5">
            {coverage.eligibleDataFields.length} / {coverage.requiredDataFields.length}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Missing Fields</div>
          <div className="font-mono font-semibold text-rose-300 mt-0.5">
            {coverage.missingDataFields.length}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Estimated-Only (Excluded)</div>
          <div className="font-mono font-semibold text-amber-300 mt-0.5">
            {coverage.estimatedOnlyFields.length}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Simulated-Only (Excluded)</div>
          <div className="font-mono font-semibold text-slate-300 mt-0.5">
            {coverage.simulatedOnlyFields.length}
          </div>
        </div>
      </div>

      <div className="space-y-2 text-xs">
        {coverage.evidenceItems.map((item) => (
          <div
            key={item.fieldKey}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-950/50 p-3"
          >
            <div className="flex items-center gap-2">
              {item.eligibleForOperationalRating ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              )}
              <div>
                <div className="font-medium text-slate-100">{item.label}</div>
                <div className="text-[11px] text-slate-400">{item.sourceDescription}</div>
                <div className="text-[10px] font-mono text-slate-400/90 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                  {item.originalSource && <span>Source: {item.originalSource}</span>}
                  {item.recordedBy && <span>Recorded by: {item.recordedBy}</span>}
                  {item.recordedAt && <span>Recorded: {item.recordedAt.slice(0, 10)}</span>}
                  {item.measurementTimestamp && (
                    <span>Measured: {item.measurementTimestamp.slice(0, 10)}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {item.verificationStatus && (
                <Badge
                  variant={
                    item.verificationStatus === "INDEPENDENTLY_VERIFIED"
                      ? "cyan"
                      : item.verificationStatus === "SELF_REPORTED_UNVERIFIED"
                      ? "amber"
                      : "slate"
                  }
                  size="sm"
                >
                  {item.verificationStatus}
                </Badge>
              )}
              <Badge
                variant={item.eligibleForOperationalRating ? "emerald" : "amber"}
                size="sm"
              >
                {item.provenance}
                {item.sourceProvenanceClass &&
                item.sourceProvenanceClass !== item.provenance
                  ? ` (${item.sourceProvenanceClass})`
                  : ""}
              </Badge>
            </div>
          </div>
        ))}
      </div>

      {limitations.length > 0 && (
        <ul className="space-y-1 text-[11px] text-amber-200/85 list-disc pl-4">
          {limitations.map((lim, i) => (
            <li key={i}>{lim}</li>
          ))}
        </ul>
      )}
    </GlassCard>
  );
};
