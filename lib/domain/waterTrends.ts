import { resolveEffectivePhysicalEntries } from "./tankerDependency";
import type {
  ConsumptionBreakdownRow,
  SourceDistributionRow,
  WaterLedgerEntryRecord,
  WaterSourceCategory,
  WaterTrendBucket,
  WaterTrendPeriod,
  WaterUsageCategory,
} from "./waterLedgerTypes";

const SOURCE_LABELS: Record<WaterSourceCategory, string> = {
  MUNICIPAL: "Municipal Supply",
  TANKER: "Private Tankers",
  RAINWATER_CAPTURE: "Rainwater Capture",
  RAINWATER_REUSE: "Rainwater Reuse",
  BOREWELL: "Borewell",
  GROUNDWATER_EXTRACTION: "Groundwater Extraction",
  RECYCLED_STP: "Recycled STP Water",
  CORRECTION: "Ledger Adjustment",
};

const USAGE_LABELS: Record<WaterUsageCategory, string> = {
  FLUSHING: "Toilet Flushing",
  LANDSCAPING: "Landscaping & Parks",
  COOLING: "HVAC Cooling Towers",
  FLOOR_CLEANING: "Common Area Cleaning",
  DOMESTIC_NON_POTABLE: "Domestic Non-Potable",
  GENERAL_DOMESTIC: "General Domestic Demand",
  MIXED_BUILDING_USE: "Mixed Building Use",
  UNSPECIFIED: "Uncategorized Consumption",
};

function getIsoWeekKey(d: Date): { key: string; label: string; start: Date; end: Date } {
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const weekStr = String(weekNo).padStart(2, "0");

  // Monday of ISO week
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const weekday = monday.getUTCDay() || 7;
  monday.setUTCDate(monday.getUTCDate() - (weekday - 1));
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  return {
    key: `${utc.getUTCFullYear()}-W${weekStr}`,
    label: `${utc.getUTCFullYear()} W${weekStr}`,
    start: monday,
    end: sunday,
  };
}

function getBucketInfo(
  isoDate: string,
  period: WaterTrendPeriod
): { key: string; label: string; startDate: string; endDate: string } {
  const d = new Date(isoDate);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth(); // 0-indexed
  const day = d.getUTCDate();

  if (period === "DAILY") {
    const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const start = new Date(Date.UTC(year, month, day, 0, 0, 0));
    const end = new Date(Date.UTC(year, month, day, 23, 59, 59));
    return { key, label: key, startDate: start.toISOString(), endDate: end.toISOString() };
  }

  if (period === "WEEKLY") {
    const wk = getIsoWeekKey(d);
    return {
      key: wk.key,
      label: wk.label,
      startDate: wk.start.toISOString(),
      endDate: wk.end.toISOString(),
    };
  }

  if (period === "MONTHLY") {
    const key = `${year}-${String(month + 1).padStart(2, "0")}`;
    const start = new Date(Date.UTC(year, month, 1));
    const end = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59));
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return {
      key,
      label: `${monthNames[month]} ${year}`,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
    };
  }

  if (period === "QUARTERLY") {
    const q = Math.floor(month / 3) + 1;
    const startMonth = (q - 1) * 3;
    const start = new Date(Date.UTC(year, startMonth, 1));
    const end = new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59));
    return {
      key: `${year}-Q${q}`,
      label: `Q${q} ${year}`,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
    };
  }

  // ANNUAL
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
  return {
    key: String(year),
    label: String(year),
    startDate: start.toISOString(),
    endDate: end.toISOString(),
  };
}

/**
 * Aggregates persisted ledger records into chronological period buckets.
 */
