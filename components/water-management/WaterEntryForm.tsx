"use client";

import React, { useState } from "react";
import { PlusCircle, AlertTriangle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { BuildingRecord } from "@/lib/domain/buildingTypes";
import type {
  WaterMeasurementMethod,
  WaterPaymentStatus,
  WaterSourceCategory,
  WaterTransactionType,
  WaterUsageCategory,
  WaterVolumeUnit,
} from "@/lib/domain/waterLedgerTypes";
import type { DataProvenanceClass } from "@/lib/domain/buildingTypes";

type PresetMode =
  | "MUNICIPAL"
  | "TANKER"
  | "RAINWATER_CAPTURE"
  | "RAINWATER_REUSE"
  | "GROUNDWATER"
  | "CONSUMPTION";

interface WaterEntryFormProps {
  organizationId: string | null;
  buildings: BuildingRecord[];
  isAuthenticated: boolean;
  isSubmitting: boolean;
  onSubmitEntry: (payload: Record<string, unknown>) => Promise<boolean>;
}

const PRESET_CONFIG: Record<
  PresetMode,
  {
    label: string;
    category: WaterSourceCategory;
    transactionType: WaterTransactionType;
    defaultMethod: WaterMeasurementMethod;
    defaultProvenance: DataProvenanceClass;
    defaultSourceLabel: string;
  }
> = {
  MUNICIPAL: {
    label: "Municipal Supply",
    category: "MUNICIPAL",
    transactionType: "INFLOW",
    defaultMethod: "FLOW_METER",
    defaultProvenance: "MEASURED",
    defaultSourceLabel: "KMC Bulk Water Main",
  },
  TANKER: {
    label: "Tanker Purchase",
    category: "TANKER",
    transactionType: "INFLOW",
    defaultMethod: "TANKER_INVOICE",
    defaultProvenance: "USER_PROVIDED",
    defaultSourceLabel: "Private Potable Water Tanker",
  },
  RAINWATER_CAPTURE: {
    label: "Rainwater Capture",
    category: "RAINWATER_CAPTURE",
    transactionType: "INFLOW",
    defaultMethod: "FLOW_METER",
    defaultProvenance: "MEASURED",
    defaultSourceLabel: "Rooftop RWH Sump Inflow",
  },
  RAINWATER_REUSE: {
    label: "Rainwater Reuse",
    category: "RAINWATER_REUSE",
    transactionType: "REUSE",
    defaultMethod: "FLOW_METER",
    defaultProvenance: "MEASURED",
    defaultSourceLabel: "Non-Potable Reuse Loop",
  },
  GROUNDWATER: {
    label: "Borewell / Groundwater",
    category: "BOREWELL",
    transactionType: "INFLOW",
    defaultMethod: "FLOW_METER",
    defaultProvenance: "MEASURED",
    defaultSourceLabel: "Society Borewell Pump",
  },
  CONSUMPTION: {
    label: "Metered Consumption",
    category: "MUNICIPAL",
    transactionType: "CONSUMPTION",
    defaultMethod: "FLOW_METER",
    defaultProvenance: "MEASURED",
    defaultSourceLabel: "Building Water Demand Meter",
  },
};

export const WaterEntryForm: React.FC<WaterEntryFormProps> = ({
  organizationId,
  buildings,
  isAuthenticated,
  isSubmitting,
  onSubmitEntry,
}) => {
  const [mode, setMode] = useState<PresetMode>("MUNICIPAL");
  const [buildingId, setBuildingId] = useState<string>("");
  const [entryDate, setEntryDate] = useState<string>(
    new Date().toISOString().slice(0, 16)
  );
  const [volume, setVolume] = useState<string>("12");
  const [volumeUnit, setVolumeUnit] = useState<WaterVolumeUnit>("KL");
  const [sourceLabel, setSourceLabel] = useState<string>(
    PRESET_CONFIG.MUNICIPAL.defaultSourceLabel
  );
  const [usageCategory, setUsageCategory] = useState<WaterUsageCategory>("FLUSHING");
  const [costInr, setCostInr] = useState<string>("");
  const [tankerCapacityL, setTankerCapacityL] = useState<string>("12000");
  const [supplierRef, setSupplierRef] = useState<string>("");
  const [supportingRef, setSupportingRef] = useState<string>("");
  const [meterRef, setMeterRef] = useState<string>("");
  const [paymentStatus, setPaymentStatus] = useState<WaterPaymentStatus>("PAID");
  const [measurementMethod, setMeasurementMethod] =
    useState<WaterMeasurementMethod>("FLOW_METER");
  const [provenanceClass, setProvenanceClass] =
    useState<DataProvenanceClass>("MEASURED");
  const [notes, setNotes] = useState<string>("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleModeChange = (nextMode: PresetMode) => {
    setMode(nextMode);
    const cfg = PRESET_CONFIG[nextMode];
    setSourceLabel(cfg.defaultSourceLabel);
    setMeasurementMethod(cfg.defaultMethod);
    setProvenanceClass(cfg.defaultProvenance);
    setValidationError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (!organizationId && !buildingId) {
      setValidationError("Select an organization or building before recording an entry.");
      return;
    }

    const numericVol = Number(volume);
    if (!Number.isFinite(numericVol) || numericVol <= 0) {
      setValidationError("Volume must be strictly greater than zero.");
      return;
    }

    const parsedCostInr = costInr.trim() ? Number(costInr) : null;
    if (parsedCostInr !== null && (!Number.isFinite(parsedCostInr) || parsedCostInr < 0)) {
      setValidationError("Cost (INR) cannot be negative.");
      return;
    }

    const cfg = PRESET_CONFIG[mode];
    const isoDate = new Date(entryDate).toISOString();
    const idempotencyKey = `ui-${mode.toLowerCase()}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    const payload: Record<string, unknown> = {
      organizationId: organizationId || null,
      buildingId: buildingId || null,
      entryDate: isoDate,
      category: cfg.category,
      transactionType: cfg.transactionType,
      usageCategory:
        cfg.transactionType === "CONSUMPTION" || cfg.transactionType === "REUSE"
          ? usageCategory
          : null,
      volume: numericVol,
      volumeUnit,
      sourceLabel: sourceLabel.trim(),
      costInr: parsedCostInr,
      tankerCapacityL:
        mode === "TANKER" && tankerCapacityL.trim()
          ? Number(tankerCapacityL)
          : null,
      paymentStatus:
        parsedCostInr != null && parsedCostInr > 0 ? paymentStatus : "NOT_APPLICABLE",
      measurementMethod,
      meterRef: meterRef.trim() || null,
      supplierRef: supplierRef.trim() || null,
      supportingRef: supportingRef.trim() || null,
      notes: notes.trim() || null,
      provenanceClass,
      qualityState: provenanceClass === "ASSUMED" ? "ESTIMATED" : "VALID",
      idempotencyKey,
    };

    const ok = await onSubmitEntry(payload);
    if (ok) {
      setNotes("");
      setSupportingRef("");
      setCostInr("");
    }
  };

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PlusCircle className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Record Water Ledger Transaction
          </h3>
        </div>
        <Badge variant="cyan" size="sm">
          IMMUTABLE APPEND-ONLY
        </Badge>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(PRESET_CONFIG) as PresetMode[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => handleModeChange(key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
              mode === key
                ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50"
                : "bg-slate-900/70 text-slate-400 border-slate-800 hover:text-slate-200"
            }`}
          >
            {PRESET_CONFIG[key].label}
          </button>
        ))}
      </div>

      {validationError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
          {validationError}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">Scope / Building (Optional)</span>
          <select
            value={buildingId}
            onChange={(e) => setBuildingId(e.target.value)}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
          >
            <option value="">Organization-Wide / Shared Sump</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">Entry Timestamp *</span>
          <input
            type="datetime-local"
            value={entryDate}
            onChange={(e) => setEntryDate(e.target.value)}
            required
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
          />
        </label>

        <div className="grid grid-cols-3 gap-2">
          <label className="col-span-2 space-y-1">
            <span className="text-slate-300 block font-medium">Volume *</span>
            <input
              type="number"
              step="0.001"
              min="0.001"
              value={volume}
              onChange={(e) => setVolume(e.target.value)}
              required
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">Unit</span>
            <select
              value={volumeUnit}
              onChange={(e) => setVolumeUnit(e.target.value as WaterVolumeUnit)}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2 py-2 text-slate-100 font-mono"
            >
              <option value="KL">kL</option>
              <option value="L">L</option>
            </select>
          </label>
        </div>

        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">Source / Meter Label *</span>
          <input
            type="text"
            value={sourceLabel}
            onChange={(e) => setSourceLabel(e.target.value)}
            required
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
          />
        </label>

        {(mode === "CONSUMPTION" || mode === "RAINWATER_REUSE") && (
          <label className="space-y-1">
            <span className="text-slate-300 block font-medium">End-Use Category</span>
            <select
              value={usageCategory}
              onChange={(e) => setUsageCategory(e.target.value as WaterUsageCategory)}
              className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
            >
              <option value="FLUSHING">Toilet Flushing</option>
              <option value="LANDSCAPING">Landscaping</option>
              <option value="COOLING">HVAC Cooling</option>
              <option value="FLOOR_CLEANING">Common Area Cleaning</option>
              <option value="GENERAL_DOMESTIC">General Domestic</option>
              <option value="UNSPECIFIED">Uncategorized</option>
            </select>
          </label>
        )}

        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">
            {mode === "TANKER" ? "Invoice Cost (INR ₹)" : "Cost (INR ₹, optional)"}
          </span>
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="e.g. 1560.00"
            value={costInr}
            onChange={(e) => setCostInr(e.target.value)}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
          />
        </label>

        {mode === "TANKER" && (
          <>
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Nominal Tanker Cap (L)</span>
              <input
                type="number"
                min="1"
                value={tankerCapacityL}
                onChange={(e) => setTankerCapacityL(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Tanker Supplier (Optional)</span>
              <input
                type="text"
                placeholder="Supplier company"
                value={supplierRef}
                onChange={(e) => setSupplierRef(e.target.value)}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-300 block font-medium">Payment Status</span>
              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as WaterPaymentStatus)}
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
              >
                <option value="PAID">Paid</option>
                <option value="INVOICED">Invoiced</option>
                <option value="PENDING">Pending</option>
                <option value="NOT_APPLICABLE">Not Applicable</option>
              </select>
            </label>
          </>
        )}

        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">Data Provenance</span>
          <select
            value={provenanceClass}
            onChange={(e) => setProvenanceClass(e.target.value as DataProvenanceClass)}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
          >
            <option value="MEASURED">MEASURED (Flow Meter / Gauge)</option>
            <option value="USER_PROVIDED">USER_PROVIDED (Bill / Invoice / Log)</option>
            <option value="ASSUMED">ASSUMED (Proxy Estimate)</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">Measurement Method</span>
          <select
            value={measurementMethod}
            onChange={(e) => setMeasurementMethod(e.target.value as WaterMeasurementMethod)}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
          >
            <option value="FLOW_METER">Flow Meter</option>
            <option value="TANKER_INVOICE">Tanker Invoice</option>
            <option value="UTILITY_BILL">Utility Bill</option>
            <option value="DIPSTICK_GAUGE">Dipstick / Sump Gauge</option>
            <option value="MANUAL_LOG">Manual Operator Log</option>
            <option value="ESTIMATED_PROXY">Estimated Proxy</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-slate-300 block font-medium">
            {mode === "TANKER" ? "Invoice / Receipt Ref" : "Meter / Supporting Ref"}
          </span>
          <input
            type="text"
            placeholder="Optional reference ID"
            value={mode === "TANKER" ? supportingRef : meterRef}
            onChange={(e) =>
              mode === "TANKER"
                ? setSupportingRef(e.target.value)
                : setMeterRef(e.target.value)
            }
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100 font-mono"
          />
        </label>

        <label className="sm:col-span-2 lg:col-span-3 space-y-1">
          <span className="text-slate-300 block font-medium">Audit Notes (Optional)</span>
          <input
            type="text"
            placeholder="Operator remarks, delivery challan notes, or meter observations"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-slate-100"
          />
        </label>

        <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between pt-2">
          <span className="text-[11px] text-slate-400">
            {isAuthenticated
              ? "Entries are stored as exact litres and integer paisa in PostgreSQL."
              : "Sign in to persist water ledger transactions."}
          </span>
          <Button
            type="submit"
            variant="primary"
            disabled={isSubmitting || !isAuthenticated}
          >
            {isSubmitting ? "Saving Entry..." : "Post Ledger Entry"}
          </Button>
        </div>
      </form>
    </GlassCard>
  );
};
