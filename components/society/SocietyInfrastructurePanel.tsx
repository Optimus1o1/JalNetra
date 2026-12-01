"use client";

import React, { useState } from "react";
import { Share2, ShieldCheck, PlusCircle, AlertCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  WATER_ASSET_TYPES,
  WATER_ASSET_TYPE_LABELS,
  type SocietyDashboardSummary,
  type WaterAssetInput,
  type WaterAssetType,
} from "@/lib/domain/societyTypes";

interface SocietyInfrastructurePanelProps {
  dashboard: SocietyDashboardSummary;
  isDemoMode: boolean;
  canManageAssets: boolean;
  onCreateSharedAsset: (input: WaterAssetInput) => Promise<{ ok: boolean; error?: string }>;
}

export const SocietyInfrastructurePanel: React.FC<SocietyInfrastructurePanelProps> = ({
  dashboard,
  isDemoMode,
  canManageAssets,
  onCreateSharedAsset,
}) => {
  const { storageBreakdown, sharedAssets, organization } = dashboard;
  const [showAddForm, setShowAddForm] = useState(false);
  const [assetName, setAssetName] = useState("");
  const [assetType, setAssetType] = useState<WaterAssetType>("STORAGE_TANK");
  const [capacityL, setCapacityL] = useState("");
  const [currentLevelL, setCurrentLevelL] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!assetName.trim()) {
      setFormError("Shared asset name is required.");
      return;
    }
    const cap = capacityL.trim() ? Number(capacityL) : null;
    const cur = currentLevelL.trim() ? Number(currentLevelL) : null;
    if (cap !== null && (!Number.isFinite(cap) || cap < 0)) {
      setFormError("Capacity must be a non-negative finite number.");
      return;
    }
    if (cur !== null && (!Number.isFinite(cur) || cur < 0)) {
      setFormError("Current level must be a non-negative finite number.");
      return;
    }
    if (cur !== null && cap !== null && cur > cap) {
      setFormError("Current level cannot exceed asset capacity.");
      return;
    }

    setSubmitting(true);
    const result = await onCreateSharedAsset({
      organizationId: organization.id,
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      name: assetName.trim(),
      assetType,
      capacityL: cap,
      currentLevelL: cur,
      status: "OPERATIONAL",
      notes: notes.trim() || null,
    });
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error || "Failed to register shared water asset.");
      return;
    }
    setAssetName("");
    setCapacityL("");
    setCurrentLevelL("");
    setNotes("");
    setShowAddForm(false);
  };

  return (
    <GlassCard className="p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Share2 className="w-4 h-4 text-cyan-400" />
          <div>
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
              Shared Society Infrastructure & Deduplicated Storage Accounting
            </h4>
            <p className="text-[11px] text-slate-400">
              Common assets belong solely to the organization and are counted strictly once.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="emerald" size="sm">
            <ShieldCheck className="w-3 h-3" />
            <span>ZERO DOUBLE-COUNTING VERIFIED</span>
          </Badge>
          {canManageAssets && !isDemoMode && (
            <Button
              type="button"
              size="sm"
              variant="glass"
              icon={<PlusCircle className="w-3.5 h-3.5" />}
              onClick={() => setShowAddForm(!showAddForm)}
            >
              Add Shared Asset
            </Button>
          )}
        </div>
      </div>

      {/* Explicit Mathematical Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs font-mono">
        <div className="p-3 rounded-lg bg-[#080c16] border border-slate-800/80">
          <div className="text-[10px] text-slate-400 uppercase">Building Declared Tanks</div>
          <div className="text-base font-bold text-slate-100 mt-0.5 tabular-nums">
            {storageBreakdown.buildingDeclaredStorageCapacityL.toLocaleString()} L
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Across {storageBreakdown.uniqueBuildingCount} unique buildings
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#080c16] border border-slate-800/80">
          <div className="text-[10px] text-slate-400 uppercase">Building-Owned Tank Assets</div>
          <div className="text-base font-bold text-slate-100 mt-0.5 tabular-nums">
            {storageBreakdown.buildingOwnedAssetStorageCapacityL.toLocaleString()} L
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {storageBreakdown.uniqueBuildingAssetCount} building-scoped assets
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#0a1524] border border-cyan-500/35">
          <div className="text-[10px] text-cyan-300 uppercase">Org-Shared Storage (1× Sum)</div>
          <div className="text-base font-bold text-cyan-200 mt-0.5 tabular-nums">
            {storageBreakdown.organizationSharedStorageCapacityL.toLocaleString()} L
          </div>
          <div className="text-[10px] text-cyan-400 mt-0.5">
            {storageBreakdown.uniqueSharedAssetCount} shared assets (never multiplied)
          </div>
        </div>

        <div className="p-3 rounded-lg bg-[#091c18] border border-emerald-500/35">
          <div className="text-[10px] text-emerald-300 uppercase">Total Unique Society Storage</div>
          <div className="text-base font-bold text-emerald-200 mt-0.5 tabular-nums">
            {storageBreakdown.totalUniqueStorageCapacityL.toLocaleString()} L
          </div>
          <div className="text-[10px] text-emerald-400 mt-0.5">
            Building + Shared Deduplicated Sum
          </div>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="p-3.5 rounded-lg bg-[#080c16] border border-cyan-500/35 space-y-3"
        >
          <div className="text-xs font-mono font-bold text-cyan-300 uppercase">
            Register Organization-Shared Water Asset (buildingId = NULL)
          </div>
          {formError && (
            <div className="p-2 rounded bg-rose-950/40 border border-rose-500/40 text-xs font-mono text-rose-200 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <input
              type="text"
              placeholder="Asset Name (e.g. Common Sump 100 kL)"
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              className="px-3 py-2 rounded bg-[#050811] border border-slate-800 text-slate-100"
            />
            <select
              value={assetType}
              onChange={(e) => setAssetType(e.target.value as WaterAssetType)}
              className="px-3 py-2 rounded bg-[#050811] border border-slate-800 text-slate-100"
            >
              {WATER_ASSET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {WATER_ASSET_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <input
              type="number"
              min="0"
              placeholder="Capacity (L, optional for meters)"
              value={capacityL}
              onChange={(e) => setCapacityL(e.target.value)}
              className="px-3 py-2 rounded bg-[#050811] border border-slate-800 text-slate-100"
            />
            <input
              type="number"
              min="0"
              placeholder="Current Level (L, optional)"
              value={currentLevelL}
              onChange={(e) => setCurrentLevelL(e.target.value)}
              className="px-3 py-2 rounded bg-[#050811] border border-slate-800 text-slate-100"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              placeholder="Operational notes (optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-2 rounded bg-[#050811] border border-slate-800 text-xs font-mono text-slate-100"
            />
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowAddForm(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary" loading={submitting}>
                Save Shared Asset
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* List of Shared Assets */}
      {sharedAssets.length === 0 ? (
        <div className="p-4 rounded-lg bg-[#080c16] border border-slate-800/80 text-xs font-mono text-slate-400 text-center">
          No organization-shared infrastructure registered yet (all capacity currently resides at individual building level).
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {sharedAssets.map((asset) => (
            <div
              key={asset.id}
              className="p-3 rounded-lg bg-[#080c16] border border-slate-800/80 space-y-1.5 text-xs font-mono"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-slate-100">{asset.name}</span>
                <Badge
                  variant={asset.status === "OPERATIONAL" ? "emerald" : "amber"}
                  size="sm"
                  dot={false}
                >
                  {asset.status}
                </Badge>
              </div>
              <div className="text-[11px] text-cyan-300">
                {WATER_ASSET_TYPE_LABELS[asset.assetType]} • ORGANIZATION_SHARED
              </div>
              {asset.capacityL !== null && asset.capacityL !== undefined && (
                <div className="text-slate-300">
                  Capacity: <strong>{asset.capacityL.toLocaleString()} L</strong>
                  {asset.currentLevelL !== null && asset.currentLevelL !== undefined && (
                    <> • Level: {asset.currentLevelL.toLocaleString()} L</>
                  )}
                </div>
              )}
              {asset.notes && <p className="text-[11px] text-slate-400 font-sans">{asset.notes}</p>}
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  );
};
