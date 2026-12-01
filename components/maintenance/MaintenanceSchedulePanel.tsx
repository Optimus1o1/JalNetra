"use client";

import React, { useState } from "react";
import { CalendarClock, PlusCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  MAINTENANCE_RECURRENCE_KINDS,
  type MaintenanceRecurrenceKind,
  type MaintenanceScheduleRecord,
  type MaintenanceWaterAssetRecord,
} from "@/lib/domain/maintenanceTypes";

interface MaintenanceSchedulePanelProps {
  schedules: MaintenanceScheduleRecord[];
  assets: MaintenanceWaterAssetRecord[];
  canManageSchedules: boolean;
  asOfIso?: string;
  onCreateSchedule?: (assetId: string, payload: Record<string, unknown>) => Promise<boolean>;
}

export const MaintenanceSchedulePanel: React.FC<MaintenanceSchedulePanelProps> = ({
  schedules,
  assets,
  canManageSchedules,
  asOfIso,
  onCreateSchedule,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [assetId, setAssetId] = useState<string>(assets[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [recurrenceKind, setRecurrenceKind] = useState<MaintenanceRecurrenceKind>("QUARTERLY");
  const [intervalDays, setIntervalDays] = useState("90");
  const [nextDueDate, setNextDueDate] = useState(() =>
    asOfIso
      ? new Date(Date.parse(asOfIso) + 30 * 86400000).toISOString().slice(0, 10)
      : "2026-12-30"
  );
  const [busy, setBusy] = useState(false);

  const nowMs = asOfIso ? Date.parse(asOfIso) : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAsset = assetId || assets[0]?.id;
    if (!onCreateSchedule || !targetAsset || !title.trim()) return;
    setBusy(true);
    const ok = await onCreateSchedule(targetAsset, {
      title: title.trim(),
      recurrenceKind,
      intervalDays: recurrenceKind === "CUSTOM_DAYS" ? Number(intervalDays) : undefined,
      nextDueDate: new Date(nextDueDate).toISOString(),
      active: true,
    });
    setBusy(false);
    if (ok) {
      setTitle("");
      setShowAdd(false);
    }
  };

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Preventive Maintenance Calendar &amp; Schedules
          </h3>
        </div>

        {canManageSchedules && onCreateSchedule && assets.length > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(!showAdd)}>
            <PlusCircle className="w-3.5 h-3.5 mr-1" />
            Add Schedule
          </Button>
        )}
      </div>

      {showAdd && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-cyan-500/30 bg-slate-950/80 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <label className="space-y-1">
            <span className="text-slate-300 block">Target Asset *</span>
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
            <span className="text-slate-300 block">Schedule Activity *</span>
            <input
              type="text"
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Pre-monsoon gutter cleaning"
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block">Recurrence</span>
            <select
              value={recurrenceKind}
              onChange={(e) => setRecurrenceKind(e.target.value as MaintenanceRecurrenceKind)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100"
            >
              {MAINTENANCE_RECURRENCE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block">Next Due Date *</span>
            <input
              type="date"
              required
              value={nextDueDate}
              onChange={(e) => setNextDueDate(e.target.value)}
              className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100 font-mono"
            />
          </label>
          {recurrenceKind === "CUSTOM_DAYS" && (
            <label className="space-y-1">
              <span className="text-slate-300 block">Custom Interval (Days)</span>
              <input
                type="number"
                min="1"
                value={intervalDays}
                onChange={(e) => setIntervalDays(e.target.value)}
                className="w-full rounded bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-slate-100 font-mono"
              />
            </label>
          )}
          <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowAdd(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={busy}>
              {busy ? "Scheduling..." : "Save Schedule"}
            </Button>
          </div>
        </form>
      )}

      {schedules.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          No preventive maintenance schedules configured yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 pr-3">Task</th>
                <th className="py-2 pr-3">Asset</th>
                <th className="py-2 pr-3">Cadence</th>
                <th className="py-2 pr-3">Next Due</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {schedules.map((sc) => {
                const isOverdue = sc.active && Date.parse(sc.nextDueDate) < nowMs;
                return (
                  <tr key={sc.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-100">{sc.title}</div>
                      {sc.description && (
                        <div className="text-[11px] text-slate-400">{sc.description}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">{sc.assetName ?? sc.waterAssetId}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">
                      {sc.recurrenceKind}
                      {sc.intervalDays ? ` (${sc.intervalDays}d)` : ""}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-200">
                      {sc.nextDueDate.slice(0, 10)}
                    </td>
                    <td className="py-2.5">
                      <Badge variant={isOverdue ? "amber" : "emerald"} size="sm">
                        {isOverdue ? "OVERDUE" : "ON SCHEDULE"}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
};
