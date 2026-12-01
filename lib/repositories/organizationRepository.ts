import crypto from "node:crypto";
import type { BuildingAssessmentResult, BuildingRecord } from "../domain/buildingTypes";
import { aggregateSocietyWaterPortfolio } from "../domain/societyAggregation";
import {
  OrganizationCreateSchema,
  OrganizationMemberUpsertSchema,
  OrganizationPatchSchema,
  WaterAssetCreateSchema,
  sanitizeOrganizationInput,
  sanitizeWaterAssetInput,
} from "../domain/societyValidation";
import type {
  OrganizationMemberRecord,
  OrganizationRecord,
  OrganizationType,
  SocietyDashboardSummary,
  WaterAssetOwnershipScope,
  WaterAssetRecord,
  WaterAssetStatus,
  WaterAssetType,
} from "../domain/societyTypes";
import {
  authorizeOrgAction,
  type OrganizationMembershipRecord,
  type OrganizationRole,
} from "../security/orgAuth";
import {
  ConflictDomainError,
  DuplicateResourceError,
  EntityNotFoundError,
  ForbiddenTenantAccessError,
  InvalidBuildingPayloadError,
  UUID_REGEX,
  requirePgPool as sharedRequirePgPool,
  wrapDbError as sharedWrapDbError,
} from "./shared";
import { maskEmailForAudit, recordSecurityAuditAsync } from "../security/auditLog";
import type { OrganizationMembershipStatus } from "../security/orgAuth";
import { mapRowToBuildingRecord } from "./buildingRepository";

export { DuplicateResourceError };

function requirePgPool() {
  return sharedRequirePgPool(
    "Persistent storage (PostgreSQL) is currently offline. Organization and society records cannot be accessed or saved."
  );
}

function wrapDbError(err: unknown): never {
  return sharedWrapDbError(err, "PostgreSQL operation failed");
}

