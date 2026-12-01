"use client";

import React from "react";
import { Building2, CheckCircle2, XCircle, MapPin, Database, ShieldAlert } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import {
  BUILDING_CATEGORY_LABELS,
  ROOF_MATERIAL_DEFAULTS,
  type BuildingProfileInput,
} from "@/lib/domain/buildingTypes";

interface BuildingProfileCardProps {
  building: BuildingProfileInput;
  persistenceStatus: "SAVED_TO_POSTGRESQL" | "UNSAVED_LOCAL_PREVIEW" | "PERSISTENCE_FAILED" | "DEMO";
  persistenceMessage?: string | null;
}

export const BuildingProfileCard: React.FC<BuildingProfileCardProps> = ({
  building,
  persistenceStatus,
  persistenceMessage,
}) => {
  const materialMeta = ROOF_MATERIAL_DEFAULTS[building.roofMaterial];

  const infraChecks = [
    { label: "Existing RWH", active: Boolean(building.hasExistingRwh) },
    { label: "Gutters & Downpipes", active: Boolean(building.hasGuttersDownpipes ?? true) },
    { label: "First-Flush Diverter", active: Boolean(building.hasFirstFlush) },
    { label: "Filtration Unit", active: Boolean(building.hasFiltration) },
    { label: "Overflow Arrangement", active: Boolean(building.hasOverflowArrangement) },
    { label: "Recharge Pit / Well", active: Boolean(building.hasRechargeStructure) },
  ];

  const statusBadgeVariant =
    persistenceStatus === "SAVED_TO_POSTGRESQL"
      ? "emerald"
      : persistenceStatus === "PERSISTENCE_FAILED"
      ? "rose"
      : persistenceStatus === "DEMO"
      ? "amber"
      : "cyan";

  const statusLabel =
    persistenceStatus === "SAVED_TO_POSTGRESQL"
      ? "SAVED TO POSTGRESQL"
      : persistenceStatus === "PERSISTENCE_FAILED"
      ? "DB OFFLINE — NOT SAVED"
      : persistenceStatus === "DEMO"
      ? "DEMO TEMPLATE (UNSAVED)"
      : "UNSAVED LOCAL SIMULATION";

  return (
    <GlassCard tone="elevated" className="p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-cyan-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100">{building.name}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
            <span className="text-cyan-300">{BUILDING_CATEGORY_LABELS[building.category]}</span>
            <span>•</span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3 h-3 text-slate-500" />
              {building.locationAddress}
            </span>
            {building.wardNumber && (
              <>
                <span>•</span>
                <span>KMC Ward {building.wardNumber}</span>
              </>
            )}
          </div>
        </div>

        <Badge variant={statusBadgeVariant} size="sm" dot>
          {persistenceStatus === "PERSISTENCE_FAILED" ? (
            <ShieldAlert className="w-3 h-3" />
          ) : (
            <Database className="w-3 h-3" />
          )}
          <span>{statusLabel}</span>
        </Badge>
      </div>

      {persistenceMessage && (
        <div
          className={`p-2.5 rounded-lg border text-xs font-mono ${
            persistenceStatus === "PERSISTENCE_FAILED"
              ? "bg-rose-950/30 border-rose-500/40 text-rose-200"
              : persistenceStatus === "SAVED_TO_POSTGRESQL"
              ? "bg-emerald-950/30 border-emerald-500/40 text-emerald-200"
              : "bg-amber-950/25 border-amber-500/30 text-amber-200"
          }`}
        >
          {persistenceMessage}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
        <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
          <div className="text-[10px] text-slate-400 uppercase">Roof Catchment</div>
          <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
            {building.roofAreaSqM.toLocaleString()} m²
          </div>
          <div className="text-[10px] text-cyan-400 mt-0.5">
            {building.parameterProvenance?.roofArea || "USER_PROVIDED"}
          </div>
        </div>

        <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
          <div className="text-[10px] text-slate-400 uppercase">Roof Material / C</div>
          <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
            C = {building.runoffCoefficient.toFixed(2)}
          </div>
          <div className="text-[10px] text-amber-300 mt-0.5 truncate" title={materialMeta.label}>
            {materialMeta.label} ({building.parameterProvenance?.runoffCoefficient || "ASSUMED"})
          </div>
        </div>

        <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
          <div className="text-[10px] text-slate-400 uppercase">Tank Capacity</div>
          <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
            {building.existingStorageCapacityL.toLocaleString()} L
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Level:{" "}
            {building.currentStorageLevelL !== null && building.currentStorageLevelL !== undefined
              ? `${building.currentStorageLevelL.toLocaleString()} L`
              : "MISSING (0 L sim start)"}
          </div>
        </div>

        <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
          <div className="text-[10px] text-slate-400 uppercase">Daily Demand</div>
          <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
            {building.dailyNonPotableDemandL.toLocaleString()} L/d
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            η = {(building.collectionEfficiency * 100).toFixed(0)}% (
            {building.parameterProvenance?.collectionEfficiency || "ASSUMED"})
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        {infraChecks.map((item) => (
          <span
            key={item.label}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono border ${
              item.active
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-slate-900/70 border-slate-800 text-slate-400"
            }`}
          >
            {item.active ? (
              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
            ) : (
              <XCircle className="w-3 h-3 text-slate-500" />
            )}
            {item.label}
          </span>
        ))}
      </div>
    </GlassCard>
  );
};
