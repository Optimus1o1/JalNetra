"use client";

import React, { useState, useEffect } from "react";
import {
  ShieldCheck,
  Database,
  Sparkles,
  Wrench,
  AlertTriangle,
  Building2,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { BuildingRecord } from "@/lib/domain/buildingTypes";
import type { OrganizationRecord } from "@/lib/domain/societyTypes";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";
import {
  buildDemoGreenResidencyMaintenancePortfolio,
  buildMaintenanceIntelligenceSummary,
} from "@/lib/domain/maintenanceIntelligence";
import { buildDemoGreenResidencyDashboard } from "@/lib/domain/societyAggregation";
import type {
  AssetInspectionRecord,
  MaintenanceIntelligenceSummary,
  MaintenanceScheduleRecord,
  MaintenanceWaterAssetRecord,
  MaintenanceWorkOrderRecord,
  WorkOrderStatus,
} from "@/lib/domain/maintenanceTypes";
import { AssetHealthPanel } from "./AssetHealthPanel";
import { MaintenanceAlertsPanel } from "./MaintenanceAlertsPanel";
import { MaintenanceSchedulePanel } from "./MaintenanceSchedulePanel";
import { WorkOrderPanel } from "./WorkOrderPanel";
import { InspectionHistoryPanel } from "./InspectionHistoryPanel";

interface MaintenanceDashboardProps {
  isAuthenticated: boolean;
  savedBuildings: BuildingRecord[];
}

export const MaintenanceDashboard: React.FC<MaintenanceDashboardProps> = ({
  isAuthenticated,
  savedBuildings,
}) => {
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [scope, setScope] = useState<"ORGANIZATION" | "BUILDING">("ORGANIZATION");
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>("");

  const [assets, setAssets] = useState<MaintenanceWaterAssetRecord[]>([]);
  const [inspections, setInspections] = useState<AssetInspectionRecord[]>([]);
  const [workOrders, setWorkOrders] = useState<MaintenanceWorkOrderRecord[]>([]);
  const [schedules, setSchedules] = useState<MaintenanceScheduleRecord[]>([]);
  const [summary, setSummary] = useState<MaintenanceIntelligenceSummary | null>(null);

  const [isDemoMode, setIsDemoMode] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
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
            "PostgreSQL persistence is currently offline (503). Maintenance & work-order records require database connectivity."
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
            ? `/api/v1/organizations/${targetId}/maintenance`
            : `/api/v1/buildings/${targetId}/maintenance`;
        const res = await fetch(url);
        if (!active) return;
        if (res.status === 503) {
          setDbError(
            "PostgreSQL persistence is offline (503). Live maintenance telemetry cannot be loaded."
          );
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as {
            assets: MaintenanceWaterAssetRecord[];
            inspections: AssetInspectionRecord[];
            workOrders: MaintenanceWorkOrderRecord[];
            schedules: MaintenanceScheduleRecord[];
            summary: MaintenanceIntelligenceSummary;
          };
          if (active) {
            setDbError(null);
            setAssets(data.assets ?? []);
            setInspections(data.inspections ?? []);
            setWorkOrders(data.workOrders ?? []);
            setSchedules(data.schedules ?? []);
            setSummary(data.summary ?? null);
          }
        }
      } catch {
        if (active) setDbError("Network error while fetching maintenance telemetry.");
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
    const demoDash = buildDemoGreenResidencyDashboard();
    const demoBundle = buildDemoGreenResidencyMaintenancePortfolio();
    const demoSummary = buildMaintenanceIntelligenceSummary({
      scope: "ORGANIZATION",
      organization: demoBundle.organization,
      buildings: demoDash.buildingSummaries.map((s) => s.building),
      assets: demoBundle.assets,
      inspections: demoBundle.inspections,
      workOrders: demoBundle.workOrders,
      schedules: demoBundle.schedules,
      asOfIso: "2026-11-30T00:00:00.000Z",
      isDemo: true,
    });

    setAssets(demoBundle.assets);
    setInspections(demoBundle.inspections);
    setWorkOrders(demoBundle.workOrders);
    setSchedules(demoBundle.schedules);
    setSummary(demoSummary);
    setBanner(
      "Loaded synthetic Green Residency Maintenance & Infrastructure Health DEMO. Not persisted to PostgreSQL."
    );
  };

  const handleRegisterAsset = async (payload: Record<string, unknown>): Promise<boolean> => {
    if (!selectedOrgId) return false;
    const res = await fetch(`/api/v1/organizations/${selectedOrgId}/maintenance`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner(data.error ?? `Failed to register asset (HTTP ${res.status})`);
      return false;
    }
    setBanner("Water asset registered in PostgreSQL.");
    setReloadTick((t) => t + 1);
    return true;
  };

  const handleCreateSchedule = async (
    assetId: string,
    payload: Record<string, unknown>
  ): Promise<boolean> => {
    const res = await fetch(`/api/v1/assets/${assetId}/maintenance-schedules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner(data.error ?? `Failed to save schedule (HTTP ${res.status})`);
      return false;
    }
    setBanner("Preventive maintenance schedule saved to PostgreSQL.");
    setReloadTick((t) => t + 1);
    return true;
  };

  const handleCreateWorkOrder = async (
    assetId: string,
    payload: Record<string, unknown>
  ): Promise<boolean> => {
    const res = await fetch(`/api/v1/assets/${assetId}/work-orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner(data.error ?? `Failed to create work order (HTTP ${res.status})`);
      return false;
    }
    setBanner("Maintenance work order created in PostgreSQL.");
    setReloadTick((t) => t + 1);
    return true;
  };

  const handleUpdateWorkOrderStatus = async (
    workOrderId: string,
    nextStatus: WorkOrderStatus
  ): Promise<boolean> => {
    const res = await fetch(`/api/v1/work-orders/${workOrderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner(data.error ?? `Failed to update work order (HTTP ${res.status})`);
      return false;
    }
    setBanner(`Work order status updated to ${nextStatus}.`);
    setReloadTick((t) => t + 1);
    return true;
  };

  const handleSubmitInspection = async (
    assetId: string,
    payload: Record<string, unknown>
  ): Promise<boolean> => {
    const res = await fetch(`/api/v1/assets/${assetId}/inspections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner(data.error ?? `Failed to record inspection (HTTP ${res.status})`);
      return false;
    }
    setBanner("Physical inspection recorded and asset condition updated.");
    setReloadTick((t) => t + 1);
    return true;
  };

  const activeOrg = organizations.find((o) => o.id === selectedOrgId);
  const role = activeOrg?.actorRole;
  const canManage =
    !isDemoMode && isAuthenticated && (role === "OWNER_ADMIN" || role === "FACILITY_MANAGER");
  const canOperate =
    canManage || (!isDemoMode && isAuthenticated && role === "MAINTENANCE_OPERATOR");

  const orgBuildings = selectedOrgId
    ? savedBuildings.filter((b) => b.organizationId === selectedOrgId)
    : savedBuildings;

  return (
    <div className="space-y-5">
      <GlassCard tone="elevated" className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-slate-100">
              Maintenance &amp; Infrastructure Health Intelligence
            </h2>
            {summary?.isDemo ? (
              <Badge variant="amber" size="sm">
                DEMO • SYNTHETIC PORTFOLIO
              </Badge>
            ) : (
              <Badge variant="emerald" size="sm">
                OPERATIONAL LIFECYCLE
              </Badge>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Tracks asset physical condition separately from operational availability, logs append-only inspections, manages preventive schedules &amp; work orders, and isolates shared society infrastructure.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={scope}
            onChange={(e) => {
              setIsDemoMode(false);
              setScope(e.target.value as "ORGANIZATION" | "BUILDING");
            }}
            className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-slate-100"
          >
            <option value="ORGANIZATION">Society Portfolio</option>
            <option value="BUILDING">Single Building</option>
          </select>

          {scope === "ORGANIZATION" && organizations.length > 0 && !isDemoMode && (
            <select
              value={selectedOrgId}
              onChange={(e) => setSelectedOrgId(e.target.value)}
              className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-slate-100"
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.actorRole ?? "VIEWER"})
                </option>
              ))}
            </select>
          )}

          {scope === "BUILDING" && orgBuildings.length > 0 && !isDemoMode && (
            <select
              value={selectedBuildingId}
              onChange={(e) => setSelectedBuildingId(e.target.value)}
              className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="">Select Building</option>
              {orgBuildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <Button type="button" size="sm" variant="ghost" onClick={handleLoadDemo}>
            <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-400" />
            Load Green Residency DEMO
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

      {banner && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/25 p-3 text-xs text-cyan-200">
          {banner}
        </div>
      )}

      {!summary && !isLoading && (
        <GlassCard tone="elevated" className="p-5 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-cyan-400" />
            <span>
              Select an authenticated society/building or preview the Green Residency Maintenance DEMO portfolio. No fictional maintenance histories are fabricated.
            </span>
          </div>
          <Button type="button" size="sm" variant="primary" onClick={handleLoadDemo}>
            Preview Maintenance DEMO
          </Button>
        </GlassCard>
      )}

      {isLoading && (
        <div className="text-xs font-mono text-cyan-300 animate-pulse">
          Loading Maintenance &amp; Asset Health Telemetry...
        </div>
      )}

      {summary && (
        <>
          {/* Overview KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <GlassCard tone="elevated" className="p-4 space-y-1">
              <div className="text-xs text-slate-400 flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-cyan-400" /> Registered Assets
              </div>
              <div className="text-xl font-mono font-bold text-slate-100">
                {summary.overview.totalRegisteredAssets}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Bldg: {summary.overview.buildingOwnedAssets} • Shared: {summary.overview.organizationSharedAssets}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1">
              <div className="text-xs text-slate-400">Operational Assets</div>
              <div className="text-xl font-mono font-bold text-emerald-300">
                {summary.overview.operationalAssets}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Degraded: {summary.overview.degradedAssets}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1">
              <div className="text-xs text-slate-400">Out of Service</div>
              <div className="text-xl font-mono font-bold text-rose-300">
                {summary.overview.outOfServiceAssets}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Critical Unavail: {summary.overview.criticalUnavailableAssets}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1">
              <div className="text-xs text-slate-400">Overdue Schedules</div>
              <div className="text-xl font-mono font-bold text-amber-300">
                {summary.overview.overdueSchedulesCount}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Due within 14d: {summary.overview.dueSoonSchedulesCount}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1">
              <div className="text-xs text-slate-400">Open Work Orders</div>
              <div className="text-xl font-mono font-bold text-slate-100">
                {summary.overview.openWorkOrdersCount}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                Completion:{" "}
                {summary.overview.completionRatePct !== null
                  ? `${summary.overview.completionRatePct}%`
                  : "N/A"}
              </div>
            </GlassCard>

            <GlassCard tone="elevated" className="p-4 space-y-1">
              <div className="text-xs text-slate-400">Actual Maintenance Spend</div>
              <div className="text-xl font-mono font-bold text-cyan-300">
                {summary.financialsRedacted
                  ? "Masked"
                  : formatPaisaToInr(summary.overview.recordedExpenditurePaisa)}
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                {summary.financialsRedacted
                  ? "Manager role required"
                  : `Est. budget: ${formatPaisaToInr(summary.overview.estimatedBudgetPaisa)}`}
              </div>
            </GlassCard>
          </div>

          <MaintenanceAlertsPanel alerts={summary.alerts} />

          {summary.buildingSummaries.length > 0 && (
            <GlassCard tone="elevated" className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">
                  Building-Wise Maintenance Summary (Shared Costs Kept at Society Scope)
                </h3>
                <Badge variant="slate" size="sm">
                  {summary.buildingSummaries.length} BUILDINGS
                </Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                      <th className="py-2 pr-3">Building</th>
                      <th className="py-2 pr-3">Owned Assets</th>
                      <th className="py-2 pr-3">Poor/Critical</th>
                      <th className="py-2 pr-3">Overdue</th>
                      <th className="py-2 pr-3">Open WOs</th>
                      <th className="py-2 text-right">Building Spend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono">
                    {summary.buildingSummaries.map((b) => (
                      <tr key={b.buildingId}>
                        <td className="py-2 pr-3 font-sans font-medium text-slate-100">
                          {b.buildingName}
                        </td>
                        <td className="py-2 pr-3 text-slate-200">{b.assetCount}</td>
                        <td className="py-2 pr-3 text-rose-300">{b.criticalOrPoorCount}</td>
                        <td className="py-2 pr-3 text-amber-300">{b.overdueSchedulesCount}</td>
                        <td className="py-2 pr-3 text-slate-200">{b.openWorkOrdersCount}</td>
                        <td className="py-2 text-right text-cyan-300">
                          {summary.financialsRedacted
                            ? "[REDACTED]"
                            : formatPaisaToInr(b.recordedExpenditurePaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          )}

          <AssetHealthPanel
            assets={assets}
            buildings={orgBuildings}
            canRegisterAsset={canManage}
            onRegisterAsset={handleRegisterAsset}
          />

          <MaintenanceSchedulePanel
            schedules={schedules}
            assets={assets}
            canManageSchedules={canManage}
            asOfIso={summary.asOfDate}
            onCreateSchedule={handleCreateSchedule}
          />

          <WorkOrderPanel
            workOrders={workOrders}
            assets={assets}
            financialsRedacted={summary.financialsRedacted}
            canCreateWorkOrder={canOperate}
            canTransitionWorkOrder={canOperate}
            onCreateWorkOrder={handleCreateWorkOrder}
            onUpdateWorkOrderStatus={handleUpdateWorkOrderStatus}
          />

          <InspectionHistoryPanel
            inspections={inspections}
            assets={assets}
            canSubmitInspection={canOperate}
            onSubmitInspection={handleSubmitInspection}
          />

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-[11px] text-slate-400 space-y-1">
            <div className="font-mono uppercase text-slate-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              Operational Integrity &amp; Non-Predictive Safeguards
            </div>
            <ul className="list-disc pl-4 space-y-0.5">
              {summary.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
              <li>
                Overdue maintenance reminders do not establish physical asset failure, and asset age alone never forces CRITICAL condition.
              </li>
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
