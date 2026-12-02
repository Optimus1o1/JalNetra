import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

export type OperationalMode = "DATABASE_MODE" | "FALLBACK_MODE";

export interface DatabaseHealthStatus {
  status: "HEALTHY" | "DEGRADED" | "OFFLINE";
  connected: boolean;
  operationalMode: OperationalMode;
  latencyMs: number;
  postgisVersion?: string;
  database?: string;
  error?: string;
  checkedAt: string;
}

declare global {
  var prismaGlobal: PrismaClient | undefined;
  var pgPoolGlobal: pg.Pool | undefined;
  var dbHealthCache: { status: DatabaseHealthStatus; expiresAt: number } | undefined;
}

function resolveStrictSslCa(connectionString: string): string | undefined {
  const inlinePem = process.env.JALNETRA_DB_SSL_CA_PEM?.trim();
  if (inlinePem) {
    return inlinePem.replace(/\\n/g, "\n");
  }

  const candidatePaths = [
    process.env.JALNETRA_DB_SSL_CA_PATH?.trim(),
    process.env.PGSSLROOTCERT?.trim(),
    process.env.NODE_EXTRA_CA_CERTS?.trim(),
  ].filter((p): p is string => Boolean(p));

  const isSupabaseHost =
    connectionString.includes(".supabase.co") ||
    connectionString.includes(".pooler.supabase.com");
  const bundledSupabaseCaPath = path.join(process.cwd(), "certs", "supabase-prod-ca-2021.crt");

  for (const rawPath of candidatePaths) {
    const resolved = path.isAbsolute(rawPath)
      ? rawPath
      : path.resolve(/*turbopackIgnore: true*/ process.cwd(), rawPath);
    if (fs.existsSync(/*turbopackIgnore: true*/ resolved)) {
      return fs.readFileSync(/*turbopackIgnore: true*/ resolved, "utf8");
    }
  }
  if (isSupabaseHost && fs.existsSync(bundledSupabaseCaPath)) {
    return fs.readFileSync(bundledSupabaseCaPath, "utf8");
  }
  return undefined;
}

function stripSslQueryParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of [
      "sslmode",
      "sslrootcert",
      "sslcert",
      "sslkey",
      "sslpassword",
      "uselibpqcompat",
    ]) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function createPool(): pg.Pool | null {
  const rawConnectionString = process.env.DATABASE_URL;
  if (!rawConnectionString) return null;

  try {
    const isLocalLoopback =
      rawConnectionString.includes("localhost") ||
      rawConnectionString.includes("127.0.0.1");
    const hasDisableMode = rawConnectionString.includes("sslmode=disable");
    const isLocal = isLocalLoopback || (hasDisableMode && isLocalLoopback);
    const strictSsl =
      process.env.JALNETRA_DB_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === "true";

    const sslConfig: pg.PoolConfig["ssl"] = isLocal
      ? false
      : strictSsl
        ? (() => {
            const ca = resolveStrictSslCa(rawConnectionString);
            return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
          })()
        : { rejectUnauthorized: false };

    // Strip ssl* URL query params so pg-connection-string inside pg.Client
    // does not overwrite our explicit `ssl` CA & rejectUnauthorized settings.
    const connectionString = isLocal ? rawConnectionString : stripSslQueryParams(rawConnectionString);

    const pool = new pg.Pool({
      connectionString,
      ssl: sslConfig,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });

    pool.on("error", (err) => {
      console.warn("[JalNetra DB Pool] Unexpected error on idle client:", err.message);
    });

    return pool;
  } catch (err) {
    console.warn("[JalNetra DB Pool] Failed to create connection pool:", err);
    return null;
  }
}

export function getPrismaClient(): PrismaClient | null {
  if (!process.env.DATABASE_URL) {
    return null;
  }

  if (global.prismaGlobal) {
    return global.prismaGlobal;
  }

  try {
    if (!global.pgPoolGlobal) {
      global.pgPoolGlobal = createPool() || undefined;
    }
    if (!global.pgPoolGlobal) {
      return null;
    }

    const adapter = new PrismaPg(global.pgPoolGlobal);
    const client = new PrismaClient({
      adapter,
      log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });

    // In both production and development, cache client on global/module scope
    global.prismaGlobal = client;
    return client;
  } catch (err) {
    console.warn(
      "[JalNetra DB] Database client initialization failed. Operating in FALLBACK_MODE with calibrated in-memory digital twin models.",
      err
    );
    return null;
  }
}

export function getPgPool(): pg.Pool | null {
  if (!process.env.DATABASE_URL) return null;
  if (!global.pgPoolGlobal) {
    global.pgPoolGlobal = createPool() || undefined;
  }
  return global.pgPoolGlobal || null;
}

export const isDatabaseConnected = (): boolean => {
  return Boolean(process.env.DATABASE_URL && getPrismaClient() !== null);
};

export async function checkDatabaseHealth(forceCheck = false): Promise<DatabaseHealthStatus> {
  const now = Date.now();
  if (!forceCheck && global.dbHealthCache && global.dbHealthCache.expiresAt > now) {
    return global.dbHealthCache.status;
  }

  if (!process.env.DATABASE_URL) {
    const offlineStatus: DatabaseHealthStatus = {
      status: "OFFLINE",
      connected: false,
      operationalMode: "FALLBACK_MODE",
      latencyMs: 0,
      error: "DATABASE_URL not configured",
      checkedAt: new Date().toISOString(),
    };
    global.dbHealthCache = { status: offlineStatus, expiresAt: now + 30000 };
    return offlineStatus;
  }

  const prisma = getPrismaClient();
  if (!prisma) {
    const degradedStatus: DatabaseHealthStatus = {
      status: "DEGRADED",
      connected: false,
      operationalMode: "FALLBACK_MODE",
      latencyMs: 0,
      error: "Prisma client could not connect to PostgreSQL",
      checkedAt: new Date().toISOString(),
    };
    global.dbHealthCache = { status: degradedStatus, expiresAt: now + 5000 };
    return degradedStatus;
  }

  try {
    const t0 = performance.now();
    const rows = await prisma.$queryRaw<Array<{ live: number; postgis?: string; db?: string }>>`
      SELECT 1 as live, postgis_version() as postgis, current_database() as db;
    `;
    const latencyMs = Number((performance.now() - t0).toFixed(2));

    const healthyStatus: DatabaseHealthStatus = {
      status: "HEALTHY",
      connected: true,
      operationalMode: "DATABASE_MODE",
      latencyMs,
      postgisVersion: rows[0]?.postgis || "UNKNOWN",
      database: rows[0]?.db || "postgres",
      checkedAt: new Date().toISOString(),
    };
    global.dbHealthCache = { status: healthyStatus, expiresAt: now + 10000 };
    return healthyStatus;
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const failedStatus: DatabaseHealthStatus = {
      status: "DEGRADED",
      connected: false,
      operationalMode: "FALLBACK_MODE",
      latencyMs: 0,
      error: errMsg,
      checkedAt: new Date().toISOString(),
    };
    global.dbHealthCache = { status: failedStatus, expiresAt: now + 5000 };
    return failedStatus;
  }
}

export async function getOperationalMode(): Promise<OperationalMode> {
  const health = await checkDatabaseHealth();
  return health.operationalMode;
}
