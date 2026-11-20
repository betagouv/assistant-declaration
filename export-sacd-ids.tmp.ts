/**
 * Export temporaire : lit les sacd_id de la base Scalingo (lecture seule).
 * Usage : DATABASE_URL="..." npx tsx /etc/ajean/workspace/export-sacd-ids.ts
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import fs from 'fs';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function main() {
  const records = await prisma.organization.findMany({
    where: { sacdId: { not: null } },
    select: { name: true, sacdId: true },
    orderBy: { sacdId: 'asc' },
  });

  const lines = [
    'oldId,name',
    ...records.map((r) => `${r.sacdId ?? ''},"${(r.name ?? '').replace(/"/g, '""')}"`),
  ];

  const outputPath = '/etc/ajean/workspace/sacd-ids-export.csv';
  fs.writeFileSync(outputPath, lines.join('\n') + '\n', 'utf-8');

  console.log(`Exported ${records.length} records to ${outputPath}`);
  for (const r of records) {
    console.log(`${r.sacdId}\t${r.name}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
