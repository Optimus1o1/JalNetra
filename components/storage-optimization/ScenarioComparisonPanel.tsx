"use client";

import React from "react";
import { BarChart3, CheckCircle2 } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import type { StorageScenarioResult } from "@/lib/domain/storageOptimizationTypes";

interface ScenarioComparisonPanelProps {
  scenarios: StorageScenarioResult[];
}

export const ScenarioComparisonPanel: React.FC<ScenarioComparisonPanelProps> = ({
  scenarios,
}) => {
  const maxBarVolL = Math.max(
    1,
    ...scenarios.map((s) =>
      Math.max(s.expectedCapturedInflowL, s.allocatedReuseL, s.expectedOverflowL, s.unmetNonPotableDemandL)
    )
  );

  const topRanked = [...scenarios].sort((a, b) => b.rankingScore - a.rankingScore)[0];

  return (
    <GlassCard tone="elevated" className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            Candidate Storage Capacity Scenario Comparison
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="amber" size="sm">
            ALL OUTPUTS SIMULATED
          </Badge>
          {topRanked && (
            <Badge variant="emerald" size="sm">
              Highest Heuristic Score: {topRanked.label}
            </Badge>
          )}
        </div>
      </div>

      {scenarios.length === 0 ? (
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          Run a scenario simulation to compare existing storage against candidate capacities.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Responsive SVG Grouped Chart */}
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-4 overflow-x-auto">
            <svg
              viewBox={`0 0 ${Math.max(520, scenarios.length * 110)} 185`}
              className="w-full h-44 min-w-[460px]"
              role="img"
              aria-label="Candidate storage scenarios reuse, overflow, and unmet demand chart"
            >
              <line
                x1="20"
                y1="145"
                x2={Math.max(500, scenarios.length * 110 - 10)}
                y2="145"
                stroke="#1e293b"
                strokeWidth="1"
              />
              {scenarios.map((sc, idx) => {
                const xBase = 28 + idx * 106;
                const scaleH = (v: number) => Math.max(2, Math.round((v / maxBarVolL) * 112));
                const reuseH = scaleH(sc.allocatedReuseL);
                const overflowH = scaleH(sc.expectedOverflowL);
                const unmetH = scaleH(sc.unmetNonPotableDemandL);

                return (
                  <g key={sc.scenarioId}>
                    <rect
                      x={xBase}
                      y={145 - reuseH}
                      width="18"
                      height={reuseH}
                      rx="3"
                      fill="#10b981"
                      opacity="0.9"
                    />
                    <rect
                      x={xBase + 22}
                      y={145 - overflowH}
                      width="18"
                      height={overflowH}
                      rx="3"
                      fill="#06b6d4"
                      opacity="0.85"
                    />
                    <rect
                      x={xBase + 44}
                      y={145 - unmetH}
                      width="18"
                      height={unmetH}
                      rx="3"
                      fill="#f59e0b"
                      opacity="0.85"
                    />
                    <text
                      x={xBase + 31}
                      y="163"
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize="9.5"
                      fontFamily="monospace"
                    >
                      {sc.label.length > 14 ? `${sc.label.slice(0, 12)}..` : sc.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="flex flex-wrap gap-4 text-[11px] font-mono text-slate-300 mt-2">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                Allocated Reuse
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-cyan-500 inline-block" />
                Expected Overflow
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                Unmet Demand
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                  <th className="py-2 pr-3">Candidate</th>
                  <th className="py-2 pr-3">Capacity</th>
                  <th className="py-2 pr-3">Modeled Reuse</th>
                  <th className="py-2 pr-3">Overflow</th>
                  <th className="py-2 pr-3">Unmet Demand</th>
                  <th className="py-2 pr-3">Demand Offset</th>
                  <th className="py-2 pr-3">Util %</th>
                  <th className="py-2 text-right">Rank Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {scenarios.map((sc) => (
                  <tr key={sc.scenarioId} className="hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3 font-sans">
                      <div className="font-medium text-slate-100">{sc.label}</div>
                      <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                        <span>{sc.provenance}</span>
                        {sc.massBalanceClosed && (
                          <span className="text-emerald-400 inline-flex items-center gap-0.5">
                            <CheckCircle2 className="w-2.5 h-2.5" /> Balance Closed
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-200">
                      {(sc.candidateCapacityL / 1000).toLocaleString("en-IN", {
                        maximumFractionDigits: 1,
                      })}{" "}
                      kL
                    </td>
                    <td className="py-2.5 pr-3 text-emerald-300">
                      {(sc.allocatedReuseL / 1000).toLocaleString("en-IN", {
                        maximumFractionDigits: 1,
                      })}{" "}
                      kL
                    </td>
                    <td className="py-2.5 pr-3 text-cyan-300">
                      {(sc.expectedOverflowL / 1000).toLocaleString("en-IN", {
                        maximumFractionDigits: 1,
                      })}{" "}
                      kL
                    </td>
                    <td className="py-2.5 pr-3 text-amber-300">
                      {(sc.unmetNonPotableDemandL / 1000).toLocaleString("en-IN", {
                        maximumFractionDigits: 1,
                      })}{" "}
                      kL
                    </td>
                    <td className="py-2.5 pr-3 text-slate-200">
                      {sc.rainwaterDemandOffsetPct !== null
                        ? `${sc.rainwaterDemandOffsetPct.toFixed(1)}%`
                        : "—"}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">
                      {sc.simulatedStorageUtilizationPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 text-right font-semibold text-emerald-300">
                      {sc.rankingScore.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {topRanked && (
            <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 text-[11px] text-slate-300 space-y-1">
              <div className="font-semibold text-slate-100">
                Candidate Explanation ({topRanked.label}):
              </div>
              <p>{topRanked.suitabilitySummary}</p>
              <p className="text-slate-400">{topRanked.rankingCriteriaNote}</p>
            </div>
          )}
        </div>
      )}
    </GlassCard>
  );
};
