"use client";

import React, { useState, useEffect } from "react";
import {
  SlidersHorizontal,
  Droplets,
  Database,
  Sparkles,
  AlertTriangle,
  Info,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { BuildingRecord } from "@/lib/domain/buildingTypes";
import type { OrganizationRecord } from "@/lib/domain/societyTypes";
import {
  DEMO_KOLKATA_MONSOON_MONTHLY_MM,
  buildDemoGreenResidencyStorageOptimization,
} from "@/lib/domain/storageOptimizer";
import type { StorageOptimizationAnalysisResult } from "@/lib/domain/storageOptimizationTypes";
import { StorageInfrastructurePanel } from "./StorageInfrastructurePanel";
import { ScenarioComparisonPanel } from "./ScenarioComparisonPanel";
import { DemandMatchingPanel } from "./DemandMatchingPanel";

interface StorageOptimizationDashboardProps {
  isAuthenticated: boolean;
  savedBuildings: BuildingRecord[];
}

export const StorageOptimizationDashboard: React.FC<
  StorageOptimizationDashboardProps
> = ({ isAuthenticated, savedBuildings }) => {
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [scope, setScope] = useState<"ORGANIZATION" | "BUILDING">("ORGANIZATION");
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>("");

  const [rainfallMode, setRainfallMode] = useState<"SERIES" | "EVENT">("SERIES");
  const [singleEventMm, setSingleEventMm] = useState<string>("65");
  const [customCapacityL, setCustomCapacityL] = useState<string>("450000");
  const [hvacCoolingPermitted, setHvacCoolingPermitted] = useState<boolean>(false);

  const [analysis, setAnalysis] = useState<StorageOptimizationAnalysisResult | null>(null);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/v1/organizations");
        if (!active) return;
        if (res.status === 503) {
          setDbError(
            "PostgreSQL persistence is currently offline (503). Load the visibly tagged Green Residency DEMO or restore DB connectivity."
          );
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { organizations?: OrganizationRecord[] };
          if (!active) return;
          const list = data.organizations ?? [];
          setOrganizations(list);
          if (list.length > 0 && !selectedOrgId) {
            setSelectedOrgId(list[0].id);
          }
        }
      } catch {
        if (active) setDbError("Unable to reach Organization API.");
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, selectedOrgId]);

  useEffect(() => {
    if (isDemoMode || !isAuthenticated) return;
    const targetId = scope === "ORGANIZATION" ? selectedOrgId : selectedBuildingId;
    if (!targetId) return;
    let active = true;
    (async () => {
      setIsLoading(true);
      try {
        const url =
          scope === "ORGANIZATION"
            ? `/api/v1/organizations/${targetId}/storage-analysis?useDefaultMonsoon=true`
            : `/api/v1/buildings/${targetId}/storage-analysis?useDefaultMonsoon=true`;
        const res = await fetch(url);
        if (!active) return;
        if (res.status === 503) {
          setDbError(
            "PostgreSQL persistence is offline (503). Live building/society storage telemetry is unavailable."
          );
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as {
            analysis: StorageOptimizationAnalysisResult;
          };
          if (active) {
            setDbError(null);
            setAnalysis(data.analysis);
          }
        }
      } catch {
        if (active) setDbError("Network error while loading storage optimization analysis.");
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, isDemoMode, scope, selectedBuildingId, selectedOrgId]);

  const handleLoadDemo = () => {
    setIsDemoMode(true);
    setDbError(null);
    const customNum = customCapacityL.trim() ? Number(customCapacityL) : null;
    const eventNum = rainfallMode === "EVENT" ? Number(singleEventMm) : null;
    const result = buildDemoGreenResidencyStorageOptimization({
      rainfallMm:
        rainfallMode === "EVENT" && Number.isFinite(eventNum) && (eventNum ?? 0) >= 0
          ? eventNum
          : null,
      monthlyRainfallMm: rainfallMode === "SERIES" ? DEMO_KOLKATA_MONSOON_MONTHLY_MM : null,
      customCapacityL: customNum && Number.isFinite(customNum) && customNum > 0 ? customNum : null,
      hvacCoolingPermitted,
    });
    setAnalysis(result);
    setStatusNote(
      "Loaded synthetic Green Residency storage & optimization preview (DEMO). Not persisted to PostgreSQL."
    );
  };

  const handleRunScenario = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusNote(null);

    const customNum = customCapacityL.trim() ? Number(customCapacityL) : null;
    const eventNum = rainfallMode === "EVENT" ? Number(singleEventMm) : null;

    if (isDemoMode || !isAuthenticated) {
      handleLoadDemo();
      return;
    }

    const targetId = scope === "ORGANIZATION" ? selectedOrgId : selectedBuildingId;
    if (!targetId) {
      setStatusNote("Select an organization or building first, or preview DEMO.");
      return;
    }

    setIsLoading(true);
    try {
      const endpoint =
        scope === "ORGANIZATION"
          ? `/api/v1/organizations/${targetId}/storage-scenarios`
          : `/api/v1/buildings/${targetId}/storage-scenarios`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rainfallMm:
            rainfallMode === "EVENT" && Number.isFinite(eventNum) ? eventNum : null,
          monthlyRainfallMm:
            rainfallMode === "SERIES" ? DEMO_KOLKATA_MONSOON_MONTHLY_MM : null,
          customCapacityL:
            customNum && Number.isFinite(customNum) && customNum >= 0 ? customNum : null,
          includeStandardMultipliers: true,
          hvacCoolingPermitted,
          persist: false,
        }),
      });
      const data = (await res.json()) as {
        analysis?: StorageOptimizationAnalysisResult;
        error?: string;
      };
      if (!res.ok || !data.analysis) {
        setStatusNote(data.error ?? `Scenario run failed (HTTP ${res.status})`);
        return;
      }
      setAnalysis(data.analysis);
      setStatusNote(
        `Evaluated scenarios deterministically (hash: ${data.analysis.scenarioHash}).`
      );
    } catch {
      setStatusNote("Network error executing storage scenario comparison.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Controls Header */}
      <GlassCard tone="elevated" className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Storage Capacity, Rainwater Capture &amp; Demand Optimization
              </h2>
              {analysis?.isDemo ? (
                <Badge variant="amber" size="sm">
                  DEMO • SYNTHETIC BASELINE
                </Badge>
              ) : (
                <Badge variant="cyan" size="sm">
                  SIMULATED SCENARIOS
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Evaluates harvestable potential vs. modeled capture, deduplicates society-shared tanks, simulates candidate storage capacities, and matches reusable rainwater to non-potable demand.
            </p>
          </div>

          <Button type="button" size="sm" variant="ghost" onClick={handleLoadDemo}>
            <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-400" />
            Load Green Residency DEMO
          </Button>
        </div>

        <form
          onSubmit={handleRunScenario}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs pt-2 border-t border-slate-800/80"
        >
          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Analysis Scope</span>
            <select
              value={scope}
              onChange={(e) => {
                setIsDemoMode(false);
                setScope(e.target.value as "ORGANIZATION" | "BUILDING");
              }}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
            >
              <option value="ORGANIZATION">Housing Society Portfolio</option>
              <option value="BUILDING">Individual Building</option>
            </select>
          </label>

          {scope === "ORGANIZATION" ? (
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Organization</span>
              <select
                value={selectedOrgId}
                onChange={(e) => {
                  setIsDemoMode(false);
                  setSelectedOrgId(e.target.value);
                }}
                disabled={organizations.length === 0}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
              >
                {organizations.length === 0 ? (
                  <option value="">No persisted orgs</option>
                ) : (
                  organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          ) : (
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Building</span>
              <select
                value={selectedBuildingId}
                onChange={(e) => {
                  setIsDemoMode(false);
                  setSelectedBuildingId(e.target.value);
                }}
                disabled={savedBuildings.length === 0}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
              >
                {savedBuildings.length === 0 ? (
                  <option value="">No persisted buildings</option>
                ) : (
                  savedBuildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          )}

          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Rainfall Scenario</span>
            <select
              value={rainfallMode}
              onChange={(e) => setRainfallMode(e.target.value as "SERIES" | "EVENT")}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
            >
              <option value="SERIES">Kolkata 12-Month Monsoon Series</option>
              <option value="EVENT">Custom Design Event (mm)</option>
            </select>
          </label>

          {rainfallMode === "EVENT" ? (
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Design Event (mm)</span>
              <input
                type="number"
                min="0"
                max="5000"
                step="0.5"
                value={singleEventMm}
                onChange={(e) => setSingleEventMm(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
              />
            </label>
          ) : (
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Custom Tank Candidate (L)</span>
              <input
                type="number"
                min="0"
                step="1000"
                value={customCapacityL}
                onChange={(e) => setCustomCapacityL(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
              />
            </label>
          )}

          <div className="flex flex-col justify-end gap-1.5">
            <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={hvacCoolingPermitted}
                onChange={(e) => setHvacCoolingPermitted(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-cyan-500"
              />
              Filtration Verified for HVAC
            </label>
            <Button type="submit" size="sm" variant="primary" disabled={isLoading}>
              {isLoading ? "Evaluating..." : "Run Optimization Scenarios"}
            </Button>
          </div>
        </form>
      </GlassCard>

      {dbError && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 text-xs text-amber-200 flex items-start gap-2.5">
          <Database className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">PostgreSQL Persistence Offline</div>
            <p className="text-amber-200/80 mt-0.5">{dbError}</p>
          </div>
        </div>
      )}

      {statusNote && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/25 p-3 text-xs text-cyan-200">
          {statusNote}
        </div>
      )}

      {!analysis && !isLoading && (
        <GlassCard tone="elevated" className="p-5 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
          <span>
            Select a persisted organization/building or load the visibly marked Green Residency DEMO baseline to explore rainwater capture, deduplicated storage, candidate tank sizing, and non-potable demand allocation.
          </span>
          <Button type="button" size="sm" variant="primary" onClick={handleLoadDemo}>
            Preview Green Residency DEMO
          </Button>
        </GlassCard>
      )}

      {analysis && (
        <>
          {/* Overview KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <GlassCard tone="elevated" className="p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Roof Catchment Area</span>
                <Badge variant="cyan" size="sm">
                  {analysis.capture.catchmentCount} UNITS
                </Badge>
              </div>
              <div className="text-xl font-mono font-bold text-slate-100">
                {analysis.capture.effectiveCatchmentAreaSqM.toLocaleString("en-IN")} m²
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Rainfall: {analysis.capture.rainfallMm ?? "MISSING DATA"} mm
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Harvestable Potential</span>
                <Badge variant="amber" size="sm">
                  ESTIMATED
                </Badge>
              </div>
              <div className="text-xl font-mono font-bold text-cyan-300">
                {analysis.capture.harvestablePotentialL !== null
                  ? `${(analysis.capture.harvestablePotentialL / 1000).toLocaleString("en-IN", {
                      maximumFractionDigits: 1,
                    })} kL`
                  : "MISSING DATA"}
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Modeled capture:{" "}
                {analysis.capture.expectedCaptureL !== null
                  ? `${(analysis.capture.expectedCaptureL / 1000).toLocaleString("en-IN", {
                      maximumFractionDigits: 1,
                    })} kL`
                  : "—"}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Installed Storage</span>
                <Badge variant="emerald" size="sm">
                  DEDUPLICATED
                </Badge>
              </div>
              <div className="text-xl font-mono font-bold text-slate-100">
                {(analysis.storage.installedStorageCapacityL / 1000).toLocaleString("en-IN", {
                  maximumFractionDigits: 1,
                })}{" "}
                kL
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Recorded level:{" "}
                {analysis.storage.recordedCurrentStorageL !== null
                  ? `${(analysis.storage.recordedCurrentStorageL / 1000).toFixed(1)} kL`
                  : "MISSING DATA"}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1">
                  <Droplets className="w-3.5 h-3.5 text-emerald-400" />
                  Expected Reuse
                </span>
                <Badge variant="amber" size="sm">
                  SIMULATED
                </Badge>
              </div>
              <div className="text-xl font-mono font-bold text-emerald-300">
                {analysis.baselineScenario
                  ? `${(analysis.baselineScenario.allocatedReuseL / 1000).toLocaleString("en-IN", {
                      maximumFractionDigits: 1,
                    })} kL`
                  : "—"}
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Actual ledger capture:{" "}
                {analysis.capture.actualMeasuredCaptureL !== null
                  ? `${(analysis.capture.actualMeasuredCaptureL / 1000).toFixed(1)} kL`
                  : "Unrecorded"}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Overflow &amp; Unmet</span>
                <Badge variant="amber" size="sm">
                  SIMULATED
                </Badge>
              </div>
              <div className="text-xl font-mono font-bold text-amber-300">
                {analysis.baselineScenario
                  ? `${(analysis.baselineScenario.expectedOverflowL / 1000).toLocaleString("en-IN", {
                      maximumFractionDigits: 1,
                    })} kL`
                  : "—"}
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                Unmet demand:{" "}
                {analysis.baselineScenario
                  ? `${(analysis.baselineScenario.unmetNonPotableDemandL / 1000).toFixed(1)} kL`
                  : "—"}
              </div>
            </GlassCard>
          </div>

          <StorageInfrastructurePanel storage={analysis.storage} />

          <ScenarioComparisonPanel scenarios={analysis.candidateScenarios} />

          {analysis.baselineScenario && (
            <DemandMatchingPanel demandMatching={analysis.baselineScenario.demandMatching} />
          )}

          {/* Recommendations */}
          <GlassCard tone="elevated" className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-100">
                  Decision-Support Storage &amp; Capture Recommendations
                </h3>
              </div>
              <Badge variant="slate" size="sm">
                ASSUMPTION-BACKED
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {analysis.recommendations.map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-4 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{rec.title}</span>
                    <Badge
                      variant={
                        rec.priority === "HIGH"
                          ? "amber"
                          : rec.priority === "MEDIUM"
                          ? "cyan"
                          : "slate"
                      }
                      size="sm"
                    >
                      {rec.priority}
                    </Badge>
                  </div>
                  <p className="text-slate-300 leading-relaxed">{rec.summary}</p>
                  <div className="text-[11px] font-mono text-slate-400">
                    Inputs: {rec.supportingInputs.join(" • ")}
                  </div>
                  <div className="text-[10px] text-amber-200/80 border-t border-slate-800 pt-1.5">
                    {rec.disclaimer}
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          {/* Scientific Safeguards Footer */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-[11px] text-slate-400 space-y-1">
            <div className="font-mono uppercase text-slate-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              Scientific &amp; Operational Boundaries
            </div>
            <ul className="list-disc pl-4 space-y-0.5">
              {analysis.safeguardsNotice.map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
