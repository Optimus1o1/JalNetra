"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Building2, Sparkles, PlusCircle, ShieldAlert, Database } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { buildDemoGreenResidencyDashboard } from "@/lib/domain/societyAggregation";
import {
  BUILDING_CATEGORIES,
  BUILDING_CATEGORY_LABELS,
  ROOF_MATERIAL_DEFAULTS,
  type BuildingCategory,
  type BuildingRecord,
} from "@/lib/domain/buildingTypes";
import type {
  OrganizationInvitationRecord,
  OrganizationMemberRecord,
  OrganizationProfileInput,
  OrganizationRecord,
  SocietyDashboardSummary,
  WaterAssetInput,
} from "@/lib/domain/societyTypes";
import type { OrganizationMembershipStatus, OrganizationRole } from "@/lib/security/orgAuth";
import { SocietyOverview } from "./SocietyOverview";
import { SocietyWaterSummary } from "./SocietyWaterSummary";
import { SocietyInfrastructurePanel } from "./SocietyInfrastructurePanel";
import { SocietyBuildingList } from "./SocietyBuildingList";
import { SocietyBuildingDetail } from "./SocietyBuildingDetail";
import { SocietyAnalytics } from "./SocietyAnalytics";

interface SocietyDashboardProps {
  isAuthenticated: boolean;
  actorCallSign: string | null;
  onNavigateToBuildingAssessment: (building?: BuildingRecord) => void;
}

