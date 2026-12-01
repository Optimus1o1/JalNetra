"use client";

import React, { useState, useMemo } from "react";
import { Search, ArrowUpDown, Building2, Eye, Calculator, GitCompare } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  BUILDING_CATEGORIES,
  BUILDING_CATEGORY_LABELS,
  type BuildingCategory,
  type BuildingRecord,
} from "@/lib/domain/buildingTypes";
import type { SocietyBuildingSummaryItem } from "@/lib/domain/societyTypes";

interface SocietyBuildingListProps {
  items: SocietyBuildingSummaryItem[];
  selectedBuildingId: string | null;
  compareIds: string[];
  onSelectBuilding: (buildingId: string) => void;
  onToggleCompare: (buildingId: string) => void;
  onNavigateToAssessment: (building: BuildingRecord) => void;
}

export const SocietyBuildingList: React.FC<SocietyBuildingListProps> = ({
  items,
  selectedBuildingId,
  compareIds,
  onSelectBuilding,
  onToggleCompare,
  onNavigateToAssessment,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [sortKey, setSortKey] = useState<"name_asc" | "harvest_desc" | "storage_desc">("name_asc");
  const [page, setPage] = useState(1);
  const pageSize = 5;

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = items.filter((item) => {
      const matchesCat =
        categoryFilter === "ALL" || item.building.category === (categoryFilter as BuildingCategory);
      const matchesQuery =
        !q ||
        item.building.name.toLowerCase().includes(q) ||
        item.building.locationAddress.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });

    filtered.sort((a, b) => {
      if (sortKey === "harvest_desc") {
        const ha = a.latestAssessment?.metrics.estimatedCaptureL ?? -1;
        const hb = b.latestAssessment?.metrics.estimatedCaptureL ?? -1;
        return hb - ha || a.building.name.localeCompare(b.building.name);
      }
      if (sortKey === "storage_desc") {
        return (
          b.effectiveStorageCapacityL - a.effectiveStorageCapacityL ||
          a.building.name.localeCompare(b.building.name)
        );
      }
      return a.building.name.localeCompare(b.building.name);
    });

    return filtered;
  }, [items, searchQuery, categoryFilter, sortKey]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedItems = filteredAndSorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <GlassCard className="p-4 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-cyan-400" />
          <div>
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
              Registered Society Buildings ({filteredAndSorted.length})
            </h4>
            <p className="text-[11px] text-slate-400">
              Search, filter, sort, open details, or select 2+ buildings for comparison.
            </p>
          </div>
        </div>

        {/* Search, Category Filter, Sort */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Search buildings..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="pl-8 pr-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500/50"
            />
          </div>

          <select
            aria-label="Filter by building category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded bg-[#070b14] border border-slate-800 text-slate-200"
          >
            <option value="ALL">All Categories</option>
            {BUILDING_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {BUILDING_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center gap-1 bg-[#070b14] border border-slate-800 rounded px-2 py-1">
            <ArrowUpDown className="w-3 h-3 text-cyan-400" />
            <select
              aria-label="Sort buildings"
              value={sortKey}
              onChange={(e) =>
                setSortKey(e.target.value as "name_asc" | "harvest_desc" | "storage_desc")
              }
              className="bg-transparent text-slate-200 focus:outline-none"
            >
              <option value="name_asc">Name (A–Z)</option>
              <option value="harvest_desc">Harvest Potential</option>
              <option value="storage_desc">Storage Capacity</option>
            </select>
          </div>
        </div>
      </div>

      {pagedItems.length === 0 ? (
        <div className="p-6 text-center text-xs font-mono text-slate-400">
          No buildings match the selected filter criteria.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs font-mono">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] text-slate-400 uppercase">
                <th className="py-2 pr-3">Compare</th>
                <th className="py-2 pr-3">Building & Category</th>
                <th className="py-2 pr-3">Roof Area</th>
                <th className="py-2 pr-3">Storage Cap.</th>
                <th className="py-2 pr-3">Est. Capture</th>
                <th className="py-2 pr-3">Readiness / Evidence</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {pagedItems.map((item) => {
                const { building, latestAssessment } = item;
                const isSelected = selectedBuildingId === building.id;
                const inCompare = compareIds.includes(building.id);
                return (
                  <tr
                    key={building.id}
                    className={`transition-colors ${
                      isSelected ? "bg-cyan-950/20" : "hover:bg-slate-900/40"
                    }`}
                  >
                    <td className="py-2.5 pr-3">
                      <button
                        type="button"
                        onClick={() => onToggleCompare(building.id)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10px] cursor-pointer ${
                          inCompare
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                            : "border-slate-800 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <GitCompare className="w-3 h-3" />
                        <span>{inCompare ? "Added" : "Pick"}</span>
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-100">{building.name}</div>
                      <div className="text-[10px] text-slate-400">
                        {BUILDING_CATEGORY_LABELS[building.category]}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-200">
                      {building.roofAreaSqM.toLocaleString()} m²
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-200">
                      {item.effectiveStorageCapacityL.toLocaleString()} L
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      {latestAssessment ? (
                        <div>
                          <span className="text-cyan-300 font-bold">
                            {latestAssessment.metrics.estimatedCaptureL.toLocaleString()} L
                          </span>
                          <div className="text-[10px] text-slate-400">
                            {latestAssessment.rainfallInputMode === "MONTHLY_SERIES"
                              ? "Annual Series"
                              : `${latestAssessment.rainfallMm}mm Event`}
                          </div>
                        </div>
                      ) : (
                        <span className="text-amber-300 text-[11px]">NO ASSESSMENT</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 space-y-1">
                      <div>
                        <Badge variant="slate" size="sm" dot={false}>
                          {item.infrastructureChecklistCount}/{item.infrastructureChecklistTotal} RWH
                        </Badge>
                      </div>
                      <div className="text-[10px] text-amber-300">
                        {item.operationalEvidenceStatus === "ACTUALS_RECORDED"
                          ? "ACTUALS_RECORDED"
                          : "INSUFFICIENT EVIDENCE"}
                      </div>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={isSelected ? "primary" : "secondary"}
                        icon={<Eye className="w-3 h-3" />}
                        onClick={() => onSelectBuilding(building.id)}
                      >
                        Details
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="glass"
                        icon={<Calculator className="w-3 h-3" />}
                        onClick={() => onNavigateToAssessment(building)}
                      >
                        Assess
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-xs font-mono text-slate-400">
          <span>
            Page {safePage} of {totalPages} ({filteredAndSorted.length} buildings)
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </GlassCard>
  );
};
