"use client";

import React, { useState } from "react";
import { Wrench, Search, PlusCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { BuildingRecord } from "@/lib/domain/buildingTypes";
import {
  WATER_ASSET_STATUSES,
  WATER_ASSET_TYPES,
  WATER_ASSET_TYPE_LABELS,
  type WaterAssetOwnershipScope,
  type WaterAssetStatus,
  type WaterAssetType,
} from "@/lib/domain/societyTypes";
import {
  ASSET_CONDITION_STATES,
  type AssetConditionState,
  type MaintenanceWaterAssetRecord,
} from "@/lib/domain/maintenanceTypes";

interface AssetHealthPanelProps {
  assets: MaintenanceWaterAssetRecord[];
  buildings: BuildingRecord[];
  canRegisterAsset: boolean;
  onRegisterAsset?: (payload: Record<string, unknown>) => Promise<boolean>;
}

const CONDITION_BADGE: Record<AssetConditionState, "emerald" | "cyan" | "amber" | "rose" | "slate"> = {
  EXCELLENT: "emerald",
  GOOD: "cyan",
  FAIR: "amber",
  POOR: "rose",
  CRITICAL: "rose",
  UNKNOWN: "slate",
};

export const AssetHealthPanel: React.FC<AssetHealthPanelProps> = ({
  assets,
  buildings,
  canRegisterAsset,
  onRegisterAsset,
}) => {
  const [search, setSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [assetType, setAssetType] = useState<WaterAssetType>("FILTRATION_UNIT");
  const [ownershipScope, setOwnershipScope] = useState<WaterAssetOwnershipScope>("BUILDING");
  const [buildingId, setBuildingId] = useState<string>(buildings[0]?.id ?? "");
  const [conditionState, setConditionState] = useState<AssetConditionState>("GOOD");
  const [status, setStatus] = useState<WaterAssetStatus>("OPERATIONAL");
  const [capacityL, setCapacityL] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [busy, setBusy] = useState(false);

  const filtered = assets.filter((a) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      a.assetType.toLowerCase().includes(q) ||
      (a.buildingName ?? "").toLowerCase().includes(q)
    );
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRegisterAsset || !name.trim()) return;
    setBusy(true);
    const ok = await onRegisterAsset({
      name: name.trim(),
      assetType,
      ownershipScope,
      buildingId: ownershipScope === "ORGANIZATION_SHARED" ? null : buildingId || buildings[0]?.id || null,
      conditionState,
      status,
      capacityL: capacityL.trim() ? Number(capacityL) : null,
      manufacturer: manufacturer.trim() || null,
    });
    setBusy(false);
    if (ok) {
      setName("");
      setCapacityL("");
      setManufacturer("");
      setShowAdd(false);
    }
  };

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Infrastructure Asset Registry &amp; Health
          </h3>
          <Badge variant="cyan" size="sm">
            {assets.length} ASSETS
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
            <input
              type="text"
              placeholder="Search assets..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          {canRegisterAsset && onRegisterAsset && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowAdd(!showAdd)}
            >
              <PlusCircle className="w-3.5 h-3.5 mr-1" />
              Register Asset
            </Button>
          )}
        </div>
      </div>

      {showAdd && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-cyan-500/30 bg-slate-950/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <label className="space-y-1">
            <span className="text-slate-300 block">Asset Name *</span>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Tower A Dual-Media Filter"
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Category</span>
            <select
              value={assetType}
              onChange={(e) => setAssetType(e.target.value as WaterAssetType)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {WATER_ASSET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {WATER_ASSET_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Ownership Scope</span>
            <select
              value={ownershipScope}
              onChange={(e) => setOwnershipScope(e.target.value as WaterAssetOwnershipScope)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              <option value="BUILDING">Building-Owned</option>
              <option value="ORGANIZATION_SHARED">Society-Shared (Organization)</option>
            </select>
          </label>

          {ownershipScope === "BUILDING" && (
            <label className="space-y-1">
              <span className="text-slate-300 block">Building</span>
              <select
                value={buildingId}
                onChange={(e) => setBuildingId(e.target.value)}
                className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
              >
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="space-y-1">
            <span className="text-slate-300 block">Initial Condition</span>
            <select
              value={conditionState}
              onChange={(e) => setConditionState(e.target.value as AssetConditionState)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {ASSET_CONDITION_STATES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Operational Status</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as WaterAssetStatus)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {WATER_ASSET_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Capacity (L, optional)</span>
            <input
              type="number"
              min="0"
              value={capacityL}
              onChange={(e) => setCapacityL(e.target.value)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100 font-mono"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-300 block">Manufacturer (optional)</span>
            <input
              type="text"
              value={manufacturer}
              onChange={(e) => setManufacturer(e.target.value)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>

          <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={busy}>
              {busy ? "Saving..." : "Save Asset"}
            </Button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No water infrastructure assets match your query.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Asset</th>
                <th className="py-2 pr-3">Scope</th>
                <th className="py-2 pr-3">Physical Condition</th>
                <th className="py-2 pr-3">Operational Status</th>
                <th className="py-2 pr-3">Last Inspection</th>
                <th className="py-2">Next Maintenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.map((asset) => (
                <tr key={asset.id} className="hover:bg-slate-900/40">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-100">{asset.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {WATER_ASSET_TYPE_LABELS[asset.assetType] ?? asset.assetType}
                      {asset.manufacturer ? ` • ${asset.manufacturer}` : ""}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      variant={asset.ownershipScope === "ORGANIZATION_SHARED" ? "emerald" : "cyan"}
                      size="sm"
                    >
                      {asset.ownershipScope}
                    </Badge>
                    {asset.buildingName && (
                      <div className="text-[10px] text-slate-400 mt-0.5">{asset.buildingName}</div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge variant={CONDITION_BADGE[asset.conditionState]} size="sm">
                      {asset.conditionState}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      variant={
                        asset.status === "OPERATIONAL"
                          ? "emerald"
                          : asset.status === "OUT_OF_SERVICE" || asset.status === "OFFLINE"
                          ? "rose"
                          : "amber"
                      }
                      size="sm"
                    >
                      {asset.status}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-300">
                    {asset.lastInspectionDate ? asset.lastInspectionDate.slice(0, 10) : "Uninspected"}
                  </td>
                  <td className="py-2.5 font-mono text-slate-300">
                    {asset.nextScheduledMaintenanceDate
                      ? asset.nextScheduledMaintenanceDate.slice(0, 10)
                      : "Unscheduled"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
};