export function aggregateWaterTrends(
  entries: WaterLedgerEntryRecord[],
  period: WaterTrendPeriod = "MONTHLY"
): WaterTrendBucket[] {
  const { effectiveEntries } = resolveEffectivePhysicalEntries(entries);

  interface MutableBucket {
    bucketKey: string;
    bucketLabel: string;
    startDate: string;
    endDate: string;
    municipalInflowL: number;
    tankerInflowL: number;
    rainwaterCaptureL: number;
    rainwaterReuseL: number;
    borewellInflowL: number;
    otherInflowL: number;
    totalConsumptionL: number;
    tankerSpendPaisa: bigint;
    totalSpendPaisa: bigint;
    entryCount: number;
  }

  const buckets = new Map<string, MutableBucket>();

  for (const item of effectiveEntries) {
    const info = getBucketInfo(item.entry.entryDate, period);
    let b = buckets.get(info.key);
    if (!b) {
      b = {
        bucketKey: info.key,
        bucketLabel: info.label,
        startDate: info.startDate,
        endDate: info.endDate,
        municipalInflowL: 0,
        tankerInflowL: 0,
        rainwaterCaptureL: 0,
        rainwaterReuseL: 0,
        borewellInflowL: 0,
        otherInflowL: 0,
        totalConsumptionL: 0,
        tankerSpendPaisa: BigInt(0),
        totalSpendPaisa: BigInt(0),
        entryCount: 0,
      };
      buckets.set(info.key, b);
    }

    b.entryCount += 1;
    const costBig = BigInt(Math.trunc(item.signedCostPaisa));
    b.totalSpendPaisa += costBig;

    if (item.resolvedCategory === "TANKER") {
      b.tankerSpendPaisa += costBig;
    }

    if (item.resolvedTransactionType === "INFLOW") {
      switch (item.resolvedCategory) {
        case "MUNICIPAL":
          b.municipalInflowL += item.signedVolumeL;
          break;
        case "TANKER":
          b.tankerInflowL += item.signedVolumeL;
          break;
        case "RAINWATER_CAPTURE":
          b.rainwaterCaptureL += item.signedVolumeL;
          break;
        case "BOREWELL":
        case "GROUNDWATER_EXTRACTION":
          b.borewellInflowL += item.signedVolumeL;
          break;
        case "RECYCLED_STP":
          b.otherInflowL += item.signedVolumeL;
          break;
        default:
          break;
      }
    } else if (
      item.resolvedCategory === "RAINWATER_REUSE" ||
      item.resolvedTransactionType === "REUSE"
    ) {
      b.rainwaterReuseL += item.signedVolumeL;
    } else if (item.resolvedTransactionType === "CONSUMPTION") {
      b.totalConsumptionL += item.signedVolumeL;
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.bucketKey.localeCompare(b.bucketKey))
    .map((b) => {
      const m = Math.max(0, Math.round(b.municipalInflowL * 1000) / 1000);
      const t = Math.max(0, Math.round(b.tankerInflowL * 1000) / 1000);
      const rc = Math.max(0, Math.round(b.rainwaterCaptureL * 1000) / 1000);
      const rr = Math.max(0, Math.round(b.rainwaterReuseL * 1000) / 1000);
      const bw = Math.max(0, Math.round(b.borewellInflowL * 1000) / 1000);
      const other = Math.max(0, Math.round(b.otherInflowL * 1000) / 1000);
      const cons = Math.max(0, Math.round(b.totalConsumptionL * 1000) / 1000);
      const totalInflowL = Math.round((m + t + rc + bw + other) * 1000) / 1000;

      return {
        bucketKey: b.bucketKey,
        bucketLabel: b.bucketLabel,
        startDate: b.startDate,
        endDate: b.endDate,
        municipalInflowL: m,
        tankerInflowL: t,
        rainwaterCaptureL: rc,
        rainwaterReuseL: rr,
        borewellInflowL: bw,
        totalInflowL,
        totalConsumptionL: cons,
        tankerDependencyPct:
          totalInflowL > 0 ? Math.min(100, Math.round((t / totalInflowL) * 1000) / 10) : null,
        rainwaterOffsetPct:
          cons > 0 ? Math.min(100, Math.round((rr / cons) * 1000) / 10) : null,
        tankerSpendPaisa: (b.tankerSpendPaisa > BigInt(0) ? b.tankerSpendPaisa : BigInt(0)).toString(),
        totalSpendPaisa: (b.totalSpendPaisa > BigInt(0) ? b.totalSpendPaisa : BigInt(0)).toString(),
        entryCount: b.entryCount,
      };
    });
}

export function buildSourceDistribution(
  entries: WaterLedgerEntryRecord[]
): SourceDistributionRow[] {
  const { effectiveEntries } = resolveEffectivePhysicalEntries(entries);

  const grouped = new Map<
    WaterSourceCategory,
    {
      volumeL: number;
      spendPaisa: bigint;
      entryCount: number;
      provenance: Record<string, number>;
    }
  >();

  let totalInflowL = 0;

  for (const item of effectiveEntries) {
    if (item.resolvedTransactionType !== "INFLOW") continue;
    const cat = item.resolvedCategory;
    const current = grouped.get(cat) ?? {
      volumeL: 0,
      spendPaisa: BigInt(0),
      entryCount: 0,
      provenance: {},
    };
    current.volumeL += item.signedVolumeL;
    current.spendPaisa += BigInt(Math.trunc(item.signedCostPaisa));
    current.entryCount += 1;
    current.provenance[item.entry.provenanceClass] =
      (current.provenance[item.entry.provenanceClass] ?? 0) + 1;
    grouped.set(cat, current);
    totalInflowL += item.signedVolumeL;
  }

  totalInflowL = Math.max(0, totalInflowL);

  return Array.from(grouped.entries())
    .map(([category, data]) => {
      const vol = Math.max(0, Math.round(data.volumeL * 1000) / 1000);
      return {
        category,
        label: SOURCE_LABELS[category] ?? category,
        volumeL: vol,
        sharePct: totalInflowL > 0 ? Math.round((vol / totalInflowL) * 1000) / 10 : 0,
        spendPaisa: (data.spendPaisa > BigInt(0) ? data.spendPaisa : BigInt(0)).toString(),
        entryCount: data.entryCount,
        provenanceBreakdown: data.provenance,
      };
    })
    .sort((a, b) => b.volumeL - a.volumeL);
}

export function buildConsumptionBreakdown(
  entries: WaterLedgerEntryRecord[]
): ConsumptionBreakdownRow[] {
  const { effectiveEntries } = resolveEffectivePhysicalEntries(entries);
  const grouped = new Map<WaterUsageCategory, { volumeL: number; entryCount: number }>();
  let totalDemandL = 0;

  for (const item of effectiveEntries) {
    if (
      item.resolvedTransactionType !== "CONSUMPTION" &&
      item.resolvedTransactionType !== "REUSE" &&
      item.resolvedCategory !== "RAINWATER_REUSE"
    ) {
      continue;
    }
    const usage: WaterUsageCategory = item.entry.usageCategory ?? "UNSPECIFIED";
    const cur = grouped.get(usage) ?? { volumeL: 0, entryCount: 0 };
    cur.volumeL += item.signedVolumeL;
    cur.entryCount += 1;
    grouped.set(usage, cur);
    totalDemandL += item.signedVolumeL;
  }

  totalDemandL = Math.max(0, totalDemandL);

  return Array.from(grouped.entries())
    .map(([usageCategory, data]) => {
      const vol = Math.max(0, Math.round(data.volumeL * 1000) / 1000);
      return {
        usageCategory,
        label: USAGE_LABELS[usageCategory] ?? usageCategory,
        volumeL: vol,
        sharePct: totalDemandL > 0 ? Math.round((vol / totalDemandL) * 1000) / 10 : 0,
        entryCount: data.entryCount,
      };
    })
    .sort((a, b) => b.volumeL - a.volumeL);
}
