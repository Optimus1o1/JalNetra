import type {
  MaintenanceAlertCode,
  MaintenanceAlertItem,
  MaintenanceScheduleRecord,
  MaintenanceWaterAssetRecord,
  MaintenanceWorkOrderRecord,
} from "./maintenanceTypes";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface MaintenanceAlertInput {
  assets: MaintenanceWaterAssetRecord[];
  schedules: MaintenanceScheduleRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  asOfIso?: string;
  dueSoonWindowDays?: number;
  inspectionMaxIntervalDays?: number;
  warrantyExpiringDays?: number;
}

/**
 * Generates deterministic, deduplicated maintenance & asset health alerts.
 * - Deduplicates strictly by `(code, assetId)` so identical unresolved states emit one alert.
 * - Clearly labels administrative reminders separately from detected operational faults.
 * - Never claims an asset has physically failed solely because maintenance is overdue or because of age.
 */
export function generateMaintenanceAlerts(input: MaintenanceAlertInput): MaintenanceAlertItem[] {
  const asOfMs = input.asOfIso ? Date.parse(input.asOfIso) : Date.now();
  const asOfIso = new Date(asOfMs).toISOString();
  const dueSoonMs = (input.dueSoonWindowDays ?? 14) * DAY_MS;
  const inspectionWindowMs = (input.inspectionMaxIntervalDays ?? 180) * DAY_MS;
  const warrantyWindowMs = (input.warrantyExpiringDays ?? 45) * DAY_MS;

  const assetById = new Map(input.assets.map((a) => [a.id, a]));
  const emitted = new Map<string, MaintenanceAlertItem>();

  const addAlert = (
    code: MaintenanceAlertCode,
    assetId: string | null,
    item: Omit<MaintenanceAlertItem, "id" | "code" | "assetId" | "createdAt" | "provenance" | "resolutionStatus">
  ) => {
    const key = `${code}::${assetId ?? "org"}`;
    if (emitted.has(key)) return;
    emitted.set(key, {
      id: `alert-${code.toLowerCase()}-${assetId ?? "org"}`,
      code,
      assetId,
      createdAt: asOfIso,
      provenance: "DETERMINISTIC_RULE",
      resolutionStatus: "UNRESOLVED",
      ...item,
    });
  };

  // 1. Schedule Overdue / Due Soon (ADMINISTRATIVE_REMINDER)
  for (const sched of input.schedules) {
    if (!sched.active) continue;
    const dueMs = Date.parse(sched.nextDueDate);
    if (Number.isNaN(dueMs)) continue;
    const asset = assetById.get(sched.waterAssetId);

    if (dueMs < asOfMs) {
      const overdueDays = Math.max(1, Math.floor((asOfMs - dueMs) / DAY_MS));
      addAlert("MAINTENANCE_OVERDUE", sched.waterAssetId, {
        alertNature: "ADMINISTRATIVE_REMINDER",
        severity: overdueDays >= 30 ? "CRITICAL" : "WARNING",
        assetName: asset?.name ?? sched.assetName ?? "Water Asset",
        ownershipScope: asset?.ownershipScope ?? sched.ownershipScope ?? null,
        buildingId: sched.buildingId,
        organizationId: sched.organizationId,
        title: `Overdue Maintenance: ${sched.title}`,
        triggeringCondition: `Scheduled task passed due date (${sched.nextDueDate.slice(0, 10)}) by ${overdueDays} day(s). Overdue schedule does not indicate asset failure without an inspection.`,
        recommendedAction: "Schedule preventive service and log inspection or completion work order.",
      });
    } else if (dueMs - asOfMs <= dueSoonMs) {
      const daysRemaining = Math.max(0, Math.ceil((dueMs - asOfMs) / DAY_MS));
      addAlert("MAINTENANCE_DUE_SOON", sched.waterAssetId, {
        alertNature: "ADMINISTRATIVE_REMINDER",
        severity: "INFO",
        assetName: asset?.name ?? sched.assetName ?? "Water Asset",
        ownershipScope: asset?.ownershipScope ?? sched.ownershipScope ?? null,
        buildingId: sched.buildingId,
        organizationId: sched.organizationId,
        title: `Upcoming Maintenance: ${sched.title}`,
        triggeringCondition: `Preventive task due in ${daysRemaining} day(s) (${sched.nextDueDate.slice(0, 10)}).`,
        recommendedAction: "Assign maintenance technician and verify spare parts availability.",
      });
    }
  }

  // 2. Asset Operational & Condition Signals + Missing Metadata
  for (const asset of input.assets) {
    if (asset.status === "DECOMMISSIONED") continue;

    if (asset.status === "OUT_OF_SERVICE" || asset.status === "OFFLINE") {
      addAlert("ASSET_OUT_OF_SERVICE", asset.id, {
        alertNature: "OPERATIONAL_FAULT",
        severity: "CRITICAL",
        assetName: asset.name,
        ownershipScope: asset.ownershipScope,
        buildingId: asset.buildingId,
        organizationId: asset.organizationId,
        title: `Asset Out of Service: ${asset.name}`,
        triggeringCondition: `Operational status is recorded as ${asset.status} (Physical condition: ${asset.conditionState}).`,
        recommendedAction: "Inspect root fault and assign corrective work order prior to restoration.",
      });
    } else if (
      asset.status === "DEGRADED" ||
      asset.conditionState === "CRITICAL" ||
      asset.conditionState === "POOR"
    ) {
      addAlert("ASSET_DEGRADED", asset.id, {
        alertNature: "OPERATIONAL_FAULT",
        severity: asset.conditionState === "CRITICAL" ? "CRITICAL" : "WARNING",
        assetName: asset.name,
        ownershipScope: asset.ownershipScope,
        buildingId: asset.buildingId,
        organizationId: asset.organizationId,
        title: `Degraded Infrastructure Condition: ${asset.name}`,
        triggeringCondition: `Asset recorded condition=${asset.conditionState}, operational status=${asset.status}.`,
        recommendedAction: "Perform detailed physical inspection and schedule corrective repair.",
      });
    }

    if (asset.lastInspectionDate) {
      const lastInspMs = Date.parse(asset.lastInspectionDate);
      if (!Number.isNaN(lastInspMs) && asOfMs - lastInspMs > inspectionWindowMs) {
        const daysSince = Math.floor((asOfMs - lastInspMs) / DAY_MS);
        addAlert("INSPECTION_OVERDUE", asset.id, {
          alertNature: "ADMINISTRATIVE_REMINDER",
          severity: "WARNING",
          assetName: asset.name,
          ownershipScope: asset.ownershipScope,
          buildingId: asset.buildingId,
          organizationId: asset.organizationId,
          title: `Inspection Overdue: ${asset.name}`,
          triggeringCondition: `Last recorded inspection was ${daysSince} days ago (${asset.lastInspectionDate.slice(0, 10)}), exceeding 180-day reminder threshold.`,
          recommendedAction: "Record a fresh physical inspection to verify current condition.",
        });
      }
    } else {
      addAlert("MISSING_ASSET_INFORMATION", asset.id, {
        alertNature: "ADMINISTRATIVE_REMINDER",
        severity: "INFO",
        assetName: asset.name,
        ownershipScope: asset.ownershipScope,
        buildingId: asset.buildingId,
        organizationId: asset.organizationId,
        title: `Missing Baseline Inspection Record: ${asset.name}`,
        triggeringCondition: `No recorded physical inspection exists yet (condition=${asset.conditionState}). Missing inspection does not imply defect or pass.`,
        recommendedAction: "Submit an initial physical inspection record.",
      });
    }

    if (asset.warrantyExpiry) {
      const warMs = Date.parse(asset.warrantyExpiry);
      if (!Number.isNaN(warMs) && warMs >= asOfMs && warMs - asOfMs <= warrantyWindowMs) {
        const daysLeft = Math.ceil((warMs - asOfMs) / DAY_MS);
        addAlert("WARRANTY_EXPIRING", asset.id, {
          alertNature: "ADMINISTRATIVE_REMINDER",
          severity: "INFO",
          assetName: asset.name,
          ownershipScope: asset.ownershipScope,
          buildingId: asset.buildingId,
          organizationId: asset.organizationId,
          title: `Warranty Expiring Soon: ${asset.name}`,
          triggeringCondition: `Manufacturer warranty expires in ${daysLeft} day(s) (${asset.warrantyExpiry.slice(0, 10)}).`,
          recommendedAction: "Complete pre-expiry vendor inspection for warranty claims.",
        });
      }
    }
  }

  // 3. Open Urgent Work Orders
  for (const wo of input.workOrders) {
    if (
      wo.priority === "URGENT" &&
      wo.status !== "COMPLETED" &&
      wo.status !== "CANCELLED"
    ) {
      const asset = assetById.get(wo.waterAssetId);
      addAlert("OPEN_URGENT_WORK_ORDER", wo.waterAssetId, {
        alertNature: "OPERATIONAL_FAULT",
        severity: "CRITICAL",
        assetName: asset?.name ?? wo.assetName ?? "Water Asset",
        ownershipScope: asset?.ownershipScope ?? wo.ownershipScope ?? null,
        buildingId: wo.buildingId,
        organizationId: wo.organizationId,
        title: `Open Urgent Work Order: ${wo.title}`,
        triggeringCondition: `Work order '${wo.title}' is ${wo.status} with URGENT priority.`,
        recommendedAction: "Prioritize technician dispatch and track resolution completion.",
      });
    }
  }

  const severityOrder = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  return Array.from(emitted.values()).sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );
}
