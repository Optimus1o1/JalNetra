"use client";

import React, { useState } from "react";
import { ClipboardList, PlusCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatPaisaToInr } from "@/lib/domain/waterLedgerValidation";
import {
  WORK_ORDER_PRIORITIES,
  type MaintenanceWaterAssetRecord,
  type MaintenanceWorkOrderRecord,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from "@/lib/domain/maintenanceTypes";

interface WorkOrderPanelProps {
  workOrders: MaintenanceWorkOrderRecord[];
  assets: MaintenanceWaterAssetRecord[];
  financialsRedacted: boolean;
  canCreateWorkOrder: boolean;
  canTransitionWorkOrder: boolean;
  onCreateWorkOrder?: (assetId: string, payload: Record<string, unknown>) => Promise<boolean>;
  onUpdateWorkOrderStatus?: (
    workOrderId: string,
    nextStatus: WorkOrderStatus
  ) => Promise<boolean>;
}

export const WorkOrderPanel: React.FC<WorkOrderPanelProps> = ({
  workOrders,
  assets,
  financialsRedacted,
  canCreateWorkOrder,
  canTransitionWorkOrder,
  onCreateWorkOrder,
  onUpdateWorkOrderStatus,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [assetId, setAssetId] = useState<string>(assets[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<WorkOrderPriority>("MEDIUM");
  const [reportedIssue, setReportedIssue] = useState("");
  const [estimatedInr, setEstimatedInr] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAsset = assetId || assets[0]?.id;
    if (!onCreateWorkOrder || !targetAsset || !title.trim()) return;
    setBusy(true);
    const ok = await onCreateWorkOrder(targetAsset, {
      title: title.trim(),
      priority,
      reportedIssue: reportedIssue.trim() || null,
      estimatedCostInr:
        !financialsRedacted && estimatedInr.trim() ? Number(estimatedInr) : null,
    });
    setBusy(false);
    if (ok) {
      setTitle("");
      setReportedIssue("");
      setEstimatedInr("");
      setShowAdd(false);
    }
  };

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Maintenance Work Orders
          </h3>
          <Badge variant="amber" size="sm">
            {workOrders.length} TOTAL
          </Badge>
        </div>

        {canCreateWorkOrder && onCreateWorkOrder && assets.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(!showAdd)}>
            <PlusCircle className="w-3.5 h-3.5 mr-1" />
            New Work Order
          </Button>
        )}
      </div>

      {showAdd && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-amber-500/30 bg-slate-950/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <label className="space-y-1">
            <span className="text-slate-300 block">Asset *</span>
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
            <span className="text-slate-300 block">Title *</span>
            <input
              type="text"
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Replace filter cartridge"
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block">Priority</span>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as WorkOrderPriority)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {WORK_ORDER_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          {!financialsRedacted && (
            <label className="space-y-1">
              <span className="text-slate-300 block">Estimated Budget (INR, opt)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={estimatedInr}
                onChange={(e) => setEstimatedInr(e.target.value)}
                className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100 font-mono"
              />
            </label>
          )}
          <label className="sm:col-span-2 lg:col-span-4 space-y-1">
            <span className="text-slate-300 block">Reported Issue</span>
            <input
              type="text"
              value={reportedIssue}
              onChange={(e) => setReportedIssue(e.target.value)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={busy}>
              {busy ? "Creating..." : "Create Work Order"}
            </Button>
          </div>
        </form>
      )}

      {workOrders.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No maintenance work orders logged yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Work Order</th>
                <th className="py-2 pr-3">Priority</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Estimated / Actual Cost</th>
                <th className="py-2 text-right">Workflow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {workOrders.map((wo) => (
                <tr key={wo.id} className="hover:bg-slate-900/40">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-100">{wo.title}</div>
                    <div className="text-[11px] text-slate-400">
                      {wo.assetName ?? wo.waterAssetId}
                      {wo.assignedTo ? ` • Assigned: ${wo.assignedTo}` : ""}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      variant={
                        wo.priority === "URGENT"
                          ? "rose"
                          : wo.priority === "HIGH"
                          ? "amber"
                          : "slate"
                      }
                      size="sm"
                    >
                      {wo.priority}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3">
                    <Badge
                      variant={
                        wo.status === "COMPLETED"
                          ? "emerald"
                          : wo.status === "IN_PROGRESS"
                          ? "cyan"
                          : wo.status === "CANCELLED"
                          ? "slate"
                          : "amber"
                      }
                      size="sm"
                    >
                      {wo.status}
                    </Badge>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-200">
                    {financialsRedacted || wo.isRedactedFinancials ? (
                      <span className="text-slate-500">[REDACTED]</span>
                    ) : (
                      <>
                        <div>Est: {formatPaisaToInr(wo.estimatedCostPaisa)}</div>
                        <div className="text-emerald-300">
                          Actual: {formatPaisaToInr(wo.actualCostPaisa)}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    {canTransitionWorkOrder &&
                      onUpdateWorkOrderStatus &&
                      wo.status !== "COMPLETED" &&
                      wo.status !== "CANCELLED" && (
                        <div className="inline-flex gap-1.5">
                          {wo.status === "OPEN" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => onUpdateWorkOrderStatus(wo.id, "IN_PROGRESS")}
                            >
                              Start
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="primary"
                            onClick={() => onUpdateWorkOrderStatus(wo.id, "COMPLETED")}
                          >
                            Complete
                          </Button>
                        </div>
                      )}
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
