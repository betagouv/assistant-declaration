mkdir -p ./dist
cp -R ./.next/standalone/* ./dist/
cp -R ./.next/standalone/.next ./dist/ # needed since the wildcard above does not copy hidden directories
cp -R ./.next/static ./dist/.next/
cp -R ./public ./dist/

# Database migration runners executed at boot by start-and-wait-to-init.sh
mkdir -p ./dist/scripts
cp ./scripts/migrate-deploy.cjs ./dist/scripts/
cp ./scripts/check-pgboss-schema.cjs ./dist/scripts/
cp ./scripts/migrate-sacd-ids.cjs ./dist/scripts/
cp ./scripts/sacd-key-mapping.csv ./dist/scripts/

# Boot script: copy the current one explicitly (the standalone copy may be stale
# if it was built before the migration steps were added)
cp ./start-and-wait-to-init.sh ./dist/

# pdfkit standard fonts: Next.js output tracing only keeps the .mjs variants, but
# pdfkit resolves #standard-fonts/Helvetica to the .cjs files (exports map). Missing
# .cjs files crash PDF generation at runtime (`Cannot find module .../Helvetica.cjs`).
if [ -d ./node_modules/pdfkit/js/standard-fonts ]; then
  cp -R ./node_modules/pdfkit/js/standard-fonts/*.cjs ./dist/node_modules/pdfkit/js/standard-fonts/
  cp -R ./node_modules/pdfkit/js/standard-fonts/chunks ./dist/node_modules/pdfkit/js/standard-fonts/
fi
