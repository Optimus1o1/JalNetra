"use client";

import React, { useState, useEffect } from "react";
import { Award, Database, Sparkles, Info, Building2 } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { BuildingRecord } from "@/lib/domain/buildingTypes";
import { buildDemoGreenResidencyPerformanceRating } from "@/lib/domain/buildingPerformanceRating";
import { DEFAULT_METHODOLOGY_VERSION } from "@/lib/domain/ratingMethodology";
import type { PerformanceRatingResult } from "@/lib/domain/ratingTypes";
import type { OrganizationRecord } from "@/lib/domain/societyTypes";
import type { RatingSnapshotSummaryRecord } from "@/lib/repositories/performanceRatingRepository";
import { RatingSummaryCard } from "./RatingSummaryCard";
import { RatingDimensionBreakdown } from "./RatingDimensionBreakdown";
import { RatingEvidencePanel } from "./RatingEvidencePanel";
import { RatingHistoryPanel } from "./RatingHistoryPanel";
import { RatingMethodologyPanel } from "./RatingMethodologyPanel";

interface PerformanceRatingDashboardProps {
  isAuthenticated: boolean;
  savedBuildings: BuildingRecord[];
}

export const PerformanceRatingDashboard: React.FC<
  PerformanceRatingDashboardProps
> = ({ isAuthenticated, savedBuildings }) => {
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [scope, setScope] = useState<"ORGANIZATION" | "BUILDING">("ORGANIZATION");
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>("");

  const [periodStart, setPeriodStart] = useState("2026-10-01");
  const [periodEnd, setPeriodEnd] = useState("2026-10-31");
  const [periodRainfallMm, setPeriodRainfallMm] = useState<string>("");
  const [closingStorageL, setClosingStorageL] = useState<string>("");

  const [rating, setRating] = useState<PerformanceRatingResult | null>(null);
  const [history, setHistory] = useState<RatingSnapshotSummaryRecord[]>([]);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/v1/organizations");
        if (!active) return;
        if (res.status === 503) {
          setDbError(
            "PostgreSQL persistence is currently offline (503). Customer rating evaluations require live database records."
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
            ? `/api/v1/organizations/${targetId}/performance-rating`
            : `/api/v1/buildings/${targetId}/performance-rating`;
        const res = await fetch(url);
        if (!active) return;
        if (res.status === 503) {
          setDbError(
            "PostgreSQL persistence is offline (503). Historical rating snapshots cannot be loaded."
          );
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as {
            latestSnapshot: RatingSnapshotSummaryRecord | null;
            history: RatingSnapshotSummaryRecord[];
            ratingState?: "PERSISTED_SNAPSHOT" | "NOT_YET_EVALUATED";
            statusMessage?: string;
          };
          if (active) {
            setDbError(null);
            setHistory(data.history ?? []);
            if (data.latestSnapshot?.resultSnapshot) {
              setRating(data.latestSnapshot.resultSnapshot);
              setStatusNote(data.statusMessage ?? null);
            } else {
              setRating(null);
              setStatusNote(
                data.statusMessage ??
                  "No persisted rating snapshot exists yet for this scope. Submit period rainfall and telemetry to run an evaluation."
              );
            }
          }
        }
      } catch {
        if (active) setDbError("Network error while loading performance rating.");
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, isDemoMode, scope, selectedBuildingId, selectedOrgId, reloadTick]);

  const handleLoadDemo = () => {
    setIsDemoMode(true);
    setDbError(null);
    const demoResult = buildDemoGreenResidencyPerformanceRating();
    setRating(demoResult);
    setHistory([]);
    setStatusNote(
      "Loaded synthetic Green Residency DEMO performance rating (DEMO — NOT A CUSTOMER RATING). Cannot be saved as an operational snapshot."
    );
  };

  const handleEvaluate = async (persistSnapshot: boolean) => {
    setStatusNote(null);
    if (isDemoMode || !isAuthenticated) {
      handleLoadDemo();
      return;
    }

    const targetId = scope === "ORGANIZATION" ? selectedOrgId : selectedBuildingId;
    if (!targetId) {
      setStatusNote("Select an organization or building first.");
      return;
    }

    setIsLoading(true);
    try {
      const endpoint =
        scope === "ORGANIZATION"
          ? `/api/v1/organizations/${targetId}/performance-rating/evaluate`
          : `/api/v1/buildings/${targetId}/performance-rating/evaluate`;

      const parsedRain = periodRainfallMm.trim() ? Number(periodRainfallMm) : null;
      const parsedClosing = closingStorageL.trim() ? Number(closingStorageL) : null;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportingPeriodStart: new Date(`${periodStart}T00:00:00.000Z`).toISOString(),
          reportingPeriodEnd: new Date(`${periodEnd}T23:59:59.000Z`).toISOString(),
          periodRainfallMm: parsedRain,
          periodRainfallProvenance: parsedRain !== null ? "USER_PROVIDED" : "MISSING DATA",
          periodRainfallSource: parsedRain !== null ? "Operator UI manual rainfall entry" : null,
          observedClosingStorageL: parsedClosing,
          observedClosingStorageProvenance: parsedClosing !== null ? "USER_PROVIDED" : "MISSING DATA",
          methodologyVersion: DEFAULT_METHODOLOGY_VERSION,
          persist: persistSnapshot,
        }),
      });
      const data = (await res.json()) as {
        rating?: PerformanceRatingResult;
        snapshot?: RatingSnapshotSummaryRecord | null;
        error?: string;
      };
      if (!res.ok || !data.rating) {
        setStatusNote(data.error ?? `Evaluation failed (HTTP ${res.status})`);
        return;
      }
      setRating(data.rating);
      setStatusNote(
        data.snapshot
          ? `Evaluated & saved immutable rating snapshot '${data.snapshot.id}' (${data.rating.ratingStatus}).`
          : `Evaluated read-only rating preview (${data.rating.ratingStatus}).`
      );
      if (data.snapshot) {
        setReloadTick((t) => t + 1);
      }
    } catch {
      setStatusNote("Network error executing performance rating evaluation.");
    } finally {
      setIsLoading(false);
    }
  };

  const activeOrg = organizations.find((o) => o.id === selectedOrgId);
  const canPersistEvaluation =
    !isDemoMode &&
    isAuthenticated &&
    (activeOrg?.actorRole === "OWNER_ADMIN" || activeOrg?.actorRole === "FACILITY_MANAGER");

  const orgBuildings = selectedOrgId
    ? savedBuildings.filter((b) => b.organizationId === selectedOrgId)
    : savedBuildings;

  return (
    <div className="space-y-5">
      <GlassCard tone="elevated" className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Award className="w-4 h-4 text-amber-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Building &amp; Society Water Performance Rating Dashboard
              </h2>
              {rating?.demoBanner ? (
                <Badge variant="amber" size="sm">
                  {rating.demoBanner}
                </Badge>
              ) : (
                <Badge variant="cyan" size="sm">
                  PROVISIONAL • EVIDENCE-GATED
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Evaluates verified capture effectiveness, recorded reuse demand offset, observed storage balance, inspected condition, and preventive maintenance reliability. Insufficient evidence yields NOT RATED.
            </p>
          </div>

          <Button type="button" size="sm" variant="ghost" onClick={handleLoadDemo}>
            <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-400" />
            Load Green Residency DEMO
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs pt-2 border-t border-slate-800/80">
          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Scope</span>
            <select
              value={scope}
              onChange={(e) => {
                setIsDemoMode(false);
                setScope(e.target.value as "ORGANIZATION" | "BUILDING");
              }}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
            >
              <option value="ORGANIZATION">Society / Organization</option>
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
                      {o.name} ({o.actorRole ?? "VIEWER"})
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
                disabled={orgBuildings.length === 0}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
              >
                {orgBuildings.length === 0 ? (
                  <option value="">No persisted buildings</option>
                ) : (
                  orgBuildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          )}

          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Period Start</span>
            <input
              type="date"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Period End</span>
            <input
              type="date"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Observed Rainfall (mm, opt)</span>
            <input
              type="number"
              min="0"
              step="0.1"
              placeholder="MISSING DATA if blank"
              value={periodRainfallMm}
              onChange={(e) => setPeriodRainfallMm(e.target.value)}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
            />
          </label>

          <div className="flex flex-col justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={isLoading}
              onClick={() => handleEvaluate(canPersistEvaluation)}
            >
              {isLoading
                ? "Evaluating..."
                : canPersistEvaluation
                ? "Evaluate & Save Snapshot"
                : "Run Read-Only Preview"}
            </Button>
          </div>
        </div>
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

      {!rating && !isLoading && (
        <GlassCard tone="elevated" className="p-5 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-cyan-400" />
            <span>
              Select a persisted building/society or preview the Green Residency DEMO assessment. Missing records always yield NOT RATED rather than invented scores.
            </span>
          </div>
          <Button type="button" size="sm" variant="primary" onClick={handleLoadDemo}>
            Preview DEMO Rating
          </Button>
        </GlassCard>
      )}

      {rating && (
        <>
          <RatingSummaryCard rating={rating} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <RatingDimensionBreakdown dimensions={rating.dimensions} />
            <RatingEvidencePanel
              coverage={rating.evidenceCoverage}
              limitations={rating.limitations}
            />
          </div>

          {rating.recommendations.length > 0 && (
            <GlassCard tone="elevated" className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-100">
                  Evidence-Linked Improvement Actions
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {rating.recommendations.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{rec.title}</span>
                      <Badge
                        variant={rec.priority === "HIGH" ? "amber" : "cyan"}
                        size="sm"
                      >
                        {rec.linkedDimension}
                      </Badge>
                    </div>
                    <p className="text-slate-300">{rec.rationale}</p>
                    <div className="text-[10px] font-mono text-slate-400">
                      Trigger: {rec.triggerMetric}
                    </div>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}

          <RatingHistoryPanel history={history} />

          <RatingMethodologyPanel methodologyVersion={rating.methodologyVersion} />
        </>
      )}

      {/* Allow optional closing gauge input without cluttering main row */}
      {isAuthenticated && !isDemoMode && (
        <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
          <span>Optional Closing Storage Gauge (L):</span>
          <input
            type="number"
            min="0"
            value={closingStorageL}
            onChange={(e) => setClosingStorageL(e.target.value)}
            placeholder="Observed L"
            className="w-36 rounded bg-slate-950 border border-slate-800 px-2 py-1 text-slate-200"
          />
        </div>
      )}
    </div>
  );
};
