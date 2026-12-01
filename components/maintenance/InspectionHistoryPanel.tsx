"use client";

import React, { useState } from "react";
import { ClipboardCheck, PlusCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { WATER_ASSET_STATUSES, type WaterAssetStatus } from "@/lib/domain/societyTypes";
import {
  ASSET_CONDITION_STATES,
  INSPECTION_CATEGORIES,
  INSPECTION_SEVERITIES,
  type AssetConditionState,
  type AssetInspectionRecord,
  type InspectionCategory,
  type InspectionSeverity,
  type MaintenanceWaterAssetRecord,
} from "@/lib/domain/maintenanceTypes";

interface InspectionHistoryPanelProps {
  inspections: AssetInspectionRecord[];
  assets: MaintenanceWaterAssetRecord[];
  canSubmitInspection: boolean;
  onSubmitInspection?: (assetId: string, payload: Record<string, unknown>) => Promise<boolean>;
}

export const InspectionHistoryPanel: React.FC<InspectionHistoryPanelProps> = ({
  inspections,
  assets,
  canSubmitInspection,
  onSubmitInspection,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [assetId, setAssetId] = useState<string>(assets[0]?.id ?? "");
  const [inspectionCategory, setInspectionCategory] =
    useState<InspectionCategory>("ROUTINE");
  const [observedCondition, setObservedCondition] = useState<AssetConditionState>("GOOD");
  const [operationalStatus, setOperationalStatus] =
    useState<WaterAssetStatus>("OPERATIONAL");
  const [severity, setSeverity] = useState<InspectionSeverity>("LOW");
  const [defects, setDefects] = useState("");
  const [action, setAction] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAsset = assetId || assets[0]?.id;
    if (!onSubmitInspection || !targetAsset) return;
    setBusy(true);
    const ok = await onSubmitInspection(targetAsset, {
      inspectionDate: new Date().toISOString(),
      inspectionCategory,
      observedCondition,
      operationalStatus,
      severity,
      identifiedDefects: defects.trim() || null,
      recommendedAction: action.trim() || null,
      provenanceClass: "USER_PROVIDED",
    });
    setBusy(false);
    if (ok) {
      setDefects("");
      setAction("");
      setShowAdd(false);
    }
  };

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Append-Only Inspection History
          </h3>
          <Badge variant="emerald" size="sm">
            AUDITABLE LOG
          </Badge>
        </div>

        {canSubmitInspection && onSubmitInspection && assets.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(!showAdd)}>
            <PlusCircle className="w-3.5 h-3.5 mr-1" />
            Record Inspection
          </Button>
        )}
      </div>

      {showAdd && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-emerald-500/30 bg-slate-950/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <label className="space-y-1">
            <span className="text-slate-300 block">Inspected Asset *</span>
            <select
              value={assetId || assets[0]?.id || ""}
              onChange={(e) => setAssetId(e.target.value)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block">Inspection Category</span>
            <select
              value={inspectionCategory}
              onChange={(e) => setInspectionCategory(e.target.value as InspectionCategory)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {INSPECTION_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block">Observed Physical Condition</span>
            <select
              value={observedCondition}
              onChange={(e) => setObservedCondition(e.target.value as AssetConditionState)}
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
              value={operationalStatus}
              onChange={(e) => setOperationalStatus(e.target.value as WaterAssetStatus)}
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
            <span className="text-slate-300 block">Finding Severity</span>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as InspectionSeverity)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {INSPECTION_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-slate-300 block">Identified Defects (optional)</span>
            <input
              type="text"
              value={defects}
              onChange={(e) => setDefects(e.target.value)}
              placeholder="Silt accumulation, seal wear, sensor drift..."
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block">Recommended Action</span>
            <input
              type="text"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={busy}>
              {busy ? "Recording..." : "Save Inspection"}
            </Button>
          </div>
        </form>
      )}

      {inspections.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No recorded physical inspections exist yet. Missing inspection records are not treated as passing checks.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Asset &amp; Category</th>
                <th className="py-2 pr-3">Observed Condition</th>
                <th className="py-2 pr-3">Operational Status</th>
                <th className="py-2">Findings &amp; Inspector</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {inspections.map((insp) => (
                <tr key={insp.id} className="hover:bg-slate-900/40">
                  <td className="py-2.5 pr-3 font-mono text-slate-300 whitespace-nowrap">
                    {insp.inspectionDate.slice(0, 10)}
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-100">
                      {insp.assetName ?? insp.waterAssetId}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {insp.inspectionCategory}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      variant={
                        insp.observedCondition === "CRITICAL" || insp.observedCondition === "POOR"
                          ? "rose"
                          : "emerald"
                      }
                      size="sm"
                    >
                      {insp.observedCondition}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-300">
                    {insp.operationalStatus}
                  </td>
                  <td className="py-2.5 text-slate-300">
                    <div>{insp.identifiedDefects ?? insp.notes ?? "No defects logged"}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      Inspector: {insp.inspectorActorId} ({insp.provenanceClass})
                    </div>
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
