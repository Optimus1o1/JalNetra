"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Building2,
  ClipboardCheck,
  Droplets,
  ShieldCheck,
  Database,
  Lock,
  History,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { PillTabs, type TabItem } from "@/components/ui/PillTabs";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { assessBuildingRainwater } from "@/lib/domain/buildingAssessment";
import type {
  BuildingAssessmentResult,
  BuildingProfileInput,
  BuildingRainfallInput,
  BuildingRecord,
} from "@/lib/domain/buildingTypes";
import { BuildingAssessmentForm } from "./BuildingAssessmentForm";
import { BuildingAssessmentResults } from "./BuildingAssessmentResults";
import { SocietyDashboard } from "@/components/society/SocietyDashboard";
import { WaterManagementDashboard } from "@/components/water-management/WaterManagementDashboard";
import { StorageOptimizationDashboard } from "@/components/storage-optimization/StorageOptimizationDashboard";
import { MaintenanceDashboard } from "@/components/maintenance/MaintenanceDashboard";
import { PerformanceRatingDashboard } from "@/components/performance-rating/PerformanceRatingDashboard";

type ModuleSubTab =
  | "assessment"
  | "society"
  | "water"
  | "optimization"
  | "maintenance"
  | "rating";

export const BuildingIntelligenceSection: React.FC = () => {
  const [subTab, setSubTab] = useState<ModuleSubTab>("assessment");
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [actorCallSign, setActorCallSign] = useState<string | null>(null);
  const [savedBuildings, setSavedBuildings] = useState<BuildingRecord[]>([]);
  const [savedAssessments, setSavedAssessments] = useState<BuildingAssessmentResult[]>([]);

  const [activeBuilding, setActiveBuilding] = useState<BuildingProfileInput | null>(null);
  const [activeAssessment, setActiveAssessment] = useState<BuildingAssessmentResult | null>(null);
  const [persistenceStatus, setPersistenceStatus] = useState<
    "SAVED_TO_POSTGRESQL" | "UNSAVED_LOCAL_PREVIEW" | "PERSISTENCE_FAILED" | "DEMO"
  >("UNSAVED_LOCAL_PREVIEW");
  const [persistenceMessage, setPersistenceMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const sessRes = await fetch("/api/v1/auth/session");
        const sessData = (await sessRes.json()) as {
          authenticated?: boolean;
          session?: { callSign?: string } | null;
        };
        if (!active) return;
        const authed = Boolean(sessData.authenticated && sessData.session?.callSign);
        setIsAuthenticated(authed);
        setActorCallSign(sessData.session?.callSign ?? null);

        if (authed) {
          const bRes = await fetch("/api/v1/buildings");
          if (!active) return;
          if (bRes.ok) {
            const bData = (await bRes.json()) as { buildings?: BuildingRecord[] };
            setSavedBuildings(bData.buildings || []);
          } else if (bRes.status === 503) {
            setPersistenceStatus("PERSISTENCE_FAILED");
            setPersistenceMessage(
              "PostgreSQL is currently offline (503 DATABASE_UNAVAILABLE). Live persistence is disabled until the database is reachable."
            );
          }
        }
      } catch {
        // keep clean non-blocking state
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const handleLoadSavedBuilding = async (building: BuildingRecord) => {
    setActiveBuilding(building);
    try {
      const res = await fetch(`/api/v1/buildings/${building.id}/assessments`);
      if (res.ok) {
        const data = (await res.json()) as { assessments?: BuildingAssessmentResult[] };
        const list = data.assessments || [];
        setSavedAssessments(list);
        if (list[0]) {
          setActiveAssessment(list[0]);
          setPersistenceStatus("SAVED_TO_POSTGRESQL");
          setPersistenceMessage(
            `Loaded persisted assessment '${list[0].scenarioHash}' from PostgreSQL.`
          );
        }
      }
    } catch {
      // handled cleanly
    }
  };

  const handleSubmitAssessment = async (params: {
    building: BuildingProfileInput;
    rainfall: BuildingRainfallInput;
    persistToServer: boolean;
    isDemo: boolean;
  }) => {
    setIsSubmitting(true);
    setActiveBuilding(params.building);

    if (!params.persistToServer) {
      try {
        const localResult = assessBuildingRainwater(params.building, params.rainfall);
        setActiveAssessment(localResult);
        setPersistenceStatus(params.isDemo ? "DEMO" : "UNSAVED_LOCAL_PREVIEW");
        setPersistenceMessage(
          params.isDemo
            ? "Calculated from the Tower A DEMONSTRATION template using JALNETRA domain engines. Not saved to PostgreSQL."
            : "Calculated locally using JALNETRA domain engines (UNSAVED PREVIEW — not persisted to PostgreSQL)."
        );
      } catch (err) {
        setPersistenceStatus("PERSISTENCE_FAILED");
        setPersistenceMessage(err instanceof Error ? err.message : String(err));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    try {
      // Step 1: Register building on API (no silent fallback)
      const createRes = await fetch("/api/v1/buildings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params.building),
      });
      const createData = (await createRes.json()) as {
        error?: string;
        building?: BuildingRecord;
      };

      if (!createRes.ok || !createData.building) {
        const fallbackPreview = assessBuildingRainwater(params.building, params.rainfall);
        setActiveAssessment(fallbackPreview);
        setPersistenceStatus("PERSISTENCE_FAILED");
        setPersistenceMessage(
          `Server returned HTTP ${createRes.status}: ${createData.error || "Failed to save building."} Showing unsaved deterministic calculation only — record was NOT persisted.`
        );
        return;
      }

      // Step 2: Persist assessment for the newly created building
      const assessRes = await fetch(
        `/api/v1/buildings/${createData.building.id}/assessments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(params.rainfall),
        }
      );
      const assessData = (await assessRes.json()) as {
        error?: string;
        assessment?: BuildingAssessmentResult;
      };

      if (!assessRes.ok || !assessData.assessment) {
        const localFallback = assessBuildingRainwater(createData.building, params.rainfall);
        setActiveBuilding(createData.building);
        setActiveAssessment(localFallback);
        setPersistenceStatus("PERSISTENCE_FAILED");
        setPersistenceMessage(
          `Building saved (${createData.building.buildingKey}), but assessment persistence failed (HTTP ${assessRes.status}): ${assessData.error || "Error"}.`
        );
        return;
      }

      setActiveBuilding(createData.building);
      setActiveAssessment(assessData.assessment);
      setSavedBuildings((prev) => [createData.building!, ...prev]);
      setSavedAssessments((prev) => [assessData.assessment!, ...prev]);
      setPersistenceStatus("SAVED_TO_POSTGRESQL");
      setPersistenceMessage(
        `Persisted building '${createData.building.name}' and immutable assessment '${assessData.assessment.scenarioHash}' to PostgreSQL.`
      );
    } catch (err) {
      const localPreview = assessBuildingRainwater(params.building, params.rainfall);
      setActiveAssessment(localPreview);
      setPersistenceStatus("PERSISTENCE_FAILED");
      setPersistenceMessage(
        `Persistence error (${String(err)}). Showing unsaved calculation preview only — NOT saved.`
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const tabs: TabItem[] = [
    {
      id: "assessment",
      label: "Building Assessment",
      icon: <Building2 className="w-3.5 h-3.5" />,
    },
    {
      id: "society",
      label: "Society Dashboard",
      icon: <ClipboardCheck className="w-3.5 h-3.5" />,
    },
    {
      id: "water",
      label: "Water Management",
      badge: "DEMO — NOT CUSTOMER DATA",
      icon: <Droplets className="w-3.5 h-3.5" />,
    },
    {
      id: "optimization",
      label: "Storage & Optimization",
      badge: "DB",
      icon: <History className="w-3.5 h-3.5" />,
    },
    {
      id: "maintenance",
      label: "Maintenance & Health",
      badge: "DB",
      icon: <ShieldCheck className="w-3.5 h-3.5" />,
    },
    {
      id: "rating",
      label: "Performance Rating",
      badge: "LIVE",
      icon: <Database className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Module Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-white tracking-tight">
              Building & Society Water Intelligence
            </h2>
            <Badge variant="cyan" size="sm">
              CHECKPOINT 6 • PROVISIONAL PERFORMANCE RATING
            </Badge>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Building-level rainwater capture potential, tank mass-balance adequacy, demand matching, and baseline vs. improvement analysis.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono shrink-0">
          {isAuthenticated && actorCallSign ? (
            <Badge variant="emerald" size="sm">
              <Database className="w-3 h-3" />
              <span>OPERATOR: {actorCallSign}</span>
            </Badge>
          ) : (
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1424] border border-cyan-500/35 text-cyan-300 hover:bg-cyan-950/30 transition-colors"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Sign In for Persistent Save</span>
            </Link>
          )}
        </div>
      </div>

      {/* 4-Screen Module Sub-Navigation */}
      <PillTabs
        tabs={tabs}
        activeTab={subTab}
        onChange={(id) => setSubTab(id as ModuleSubTab)}
      />

      {subTab === "assessment" && (
        <div className="space-y-5">
          {/* Persisted Building History Strip (only when real saved records exist) */}
          {savedBuildings.length > 0 && (
            <GlassCard className="p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
                <History className="w-4 h-4 text-cyan-400" />
                <span>Saved Buildings ({savedBuildings.length}):</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {savedBuildings.slice(0, 6).map((b) => (
                  <Button
                    key={b.id}
                    type="button"
                    size="sm"
                    variant={activeBuilding?.id === b.id ? "primary" : "secondary"}
                    onClick={() => void handleLoadSavedBuilding(b)}
                  >
                    {b.name}
                  </Button>
                ))}
              </div>
            </GlassCard>
          )}

          {/* Building Registration & Assessment Input Form */}
          <BuildingAssessmentForm
            key={activeBuilding?.id || activeBuilding?.buildingKey || "building-form"}
            initialBuilding={activeBuilding}
            isSubmitting={isSubmitting}
            isAuthenticated={isAuthenticated}
            onSubmitAssessment={(p) => void handleSubmitAssessment(p)}
          />

          {/* Assessment Results Dashboard */}
          {activeBuilding && activeAssessment ? (
            <BuildingAssessmentResults
              building={activeBuilding}
              assessment={activeAssessment}
              persistenceStatus={persistenceStatus}
              persistenceMessage={persistenceMessage}
            />
          ) : (
            <GlassCard tone="dark" className="p-6 text-center space-y-2">
              <Building2 className="w-7 h-7 text-cyan-400 mx-auto opacity-80" />
              <div className="text-sm font-semibold text-slate-200">
                No Building Assessment Computed Yet
              </div>
              <p className="text-xs text-slate-400 max-w-xl mx-auto">
                Enter your building&apos;s rooftop area, roof material, tank capacity, daily demand, and rainfall above — or click <strong>Load Tower A Demo (100 kL)</strong> — to run the deterministic rainwater harvesting and storage adequacy engine.
              </p>
            </GlassCard>
          )}

          {savedAssessments.length > 1 && (
            <GlassCard className="p-3.5 space-y-2">
              <div className="text-xs font-mono font-bold uppercase text-slate-300">
                Previous Saved Assessments ({savedAssessments.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {savedAssessments.map((item) => (
                  <button
                    key={item.assessmentId || item.scenarioHash}
                    type="button"
                    onClick={() => setActiveAssessment(item)}
                    className="px-2.5 py-1 rounded bg-[#080c16] border border-slate-800 hover:border-cyan-500/40 text-[11px] font-mono text-slate-300 cursor-pointer"
                  >
                    {item.scenarioHash.slice(0, 10)} • {item.rainfallMm}mm •{" "}
                    {item.metrics.estimatedCaptureL.toLocaleString()} L
                  </button>
                ))}
              </div>
            </GlassCard>
          )}
        </div>
      )}

      {subTab === "society" && (
        <SocietyDashboard
          isAuthenticated={isAuthenticated}
          actorCallSign={actorCallSign}
          onNavigateToBuildingAssessment={(building) => {
            if (building) {
              setActiveBuilding(building);
            }
            setSubTab("assessment");
          }}
        />
      )}

      {subTab === "water" && (
        <WaterManagementDashboard
          isAuthenticated={isAuthenticated}
          savedBuildings={savedBuildings}
        />
      )}

      {subTab === "optimization" && (
        <StorageOptimizationDashboard
          isAuthenticated={isAuthenticated}
          savedBuildings={savedBuildings}
        />
      )}

      {subTab === "maintenance" && (
        <MaintenanceDashboard
          isAuthenticated={isAuthenticated}
          savedBuildings={savedBuildings}
        />
      )}

      {subTab === "rating" && (
        <PerformanceRatingDashboard
          isAuthenticated={isAuthenticated}
          savedBuildings={savedBuildings}
        />
      )}
    </div>
  );
};
