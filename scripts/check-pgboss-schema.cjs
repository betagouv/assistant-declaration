#!/usr/bin/env node
/**
 * Checks the pg-boss schema version at boot and repairs it if needed.
 *
 * pg-boss v12 (schema 46) only supports migrating from schema >= 25. The project
 * previously used pg-boss v10 (schema 24), and the v10 -> v11 rewrite is NOT
 * automatable (official pg-boss answer on issue #706). The only supported path
 * from v24 is "uninstall and reinstall": drop the schema and let pg-boss recreate
 * it fresh on next start().
 *
 * This is safe here because:
 *  - the only pg-boss job is a nightly maintenance cron (cleaning old attachments),
 *    re-scheduled at every boot via /api/init
 *  - nothing in the Prisma schema references the pgboss schema
 *
 * Exit codes: 0 = OK (schema fresh or up to date), 1 = fatal error.
 */
'use strict';

const { Client } = require('pg');

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[pgboss-check] DATABASE_URL is not set, skipping');
    process.exit(0);
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const res = await client.query(
      `SELECT version FROM pgboss.version`
    );

    let version = res.rows[0]?.version;
    // pg-boss stores the version as a string like '24' or as a number
    version = parseInt(String(version), 10);

    console.log(`[pgboss-check] Current pg-boss schema version: ${version}`);

    if (version >= 25) {
      console.log('[pgboss-check] Schema version is compatible (>= 25), nothing to do');
      process.exit(0);
    }

    console.log(
      `[pgboss-check] Schema v${version} is not migratable automatically (v10->v11 rewrite). ` +
        'Dropping the pgboss schema: pg-boss will recreate it fresh on next start(). ' +
        'No jobs are preserved (only a nightly maintenance cron exists).'
    );
    await client.query('DROP SCHEMA pgboss CASCADE');
    console.log('[pgboss-check] pgboss schema dropped, will be recreated by pg-boss at startup');
    process.exit(0);
  } catch (err) {
    // No pgboss schema yet (fresh install) -> pg-boss will create it.
    if (err.code === '42P01') {
      console.log('[pgboss-check] No pgboss schema found (fresh install), nothing to do');
      process.exit(0);
    }
    console.error('[pgboss-check] Fatal:', err.message);
    process.exit(1);
  }
}

main();
