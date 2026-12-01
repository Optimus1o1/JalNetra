"use client";

import React, { useState, useEffect } from "react";
import {
  Droplets,
  AlertTriangle,
  Database,
  Sparkles,
  Building2,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { BuildingRecord } from "@/lib/domain/buildingTypes";
import type { OrganizationRecord } from "@/lib/domain/societyTypes";
import { calculateTankerDependency } from "@/lib/domain/tankerDependency";
import { calculateRainwaterDemandOffset } from "@/lib/domain/waterDemandOffset";
import { calculateWaterCostAnalysis } from "@/lib/domain/waterCostAnalysis";
import { calculateWaterAccountingBalance } from "@/lib/domain/waterAccountingBalance";
import { evaluateWaterAlerts } from "@/lib/domain/waterAlerts";
import {
  aggregateWaterTrends,
  buildConsumptionBreakdown,
  buildSourceDistribution,
} from "@/lib/domain/waterTrends";
import {
  DEMO_GREEN_RESIDENCY_WATER_LEDGER,
  type OrganizationWaterSummary,
  type WaterLedgerEntryRecord,
  type WaterTrendBucket,
  type WaterTrendPeriod,
} from "@/lib/domain/waterLedgerTypes";
import { WaterUsageSummary } from "./WaterUsageSummary";
import { WaterSourceBreakdown } from "./WaterSourceBreakdown";
import { WaterConsumptionBreakdown } from "./WaterConsumptionBreakdown";
import { TankerPurchaseTracker } from "./TankerPurchaseTracker";
import { WaterDemandAnalytics } from "./WaterDemandAnalytics";
import { WaterSavingsReport } from "./WaterSavingsReport";
import { WaterEntryForm } from "./WaterEntryForm";
import { WaterLedger } from "./WaterLedger";

interface WaterManagementDashboardProps {
  isAuthenticated: boolean;
  savedBuildings: BuildingRecord[];
}

function buildDemoSummary(entries: WaterLedgerEntryRecord[]): OrganizationWaterSummary {
  const tankerDependency = calculateTankerDependency(entries);
  const demandOffset = calculateRainwaterDemandOffset(entries);
  const costAnalysis = calculateWaterCostAnalysis(entries, {
    rainwaterReuseL: demandOffset.rainwaterReuseL,
  });
  const accountingBalance = calculateWaterAccountingBalance(entries, {
    openingStorageL: 45000,
    observedClosingStorageL: null,
  });
  const sourceDistribution = buildSourceDistribution(entries);
  const consumptionBreakdown = buildConsumptionBreakdown(entries);
  const alerts = evaluateWaterAlerts({
    entries,
    tankerDependency,
    demandOffset,
    costAnalysis,
    accountingBalance,
  });

  return {
    scope: "ORGANIZATION",
    organizationId: "demo-org-green-residency",
    buildingId: null,
    periodStart: null,
    periodEnd: null,
    isDemonstrationBaseline: true,
    ledgerEntryCount: entries.length,
    tankerDependency,
    demandOffset,
    costAnalysis,
    accountingBalance,
    sourceDistribution,
    consumptionBreakdown,
    alerts,
    financialsRedacted: false,
  };
}

export const WaterManagementDashboard: React.FC<WaterManagementDashboardProps> = ({
  isAuthenticated,
  savedBuildings,
}) => {
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>("");
  const [period, setPeriod] = useState<WaterTrendPeriod>("MONTHLY");
  const [page, setPage] = useState<number>(1);

  const [summary, setSummary] = useState<OrganizationWaterSummary | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<WaterLedgerEntryRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [trendBuckets, setTrendBuckets] = useState<WaterTrendBucket[]>([]);

  const [isDemoMode, setIsDemoMode] = useState<boolean>(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/v1/organizations");
        if (!active) return;
        if (res.status === 503) {
          const data = (await res.json()) as { error?: string };
          if (!active) return;
          setDbError(
            data.error ??
              "PostgreSQL persistence is offline (503). Live water ledger and financial data cannot be fetched."
          );
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { organizations?: OrganizationRecord[] };
          if (!active) return;
          const orgs = data.organizations ?? [];
          setOrganizations(orgs);
          if (orgs.length > 0 && !selectedOrgId) {
            setSelectedOrgId(orgs[0].id);
          }
        }
      } catch {
        if (active) setDbError("Unable to reach Water Management API.");
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, selectedOrgId]);

  useEffect(() => {
    if (isDemoMode || !isAuthenticated) return;
    if (!selectedOrgId && !selectedBuildingId) return;
    let active = true;
    (async () => {
      setIsLoading(true);
      try {
        const summaryUrl = selectedBuildingId
          ? `/api/v1/buildings/${selectedBuildingId}/water-summary`
          : `/api/v1/organizations/${selectedOrgId}/water-summary`;
        const ledgerUrl = selectedBuildingId
          ? `/api/v1/buildings/${selectedBuildingId}/water-ledger?page=${page}&pageSize=15`
          : `/api/v1/water-ledger?organizationId=${selectedOrgId}&page=${page}&pageSize=15`;
        const trendsUrl = selectedOrgId
          ? `/api/v1/organizations/${selectedOrgId}/water-trends?period=${period}${
              selectedBuildingId ? `&buildingId=${selectedBuildingId}` : ""
            }`
          : null;

        const [sumRes, ledRes, trRes] = await Promise.all([
          fetch(summaryUrl),
          fetch(ledgerUrl),
          trendsUrl ? fetch(trendsUrl) : Promise.resolve(null),
        ]);
        if (!active) return;

        if (sumRes.status === 503 || ledRes.status === 503) {
          setDbError(
            "PostgreSQL persistence is currently offline (503). Financial & ledger records require live DB storage."
          );
          return;
        }

        setDbError(null);
        if (sumRes.ok) {
          const sData = (await sumRes.json()) as { summary: OrganizationWaterSummary };
          if (active) setSummary(sData.summary);
        }
        if (ledRes.ok) {
          const lData = (await ledRes.json()) as {
            entries: WaterLedgerEntryRecord[];
            totalCount: number;
          };
          if (active) {
            setLedgerEntries(lData.entries ?? []);
            setTotalCount(lData.totalCount ?? 0);
          }
        }
        if (trRes && trRes.ok) {
          const tData = (await trRes.json()) as { buckets: WaterTrendBucket[] };
          if (active) setTrendBuckets(tData.buckets ?? []);
        }
      } catch {
        if (active) setDbError("Network error while fetching water intelligence telemetry.");
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, isDemoMode, page, period, selectedBuildingId, selectedOrgId, reloadTick]);

  const handleLoadDemoBaseline = () => {
    setIsDemoMode(true);
    setDbError(null);
    setActionBanner(
      "Loaded synthetic demonstration ledger for Green Residency (Tower A/B/C + Clubhouse). Not written to database."
    );
    const demoEntries = DEMO_GREEN_RESIDENCY_WATER_LEDGER;
    setSummary(buildDemoSummary(demoEntries));
    setLedgerEntries(demoEntries);
    setTotalCount(demoEntries.length);
    setTrendBuckets(aggregateWaterTrends(demoEntries, period));
  };

  const handlePeriodChange = (nextPeriod: WaterTrendPeriod) => {
    setPeriod(nextPeriod);
    if (isDemoMode) {
      setTrendBuckets(aggregateWaterTrends(DEMO_GREEN_RESIDENCY_WATER_LEDGER, nextPeriod));
    }
  };

  const handleSubmitEntry = async (payload: Record<string, unknown>): Promise<boolean> => {
    setIsSubmitting(true);
    setActionBanner(null);
    try {
      const res = await fetch("/api/v1/water-ledger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string; warnings?: string[] };
      if (!res.ok) {
        setActionBanner(data.error ?? `Failed to save entry (HTTP ${res.status})`);
        return false;
      }
      setActionBanner(
        data.warnings && data.warnings.length > 0
          ? `Entry saved to PostgreSQL. Warning: ${data.warnings.join(" ")}`
          : "Water ledger entry saved to PostgreSQL."
      );
      setReloadTick((t) => t + 1);
      return true;
    } catch {
      setActionBanner("Network error submitting water ledger transaction.");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePostCorrection = async (
    targetEntryId: string,
    payload: {
      volumeDelta: number;
      volumeUnit: "L" | "KL";
      reason: string;
      costDeltaInr?: number | null;
    }
  ): Promise<boolean> => {
    if (isDemoMode) {
      setActionBanner("Corrections can only be posted against persisted PostgreSQL ledger entries.");
      return false;
    }
    try {
      const res = await fetch(`/api/v1/water-ledger/${targetEntryId}/corrections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setActionBanner(data.error ?? `Failed to post correction (HTTP ${res.status})`);
        return false;
      }
      setActionBanner("Appended immutable ledger correction row in PostgreSQL.");
      setReloadTick((t) => t + 1);
      return true;
    } catch {
      setActionBanner("Network error posting ledger correction.");
      return false;
    }
  };

  const orgBuildings = selectedOrgId
    ? savedBuildings.filter((b) => b.organizationId === selectedOrgId)
    : savedBuildings;

  const activeOrg = organizations.find((o) => o.id === selectedOrgId);
  const canPostCorrection =
    !isDemoMode &&
    isAuthenticated &&
    (activeOrg?.actorRole === "OWNER_ADMIN" || activeOrg?.actorRole === "FACILITY_MANAGER");

  return (
    <div className="space-y-5">
      {/* Header & Scope Controls */}
      <GlassCard tone="elevated" className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Droplets className="w-4 h-4 text-cyan-400" />
            <h2 className="text-base font-semibold text-slate-100">
              Water Usage, Tanker Dependency & Cost Avoidance Ledger
            </h2>
            {isDemoMode ? (
              <Badge variant="amber" size="sm">
                DEMONSTRATION / SYNTHETIC
              </Badge>
            ) : (
              <Badge variant="emerald" size="sm">
                POSTGRESQL LEDGER
              </Badge>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Tracks metered municipal inflows, private tanker deliveries, verified rainwater reuse, and estimated tanker cost avoidance without fabricating savings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {organizations.length > 0 && !isDemoMode && (
            <select
              value={selectedOrgId}
              onChange={(e) => {
                setSelectedOrgId(e.target.value);
                setSelectedBuildingId("");
                setPage(1);
              }}
              className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-slate-100"
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.actorRole ?? "MEMBER"})
                </option>
              ))}
            </select>
          )}

          {orgBuildings.length > 0 && !isDemoMode && (
            <select
              value={selectedBuildingId}
              onChange={(e) => {
                setSelectedBuildingId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="">All Society Buildings (Deduplicated)</option>
              {orgBuildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={handleLoadDemoBaseline}
          >
            <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-400" />
            Load Demo Society Baseline
          </Button>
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

      {actionBanner && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/25 p-3 text-xs text-cyan-200">
          {actionBanner}
        </div>
      )}

      {!isAuthenticated && !isDemoMode && (
        <GlassCard tone="elevated" className="p-5 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-cyan-400" />
            <span>
              Sign in as an authorized society manager to record and audit live PostgreSQL water ledger transactions, or preview the synthetic Green Residency baseline.
            </span>
          </div>
          <Button type="button" size="sm" variant="primary" onClick={handleLoadDemoBaseline}>
            Preview Synthetic Demo
          </Button>
        </GlassCard>
      )}

      {/* Alerts Strip */}
      {summary && summary.alerts.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {summary.alerts.map((alert) => (
            <div
              key={alert.id}
              className={`rounded-xl border p-3 text-xs flex items-start gap-2.5 ${
                alert.severity === "CRITICAL"
                  ? "border-rose-500/40 bg-rose-950/25 text-rose-200"
                  : alert.severity === "WARNING"
                  ? "border-amber-500/40 bg-amber-950/20 text-amber-200"
                  : "border-cyan-500/30 bg-cyan-950/20 text-cyan-200"
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold flex items-center gap-2">
                  <span>{alert.title}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    ({alert.metricValue} vs {alert.thresholdValue})
                  </span>
                </div>
                <p className="opacity-85">{alert.detail}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {isLoading && (
        <div className="text-xs font-mono text-cyan-300 animate-pulse">
          Loading Water Management Intelligence...
        </div>
      )}

      {summary && (
        <>
          <WaterUsageSummary summary={summary} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <WaterSourceBreakdown
              rows={summary.sourceDistribution}
              financialsRedacted={summary.financialsRedacted}
            />
            <WaterConsumptionBreakdown rows={summary.consumptionBreakdown} />
          </div>

          <WaterDemandAnalytics
            period={period}
            onPeriodChange={handlePeriodChange}
            buckets={trendBuckets}
            financialsRedacted={summary.financialsRedacted}
          />

          <WaterSavingsReport
            costAnalysis={summary.costAnalysis}
            accountingBalance={summary.accountingBalance}
            financialsRedacted={summary.financialsRedacted}
          />

          <TankerPurchaseTracker
            entries={ledgerEntries}
            costAnalysis={summary.costAnalysis}
            financialsRedacted={summary.financialsRedacted}
          />
        </>
      )}

      {!isDemoMode && (
        <WaterEntryForm
          organizationId={selectedOrgId || null}
          buildings={orgBuildings}
          isAuthenticated={isAuthenticated && !dbError}
          isSubmitting={isSubmitting}
          onSubmitEntry={handleSubmitEntry}
        />
      )}

      <WaterLedger
        entries={ledgerEntries}
        totalCount={totalCount}
        page={page}
        pageSize={15}
        financialsRedacted={summary?.financialsRedacted ?? false}
        canPostCorrection={canPostCorrection}
        onPageChange={(next) => setPage(next)}
        onPostCorrection={handlePostCorrection}
      />
    </div>
  );
};
