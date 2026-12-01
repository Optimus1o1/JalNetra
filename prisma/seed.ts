import { getPrismaClient, isDatabaseConnected } from "../lib/db";
import { seedMunicipalBaseline } from "../lib/repositories/municipalSeed";

export async function main() {
  console.log("[JalNetra Seed] Initializing database seeding sequence...");

  if (!isDatabaseConnected()) {
    console.error(
      "[JalNetra Seed] ERROR (PERSISTENCE_UNAVAILABLE): DATABASE_URL is not configured or PostgreSQL is unreachable."
    );
    process.exitCode = 1;
    return;
  }

  const prisma = getPrismaClient();
  if (!prisma) {
    console.error("[JalNetra Seed] ERROR (PERSISTENCE_UNAVAILABLE): Prisma client could not be instantiated.");
    process.exitCode = 1;
    return;
  }

  const counts = await seedMunicipalBaseline(prisma);
  console.log(
    `[JalNetra Seed] Completed cleanly: wards=${counts.wards}, sites=${counts.sites}, interventions=${counts.interventions}, sensors=${counts.sensors}, alerts=${counts.alerts}, models=${counts.models}.`
  );
}

main().catch((e) => {
  console.error("[JalNetra Seed] Unhandled exception during seeding:", e);
  process.exitCode = 1;
});
