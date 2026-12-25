import { db } from "@/db";
import { migrateDatabase } from "@/db/migrations";

import { MIGRATIONS } from "../migrations";

const { applied, baselined, warnings } = await migrateDatabase(db.$client, MIGRATIONS);
if (baselined)
  console.log("[migrate] recorded 0000_baseline for a database created before migrations");
console.log(
  applied.length > 0
    ? `[migrate] applied ${applied.join(", ")}`
    : "[migrate] the database is up to date",
);
for (const warning of warnings) console.warn(`[migrate] ⚠ ${warning}`);
process.exit(0);
