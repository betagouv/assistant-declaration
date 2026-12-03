#!/usr/bin/env node
/**
 * Minimal re-implementation of `prisma migrate deploy` for the Scalingo standalone build.
 *
 * Why not the real CLI: the Next.js standalone output does not include the Prisma CLI
 * (nor psql), and shipping it would add ~100MB of native engines. This runner only needs
 * the `pg` package, which is already bundled in the standalone.
 *
 * Behaviour matches `prisma migrate deploy`:
 *  - reads migration folders (sorted by name) under src/prisma/migrations
 *  - skips migrations already recorded in _prisma_migrations (by name)
 *  - applies each pending migration inside a transaction (checksum = sha256 of the file)
 *  - records the migration in _prisma_migrations
 * Idempotent: safe to run at every boot.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client } = require('pg');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'src', 'prisma', 'migrations');
const TABLE = '_prisma_migrations';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[migrate-deploy] DATABASE_URL is not set, skipping migrations');
    process.exit(0);
  }

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`[migrate-deploy] migrations dir not found: ${MIGRATIONS_DIR}`);
    process.exit(0);
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    // Ensure the migrations table exists (same schema as Prisma).
    await client.query(`
      CREATE TABLE IF NOT EXISTS "${TABLE}" (
        id VARCHAR(36) NOT NULL,
        checksum VARCHAR(64) NOT NULL,
        finished_at TIMESTAMPTZ,
        migration_name VARCHAR(255) NOT NULL,
        logs TEXT,
        rolled_back_at TIMESTAMPTZ,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        applied_steps_count INTEGER NOT NULL DEFAULT 0,
        CONSTRAINT "_prisma_migrations_pkey" PRIMARY KEY (id)
      )
    `);

    const applied = await client.query(`SELECT migration_name FROM "${TABLE}"`);
    const appliedSet = new Set(applied.rows.map((r) => r.migration_name));

    const dirs = fs
      .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{14}/.test(d.name))
      .map((d) => d.name)
      .sort();

    const pending = dirs.filter((name) => !appliedSet.has(name));

    if (pending.length === 0) {
      console.log('[migrate-deploy] No pending migrations, schema is up to date');
      return;
    }

    console.log(`[migrate-deploy] Applying ${pending.length} pending migration(s): ${pending.join(', ')}`);

    for (const name of pending) {
      const file = path.join(MIGRATIONS_DIR, name, 'migration.sql');
      const sql = fs.readFileSync(file, 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const id = crypto.randomUUID();

      console.log(`[migrate-deploy] Applying ${name}...`);
      const startedAt = new Date();

      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        // Record the failed migration (Prisma marks it as failed with logs)
        const logs = String(err.message || err).slice(0, 10000);
        await client
          .query(
            `INSERT INTO "${TABLE}" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
             VALUES ($1, $2, NULL, $3, $4, NULL, $5, 0)`,
            [id, checksum, name, logs, startedAt]
          )
          .catch(() => {});
        console.error(`[migrate-deploy] FAILED on ${name}: ${err.message}`);
        throw err;
      }

      await client.query(
        `INSERT INTO "${TABLE}" (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
         VALUES ($1, $2, $3, $4, $5, 1)`,
        [id, checksum, new Date(), name, startedAt]
      );
      console.log(`[migrate-deploy] Applied ${name} (checksum ${checksum.slice(0, 12)}...)`);
    }

    console.log('[migrate-deploy] All pending migrations applied');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[migrate-deploy] Fatal:', err.message);
  process.exit(1);
});