interface OrganizationDbRow {
  id: string;
  org_key: string;
  name: string;
  org_type: string;
  ward_number: number | null;
  address: string | null;
  city: string;
  state: string;
  postal_code: string | null;
  expected_building_count: number | null;
  total_units: number | null;
  property_management_info: string | null;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  created_by: string;
  actor_role?: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export function mapRowToOrganizationRecord(row: OrganizationDbRow): OrganizationRecord {
  return {
    id: row.id,
    orgKey: row.org_key,
    name: row.name,
    orgType: row.org_type as OrganizationType,
    wardNumber: row.ward_number !== null ? Number(row.ward_number) : null,
    address: row.address || "",
    city: row.city || "Kolkata",
    state: row.state || "West Bengal",
    postalCode: row.postal_code || "",
    primaryAdminActor: row.created_by,
    expectedBuildingCount:
      row.expected_building_count !== null ? Number(row.expected_building_count) : null,
    totalUnits: row.total_units !== null ? Number(row.total_units) : null,
    propertyManagementInfo: row.property_management_info ?? null,
    description: row.description ?? null,
    latitude: row.latitude !== null ? Number(row.latitude) : null,
    longitude: row.longitude !== null ? Number(row.longitude) : null,
    createdBy: row.created_by,
    actorRole: row.actor_role as OrganizationRole | undefined,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

interface WaterAssetDbRow {
  id: string;
  organization_id: string | null;
  building_id: string | null;
  is_shared_asset: boolean;
  ownership_scope: string;
  name: string;
  asset_type: string;
  capacity_l: number | null;
  current_level_l: number | null;
  status: string;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export function mapRowToWaterAssetRecord(row: WaterAssetDbRow): WaterAssetRecord {
  const scope = (row.ownership_scope ||
    (row.is_shared_asset ? "ORGANIZATION_SHARED" : "BUILDING")) as WaterAssetOwnershipScope;
  return {
    id: row.id,
    organizationId: row.organization_id,
    buildingId: scope === "ORGANIZATION_SHARED" ? null : row.building_id,
    isSharedAsset: scope === "ORGANIZATION_SHARED",
    ownershipScope: scope,
    name: row.name,
    assetType: row.asset_type as WaterAssetType,
    capacityL: row.capacity_l !== null ? Number(row.capacity_l) : null,
    currentLevelL: row.current_level_l !== null ? Number(row.current_level_l) : null,
    status: row.status as WaterAssetStatus,
    notes: row.notes ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

async function fetchActorMembershipsForOrg(
  actorId: string,
  organizationId: string
): Promise<OrganizationMembershipRecord[]> {
  const pool = requirePgPool();
  try {
    const res = await pool.query<{
      organization_id: string;
      actor_id: string;
      user_id: string | null;
      role: string;
      status: string;
    }>(
      `SELECT organization_id, actor_id, user_id, role, status
       FROM organization_memberships
       WHERE actor_id = $1 AND organization_id = $2 AND status = 'ACTIVE'`,
      [actorId, organizationId]
    );
    return res.rows.map((r) => ({
      organizationId: r.organization_id,
      actorId: r.actor_id,
      userId: r.user_id ?? null,
      role: r.role as OrganizationRole,
      status: r.status as OrganizationMembershipStatus,
    }));
  } catch (err) {
    wrapDbError(err);
  }
}

async function findOrganizationRowRaw(idOrKey: string): Promise<OrganizationDbRow | null> {
  const pool = requirePgPool();
  try {
    const isUuid = UUID_REGEX.test(idOrKey);
    const query = isUuid
      ? `SELECT * FROM organizations WHERE id = $1 OR org_key = $2 LIMIT 1`
      : `SELECT * FROM organizations WHERE org_key = $1 LIMIT 1`;
    const params = isUuid ? [idOrKey, idOrKey] : [idOrKey];
    const res = await pool.query<OrganizationDbRow>(query, params);
    return res.rows[0] || null;
  } catch (err) {
    wrapDbError(err);
  }
}

/**
 * Lists all organizations where the authenticated actor holds an explicit membership.
 */
export async function listAccessibleOrganizations(actorId: string): Promise<OrganizationRecord[]> {
  const pool = requirePgPool();
  try {
    const res = await pool.query<OrganizationDbRow>(
      `SELECT o.*, m.role AS actor_role
       FROM organizations o
       INNER JOIN organization_memberships m
         ON m.organization_id = o.id AND m.status = 'ACTIVE'
       WHERE m.actor_id = $1
       ORDER BY o.created_at DESC`,
      [actorId]
    );
    return res.rows.map(mapRowToOrganizationRecord);
  } catch (err) {
    wrapDbError(err);
  }
}

/**
 * Atomically creates an organization and its initial OWNER_ADMIN membership inside one SQL transaction.
 * Rejects duplicate (name, postalCode) registrations cleanly with 409.
 */
export async function createOrganizationWithOwner(
  actorId: string,
  rawInput: unknown
): Promise<OrganizationRecord> {
  const parsed = OrganizationCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(
      details[0]?.message || "Invalid organization registration payload",
      details
    );
  }

  const input = sanitizeOrganizationInput(parsed.data, actorId);
  const pool = requirePgPool();
  const orgKey = `org-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    wrapDbError(err);
  }

  try {
    await client.query("BEGIN");

    const dupCheck = await client.query<{ id: string }>(
      `SELECT id FROM organizations
       WHERE LOWER(name) = LOWER($1) AND COALESCE(postal_code, '') = COALESCE($2, '')
       LIMIT 1`,
      [input.name, input.postalCode]
    );
    if (dupCheck.rows.length > 0) {
      await client.query("ROLLBACK");
      throw new DuplicateResourceError(
        `Organization '${input.name}' (${input.postalCode}) is already registered.`
      );
    }

    const orgInsert = await client.query<OrganizationDbRow>(
      `INSERT INTO organizations (
        org_key, name, org_type, ward_number, address, city, state, postal_code,
        expected_building_count, total_units, property_management_info, description,
        latitude, longitude, created_by
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12,
        $13, $14, $15
      )
      RETURNING *`,
      [
        orgKey,
        input.name,
        input.orgType,
        input.wardNumber ?? null,
        input.address,
        input.city,
        input.state,
        input.postalCode,
        input.expectedBuildingCount ?? null,
        input.totalUnits ?? null,
        input.propertyManagementInfo ?? null,
        input.description ?? null,
        input.latitude ?? null,
        input.longitude ?? null,
        actorId,
      ]
    );

    const createdOrg = orgInsert.rows[0];
    await client.query(
      `INSERT INTO organization_memberships (
         organization_id, actor_id, user_id, role, status, updated_by_actor_id
       )
       VALUES (
         $1,
         $2,
         (SELECT id FROM customer_users WHERE actor_id = $2 LIMIT 1),
         'OWNER_ADMIN',
         'ACTIVE',
         $2
       )`,
      [createdOrg.id, actorId]
    );

    await client.query("COMMIT");
    return mapRowToOrganizationRecord({ ...createdOrg, actor_role: "OWNER_ADMIN" });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback failure when connection dropped
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function getOrganizationByIdAuthorized(
  actorId: string,
  orgIdOrKey: string,
  minimumRole: OrganizationRole = "VIEWER"
): Promise<OrganizationRecord> {
  const row = await findOrganizationRowRaw(orgIdOrKey);
  if (!row) {
    throw new EntityNotFoundError(`Organization '${orgIdOrKey}' was not found.`);
  }

  const memberships = await fetchActorMembershipsForOrg(actorId, row.id);
  const authCheck = authorizeOrgAction({
    actorId,
    organizationId: row.id,
    memberships,
    minimumRole,
  });

  if (!authCheck.allowed || !authCheck.role) {
    throw new ForbiddenTenantAccessError(authCheck.reason);
  }

  return mapRowToOrganizationRecord({ ...row, actor_role: authCheck.role });
}

export async function updateOrganizationAuthorized(
  actorId: string,
  orgIdOrKey: string,
  rawPatch: unknown
): Promise<OrganizationRecord> {
  const parsed = OrganizationPatchSchema.safeParse(rawPatch);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(
      details[0]?.message || "Invalid organization update payload",
      details
    );
  }

  const existing = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "OWNER_ADMIN");
  const patch = parsed.data;
  const pool = requirePgPool();

  try {
    const res = await pool.query<OrganizationDbRow>(
      `UPDATE organizations SET
        name = $2,
        org_type = $3,
        ward_number = $4,
        address = $5,
        city = $6,
        state = $7,
        postal_code = $8,
        expected_building_count = $9,
        total_units = $10,
        property_management_info = $11,
        description = $12,
        latitude = $13,
        longitude = $14,
        updated_at = clock_timestamp()
      WHERE id = $1
      RETURNING *`,
      [
        existing.id,
        patch.name ?? existing.name,
        patch.orgType ?? existing.orgType,
        patch.wardNumber !== undefined ? patch.wardNumber : existing.wardNumber ?? null,
        patch.address ?? existing.address,
        patch.city ?? existing.city,
        patch.state ?? existing.state,
        patch.postalCode ?? existing.postalCode,
        patch.expectedBuildingCount !== undefined
          ? patch.expectedBuildingCount
          : existing.expectedBuildingCount ?? null,
        patch.totalUnits !== undefined ? patch.totalUnits : existing.totalUnits ?? null,
        patch.propertyManagementInfo !== undefined
          ? patch.propertyManagementInfo
          : existing.propertyManagementInfo ?? null,
        patch.description !== undefined ? patch.description : existing.description ?? null,
        patch.latitude !== undefined ? patch.latitude : existing.latitude ?? null,
        patch.longitude !== undefined ? patch.longitude : existing.longitude ?? null,
      ]
    );
    return mapRowToOrganizationRecord({ ...res.rows[0], actor_role: existing.actorRole });
  } catch (err) {
    wrapDbError(err);
  }
}

export async function listOrganizationMembersAuthorized(
  actorId: string,
  orgIdOrKey: string
): Promise<OrganizationMemberRecord[]> {
  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "OWNER_ADMIN");
  const pool = requirePgPool();

  try {
    const res = await pool.query<{
      id: string;
      organization_id: string;
      actor_id: string;
      user_id: string | null;
      role: string;
      status: string;
      created_at: Date | string;
      updated_at: Date | string;
      full_name: string | null;
      email: string | null;
    }>(
      `SELECT m.id, m.organization_id, m.actor_id, m.user_id, m.role, m.status,
              m.created_at, m.updated_at, u.full_name, u.email
       FROM organization_memberships m
       LEFT JOIN customer_users u ON u.id = m.user_id
       WHERE m.organization_id = $1
       ORDER BY m.created_at ASC`,
      [org.id]
    );
    return res.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      actorId: r.actor_id,
      userId: r.user_id ?? null,
      displayName: r.full_name ?? null,
      emailMasked: r.email ? maskEmailForAudit(r.email) : null,
      role: r.role as OrganizationRole,
      status: r.status as OrganizationMembershipStatus,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    }));
  } catch (err) {
    wrapDbError(err);
  }
}

export async function upsertOrganizationMemberAuthorized(
  actorId: string,
  orgIdOrKey: string,
  rawInput: unknown,
  ip = "redacted"
): Promise<OrganizationMemberRecord> {
  const parsed = OrganizationMemberUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(
      details[0]?.message || "Invalid membership payload",
      details
    );
  }

  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "OWNER_ADMIN");
  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM organizations WHERE id = $1::uuid FOR UPDATE`, [org.id]);

    const existing = await client.query<{ id: string; role: string; status: string }>(
      `SELECT id, role, status FROM organization_memberships
       WHERE organization_id = $1::uuid AND actor_id = $2 FOR UPDATE`,
      [org.id, parsed.data.actorId]
    );

    if (
      existing.rows.length > 0 &&
      existing.rows[0].role === "OWNER_ADMIN" &&
      existing.rows[0].status === "ACTIVE" &&
      parsed.data.role !== "OWNER_ADMIN"
    ) {
      const owners = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM organization_memberships
         WHERE organization_id = $1::uuid AND role = 'OWNER_ADMIN' AND status = 'ACTIVE' AND id <> $2::uuid`,
        [org.id, existing.rows[0].id]
      );
      if ((owners.rows[0]?.cnt ?? 0) < 1) {
        await client.query("ROLLBACK");
        await recordSecurityAuditAsync({
          type: "LAST_OWNER_BLOCKED",
          severity: "WARN",
          actor: actorId,
          organizationId: org.id,
          ip,
          details: `Blocked demotion of last OWNER_ADMIN '${parsed.data.actorId}'.`,
        });
        throw new ConflictDomainError(
          "Organization must retain at least one active OWNER_ADMIN.",
          "LAST_OWNER_REQUIRED"
        );
      }
    }

    const res = await client.query<{
      id: string;
      organization_id: string;
      actor_id: string;
      user_id: string | null;
      role: string;
      status: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `INSERT INTO organization_memberships (
         organization_id, actor_id, user_id, role, status, updated_at, updated_by_actor_id
       )
       VALUES (
         $1, $2, (SELECT id FROM customer_users WHERE actor_id = $2 LIMIT 1),
         $3, 'ACTIVE', clock_timestamp(), $4
       )
       ON CONFLICT (organization_id, actor_id)
       DO UPDATE SET
         role = EXCLUDED.role,
         status = 'ACTIVE',
         user_id = COALESCE(organization_memberships.user_id, EXCLUDED.user_id),
         updated_at = clock_timestamp(),
         updated_by_actor_id = EXCLUDED.updated_by_actor_id
       RETURNING id, organization_id, actor_id, user_id, role, status, created_at, updated_at`,
      [org.id, parsed.data.actorId, parsed.data.role, actorId]
    );
    await client.query("COMMIT");

    const r = res.rows[0];
    return {
      id: r.id,
      organizationId: r.organization_id,
      actorId: r.actor_id,
      userId: r.user_id ?? null,
      role: r.role as OrganizationRole,
      status: r.status as OrganizationMembershipStatus,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function updateOrganizationMemberAuthorized(params: {
  actorId: string;
  orgIdOrKey: string;
  memberId: string;
  role?: OrganizationRole;
  status?: OrganizationMembershipStatus;
  ip: string;
}): Promise<OrganizationMemberRecord> {
  if (!UUID_REGEX.test(params.memberId)) {
    throw new InvalidBuildingPayloadError("Invalid membership ID.");
  }
  const validRoles: OrganizationRole[] = [
    "OWNER_ADMIN",
    "FACILITY_MANAGER",
    "MAINTENANCE_OPERATOR",
    "VIEWER",
  ];
  const validStatuses: OrganizationMembershipStatus[] = ["ACTIVE", "SUSPENDED", "REVOKED"];
  if (params.role !== undefined && !validRoles.includes(params.role)) {
    throw new InvalidBuildingPayloadError("Invalid organization role.");
  }
  if (params.status !== undefined && !validStatuses.includes(params.status)) {
    throw new InvalidBuildingPayloadError("Invalid membership status.");
  }

  const org = await getOrganizationByIdAuthorized(params.actorId, params.orgIdOrKey, "OWNER_ADMIN");
  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");
    // Lock parent org row to serialize concurrent owner removals/demotions cleanly
    await client.query(`SELECT id FROM organizations WHERE id = $1::uuid FOR UPDATE`, [org.id]);

    const cur = await client.query<{
      id: string;
      actor_id: string;
      user_id: string | null;
      role: string;
      status: string;
    }>(
      `SELECT id, actor_id, user_id, role, status
       FROM organization_memberships
       WHERE id = $1::uuid AND organization_id = $2::uuid
       FOR UPDATE`,
      [params.memberId, org.id]
    );

    if (cur.rows.length === 0) {
      throw new EntityNotFoundError("Organization membership not found.");
    }

    const existing = cur.rows[0];
    const nextRole = (params.role ?? existing.role) as OrganizationRole;
    const nextStatus = (params.status ?? existing.status) as OrganizationMembershipStatus;

    const losesActiveOwnership =
      existing.role === "OWNER_ADMIN" &&
      existing.status === "ACTIVE" &&
      (nextRole !== "OWNER_ADMIN" || nextStatus !== "ACTIVE");

    if (losesActiveOwnership) {
      const owners = await client.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt
         FROM organization_memberships
         WHERE organization_id = $1::uuid AND role = 'OWNER_ADMIN' AND status = 'ACTIVE' AND id <> $2::uuid`,
        [org.id, existing.id]
      );
      if ((owners.rows[0]?.cnt ?? 0) < 1) {
        await client.query("ROLLBACK");
        await recordSecurityAuditAsync({
          type: "LAST_OWNER_BLOCKED",
          severity: "WARN",
          actor: params.actorId,
          organizationId: org.id,
          ip: params.ip,
          details: `Blocked removal/demotion of last active OWNER_ADMIN membership '${existing.id}'.`,
        });
        throw new ConflictDomainError(
          "Organization must retain at least one active OWNER_ADMIN.",
          "LAST_OWNER_REQUIRED"
        );
      }
    }

    const upd = await client.query<{
      id: string;
      organization_id: string;
      actor_id: string;
      user_id: string | null;
      role: string;
      status: string;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `UPDATE organization_memberships
       SET role = $3, status = $4, updated_at = clock_timestamp(), updated_by_actor_id = $5
       WHERE id = $1::uuid AND organization_id = $2::uuid
       RETURNING id, organization_id, actor_id, user_id, role, status, created_at, updated_at`,
      [existing.id, org.id, nextRole, nextStatus, params.actorId]
    );

    await client.query("COMMIT");

    const r = upd.rows[0];
    const eventType =
      nextStatus === "REVOKED"
        ? "ORGANIZATION_MEMBER_REVOKED"
        : nextStatus === "SUSPENDED"
        ? "ORGANIZATION_MEMBER_SUSPENDED"
        : "ORGANIZATION_MEMBER_ROLE_CHANGED";

    await recordSecurityAuditAsync({
      type: eventType,
      severity: nextStatus === "ACTIVE" ? "INFO" : "WARN",
      actor: params.actorId,
      userId: r.user_id ?? null,
      organizationId: org.id,
      ip: params.ip,
      details: `Membership '${r.actor_id}' updated to role='${r.role}', status='${r.status}'.`,
    });

    return {
      id: r.id,
      organizationId: r.organization_id,
      actorId: r.actor_id,
      userId: r.user_id ?? null,
      role: r.role as OrganizationRole,
      status: r.status as OrganizationMembershipStatus,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function listOrganizationBuildingsPaginated(
  actorId: string,
  orgIdOrKey: string,
  options?: {
    page?: number;
    limit?: number;
    q?: string | null;
    category?: string | null;
    sort?: "harvest_desc" | "storage_desc" | "name_asc";
  }
): Promise<{
  organization: OrganizationRecord;
  buildings: Array<{
    building: BuildingRecord;
    latestAssessment: BuildingAssessmentResult | null;
  }>;
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}> {
  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "VIEWER");
  const pool = requirePgPool();

  const page = Math.max(1, options?.page ?? 1);
  const limit = Math.max(1, Math.min(50, options?.limit ?? 20));
  const offset = (page - 1) * limit;
  const search = options?.q ? `%${options.q.trim()}%` : null;
  const category = options?.category ? options.category.trim() : null;

  const orderClause =
    options?.sort === "harvest_desc"
      ? "COALESCE(la.estimated_capture_l, -1) DESC, b.name ASC"
      : options?.sort === "storage_desc"
        ? "b.existing_storage_capacity_l DESC, b.name ASC"
        : "b.name ASC";

  try {
    const countRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM buildings b
       WHERE b.organization_id = $1
         AND ($2::text IS NULL OR b.name ILIKE $2 OR b.location_address ILIKE $2)
         AND ($3::text IS NULL OR b.category = $3)`,
      [org.id, search, category]
    );
    const total = Number(countRes.rows[0]?.cnt ?? 0);

    const rowsRes = await pool.query(
      `SELECT b.*,
              la.id AS latest_assessment_id,
              la.result_snapshot AS latest_result_snapshot
       FROM buildings b
       LEFT JOIN LATERAL (
         SELECT id, estimated_capture_l, result_snapshot
         FROM building_assessments
         WHERE building_id = b.id
         ORDER BY created_at DESC
         LIMIT 1
       ) la ON true
       WHERE b.organization_id = $1
         AND ($2::text IS NULL OR b.name ILIKE $2 OR b.location_address ILIKE $2)
         AND ($3::text IS NULL OR b.category = $3)
       ORDER BY ${orderClause}
       LIMIT $4 OFFSET $5`,
      [org.id, search, category, limit, offset]
    );

    const buildings = rowsRes.rows.map((row) => {
      const building = mapRowToBuildingRecord(row);
      let latestAssessment: BuildingAssessmentResult | null = null;
      if (row.latest_result_snapshot) {
        const parsedSnap =
          typeof row.latest_result_snapshot === "string"
            ? (JSON.parse(row.latest_result_snapshot) as BuildingAssessmentResult)
            : (row.latest_result_snapshot as BuildingAssessmentResult);
        latestAssessment = {
          ...parsedSnap,
          assessmentId: row.latest_assessment_id,
        };
      }
      return { building, latestAssessment };
    });

    return {
      organization: org,
      buildings,
      total,
      page,
      limit,
      hasMore: offset + buildings.length < total,
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function listOrganizationWaterAssetsAuthorized(
  actorId: string,
  orgIdOrKey: string
): Promise<{ organization: OrganizationRecord; assets: WaterAssetRecord[] }> {
  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "VIEWER");
  const pool = requirePgPool();

  try {
    const res = await pool.query<WaterAssetDbRow>(
      `SELECT * FROM water_assets
       WHERE organization_id = $1
       ORDER BY is_shared_asset DESC, created_at DESC`,
      [org.id]
    );
    return {
      organization: org,
      assets: res.rows.map(mapRowToWaterAssetRecord),
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function createWaterAssetAuthorized(
  actorId: string,
  orgIdOrKey: string,
  rawInput: unknown
): Promise<{ organization: OrganizationRecord; asset: WaterAssetRecord }> {
  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "FACILITY_MANAGER");
  const normalizedRaw =
    rawInput && typeof rawInput === "object"
      ? { ...(rawInput as Record<string, unknown>), organizationId: org.id }
      : rawInput;

  const parsed = WaterAssetCreateSchema.safeParse(normalizedRaw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(
      details[0]?.message || "Invalid water asset payload",
      details
    );
  }

  const input = sanitizeWaterAssetInput(parsed.data, org.id);
  const pool = requirePgPool();

  if (input.ownershipScope === "BUILDING" && input.buildingId) {
    try {
      const bRes = await pool.query<{ organization_id: string | null }>(
        `SELECT organization_id FROM buildings WHERE id = $1 LIMIT 1`,
        [input.buildingId]
      );
      if (bRes.rows.length === 0) {
        throw new EntityNotFoundError(`Building '${input.buildingId}' was not found.`);
      }
      if (bRes.rows[0].organization_id !== org.id) {
        throw new ForbiddenTenantAccessError(
          "Cannot attach a water asset to a building outside this organization."
        );
      }
    } catch (err) {
      wrapDbError(err);
    }
  }

  const isShared = input.ownershipScope === "ORGANIZATION_SHARED";

  try {
    const res = await pool.query<WaterAssetDbRow>(
      `INSERT INTO water_assets (
        organization_id, building_id, is_shared_asset, ownership_scope,
        name, asset_type, capacity_l, current_level_l, status, notes
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8, $9, $10
      )
      RETURNING *`,
      [
        org.id,
        isShared ? null : input.buildingId,
        isShared,
        input.ownershipScope,
        input.name,
        input.assetType,
        input.capacityL ?? null,
        input.currentLevelL ?? null,
        input.status ?? "OPERATIONAL",
        input.notes ?? null,
      ]
    );
    return {
      organization: org,
      asset: mapRowToWaterAssetRecord(res.rows[0]),
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getOrganizationDashboardAuthorized(
  actorId: string,
  orgIdOrKey: string
): Promise<SocietyDashboardSummary> {
  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "VIEWER");
  const pool = requirePgPool();

  try {
    // 1. Fetch org buildings once
    const bRes = await pool.query(
      `SELECT * FROM buildings WHERE organization_id = $1 ORDER BY name ASC`,
      [org.id]
    );
    const buildings: BuildingRecord[] = bRes.rows.map(mapRowToBuildingRecord);

    // 2. Fetch strictly the SINGLE latest assessment per building using DISTINCT ON
    const aRes = await pool.query<{
      building_id: string;
      id: string;
      result_snapshot: unknown;
    }>(
      `SELECT DISTINCT ON (building_id) building_id, id, result_snapshot
       FROM building_assessments
       WHERE organization_id = $1
          OR building_id = ANY($2::uuid[])
       ORDER BY building_id, created_at DESC`,
      [org.id, buildings.map((b) => b.id)]
    );

    const latestAssessmentsByBuildingId: Record<string, BuildingAssessmentResult> = {};
    for (const row of aRes.rows) {
      const snap =
        typeof row.result_snapshot === "string"
          ? (JSON.parse(row.result_snapshot) as BuildingAssessmentResult)
          : (row.result_snapshot as BuildingAssessmentResult);
      latestAssessmentsByBuildingId[row.building_id] = {
        ...snap,
        assessmentId: row.id,
      };
    }

    // 3. Fetch unique water assets belonging to this org
    const wRes = await pool.query<WaterAssetDbRow>(
      `SELECT * FROM water_assets WHERE organization_id = $1 ORDER BY created_at DESC`,
      [org.id]
    );
    const waterAssets: WaterAssetRecord[] = wRes.rows.map(mapRowToWaterAssetRecord);

    return aggregateSocietyWaterPortfolio({
      organization: org,
      buildings,
      latestAssessmentsByBuildingId,
      waterAssets,
    });
  } catch (err) {
    wrapDbError(err);
  }
}
