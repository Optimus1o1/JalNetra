"use client";

import React from "react";
import { ShieldAlert } from "lucide-react";

/**
 * Persistent disclosure banner separating public demonstration telemetry
 * and non-operational advisory simulations from live municipal infrastructure.
 */
export const DemoEnvironmentBanner: React.FC = () => {
  return (
    <div
      role="region"
      aria-label="Public Demonstration Disclosure"
      className="w-full bg-amber-950/90 border-b border-amber-500/50 px-3 sm:px-6 py-2 text-amber-100 z-50"
    >
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px] font-mono">
        <div className="flex items-center gap-2 font-bold tracking-wide text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            PUBLIC DEMONSTRATION — SYNTHETIC DATA — NOT FOR OPERATIONAL WATER MANAGEMENT
          </span>
        </div>
        <span className="text-[10px] text-amber-200/85">
          SIMULATED DEMO DATA • Controls run advisory models only; persisted records are DEMO — NOT CUSTOMER DATA.
        </span>
      </div>
    </div>
  );
};
