#!/usr/bin/env node
/**
 * Migration des identifiants SACD
 * =================================
 *
 * Met à jour le champ `sacdId` des organisations à partir d'un fichier CSV
 * de correspondance, en SQL direct via `pg` (comme scripts/migrate-deploy.cjs).
 * Ne dépend ni de Prisma ni de tsx : il peut tourner dans le conteneur
 * standalone de production, où seul `pg` est bundlé.
 *
 * USAGE :
 *   Sur Scalingo (DATABASE_URL déjà défini dans l'environnement du conteneur) :
 *     scalingo --app <app> run --file <mapping.csv> node ./dist/scripts/migrate-sacd-ids.cjs /tmp/uploads/<mapping.csv>
 *     -> Le fichier est déposé dans /tmp/uploads/ du conteneur éphémère.
 *
 *   En local :
 *     DATABASE_URL=<url> node scripts/migrate-sacd-ids.cjs <mapping.csv>
 *
 *   Sans DATABASE_URL : dry-run (simulation, aucune écriture ; les erreurs
 *   sont signalées uniquement par le code de sortie).
 *
 * FORMAT DU FICHIER CSV :
 *   oldId,newId
 *   123456,AFE2-6F18-F6E3-92FF-9200-7B31-9985-9011
 *
 *   oldId : ancien identifiant SACD (6 chiffres)
 *   newId : nouvel identifiant SACD (32 caractères hexadécimaux,
 *           éventuellement séparés par des tirets en groupes de 4,
 *           format fourni par la SACD — les tirets sont conservés)
 *
 * VALIDATION :
 *   - oldId : exactement 6 chiffres, sans doublon dans le fichier
 *   - newId : exactement 32 caractères hexadécimaux (contigus ou en
 *     groupes de 4 séparés par des tirets), sans doublon dans le fichier
 *
 * COMPORTEMENT :
 *   - Capture les 5 premiers enregistrements avant migration, puis les
 *     relit par id après migration et affiche un comparatif avant -> actuel
 *   - Code de sortie 1 si au moins une ligne en erreur (oldId introuvable,
 *     doublon de newId, erreur base de données), 0 sinon
 */
'use strict';

const fs = require('node:fs');
const { Client } = require('pg');

function validateOldId(id) {
  return /^\d{6}$/.test(id);
}

function validateNewId(id) {
  return /^[0-9a-fA-F]{32}$/.test(id) || /^([0-9a-fA-F]{4}-){7}[0-9a-fA-F]{4}$/.test(id);
}

function parseCorrespondenceFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  // Strip UTF-8 BOM (fichiers édités dans Excel) avant parsing
  const content = fs
    .readFileSync(filePath, 'utf-8')
    .replace(/^\uFEFF/, '')
    .trim();
  const lines = content.split('\n');

  if (lines.length < 2) {
    throw new Error('CSV must have header and at least one data row');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());

  if (headers.length !== 2 || headers[0] !== 'oldid' || headers[1] !== 'newid') {
    throw new Error('CSV must have two columns: oldId,newId');
  }

  const entries = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const [oldId, newId] = line.split(',').map((x) => x.trim());
    if (!oldId || !newId) {
      throw new Error(`Invalid CSV row ${i}: ${line}`);
    }
    entries.push({ oldId, newId });
  }

  // Validate all entries
  const seenOldIds = new Set();
  for (const entry of entries) {
    if (!validateOldId(entry.oldId)) {
      throw new Error(`Invalid old ID: ${entry.oldId}`);
    }
    if (!validateNewId(entry.newId)) {
      throw new Error(`Invalid new ID: ${entry.newId}`);
    }
    if (seenOldIds.has(entry.oldId)) {
      throw new Error(`Duplicate old ID in CSV: ${entry.oldId}`);
    }
    seenOldIds.add(entry.oldId);
  }

  return entries;
}

async function exportCurrentSacdIds(client) {
  const { rows } = await client.query(`SELECT name, "sacdId" FROM "Organization" WHERE "sacdId" IS NOT NULL ORDER BY "sacdId" ASC`);

  console.log('oldId,name');
  for (const row of rows) {
    console.log(`${row.sacdId},${row.name.replace(/"/g, '""')}`);
  }
}

async function fetchSampleRecords(client) {
  const { rows } = await client.query(`SELECT id, name, "sacdId" FROM "Organization" WHERE "sacdId" IS NOT NULL ORDER BY "sacdId" ASC LIMIT 5`);
  return rows;
}

async function printSampleDiff(client, before) {
  if (before.length === 0) return;

  const ids = before.map((r) => r.id);
  const { rows: current } = await client.query(`SELECT id, name, "sacdId" FROM "Organization" WHERE id = ANY($1::uuid[])`, [ids]);
  const currentById = new Map(current.map((r) => [r.id, r]));

  const lines = ['name | old sacdId | current sacdId', '-----|------------|---------------'];
  for (const prev of before) {
    const curr = currentById.get(prev.id);
    if (!curr) {
      lines.push(`${prev.name} | ${prev.sacdId} | (record not found)`);
      continue;
    }
    const suffix = curr.sacdId === prev.sacdId ? ' (unchanged)' : '';
    lines.push(`${prev.name} | ${prev.sacdId} | ${curr.sacdId}${suffix}`);
  }
  console.log(`\n${lines.join('\n')}`);
}

async function main() {
  const args = process.argv.slice(2);

  // Pas de fichier CSV en argument -> export uniquement, jamais de migration
  if (args.length === 0) {
    if (!process.env.DATABASE_URL) {
      console.error('Error: DATABASE_URL is required to export');
      process.exit(1);
    }
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await exportCurrentSacdIds(client);
    } finally {
      await client.end();
    }
    return;
  }

  const mappings = parseCorrespondenceFile(args[0]);

  // Sans DATABASE_URL : dry-run, simulation sans toucher à la base
  if (!process.env.DATABASE_URL) {
    const seenNewIds = new Set();
    let hasError = false;
    for (const mapping of mappings) {
      if (seenNewIds.has(mapping.newId)) {
        hasError = true;
      }
      seenNewIds.add(mapping.newId);
    }
    process.exit(hasError ? 1 : 0);
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  try {
    const sampleBefore = await fetchSampleRecords(client);

    const usedNewIds = new Set();
    let hasError = false;

    for (const mapping of mappings) {
      if (usedNewIds.has(mapping.newId)) {
        hasError = true;
        continue;
      }
      usedNewIds.add(mapping.newId);

      const { rowCount } = await client.query(`UPDATE "Organization" SET "sacdId" = $1, "updatedAt" = now() WHERE "sacdId" = $2`, [
        mapping.newId,
        mapping.oldId,
      ]);
      if (rowCount === 0) {
        hasError = true;
      }
    }

    await printSampleDiff(client, sampleBefore);

    process.exit(hasError ? 1 : 0);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exit(1);
});
