import { formatPaisaToInr } from "./waterLedgerValidation";
import {
  DEFAULT_WATER_ALERT_THRESHOLDS,
  type RainwaterDemandOffsetResult,
  type TankerDependencyResult,
  type WaterAccountingBalanceResult,
  type WaterAlertItem,
  type WaterAlertThresholds,
  type WaterCostAnalysisResult,
  type WaterLedgerEntryRecord,
} from "./waterLedgerTypes";

export interface WaterAlertContext {
  entries: WaterLedgerEntryRecord[];
  tankerDependency: TankerDependencyResult;
  demandOffset: RainwaterDemandOffsetResult;
  costAnalysis: WaterCostAnalysisResult;
  accountingBalance: WaterAccountingBalanceResult;
  thresholds?: Partial<WaterAlertThresholds>;
}

/**
 * Generates actionable operational water & tanker alerts driven strictly by measured/recorded metrics.
 */
export function evaluateWaterAlerts(ctx: WaterAlertContext): WaterAlertItem[] {
  const thresholds: WaterAlertThresholds = {
    ...DEFAULT_WATER_ALERT_THRESHOLDS,
    ...(ctx.thresholds ?? {}),
  };
  const alerts: WaterAlertItem[] = [];

  if (ctx.tankerDependency.tankerDependencyPct !== null) {
    const dep = ctx.tankerDependency.tankerDependencyPct;
    if (dep >= thresholds.severeTankerDependencyPct) {
      alerts.push({
        id: "alert-severe-tanker-dep",
        code: "SEVERE_TANKER_DEPENDENCY",
        severity: "CRITICAL",
        title: "Severe Tanker Dependency Detected",
        detail: `Tanker supply represents ${dep.toFixed(1)}% of recorded supply inflow, exceeding critical threshold (${thresholds.severeTankerDependencyPct}%).`,
        metricValue: `${dep.toFixed(1)}%`,
        thresholdValue: `${thresholds.severeTankerDependencyPct}%`,
      });
    } else if (dep >= thresholds.highTankerDependencyPct) {
      alerts.push({
        id: "alert-high-tanker-dep",
        code: "HIGH_TANKER_DEPENDENCY",
        severity: "WARNING",
        title: "Elevated Tanker Dependency",
        detail: `Tanker supply represents ${dep.toFixed(1)}% of recorded supply inflow (alert threshold: ${thresholds.highTankerDependencyPct}%).`,
        metricValue: `${dep.toFixed(1)}%`,
        thresholdValue: `${thresholds.highTankerDependencyPct}%`,
      });
    }
  } else {
    alerts.push({
      id: "alert-missing-supply-evidence",
      code: "MISSING_METER_EVIDENCE",
      severity: "INFO",
      title: "Supply Meter Evidence Required",
      detail: "Record municipal, rainwater, or tanker inflows to quantify tanker dependency accurately.",
      metricValue: "0 L",
      thresholdValue: "> 0 L",
    });
  }

  const tankerSpendBig = BigInt(ctx.costAnalysis.tankerSpendPaisa);
  if (tankerSpendBig >= BigInt(thresholds.highMonthlyTankerSpendPaisa)) {
    alerts.push({
      id: "alert-high-tanker-spend",
      code: "HIGH_MONTHLY_TANKER_SPEND",
      severity: "WARNING",
      title: "High Tanker Expenditure",
      detail: `Recorded tanker spend (${formatPaisaToInr(tankerSpendBig)}) exceeds configured budget alert (${formatPaisaToInr(thresholds.highMonthlyTankerSpendPaisa)}).`,
      metricValue: formatPaisaToInr(tankerSpendBig),
      thresholdValue: formatPaisaToInr(thresholds.highMonthlyTankerSpendPaisa),
    });
  }

  if (
    ctx.demandOffset.rainwaterDemandOffsetPct !== null &&
    ctx.demandOffset.rainwaterDemandOffsetPct < thresholds.lowRainwaterOffsetPct
  ) {
    alerts.push({
      id: "alert-low-offset",
      code: "LOW_RAINWATER_OFFSET",
      severity: "WARNING",
      title: "Low Rainwater Demand Offset",
      detail: `Verified rainwater reuse offsets only ${ctx.demandOffset.rainwaterDemandOffsetPct.toFixed(1)}% of recorded water demand.`,
      metricValue: `${ctx.demandOffset.rainwaterDemandOffsetPct.toFixed(1)}%`,
      thresholdValue: `${thresholds.lowRainwaterOffsetPct}%`,
    });
  }

  // Flag tanker deliveries exceeding advertised capacity
  for (const entry of ctx.entries) {
    if (
      entry.category === "TANKER" &&
      entry.tankerCapacityL != null &&
      entry.volumeL > entry.tankerCapacityL
    ) {
      alerts.push({
        id: `alert-tanker-cap-${entry.id}`,
        code: "TANKER_DELIVERY_CAPACITY_ANOMALY",
        severity: "WARNING",
        title: "Tanker Volume Exceeds Nominal Capacity",
        detail: `${entry.sourceLabel}: logged ${entry.volumeL.toLocaleString("en-IN")} L vs nominal ${entry.tankerCapacityL.toLocaleString("en-IN")} L capacity.`,
        metricValue: `${entry.volumeL.toLocaleString("en-IN")} L`,
        thresholdValue: `${entry.tankerCapacityL.toLocaleString("en-IN")} L`,
      });
    }
  }

  if (
    ctx.accountingBalance.unaccountedPctOfInflow !== null &&
    ctx.accountingBalance.unaccountedPctOfInflow >= thresholds.unaccountedLossPct
  ) {
    alerts.push({
      id: "alert-unaccounted-loss",
      code: "UNACCOUNTED_WATER_LOSS",
      severity: "CRITICAL",
      title: "Unaccounted Mass-Balance Discrepancy",
      detail: `Observed storage differs by ${ctx.accountingBalance.unaccountedPctOfInflow.toFixed(1)}% of recorded inflows (${ctx.accountingBalance.unaccountedDifferenceL?.toLocaleString("en-IN")} L). Inspect leaks or unlogged withdrawals.`,
      metricValue: `${ctx.accountingBalance.unaccountedPctOfInflow.toFixed(1)}%`,
      thresholdValue: `${thresholds.unaccountedLossPct}%`,
    });
  }

  return alerts;
}
