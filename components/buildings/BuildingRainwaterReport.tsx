"use client";

import React from "react";
import { FileDown, Printer, FileJson } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import {
  BUILDING_CATEGORY_LABELS,
  ROOF_MATERIAL_DEFAULTS,
  type BuildingAssessmentResult,
  type BuildingProfileInput,
} from "@/lib/domain/buildingTypes";

interface BuildingRainwaterReportProps {
  building: BuildingProfileInput;
  assessment: BuildingAssessmentResult;
  persistenceStatus: "SAVED_TO_POSTGRESQL" | "UNSAVED_LOCAL_PREVIEW" | "PERSISTENCE_FAILED" | "DEMO";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildStandaloneReportHtml(
  building: BuildingProfileInput,
  assessment: BuildingAssessmentResult,
  persistenceStatus: string
): string {
  const m = assessment.metrics;
  const prov = assessment.provenanceSummary;
  const recsHtml =
    assessment.recommendations.length > 0
      ? assessment.recommendations
          .map(
            (r) =>
              `<li><strong>[${escapeHtml(r.priority)} | ${escapeHtml(r.category)} | ${escapeHtml(r.provenance)}]</strong> ${escapeHtml(r.title)} — ${escapeHtml(r.rationale)}</li>`
          )
          .join("")
      : "<li>No critical gaps detected under current assumptions.</li>";

  const assumptionsHtml = assessment.assumptions.map((a) => `<li>${escapeHtml(a)}</li>`).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>JALNETRA Building Rainwater Assessment — ${escapeHtml(building.name)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
  h1, h2 { margin-bottom: 6px; color: #0c4a6e; }
  .meta { font-family: monospace; font-size: 12px; background: #f1f5f9; padding: 12px; border-radius: 6px; margin-bottom: 20px; }
  .banner { background: #fef3c7; border: 1px solid #f59e0b; padding: 10px 14px; border-radius: 6px; font-size: 12px; margin-bottom: 20px; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0 22px; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #e2e8f0; }
  .badge { font-family: monospace; font-size: 11px; padding: 2px 6px; border-radius: 4px; background: #e0f2fe; color: #0369a1; }
</style>
</head>
<body>
  <h1>JALNETRA — Building Rainwater Harvesting Assessment Report</h1>
  <div class="meta">
    Building: ${escapeHtml(building.name)} | Category: ${escapeHtml(BUILDING_CATEGORY_LABELS[building.category])} | Location: ${escapeHtml(building.locationAddress)}<br/>
    Assessment Date: ${escapeHtml(assessment.assessmentDate)} | Scenario Hash: ${escapeHtml(assessment.scenarioHash)}<br/>
    Calculation Version: ${escapeHtml(assessment.calculationVersion)} | Model Version: ${escapeHtml(assessment.modelVersion)} | Persistence: ${escapeHtml(persistenceStatus)}
  </div>
  <div class="banner">
    <strong>PROVISIONAL TECHNICAL ASSESSMENT — NOT AN OFFICIAL STATUTORY CERTIFICATION.</strong><br/>
    Infrastructure Readiness & Operational Performance Star Rating will be generated in Checkpoints 5–6 when maintenance & operational ledger series are linked. Quality State: ${escapeHtml(assessment.qualitySummary.overallQualityState)} | Applicability: ${escapeHtml(assessment.qualitySummary.applicabilityState)}.
  </div>

  <h2>1. Building Profile & Hydraulic Assumptions</h2>
  <table>
    <tr><th>Parameter</th><th>Value</th><th>Provenance</th></tr>
    <tr><td>Rooftop Catchment Area</td><td>${building.roofAreaSqM.toLocaleString()} m²</td><td><span class="badge">${escapeHtml(prov.buildingInputs.roofArea)}</span></td></tr>
    <tr><td>Roof Material & Runoff Coefficient (C)</td><td>${escapeHtml(ROOF_MATERIAL_DEFAULTS[building.roofMaterial].label)} (C = ${building.runoffCoefficient.toFixed(2)})</td><td><span class="badge">${escapeHtml(prov.buildingInputs.runoffCoefficient)}</span></td></tr>
    <tr><td>Collection Efficiency (η)</td><td>${(building.collectionEfficiency * 100).toFixed(1)}%</td><td><span class="badge">${escapeHtml(prov.buildingInputs.collectionEfficiency)}</span></td></tr>
    <tr><td>Evaluated Rainfall (${escapeHtml(assessment.rainfallInputMode)})</td><td>${assessment.rainfallMm.toLocaleString()} mm</td><td><span class="badge">${escapeHtml(prov.buildingInputs.rainfall)}</span></td></tr>
    <tr><td>Existing Tank Capacity</td><td>${building.existingStorageCapacityL.toLocaleString()} L</td><td><span class="badge">${escapeHtml(prov.buildingInputs.existingStorageCapacity)}</span></td></tr>
    <tr><td>Initial Tank Storage Level</td><td>${building.currentStorageLevelL !== null && building.currentStorageLevelL !== undefined ? `${building.currentStorageLevelL.toLocaleString()} L` : "0 L (Dry start assumed; live level unmeasured)"}</td><td><span class="badge">${escapeHtml(prov.buildingInputs.currentStorageLevel)}</span></td></tr>
    <tr><td>Daily Non-Potable Demand</td><td>${building.dailyNonPotableDemandL.toLocaleString()} L/day</td><td><span class="badge">${escapeHtml(prov.buildingInputs.dailyNonPotableDemand)}</span></td></tr>
  </table>

  <h2>2. Harvesting, Storage, Reuse & Recharge Metrics (Measured vs. Estimated)</h2>
  <table>
    <tr><th>Metric</th><th>Value</th><th>Provenance</th></tr>
    <tr><td>Gross Incident Rainfall Volume</td><td>${m.grossRainfallL.toLocaleString()} L</td><td><span class="badge">SIMULATED</span></td></tr>
    <tr><td>Potential Harvest (Before Filter/Collection Losses)</td><td>${m.potentialHarvestL.toLocaleString()} L</td><td><span class="badge">${escapeHtml(prov.harvestPotential)}</span></td></tr>
    <tr><td>Estimated Capture (After Collection Efficiency η)</td><td>${m.estimatedCaptureL.toLocaleString()} L</td><td><span class="badge">${escapeHtml(prov.estimatedCapture)}</span></td></tr>
    <tr><td>Actual Measured Capture (Metered)</td><td>${m.actualMeasuredCaptureL !== null ? `${m.actualMeasuredCaptureL.toLocaleString()} L (${m.actualCollectionEfficiencyPct ?? "N/A"}% actual efficiency)` : "NOT MEASURED / INSUFFICIENT OPERATIONAL EVIDENCE"}</td><td><span class="badge">${escapeHtml(prov.actualCapture)}</span></td></tr>
    <tr><td>Estimated Uncollected Runoff</td><td>${m.uncollectedRunoffL.toLocaleString()} L</td><td><span class="badge">SIMULATED</span></td></tr>
    <tr><td>Estimated Rainwater Reuse & Demand Offset</td><td>${m.estimatedReuseL.toLocaleString()} L (${m.freshwaterDemandOffsetPct}%)</td><td><span class="badge">${escapeHtml(prov.estimatedReuse)}</span></td></tr>
    <tr><td>Actual Measured Reuse</td><td>${m.actualMeasuredReuseL !== null ? `${m.actualMeasuredReuseL.toLocaleString()} L` : "NOT MEASURED"}</td><td><span class="badge">${escapeHtml(prov.actualReuse)}</span></td></tr>
    <tr><td>Potential Overflow</td><td>${m.potentialOverflowL.toLocaleString()} L</td><td><span class="badge">${escapeHtml(prov.storageBalance)}</span></td></tr>
    <tr><td>Post-Period Storage & Recommended Band</td><td>${m.estimatedAvailableStorageL.toLocaleString()} L (${escapeHtml(assessment.storageSizingBasis)}; Target Band: ${m.recommendedStorageBandL.toLocaleString()} L)</td><td><span class="badge">SIMULATED</span></td></tr>
    <tr><td>Groundwater Recharge Suitability</td><td>${escapeHtml(assessment.rechargeAssessment.suitabilityClass)} (Score: ${assessment.rechargeAssessment.rechargeScore ?? 0}/100, Max Daily: ${assessment.rechargeAssessment.maxDailyRechargeCapacityL.toLocaleString()} L/day)</td><td><span class="badge">${escapeHtml(prov.rechargeAssessment)}</span></td></tr>
  </table>

  <h2>3. Existing System vs. Proposed Improvement Comparison (SIMULATED)</h2>
  <table>
    <tr><th>Scenario</th><th>Efficiency</th><th>Tank Capacity</th><th>Estimated Capture</th><th>Estimated Reuse</th><th>Overflow</th><th>Circularity Index</th></tr>
    <tr><td>Existing System</td><td>${(assessment.comparison.baseline.collectionEfficiency * 100).toFixed(0)}%</td><td>${assessment.comparison.baseline.storageCapacityL.toLocaleString()} L</td><td>${assessment.comparison.baseline.estimatedCaptureL.toLocaleString()} L</td><td>${assessment.comparison.baseline.estimatedReuseL.toLocaleString()} L</td><td>${assessment.comparison.baseline.potentialOverflowL.toLocaleString()} L</td><td>${assessment.comparison.baseline.circularityScore.compositeScore ?? 0}/100</td></tr>
    <tr><td>Proposed Improvement</td><td>${(assessment.comparison.proposed.collectionEfficiency * 100).toFixed(0)}%</td><td>${assessment.comparison.proposed.storageCapacityL.toLocaleString()} L</td><td>${assessment.comparison.proposed.estimatedCaptureL.toLocaleString()} L</td><td>${assessment.comparison.proposed.estimatedReuseL.toLocaleString()} L</td><td>${assessment.comparison.proposed.potentialOverflowL.toLocaleString()} L</td><td>${assessment.comparison.proposed.circularityScore.compositeScore ?? 0}/100</td></tr>
  </table>

  <h2>4. Improvement Recommendations</h2>
  <ul>${recsHtml}</ul>

  <h2>5. Engineering Assumptions & Scientific Provenance</h2>
  <ul>${assumptionsHtml}</ul>
</body>
</html>`;
}

export const BuildingRainwaterReport: React.FC<BuildingRainwaterReportProps> = ({
  building,
  assessment,
  persistenceStatus,
}) => {
  const triggerDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const safeSlug = (building.buildingKey || building.name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);

  const handleDownloadHtml = () => {
    const html = buildStandaloneReportHtml(building, assessment, persistenceStatus);
    triggerDownload(
      html,
      `jalnetra-building-report-${safeSlug}-${assessment.scenarioHash.slice(0, 8)}.html`,
      "text/html;charset=utf-8"
    );
  };

  const handleDownloadJson = () => {
    const payload = {
      reportType: "JALNETRA_BUILDING_RAINWATER_ASSESSMENT",
      disclaimer: "PROVISIONAL — NOT AN OFFICIAL STATUTORY CERTIFICATION",
      persistenceStatus,
      building,
      assessment,
    };
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `jalnetra-building-report-${safeSlug}-${assessment.scenarioHash.slice(0, 8)}.json`,
      "application/json;charset=utf-8"
    );
  };

  const handlePrint = () => {
    const html = buildStandaloneReportHtml(building, assessment, persistenceStatus);
    const printWin = window.open("", "_blank", "width=960,height=800");
    if (printWin) {
      printWin.document.write(html);
      printWin.document.close();
      printWin.focus();
      printWin.print();
    } else {
      window.print();
    }
  };

  return (
    <GlassCard tone="accent" className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="space-y-1">
        <div className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-300">
          Assessment Report Export & Audit Trail
        </div>
        <p className="text-xs text-slate-300">
          Includes separated Potential / Estimated / Measured metrics, Scenario Hash{" "}
          <span className="font-mono text-cyan-300">{assessment.scenarioHash}</span>, and full provenance.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <Button
          type="button"
          variant="glass"
          size="sm"
          icon={<FileDown className="w-3.5 h-3.5" />}
          onClick={handleDownloadHtml}
        >
          Download Report (.html)
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          icon={<Printer className="w-3.5 h-3.5" />}
          onClick={handlePrint}
        >
          Print / Save PDF
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          icon={<FileJson className="w-3.5 h-3.5" />}
          onClick={handleDownloadJson}
        >
          JSON Snapshot
        </Button>
      </div>
    </GlassCard>
  );
};
