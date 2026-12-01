import { OperationalMode } from "../db";
import { CatchmentSite, InterventionOption } from "../domain/types";
import {
  getAllSites,
  getSitesByWard,
  getSitesByViewport,
  getSiteById,
  CatchmentSitesRepoResult,
  CatchmentSiteRepoSingleResult,
} from "../repositories/catchmentSiteRepository";
import {
  getAllInterventions,
  getInterventionsBySiteId,
  InterventionsRepoResult,
  FALLBACK_INTERVENTIONS,
} from "../repositories/interventionRepository";
import {
  findByHash,
  saveScenario,
  listRecentScenarios,
  SaveScenarioInput,
  PersistedScenarioRecord,
} from "../repositories/scenarioRepository";

export interface CatchmentSitesResult {
  sites: CatchmentSite[];
  operationalMode: OperationalMode;
  fromDb: boolean;
}

export interface CatchmentSiteSingleResult {
  site: CatchmentSite | null;
  operationalMode: OperationalMode;
  fromDb: boolean;
}

export interface InterventionsResult {
  interventions: InterventionOption[];
  operationalMode: OperationalMode;
  fromDb: boolean;
}

export async function fetchCatchmentSites(
  wardNumber?: number | null,
  viewport?: { minLat: number; minLng: number; maxLat: number; maxLng: number } | null
): Promise<CatchmentSitesResult> {
  let result: CatchmentSitesRepoResult;

  if (viewport) {
    result = await getSitesByViewport(viewport.minLat, viewport.minLng, viewport.maxLat, viewport.maxLng);
  } else if (wardNumber !== undefined && wardNumber !== null) {
    result = await getSitesByWard(wardNumber);
  } else {
    result = await getAllSites();
  }

  return {
    sites: result.sites,
    operationalMode: result.operationalMode,
    fromDb: result.fromDb,
  };
}

export async function fetchSiteById(siteId: string): Promise<CatchmentSiteSingleResult> {
  const result: CatchmentSiteRepoSingleResult = await getSiteById(siteId);
  return {
    site: result.site,
    operationalMode: result.operationalMode,
    fromDb: result.fromDb,
  };
}

export async function fetchInterventions(statusFilter?: string | null): Promise<InterventionsResult> {
  const result: InterventionsRepoResult = await getAllInterventions(statusFilter);
  return {
    interventions: result.interventions,
    operationalMode: result.operationalMode,
    fromDb: result.fromDb,
  };
}

export async function fetchInterventionsBySiteId(siteId: string): Promise<InterventionsResult> {
  const result: InterventionsRepoResult = await getInterventionsBySiteId(siteId);
  return {
    interventions: result.interventions,
    operationalMode: result.operationalMode,
    fromDb: result.fromDb,
  };
}

export async function getPersistedScenarioRecord(
  scenarioHash: string
): Promise<Record<string, unknown> | null> {
  const record = await findByHash(scenarioHash);
  return record ? record.results : null;
}

export async function persistScenarioRecord(data: SaveScenarioInput): Promise<boolean> {
  return saveScenario(data);
}

export async function listRecentScenarioRecords(limit = 10): Promise<PersistedScenarioRecord[]> {
  return listRecentScenarios(limit);
}

export { FALLBACK_INTERVENTIONS };