export const SocietyDashboard: React.FC<SocietyDashboardProps> = ({
  isAuthenticated,
  actorCallSign,
  onNavigateToBuildingAssessment,
}) => {
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<SocietyDashboardSummary | null>(null);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitationRecord[]>([]);
  const [inviteTokenInput, setInviteTokenInput] = useState("");
  const [inviteAcceptNote, setInviteAcceptNote] = useState<string | null>(null);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showAddBuilding, setShowAddBuilding] = useState<boolean>(false);

  // Quick Add Building under Org state
  const [bName, setBName] = useState("");
  const [bCategory, setBCategory] = useState<BuildingCategory>("RESIDENTIAL_HIGH_RISE");
  const [bAddress, setBAddress] = useState("");
  const [bRoofArea, setBRoofArea] = useState("1850");
  const [bTankCap, setBTankCap] = useState("100000");
  const [bDemand, setBDemand] = useState("18500");
  const [bError, setBError] = useState<string | null>(null);

  const loadOrganizationDetails = useCallback(async (orgId: string) => {
    setIsLoading(true);
    try {
      const dashRes = await fetch(`/api/v1/organizations/${orgId}/dashboard`);
      const dashData = (await dashRes.json()) as {
        error?: string;
        dashboard?: SocietyDashboardSummary;
      };
      if (dashRes.ok && dashData.dashboard) {
        setDashboard(dashData.dashboard);
        setIsDemoMode(false);
        const ids = dashData.dashboard.buildingSummaries.map((b) => b.building.id);
        setSelectedBuildingId(ids[0] ?? null);
        setCompareIds(ids.slice(0, 2));

        if (dashData.dashboard.organization.actorRole === "OWNER_ADMIN") {
          const mRes = await fetch(`/api/v1/organizations/${orgId}/members`);
          if (mRes.ok) {
            const mData = (await mRes.json()) as { members?: OrganizationMemberRecord[] };
            setMembers(mData.members || []);
          }
        } else {
          setMembers([]);
        }

        if (
          dashData.dashboard.organization.actorRole === "OWNER_ADMIN" ||
          dashData.dashboard.organization.actorRole === "FACILITY_MANAGER"
        ) {
          const invRes = await fetch(`/api/v1/organizations/${orgId}/invitations`);
          if (invRes.ok) {
            const invData = (await invRes.json()) as {
              invitations?: OrganizationInvitationRecord[];
            };
            setInvitations(invData.invitations || []);
          }
        } else {
          setInvitations([]);
        }
      } else {
        setDbError(dashData.error || `Failed to load dashboard (HTTP ${dashRes.status}).`);
      }
    } catch (err) {
      setDbError(`Network error loading organization dashboard: ${String(err)}`);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/v1/organizations");
        const data = (await res.json()) as {
          error?: string;
          organizations?: OrganizationRecord[];
        };
        if (!active) return;
        if (res.status === 503) {
          setDbError(
            data.error ||
              "PostgreSQL is currently offline (503 DATABASE_UNAVAILABLE). Customer organization records are unavailable."
          );
          return;
        }
        if (res.ok && data.organizations) {
          setDbError(null);
          setOrganizations(data.organizations);
          if (data.organizations[0] && !selectedOrgId) {
            setSelectedOrgId(data.organizations[0].id);
            void loadOrganizationDetails(data.organizations[0].id);
          }
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, selectedOrgId, loadOrganizationDetails]);

  const handleLoadDemo = () => {
    const demoDash = buildDemoGreenResidencyDashboard();
    setDashboard(demoDash);
    setIsDemoMode(true);
    setMembers([]);
    const ids = demoDash.buildingSummaries.map((b) => b.building.id);
    setSelectedBuildingId(ids[0] ?? null);
    setCompareIds(ids.slice(0, 2));
  };

  const handleCreateOrganization = async (
    input: OrganizationProfileInput
  ): Promise<{ ok: boolean; error?: string }> => {
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/v1/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as {
        error?: string;
        organization?: OrganizationRecord;
      };
      if (!res.ok || !data.organization) {
        const msg = data.error || `Server returned HTTP ${res.status}`;
        if (res.status === 503) setDbError(msg);
        return { ok: false, error: msg };
      }
      setDbError(null);
      setOrganizations((prev) => [data.organization!, ...prev]);
      setSelectedOrgId(data.organization.id);
      await loadOrganizationDetails(data.organization.id);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpsertMember = async (
    actorId: string,
    role: OrganizationRole
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!dashboard || isDemoMode) return { ok: false, error: "Not available in demo mode." };
    try {
      const res = await fetch(`/api/v1/organizations/${dashboard.organization.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorId, role }),
      });
      const data = (await res.json()) as { error?: string; member?: OrganizationMemberRecord };
      if (!res.ok || !data.member) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      setMembers((prev) => {
        const filtered = prev.filter((m) => m.actorId !== data.member!.actorId);
        return [...filtered, data.member!];
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  };

  const handleUpdateMember = async (
    memberId: string,
    patch: { role?: OrganizationRole; status?: OrganizationMembershipStatus }
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!dashboard || isDemoMode) return { ok: false, error: "Not available in demo mode." };
    try {
      const res = await fetch(
        `/api/v1/organizations/${dashboard.organization.id}/members/${memberId}`,
        {
          method: patch.status === "REVOKED" && !patch.role ? "DELETE" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: patch.status === "REVOKED" && !patch.role ? undefined : JSON.stringify(patch),
        }
      );
      const data = (await res.json()) as { error?: string; member?: OrganizationMemberRecord };
      if (!res.ok || !data.member) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      setMembers((prev) =>
        prev
          .map((m) => (m.id === data.member!.id ? data.member! : m))
          .filter((m) => m.status !== "REVOKED")
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  };

  const handleCreateInvitation = async (
    invitedEmail: string,
    role: OrganizationRole
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!dashboard || isDemoMode) return { ok: false, error: "Not available in demo mode." };
    try {
      const res = await fetch(`/api/v1/organizations/${dashboard.organization.id}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitedEmail, role }),
      });
      const data = (await res.json()) as {
        error?: string;
        invitation?: OrganizationInvitationRecord;
      };
      if (!res.ok || !data.invitation) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      setInvitations((prev) => [data.invitation!, ...prev.filter((i) => i.id !== data.invitation!.id)]);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  };

  const handleRevokeInvitation = async (
    inviteId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!dashboard || isDemoMode) return { ok: false, error: "Not available in demo mode." };
    try {
      const res = await fetch(
        `/api/v1/organizations/${dashboard.organization.id}/invitations/${inviteId}`,
        { method: "DELETE" }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      setInvitations((prev) =>
        prev.map((inv) => (inv.id === inviteId ? { ...inv, status: "REVOKED" } : inv))
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  };

  const handleAcceptInvitationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteAcceptNote(null);
    if (!inviteTokenInput.trim()) {
      setInviteAcceptNote("Paste an invitation token first.");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/v1/organizations/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: inviteTokenInput.trim() }),
      });
      const data = (await res.json()) as {
        error?: string;
        membership?: { organizationId: string; role: OrganizationRole };
      };
      if (!res.ok || !data.membership) {
        setInviteAcceptNote(data.error || `Invitation could not be accepted (HTTP ${res.status}).`);
        return;
      }
      setInviteTokenInput("");
      setInviteAcceptNote(`Accepted organization invitation as ${data.membership.role}.`);
      const listRes = await fetch("/api/v1/organizations");
      if (listRes.ok) {
        const listData = (await listRes.json()) as { organizations?: OrganizationRecord[] };
        setOrganizations(listData.organizations || []);
      }
      setSelectedOrgId(data.membership.organizationId);
      await loadOrganizationDetails(data.membership.organizationId);
    } catch (err) {
      setInviteAcceptNote(`Network error accepting invitation: ${String(err)}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateSharedAsset = async (
    input: WaterAssetInput
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!dashboard || isDemoMode) return { ok: false, error: "Not available in demo mode." };
    try {
      const res = await fetch(`/api/v1/organizations/${dashboard.organization.id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || `HTTP ${res.status}` };
      }
      await loadOrganizationDetails(dashboard.organization.id);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  };

  const handleAddBuildingToOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dashboard || isDemoMode) return;
    setBError(null);
    if (!bName.trim() || !bAddress.trim()) {
      setBError("Building name and address are required.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/v1/organizations/${dashboard.organization.id}/buildings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: bName.trim(),
          category: bCategory,
          locationAddress: bAddress.trim(),
          roofAreaSqM: Number(bRoofArea),
          roofMaterial: "RCC_CONCRETE",
          runoffCoefficient: ROOF_MATERIAL_DEFAULTS.RCC_CONCRETE.runoffCoefficient,
          collectionEfficiency: 0.85,
          hasExistingRwh: true,
          existingStorageCapacityL: Number(bTankCap),
          dailyNonPotableDemandL: Number(bDemand),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setBError(data.error || `Failed (HTTP ${res.status})`);
        return;
      }
      setBName("");
      setShowAddBuilding(false);
      await loadOrganizationDetails(dashboard.organization.id);
    } catch (err) {
      setBError(String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleCompare = (buildingId: string) => {
    setCompareIds((prev) =>
      prev.includes(buildingId) ? prev.filter((id) => id !== buildingId) : [...prev, buildingId]
    );
  };

  const canManage =
    dashboard?.organization.actorRole === "OWNER_ADMIN" ||
    dashboard?.organization.actorRole === "FACILITY_MANAGER";

  const selectedItem =
    dashboard?.buildingSummaries.find((i) => i.building.id === selectedBuildingId) || null;
  const compareItems =
    dashboard?.buildingSummaries.filter((i) => compareIds.includes(i.building.id)) || [];

  return (
    <div className="space-y-5">
      {/* Top Organization Switcher & Explicit Status */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {organizations.length > 0 && (
            <select
              aria-label="Select Organization"
              value={isDemoMode ? "" : selectedOrgId || ""}
              onChange={(e) => {
                const id = e.target.value;
                if (id) {
                  setSelectedOrgId(id);
                  void loadOrganizationDetails(id);
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-[#080c16] border border-slate-800 text-xs font-mono text-slate-100"
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.actorRole})
                </option>
              ))}
            </select>
          )}
          {isDemoMode && (
            <Badge variant="amber" size="sm">
              DEMO PORTFOLIO ACTIVE (SYNTHETIC DATA)
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="glass"
            icon={<Sparkles className="w-3.5 h-3.5 text-amber-300" />}
            onClick={handleLoadDemo}
          >
            Load Green Residency DEMO
          </Button>
          {dashboard && canManage && !isDemoMode && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              icon={<PlusCircle className="w-3.5 h-3.5" />}
              onClick={() => setShowAddBuilding(!showAddBuilding)}
            >
              Add Building to Society
            </Button>
          )}
        </div>
      </div>

      {/* Explicit DB Error Banner (Never Silently Fake Persistence) */}
      {dbError && (
        <GlassCard tone="danger" className="p-3.5 flex items-start gap-2.5 text-xs font-mono text-rose-200">
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Persistent Database Offline / Unavailable</div>
            <p className="text-rose-200/90 mt-0.5">{dbError}</p>
          </div>
        </GlassCard>
      )}

      {/* First-Time Empty State */}
      {!dashboard && !isLoading && (
        <div className="space-y-4">
          <GlassCard tone="elevated" className="p-6 text-center space-y-3">
            <Building2 className="w-8 h-8 text-cyan-400 mx-auto" />
            <h3 className="text-base font-semibold text-slate-100">
              No organization registered yet.
            </h3>
            <p className="text-xs text-slate-400 max-w-xl mx-auto">
              Register a housing society or institutional campus below to aggregate multi-building rainwater harvesting potential and deduplicated shared tanks, inspect an individual building first, or load the synthetic Green Residency DEMO portfolio.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Button
                type="button"
                size="sm"
                variant="glass"
                icon={<Sparkles className="w-3.5 h-3.5 text-amber-300" />}
                onClick={handleLoadDemo}
              >
                Load Green Residency DEMO
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onNavigateToBuildingAssessment()}
              >
                View Building Assessment
              </Button>
            </div>
          </GlassCard>

          <SocietyOverview
            organization={null}
            members={[]}
            invitations={[]}
            actorCallSign={actorCallSign}
            isDemoMode={false}
            isSubmitting={isSubmitting}
            onCreateOrganization={handleCreateOrganization}
            onUpsertMember={handleUpsertMember}
            onUpdateMember={handleUpdateMember}
            onCreateInvitation={handleCreateInvitation}
            onRevokeInvitation={handleRevokeInvitation}
          />

          {isAuthenticated && (
            <GlassCard className="p-4 space-y-2.5 border-cyan-500/30">
              <div className="text-xs font-mono font-bold uppercase text-cyan-300">
                Accept Organization Invitation Token
              </div>
              <form
                onSubmit={(e) => void handleAcceptInvitationSubmit(e)}
                className="flex flex-wrap gap-2 items-center"
              >
                <input
                  type="text"
                  placeholder="Paste invitation token"
                  value={inviteTokenInput}
                  onChange={(e) => setInviteTokenInput(e.target.value)}
                  className="flex-1 min-w-[240px] px-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100"
                />
                <Button type="submit" size="sm" variant="primary" loading={isSubmitting}>
                  Accept Invitation
                </Button>
              </form>
              {inviteAcceptNote && (
                <div className="text-xs font-mono text-cyan-200">{inviteAcceptNote}</div>
              )}
            </GlassCard>
          )}
        </div>
      )}

      {isLoading && (
        <GlassCard className="p-8 text-center text-xs font-mono text-cyan-300">
          <Database className="w-5 h-5 animate-pulse mx-auto mb-2" />
          Aggregating organization buildings, latest assessments & deduplicated assets...
        </GlassCard>
      )}

      {/* Active Society Dashboard */}
      {dashboard && !isLoading && (
        <div className="space-y-5">
          {/* Quick Register Building Under Organization Drawer */}
          {showAddBuilding && !isDemoMode && (
            <GlassCard className="p-4 space-y-3 border-cyan-500/40">
              <div className="text-xs font-mono font-bold uppercase text-cyan-300">
                Register Building Under {dashboard.organization.name}
              </div>
              {bError && (
                <div className="p-2 rounded bg-rose-950/35 border border-rose-500/40 text-xs font-mono text-rose-200">
                  {bError}
                </div>
              )}
              <form
                onSubmit={(e) => void handleAddBuildingToOrg(e)}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs font-mono"
              >
                <input
                  type="text"
                  placeholder="Building Name (e.g. Tower B)"
                  value={bName}
                  onChange={(e) => setBName(e.target.value)}
                  className="px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-slate-100"
                />
                <select
                  value={bCategory}
                  onChange={(e) => setBCategory(e.target.value as BuildingCategory)}
                  className="px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-slate-100"
                >
                  {BUILDING_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {BUILDING_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Block / Address"
                  value={bAddress}
                  onChange={(e) => setBAddress(e.target.value)}
                  className="px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-slate-100"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Roof Area (m²)"
                  value={bRoofArea}
                  onChange={(e) => setBRoofArea(e.target.value)}
                  className="px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-slate-100"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Tank Cap (L)"
                  value={bTankCap}
                  onChange={(e) => setBTankCap(e.target.value)}
                  className="px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    placeholder="Demand (L/d)"
                    value={bDemand}
                    onChange={(e) => setBDemand(e.target.value)}
                    className="w-full px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-slate-100"
                  />
                  <Button type="submit" size="sm" variant="primary" loading={isSubmitting}>
                    Save
                  </Button>
                </div>
              </form>
            </GlassCard>
          )}

          {/* 1. Organization Profile & Members */}
          <SocietyOverview
            organization={dashboard.organization}
            members={members}
            invitations={invitations}
            actorCallSign={actorCallSign}
            isDemoMode={isDemoMode}
            isSubmitting={isSubmitting}
            onCreateOrganization={handleCreateOrganization}
            onUpsertMember={handleUpsertMember}
            onUpdateMember={handleUpdateMember}
            onCreateInvitation={handleCreateInvitation}
            onRevokeInvitation={handleRevokeInvitation}
          />

          {isAuthenticated && !isDemoMode && (
            <GlassCard className="p-4 space-y-2 border-slate-800/80">
              <div className="text-xs font-mono font-bold uppercase text-slate-300">
                Join Another Organization via Invitation Token
              </div>
              <form
                onSubmit={(e) => void handleAcceptInvitationSubmit(e)}
                className="flex flex-wrap gap-2 items-center"
              >
                <input
                  type="text"
                  placeholder="Paste invitation token"
                  value={inviteTokenInput}
                  onChange={(e) => setInviteTokenInput(e.target.value)}
                  className="flex-1 min-w-[240px] px-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100"
                />
                <Button type="submit" size="sm" variant="secondary" loading={isSubmitting}>
                  Accept Invitation
                </Button>
              </form>
              {inviteAcceptNote && (
                <div className="text-xs font-mono text-cyan-200">{inviteAcceptNote}</div>
              )}
            </GlassCard>
          )}

          {/* 2. Consolidated 9-KPI Water Summary */}
          <SocietyWaterSummary dashboard={dashboard} />

          {/* 3. Shared Infrastructure & Zero Double-Counting Breakdown */}
          <SocietyInfrastructurePanel
            dashboard={dashboard}
            isDemoMode={isDemoMode}
            canManageAssets={Boolean(canManage)}
            onCreateSharedAsset={handleCreateSharedAsset}
          />

          {/* 4. Multi-Building Portfolio List */}
          <SocietyBuildingList
            items={dashboard.buildingSummaries}
            selectedBuildingId={selectedBuildingId}
            compareIds={compareIds}
            onSelectBuilding={setSelectedBuildingId}
            onToggleCompare={toggleCompare}
            onNavigateToAssessment={(b) => onNavigateToBuildingAssessment(b)}
          />

          {/* 5. Building Detail & Multi-Building Comparison */}
          <SocietyBuildingDetail
            selectedItem={selectedItem}
            compareItems={compareItems}
            isDemoMode={isDemoMode}
            onNavigateToAssessment={(b) => onNavigateToBuildingAssessment(b)}
          />

          {/* 6. Supported Society Rainwater Analytics */}
          <SocietyAnalytics dashboard={dashboard} />
        </div>
      )}
    </div>
  );
};
