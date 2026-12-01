"use client";

import React from "react";
import {
  Droplets,
  Gauge,
  Waves,
  ShieldCheck,
  TrendingUp,
  Layers,
  Info,
  AlertTriangle,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { StatCard } from "@/components/ui/StatCard";
import { Badge } from "@/components/ui/Badge";
import type { BuildingAssessmentResult, BuildingProfileInput } from "@/lib/domain/buildingTypes";
import { BuildingProfileCard } from "./BuildingProfileCard";
import { BuildingStoragePanel } from "./BuildingStoragePanel";
import { BuildingRecommendations } from "./BuildingRecommendations";
import { BuildingRainwaterReport } from "./BuildingRainwaterReport";

interface BuildingAssessmentResultsProps {
  building: BuildingProfileInput;
  assessment: BuildingAssessmentResult;
  persistenceStatus: "SAVED_TO_POSTGRESQL" | "UNSAVED_LOCAL_PREVIEW" | "PERSISTENCE_FAILED" | "DEMO";
  persistenceMessage?: string | null;
}

export const BuildingAssessmentResults: React.FC<BuildingAssessmentResultsProps> = ({
  building,
  assessment,
  persistenceStatus,
  persistenceMessage,
}) => {
  const { metrics, comparison, rechargeAssessment, provenanceSummary, qualitySummary } = assessment;

  const demandApps = [
    { label: "Toilet Flushing", val: assessment.demandAllocation.applications.toiletFlushingL },
    { label: "Landscape", val: assessment.demandAllocation.applications.landscapeIrrigationL },
    { label: "HVAC Cooling", val: assessment.demandAllocation.applications.coolingHvacL },
    { label: "Washdown / Street", val: assessment.demandAllocation.applications.streetCleaningL },
  ];

  const monthlyMaxL = assessment.monthlyPotential
    ? Math.max(
        1,
        ...assessment.monthlyPotential.map((m) =>
          Math.max(m.estimatedCaptureL, m.estimatedReuseL, m.potentialOverflowL)
        )
      )
    : 1;

  return (
    <div className="space-y-5">
      {/* 1. Profile & Persistence Header */}
      <BuildingProfileCard
        building={building}
        persistenceStatus={persistenceStatus}
        persistenceMessage={persistenceMessage}
      />

      {/* 2. Separated Scientific Harvest, Capture, Reuse, Overflow KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          label={`Potential Harvest (${provenanceSummary.harvestPotential})`}
          value={metrics.potentialHarvestL.toLocaleString()}
          unit="L"
          icon={<Droplets className="w-4 h-4 text-sky-400" />}
          status="info"
          trend={{
            direction: "neutral",
            label: `Gross: ${(metrics.grossRainfallL / 1000).toFixed(1)} kL`,
          }}
        />

        <StatCard
          label={`Estimated Capture (${provenanceSummary.estimatedCapture})`}
          value={metrics.estimatedCaptureL.toLocaleString()}
          unit="L"
          icon={<Gauge className="w-4 h-4 text-cyan-400" />}
          status="ok"
          trend={{
            direction: "neutral",
            label: `η=${metrics.estimatedCollectionEfficiencyPct}% • Loss ${(metrics.uncollectedRunoffL / 1000).toFixed(1)}kL`,
          }}
        />

        <StatCard
          label={`Est. Reuse & Offset (${provenanceSummary.estimatedReuse})`}
          value={metrics.estimatedReuseL.toLocaleString()}
          unit="L"
          icon={<TrendingUp className="w-4 h-4 text-emerald-400" />}
          status={metrics.freshwaterDemandOffsetPct >= 40 ? "ok" : "warn"}
          trend={{
            direction: "up",
            label: `${metrics.freshwaterDemandOffsetPct}% Demand Offset`,
            isPositive: true,
          }}
        />

        <StatCard
          label="Potential Overflow & Recharge"
          value={metrics.potentialOverflowL.toLocaleString()}
          unit="L"
          icon={<Waves className="w-4 h-4 text-rose-400" />}
          status={metrics.potentialOverflowL > 0 ? "warn" : "ok"}
          trend={{
            direction: metrics.potentialOverflowL > 0 ? "up" : "neutral",
            label: `Recharge: ${rechargeAssessment.suitabilityClass}`,
            isPositive: metrics.potentialOverflowL === 0,
          }}
        />
      </div>

      {/* 3. Measured vs Estimated Evidence Strip */}
      <GlassCard className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-200">
              Measured Operational Evidence vs. Modeled Estimates
            </div>
            <div className="text-xs font-mono text-slate-400">
              {metrics.actualMeasuredCaptureL !== null ? (
                <span>
                  Actual Capture:{" "}
                  <strong className="text-emerald-300">
                    {metrics.actualMeasuredCaptureL.toLocaleString()} L
                  </strong>{" "}
                  ({provenanceSummary.actualCapture}) • Actual Efficiency:{" "}
                  <strong className="text-cyan-300">
                    {metrics.actualCollectionEfficiencyPct !== null
                      ? `${metrics.actualCollectionEfficiencyPct}%`
                      : "N/A"}
                  </strong>
                  {metrics.actualMeasuredReuseL !== null && (
                    <> • Actual Reused: {metrics.actualMeasuredReuseL.toLocaleString()} L</>
                  )}
                </span>
              ) : (
                <span>
                  Actual Captured Water: <strong className="text-amber-300">NOT MEASURED</strong> — Actual
                  efficiency is not calculated from theoretical estimates alone.
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Badge
              variant={qualitySummary.actualMeasurementQuality === "VALID" ? "emerald" : "amber"}
              size="sm"
            >
              {qualitySummary.actualMeasurementQuality === "VALID"
                ? "ACTUALS RECORDED"
                : "INSUFFICIENT OPERATIONAL EVIDENCE"}
            </Badge>
            <Badge variant="slate" size="sm" dot={false}>
              QUALITY: {qualitySummary.overallQualityState}
            </Badge>
          </div>
        </div>
      </GlassCard>

      {/* 4. Storage Adequacy Panel + Recharge & Non-Potable Allocation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7">
          <BuildingStoragePanel assessment={assessment} />
        </div>

        <div className="lg:col-span-5 space-y-4">
          {/* Recharge Suitability Card */}
          <GlassCard className="p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
                  Recharge Suitability (rechargeSuitability.ts)
                </h4>
              </div>
              <Badge
                variant={
                  rechargeAssessment.suitabilityClass === "HIGH" ||
                  rechargeAssessment.suitabilityClass === "EXCELLENT"
                    ? "emerald"
                    : rechargeAssessment.suitabilityClass === "UNSUITABLE" ||
                      rechargeAssessment.suitabilityClass === "LOW"
                    ? "rose"
                    : "amber"
                }
                size="sm"
              >
                {rechargeAssessment.suitabilityClass} ({rechargeAssessment.rechargeScore ?? 0}/100)
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
                <div className="text-[10px] text-slate-400">MAX SAFE DAILY RECHARGE</div>
                <div className="text-sm font-bold text-emerald-300 mt-0.5 tabular-nums">
                  {rechargeAssessment.maxDailyRechargeCapacityL.toLocaleString()} L/day
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
                <div className="text-[10px] text-slate-400">HYDROGEOLOGY SOURCE</div>
                <div className="text-sm font-bold text-slate-200 mt-0.5">
                  {provenanceSummary.buildingInputs.hydrogeology}
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {rechargeAssessment.recommendedMethod}
            </p>
            {rechargeAssessment.limitingFactors && rechargeAssessment.limitingFactors.length > 0 && (
              <ul className="text-[11px] font-mono text-amber-300 list-disc pl-4 space-y-0.5">
                {rechargeAssessment.limitingFactors.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </GlassCard>

          {/* Demand Allocation Breakdown */}
          <GlassCard className="p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
              <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
                Non-Potable Reuse Breakdown
              </h4>
              <Badge variant="slate" size="sm" dot={false}>
                ASSUMED ({assessment.demandAllocation.profile.name.split(" ")[0]})
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              {demandApps.map((app) => (
                <div
                  key={app.label}
                  className="p-2.5 rounded bg-[#080c16] border border-slate-800/80 flex items-center justify-between"
                >
                  <span className="text-slate-400">{app.label}</span>
                  <span className="text-slate-100 font-bold tabular-nums">
                    {app.val.toLocaleString()} L
                  </span>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      </div>

      {/* 5. Monthly Potential Series Chart (if 12-month series provided) */}
      {assessment.monthlyPotential && assessment.annualSummary && (
        <GlassCard className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
            <div>
              <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
                12-Month Water Balance Trajectory (SIMULATED)
              </h4>
              <p className="text-[11px] font-mono text-slate-400">
                Annual Rain: {assessment.annualSummary.annualRainfallMm.toLocaleString()} mm • Annual Est.
                Capture: {(assessment.annualSummary.annualEstimatedCaptureL / 1000).toFixed(1)} kL • Annual Est.
                Reuse: {(assessment.annualSummary.annualEstimatedReuseL / 1000).toFixed(1)} kL
              </p>
            </div>
            <Badge variant="cyan" size="sm" dot={false}>
              MONTHLY TIME-SERIES
            </Badge>
          </div>

          <div className="grid grid-cols-12 gap-2 items-end h-44 pt-4 px-2 rounded-lg bg-[#080c16] border border-slate-800/80">
            {assessment.monthlyPotential.map((m) => {
              const capH = Math.round((m.estimatedCaptureL / monthlyMaxL) * 100);
              const reuseH = Math.round((m.estimatedReuseL / monthlyMaxL) * 100);
              const overflowH = Math.round((m.potentialOverflowL / monthlyMaxL) * 100);
              return (
                <div
                  key={m.monthIndex}
                  className="flex flex-col items-center justify-end h-full gap-1"
                  title={`${m.monthLabel}: Rain ${m.rainfallMm}mm | Capture ${m.estimatedCaptureL.toLocaleString()}L | Reuse ${m.estimatedReuseL.toLocaleString()}L | Overflow ${m.potentialOverflowL.toLocaleString()}L`}
                >
                  <div className="w-full flex items-end justify-center gap-0.5 h-32">
                    <div
                      className="w-2 rounded-t bg-cyan-500/85"
                      style={{ height: `${Math.max(2, capH)}%` }}
                    />
                    <div
                      className="w-2 rounded-t bg-emerald-500/85"
                      style={{ height: `${Math.max(2, reuseH)}%` }}
                    />
                    {m.potentialOverflowL > 0 && (
                      <div
                        className="w-1.5 rounded-t bg-rose-500/85"
                        style={{ height: `${Math.max(2, overflowH)}%` }}
                      />
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">{m.monthLabel}</span>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-cyan-500" /> Est. Capture
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> Est. Reuse
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" /> Potential Overflow
            </span>
          </div>
        </GlassCard>
      )}

      {/* 6. Baseline vs. Proposed Improvement Comparison */}
      <GlassCard className="p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
              Existing System vs. Proposed Improvement Comparison
            </h4>
          </div>
          <Badge variant="cyan" size="sm">
            BOTH SCENARIOS: SIMULATED
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
          <div className="p-3.5 rounded-lg bg-[#080c16] border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-200 uppercase">Existing System (Baseline)</span>
              <Badge variant="slate" size="sm" dot={false}>
                Score {comparison.baseline.circularityScore.compositeScore ?? 0}/100
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 text-slate-400">
              <div>Collection Eff: {(comparison.baseline.collectionEfficiency * 100).toFixed(0)}%</div>
              <div>Tank Cap: {comparison.baseline.storageCapacityL.toLocaleString()} L</div>
              <div>Est. Capture: {comparison.baseline.estimatedCaptureL.toLocaleString()} L</div>
              <div>Est. Reuse: {comparison.baseline.estimatedReuseL.toLocaleString()} L</div>
              <div>Overflow: {comparison.baseline.potentialOverflowL.toLocaleString()} L</div>
              <div>Offset: {comparison.baseline.demandOffsetPct}%</div>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-[#0a1524] border border-cyan-500/35 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-cyan-300 uppercase">Proposed Improvement (Simulated)</span>
              <Badge variant="emerald" size="sm">
                Score {comparison.proposed.circularityScore.compositeScore ?? 0}/100 (
                {comparison.deltas.circularityScoreGain >= 0 ? "+" : ""}
                {comparison.deltas.circularityScoreGain})
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 text-slate-300">
              <div>Collection Eff: {(comparison.proposed.collectionEfficiency * 100).toFixed(0)}%</div>
              <div>
                Tank Cap: {comparison.proposed.storageCapacityL.toLocaleString()} L (
                +{comparison.deltas.addedStorageCapacityL.toLocaleString()} L)
              </div>
              <div>
                Est. Capture: {comparison.proposed.estimatedCaptureL.toLocaleString()} L (
                +{comparison.deltas.additionalCaptureL.toLocaleString()} L)
              </div>
              <div>
                Est. Reuse: {comparison.proposed.estimatedReuseL.toLocaleString()} L (
                +{comparison.deltas.additionalReuseL.toLocaleString()} L)
              </div>
              <div>
                Overflow: {comparison.proposed.potentialOverflowL.toLocaleString()} L (
                -{comparison.deltas.overflowReductionL.toLocaleString()} L)
              </div>
              <div>
                Offset: {comparison.proposed.demandOffsetPct}% (
                +{comparison.deltas.demandOffsetGainPct}%)
              </div>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* 7. Recommendations */}
      <BuildingRecommendations recommendations={assessment.recommendations} />

      {/* 8. Report Export */}
      <BuildingRainwaterReport
        building={building}
        assessment={assessment}
        persistenceStatus={persistenceStatus}
      />

      {/* 9. Reproducibility, Assumptions & Warnings */}
      <GlassCard tone="dark" className="p-4 space-y-3 text-xs font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300 border-b border-slate-800/80 pb-2">
          <div className="flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-cyan-400" />
            <span>
              Scenario Hash: <strong className="text-cyan-300">{assessment.scenarioHash}</strong>
            </span>
          </div>
          <div className="text-slate-400">
            Calc v{assessment.calculationVersion} • Model v{assessment.modelVersion} • Applicability:{" "}
            {qualitySummary.applicabilityState}
          </div>
        </div>

        {assessment.warnings.length > 0 && (
          <div className="space-y-1 text-amber-300">
            {assessment.warnings.map((w) => (
              <div key={w} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        <div className="text-[11px] text-slate-400 space-y-1">
          <div className="uppercase text-slate-300 font-semibold">Explicit Assumptions</div>
          <ul className="list-disc pl-4 space-y-0.5">
            {assessment.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      </GlassCard>
    </div>
  );
};
