/**
 * Apply SQL migrations to the database in DATABASE_URL.
 *   DATABASE_URL=postgresql://... npm run db:migrate
 * (Reads apps/worker/.dev.vars as a fallback for local development.)
 */
import { createNeonDb } from "../src/db/neon";
import { runMigrations } from "../src/db/migrate";
import { loadMigrations } from "./load-migrations";
import { loadDevVars } from "./dev-vars";

const url = process.env.DATABASE_URL ?? loadDevVars().DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (env or apps/worker/.dev.vars).");
  process.exit(1);
}
const db = createNeonDb(url);
try {
  const applied = await runMigrations(db, loadMigrations());
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
} finally {
  await db.close();
}
