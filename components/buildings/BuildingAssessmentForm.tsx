"use client";

import React, { useState } from "react";
import { Calculator, Sparkles, ChevronDown, ChevronUp, AlertCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import {
  BUILDING_CATEGORIES,
  BUILDING_CATEGORY_LABELS,
  DEFAULT_COLLECTION_EFFICIENCY_BASELINE,
  DEMO_TOWER_A_TEMPLATE,
  ROOF_MATERIALS,
  ROOF_MATERIAL_DEFAULTS,
  type BuildingCategory,
  type BuildingProfileInput,
  type BuildingRainfallInput,
  type RoofMaterial,
} from "@/lib/domain/buildingTypes";
import { validateBuildingAssessmentInputs } from "@/lib/domain/buildingAssessmentValidation";

interface BuildingAssessmentFormProps {
  initialBuilding?: BuildingProfileInput | null;
  isSubmitting: boolean;
  isAuthenticated: boolean;
  onSubmitAssessment: (params: {
    building: BuildingProfileInput;
    rainfall: BuildingRainfallInput;
    persistToServer: boolean;
    isDemo: boolean;
  }) => void;
}

const DEFAULT_MONTHLY_KOLKATA_SYNTHETIC = "14,22,34,58,138,295,365,348,285,145,24,9";

export const BuildingAssessmentForm: React.FC<BuildingAssessmentFormProps> = ({
  initialBuilding,
  isSubmitting,
  isAuthenticated,
  onSubmitAssessment,
}) => {
  // Mandatory Building Inputs
  const [name, setName] = useState(initialBuilding?.name || "");
  const [category, setCategory] = useState<BuildingCategory>(
    initialBuilding?.category || "HOUSING_SOCIETY"
  );
  const [locationAddress, setLocationAddress] = useState(initialBuilding?.locationAddress || "");
  const [roofAreaSqM, setRoofAreaSqM] = useState<string>(
    initialBuilding?.roofAreaSqM !== undefined ? String(initialBuilding.roofAreaSqM) : ""
  );
  const [roofMaterial, setRoofMaterial] = useState<RoofMaterial>(
    initialBuilding?.roofMaterial || "RCC_CONCRETE"
  );
  const [runoffCoefficient, setRunoffCoefficient] = useState<string>(
    initialBuilding?.runoffCoefficient !== undefined
      ? String(initialBuilding.runoffCoefficient)
      : String(ROOF_MATERIAL_DEFAULTS.RCC_CONCRETE.runoffCoefficient)
  );
  const [runoffIsAssumed, setRunoffIsAssumed] = useState(true);
  const [collectionEfficiency, setCollectionEfficiency] = useState<string>(
    initialBuilding?.collectionEfficiency !== undefined
      ? String(initialBuilding.collectionEfficiency)
      : String(DEFAULT_COLLECTION_EFFICIENCY_BASELINE)
  );
  const [efficiencyIsAssumed, setEfficiencyIsAssumed] = useState(true);
  const [hasExistingRwh, setHasExistingRwh] = useState<boolean>(
    initialBuilding?.hasExistingRwh ?? true
  );
  const [existingStorageCapacityL, setExistingStorageCapacityL] = useState<string>(
    initialBuilding?.existingStorageCapacityL !== undefined
      ? String(initialBuilding.existingStorageCapacityL)
      : ""
  );
  const [currentStorageUnknown, setCurrentStorageUnknown] = useState<boolean>(
    initialBuilding?.currentStorageLevelL === null ||
      initialBuilding?.currentStorageLevelL === undefined
  );
  const [currentStorageLevelL, setCurrentStorageLevelL] = useState<string>(
    initialBuilding?.currentStorageLevelL !== null &&
      initialBuilding?.currentStorageLevelL !== undefined
      ? String(initialBuilding.currentStorageLevelL)
      : ""
  );
  const [dailyNonPotableDemandL, setDailyNonPotableDemandL] = useState<string>(
    initialBuilding?.dailyNonPotableDemandL !== undefined
      ? String(initialBuilding.dailyNonPotableDemandL)
      : ""
  );

  // Rainfall Inputs (Event vs 12-Month Series)
  const [rainfallMode, setRainfallMode] = useState<"SINGLE_EVENT" | "MONTHLY_SERIES">(
    "SINGLE_EVENT"
  );
  const [rainfallEventMm, setRainfallEventMm] = useState<string>("65");
  const [monthlyRainfallText, setMonthlyRainfallText] = useState<string>(
    DEFAULT_MONTHLY_KOLKATA_SYNTHETIC
  );

  // Optional Infrastructure & Hydrogeology Inputs
  const [showOptional, setShowOptional] = useState<boolean>(true);
  const [wardNumber, setWardNumber] = useState<string>(
    initialBuilding?.wardNumber ? String(initialBuilding.wardNumber) : ""
  );
  const [floors, setFloors] = useState<string>(
    initialBuilding?.floors ? String(initialBuilding.floors) : ""
  );
  const [unitCount, setUnitCount] = useState<string>(
    initialBuilding?.unitCount ? String(initialBuilding.unitCount) : ""
  );
  const [openGroundAreaSqM, setOpenGroundAreaSqM] = useState<string>(
    initialBuilding?.openGroundAreaSqM ? String(initialBuilding.openGroundAreaSqM) : "0"
  );
  const [hasFiltration, setHasFiltration] = useState<boolean>(
    initialBuilding?.hasFiltration ?? false
  );
  const [hasFirstFlush, setHasFirstFlush] = useState<boolean>(
    initialBuilding?.hasFirstFlush ?? false
  );
  const [hasGuttersDownpipes, setHasGuttersDownpipes] = useState<boolean>(
    initialBuilding?.hasGuttersDownpipes ?? true
  );
  const [hasOverflowArrangement, setHasOverflowArrangement] = useState<boolean>(
    initialBuilding?.hasOverflowArrangement ?? false
  );
  const [hasRechargeStructure, setHasRechargeStructure] = useState<boolean>(
    initialBuilding?.hasRechargeStructure ?? false
  );
  const [soilInfiltrationRateMmHr, setSoilInfiltrationRateMmHr] = useState<string>(
    initialBuilding?.soilInfiltrationRateMmHr
      ? String(initialBuilding.soilInfiltrationRateMmHr)
      : ""
  );
  const [depthToWaterTableM, setDepthToWaterTableM] = useState<string>(
    initialBuilding?.depthToWaterTableM ? String(initialBuilding.depthToWaterTableM) : ""
  );
  const [actualCapturedWaterL, setActualCapturedWaterL] = useState<string>("");
  const [actualReusedWaterL, setActualReusedWaterL] = useState<string>("");
  const [addedProposedStorageL, setAddedProposedStorageL] = useState<string>("");

  const [isDemoLoaded, setIsDemoLoaded] = useState<boolean>(false);
  const [formErrors, setFormErrors] = useState<Array<{ field: string; message: string }>>([]);

  const handleMaterialChange = (mat: RoofMaterial) => {
    setRoofMaterial(mat);
    setRunoffCoefficient(String(ROOF_MATERIAL_DEFAULTS[mat].runoffCoefficient));
    setRunoffIsAssumed(true);
  };

  const handleLoadTowerADemo = () => {
    const d = DEMO_TOWER_A_TEMPLATE;
    setName(d.name);
    setCategory(d.category);
    setLocationAddress(d.locationAddress);
    setWardNumber(d.wardNumber ? String(d.wardNumber) : "");
    setRoofAreaSqM(String(d.roofAreaSqM));
    setOpenGroundAreaSqM(String(d.openGroundAreaSqM ?? 0));
    setRoofMaterial(d.roofMaterial);
    setRunoffCoefficient(String(d.runoffCoefficient));
    setRunoffIsAssumed(true);
    setCollectionEfficiency(String(d.collectionEfficiency));
    setEfficiencyIsAssumed(true);
    setHasExistingRwh(d.hasExistingRwh);
    setHasFiltration(Boolean(d.hasFiltration));
    setHasFirstFlush(Boolean(d.hasFirstFlush));
    setHasGuttersDownpipes(Boolean(d.hasGuttersDownpipes));
    setHasOverflowArrangement(Boolean(d.hasOverflowArrangement));
    setHasRechargeStructure(Boolean(d.hasRechargeStructure));
    setExistingStorageCapacityL(String(d.existingStorageCapacityL));
    setCurrentStorageUnknown(false);
    setCurrentStorageLevelL(String(d.currentStorageLevelL ?? 0));
    setDailyNonPotableDemandL(String(d.dailyNonPotableDemandL));
    setFloors(d.floors ? String(d.floors) : "");
    setUnitCount(d.unitCount ? String(d.unitCount) : "");
    setSoilInfiltrationRateMmHr(d.soilInfiltrationRateMmHr ? String(d.soilInfiltrationRateMmHr) : "");
    setDepthToWaterTableM(d.depthToWaterTableM ? String(d.depthToWaterTableM) : "");
    setRainfallMode("SINGLE_EVENT");
    setRainfallEventMm(String(d.demoRainfallEventMm));
    setMonthlyRainfallText(d.demoMonthlyRainfallMm.join(","));
    setActualCapturedWaterL("");
    setActualReusedWaterL("");
    setAddedProposedStorageL("50000");
    setIsDemoLoaded(true);
    setFormErrors([]);
  };

  const buildPayloads = (): {
    building: BuildingProfileInput;
    rainfall: BuildingRainfallInput;
  } | null => {
    const parseOptNum = (raw: string): number | null => {
      const trimmed = raw.trim();
      if (!trimmed) return null;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : NaN;
    };

    const buildingCandidate: BuildingProfileInput = {
      name: name.trim(),
      category,
      locationAddress: locationAddress.trim(),
      wardNumber: wardNumber.trim() ? parseInt(wardNumber, 10) : null,
      roofAreaSqM: roofAreaSqM.trim() === "" ? NaN : Number(roofAreaSqM),
      openGroundAreaSqM: openGroundAreaSqM.trim() === "" ? 0 : Number(openGroundAreaSqM),
      roofMaterial,
      runoffCoefficient: runoffCoefficient.trim() === "" ? NaN : Number(runoffCoefficient),
      collectionEfficiency:
        collectionEfficiency.trim() === "" ? NaN : Number(collectionEfficiency),
      hasExistingRwh,
      hasFiltration,
      hasFirstFlush,
      hasGuttersDownpipes,
      hasOverflowArrangement,
      hasRechargeStructure,
      existingStorageCapacityL:
        existingStorageCapacityL.trim() === "" ? NaN : Number(existingStorageCapacityL),
      currentStorageLevelL: currentStorageUnknown
        ? null
        : currentStorageLevelL.trim() === ""
        ? NaN
        : Number(currentStorageLevelL),
      dailyNonPotableDemandL:
        dailyNonPotableDemandL.trim() === "" ? NaN : Number(dailyNonPotableDemandL),
      floors: floors.trim() ? parseInt(floors, 10) : null,
      unitCount: unitCount.trim() ? parseInt(unitCount, 10) : null,
      soilInfiltrationRateMmHr: parseOptNum(soilInfiltrationRateMmHr),
      depthToWaterTableM: parseOptNum(depthToWaterTableM),
      parameterProvenance: {
        roofArea: isDemoLoaded ? "DEMONSTRATION" : "USER_PROVIDED",
        runoffCoefficient: runoffIsAssumed ? "ASSUMED" : "USER_PROVIDED",
        collectionEfficiency: efficiencyIsAssumed ? "ASSUMED" : "USER_PROVIDED",
        existingStorageCapacity: isDemoLoaded ? "DEMONSTRATION" : "USER_PROVIDED",
        currentStorageLevel: currentStorageUnknown
          ? "MISSING"
          : isDemoLoaded
          ? "DEMONSTRATION"
          : "USER_PROVIDED",
        dailyNonPotableDemand: isDemoLoaded ? "DEMONSTRATION" : "USER_PROVIDED",
        rainfall: isDemoLoaded ? "DEMONSTRATION" : "USER_PROVIDED",
      },
    };

    let monthlyArray: number[] | null = null;
    if (rainfallMode === "MONTHLY_SERIES") {
      monthlyArray = monthlyRainfallText
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => !Number.isNaN(n));
    }

    const rainfallCandidate: BuildingRainfallInput = {
      rainfallEventMm:
        rainfallMode === "SINGLE_EVENT"
          ? rainfallEventMm.trim() === ""
            ? null
            : Number(rainfallEventMm)
          : null,
      monthlyRainfallMm: rainfallMode === "MONTHLY_SERIES" ? monthlyArray : null,
      rainfallProvenance: isDemoLoaded ? "DEMONSTRATION" : "USER_PROVIDED",
      actualCapturedWaterL: parseOptNum(actualCapturedWaterL),
      actualReusedWaterL: parseOptNum(actualReusedWaterL),
      actualMeasurementsProvenance: "USER_PROVIDED",
      addedProposedStorageL:
        addedProposedStorageL.trim() !== "" ? Number(addedProposedStorageL) : undefined,
    };

    const validation = validateBuildingAssessmentInputs(buildingCandidate, rainfallCandidate);
    if (!validation.valid) {
      setFormErrors(validation.errors);
      return null;
    }

    setFormErrors([]);
    return {
      building: validation.sanitizedBuilding,
      rainfall: validation.sanitizedRainfall,
    };
  };

  const handleSubmit = (persistToServer: boolean) => {
    const payloads = buildPayloads();
    if (!payloads) return;
    onSubmitAssessment({
      building: payloads.building,
      rainfall: payloads.rainfall,
      persistToServer,
      isDemo: isDemoLoaded,
    });
  };

  const inputClass =
    "w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500/60";
  const labelClass = "block text-[11px] font-mono text-slate-300 mb-1";

  return (
    <GlassCard className="p-4 sm:p-5 space-y-5">
      {/* Header + Demo Loader */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-100">
              Register Building & Run Rainwater Assessment
            </h3>
            {isDemoLoaded && (
              <Badge variant="amber" size="sm">
                DEMO TEMPLATE LOADED
              </Badge>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Mandatory inputs compute catchment potential; optional parameters refine storage, recharge & operational checks.
          </p>
        </div>

        <Button
          type="button"
          variant="glass"
          size="sm"
          icon={<Sparkles className="w-3.5 h-3.5 text-amber-300" />}
          onClick={handleLoadTowerADemo}
        >
          Load Tower A Demo (100 kL)
        </Button>
      </div>

      {/* Validation Error Banner */}
      {formErrors.length > 0 && (
        <div className="p-3 rounded-lg bg-rose-950/35 border border-rose-500/40 text-xs font-mono text-rose-200 space-y-1">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertCircle className="w-4 h-4 text-rose-400" />
            <span>Please resolve validation issues before running assessment:</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {formErrors.map((err, i) => (
              <li key={`${err.field}-${i}`}>
                <strong>{err.field}:</strong> {err.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* SECTION A: MANDATORY INPUTS */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-cyan-400">
            Section A — Mandatory Building & Tank Inputs
          </span>
          <Badge variant="cyan" size="sm" dot={false}>
            REQUIRED
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div>
            <label className={labelClass}>Building Name *</label>
            <input
              type="text"
              className={inputClass}
              placeholder="e.g. Tower A — Green Residency"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setIsDemoLoaded(false);
              }}
            />
          </div>

          <div>
            <label className={labelClass}>Building Category *</label>
            <select
              className={inputClass}
              value={category}
              onChange={(e) => setCategory(e.target.value as BuildingCategory)}
            >
              {BUILDING_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {BUILDING_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>Location / Address *</label>
            <input
              type="text"
              className={inputClass}
              placeholder="e.g. EM Bypass, Kolkata Ward 108"
              value={locationAddress}
              onChange={(e) => setLocationAddress(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className={labelClass}>Rooftop Area (m²) *</label>
            <input
              type="number"
              min="0"
              step="1"
              className={inputClass}
              placeholder="e.g. 1850"
              value={roofAreaSqM}
              onChange={(e) => setRoofAreaSqM(e.target.value)}
            />
          </div>

          <div>
            <label className={labelClass}>Roof Material *</label>
            <select
              className={inputClass}
              value={roofMaterial}
              onChange={(e) => handleMaterialChange(e.target.value as RoofMaterial)}
            >
              {ROOF_MATERIALS.map((mat) => (
                <option key={mat} value={mat}>
                  {ROOF_MATERIAL_DEFAULTS[mat].label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className={labelClass}>Runoff Coeff C (0.1–1.0) *</label>
              <span className="text-[10px] font-mono text-amber-300">
                {runoffIsAssumed ? "ASSUMED" : "USER_PROVIDED"}
              </span>
            </div>
            <input
              type="number"
              min="0.1"
              max="1.0"
              step="0.01"
              className={inputClass}
              value={runoffCoefficient}
              onChange={(e) => {
                setRunoffCoefficient(e.target.value);
                setRunoffIsAssumed(false);
              }}
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className={labelClass}>Collection Eff. η (0.5–1.0) *</label>
              <span className="text-[10px] font-mono text-amber-300">
                {efficiencyIsAssumed ? "ASSUMED" : "USER_PROVIDED"}
              </span>
            </div>
            <input
              type="number"
              min="0.5"
              max="1.0"
              step="0.01"
              className={inputClass}
              value={collectionEfficiency}
              onChange={(e) => {
                setCollectionEfficiency(e.target.value);
                setEfficiencyIsAssumed(false);
              }}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
          <div>
            <label className={labelClass}>Existing Tank Capacity (Litres) *</label>
            <input
              type="number"
              min="0"
              step="100"
              className={inputClass}
              placeholder="e.g. 100000"
              value={existingStorageCapacityL}
              onChange={(e) => setExistingStorageCapacityL(e.target.value)}
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-mono text-slate-300">Current Tank Level (L)</label>
              <label className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={currentStorageUnknown}
                  onChange={(e) => setCurrentStorageUnknown(e.target.checked)}
                />
                Unknown
              </label>
            </div>
            <input
              type="number"
              min="0"
              disabled={currentStorageUnknown}
              className={`${inputClass} disabled:opacity-45`}
              placeholder={currentStorageUnknown ? "Marked MISSING (0 L start)" : "e.g. 24000"}
              value={currentStorageUnknown ? "" : currentStorageLevelL}
              onChange={(e) => setCurrentStorageLevelL(e.target.value)}
            />
          </div>

          <div>
            <label className={labelClass}>Daily Non-Potable Demand (L/day) *</label>
            <input
              type="number"
              min="0"
              step="50"
              className={inputClass}
              placeholder="e.g. 18500"
              value={dailyNonPotableDemandL}
              onChange={(e) => setDailyNonPotableDemandL(e.target.value)}
            />
          </div>

          <div className="p-2.5 rounded-lg bg-[#070b14] border border-slate-800 flex items-center justify-between">
            <span className="text-xs font-mono text-slate-300">Existing RWH Setup?</span>
            <input
              type="checkbox"
              className="w-4 h-4 accent-cyan-500 cursor-pointer"
              checked={hasExistingRwh}
              onChange={(e) => setHasExistingRwh(e.target.checked)}
            />
          </div>
        </div>
      </div>

      {/* SECTION B: RAINFALL ASSESSMENT INPUT */}
      <div className="p-3.5 rounded-lg bg-[#080c16] border border-slate-800/80 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-cyan-400">
            Section B — Rainfall Input (Event or 12-Month Series) *
          </span>
          <div className="flex items-center gap-2 text-xs font-mono">
            <button
              type="button"
              onClick={() => setRainfallMode("SINGLE_EVENT")}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                rainfallMode === "SINGLE_EVENT"
                  ? "bg-cyan-500/20 border-cyan-500/40 text-cyan-200"
                  : "border-slate-800 text-slate-400"
              }`}
            >
              Single Event (mm)
            </button>
            <button
              type="button"
              onClick={() => setRainfallMode("MONTHLY_SERIES")}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                rainfallMode === "MONTHLY_SERIES"
                  ? "bg-cyan-500/20 border-cyan-500/40 text-cyan-200"
                  : "border-slate-800 text-slate-400"
              }`}
            >
              12-Month Series (Jan–Dec)
            </button>
          </div>
        </div>

        {rainfallMode === "SINGLE_EVENT" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className={labelClass}>Event Rainfall Depth (mm) *</label>
              <input
                type="number"
                min="0"
                step="0.5"
                className={inputClass}
                placeholder="e.g. 65"
                value={rainfallEventMm}
                onChange={(e) => setRainfallEventMm(e.target.value)}
              />
            </div>
            <div>
              <label className={labelClass}>Proposed Extra Tank Storage (L, Optional)</label>
              <input
                type="number"
                min="0"
                step="1000"
                className={inputClass}
                placeholder="Auto-sized if blank"
                value={addedProposedStorageL}
                onChange={(e) => setAddedProposedStorageL(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label className={labelClass}>
              12 Monthly Rainfall Values (mm, comma-separated Jan through Dec) *
            </label>
            <input
              type="text"
              className={inputClass}
              value={monthlyRainfallText}
              onChange={(e) => setMonthlyRainfallText(e.target.value)}
            />
            <p className="text-[11px] font-mono text-amber-300">
              Note: Pre-populated series reflects a calibrated Kolkata seasonal synthetic baseline (ASSUMED) — replace with local IMD/gauge data if available.
            </p>
          </div>
        )}
      </div>

      {/* SECTION C: OPTIONAL INFRASTRUCTURE & MEASUREMENTS */}
      <div className="border-t border-slate-800/80 pt-3 space-y-3">
        <button
          type="button"
          onClick={() => setShowOptional(!showOptional)}
          className="flex items-center justify-between w-full text-left text-xs font-mono text-slate-300 hover:text-cyan-300 cursor-pointer"
        >
          <span className="uppercase font-bold tracking-wider">
            Section C — Optional Infrastructure, Hydrogeology & Measured Operational Water
          </span>
          {showOptional ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showOptional && (
          <div className="space-y-3.5 pt-1">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs font-mono">
              {[
                { label: "Gutters & Downpipes", val: hasGuttersDownpipes, set: setHasGuttersDownpipes },
                { label: "First-Flush System", val: hasFirstFlush, set: setHasFirstFlush },
                { label: "Filtration System", val: hasFiltration, set: setHasFiltration },
                { label: "Overflow Arrangement", val: hasOverflowArrangement, set: setHasOverflowArrangement },
                { label: "Recharge Pit / Well", val: hasRechargeStructure, set: setHasRechargeStructure },
              ].map((item) => (
                <label
                  key={item.label}
                  className="p-2.5 rounded-lg bg-[#070b14] border border-slate-800 flex items-center gap-2 cursor-pointer text-slate-300"
                >
                  <input
                    type="checkbox"
                    className="accent-emerald-500"
                    checked={item.val}
                    onChange={(e) => item.set(e.target.checked)}
                  />
                  <span className="text-[11px]">{item.label}</span>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div>
                <label className={labelClass}>Ward (1–144)</label>
                <input
                  type="number"
                  min="1"
                  max="144"
                  className={inputClass}
                  value={wardNumber}
                  onChange={(e) => setWardNumber(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Floors</label>
                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  value={floors}
                  onChange={(e) => setFloors(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Units</label>
                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  value={unitCount}
                  onChange={(e) => setUnitCount(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Open Ground (m²)</label>
                <input
                  type="number"
                  min="0"
                  className={inputClass}
                  value={openGroundAreaSqM}
                  onChange={(e) => setOpenGroundAreaSqM(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Soil Infil. (mm/hr)</label>
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  className={inputClass}
                  placeholder="Default 10"
                  value={soilInfiltrationRateMmHr}
                  onChange={(e) => setSoilInfiltrationRateMmHr(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Water Table Depth (m)</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  className={inputClass}
                  placeholder="Default 4.0"
                  value={depthToWaterTableM}
                  onChange={(e) => setDepthToWaterTableM(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className={labelClass}>
                  Actual Captured Water Recorded (L, Optional — leave blank if unmeasured)
                </label>
                <input
                  type="number"
                  min="0"
                  className={inputClass}
                  placeholder="Only enter real metered capture for the evaluated period"
                  value={actualCapturedWaterL}
                  onChange={(e) => setActualCapturedWaterL(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>
                  Actual Reused Water Recorded (L, Optional — leave blank if unmeasured)
                </label>
                <input
                  type="number"
                  min="0"
                  className={inputClass}
                  placeholder="Only enter real metered reuse for the evaluated period"
                  value={actualReusedWaterL}
                  onChange={(e) => setActualReusedWaterL(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Submit Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
        <div className="text-[11px] font-mono text-slate-400">
          {isAuthenticated
            ? "Authenticated session active — Register & Save writes to PostgreSQL (or reports explicit 503 if DB offline)."
            : "Not signed in — use AUTH LOGIN for persistent DB saves, or run an explicit Unsaved Local Preview."}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={isSubmitting}
            icon={<Calculator className="w-4 h-4" />}
            onClick={() => handleSubmit(false)}
          >
            Calculate Unsaved Preview
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={isSubmitting}
            icon={<Calculator className="w-4 h-4" />}
            onClick={() => handleSubmit(true)}
          >
            Register & Save Assessment
          </Button>
        </div>
      </div>
    </GlassCard>
  );
};
