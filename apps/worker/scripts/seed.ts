/**
 * Seed the database:
 *   - the owner user (from OWNER_EMAIL)
 *   - default settings (already inserted by the migration; re-asserted here)
 *   - with --samples: a few sample video rows for local UI development only.
 *     Sample rows are flagged is_sample and can never be scheduled.
 */
import { createNeonDb } from "../src/db/neon";
import { loadDevVars } from "./dev-vars";

const vars = { ...loadDevVars(), ...process.env };
if (!vars.DATABASE_URL || !vars.OWNER_EMAIL) {
  console.error("DATABASE_URL and OWNER_EMAIL must be set (env or apps/worker/.dev.vars).");
  process.exit(1);
}
const withSamples = process.argv.includes("--samples");
const db = createNeonDb(vars.DATABASE_URL);
try {
  const [user] = await db.query<{ id: string }>(
    `INSERT INTO users (email) VALUES (lower($1)) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
    [vars.OWNER_EMAIL],
  );
  console.log(`Owner user: ${user!.id}`);
  if (withSamples) {
    for (let i = 1; i <= 5; i++) {
      const n = String(i).padStart(3, "0");
      await db.query(
        `INSERT INTO videos (user_id, filename, title, r2_object_key, file_size, content_type, upload_status, is_sample, width, height, duration_ms)
         VALUES ($1, $2, $3, $4, 1048576, 'video/mp4', 'UPLOADED', true, 1080, 1920, 15000)
         ON CONFLICT (r2_object_key) DO NOTHING`,
        [user!.id, `sample-${n}.mp4`, `Sample Reel ${n}`, `samples/sample-${n}.mp4`],
      );
    }
    console.log("Inserted 5 sample videos (development only).");
  }
} finally {
  await db.close();
}
