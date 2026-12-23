import fs from 'fs';
import { chromium } from 'playwright';

const BASE = 'http://localhost:3000';
const ORG_ID = '58753f29-f571-4691-84e4-67721f5c920b';
const SERIE_ID = '7b15cd6c-f073-4dab-b8ca-02fcd154ae4e';
const DECL_URL = `${BASE}/dashboard/organization/${ORG_ID}/serie/${SERIE_ID}/declaration`;

// Create a small test PDF
const pdfPath = '/tmp/test-upload.pdf';
fs.writeFileSync(
  pdfPath,
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n170\n%%EOF\n'
);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

// Capture network errors
const networkErrors = [];
page.on('requestfailed', (req) => {
  networkErrors.push(`FAILED ${req.method()} ${req.url()} :: ${req.failure()?.errorText}`);
});
page.on('response', (res) => {
  if (res.status() >= 400) {
    networkErrors.push(`HTTP ${res.status()} ${res.request().method()} ${res.url()}`);
  }
});

try {
  // Sign in
  await page.goto(`${BASE}/auth/sign-in`, { waitUntil: 'load' });
  console.log('--- sign-in page title:', await page.title());
  await page.screenshot({ path: '/tmp/signin.png' });

  // Fill credentials
  await page.getByLabel(/email/i).first().fill('jean.test@domain.demo');
  await page
    .getByLabel(/mot de passe/i)
    .first()
    .fill('test');
  await page.screenshot({ path: '/tmp/signin-filled.png' });
  await page
    .getByRole('button', { name: /connexion|se connecter|valider/i })
    .first()
    .click();

  // Wait for redirect to dashboard
  await page.waitForURL('**/dashboard**', { timeout: 15000 });
  console.log('--- logged in, URL:', page.url());
  await page.screenshot({ path: '/tmp/dashboard.png' });

  // Go to declaration page
  await page.goto(DECL_URL, { waitUntil: 'load' });
  console.log('--- declaration page URL:', page.url());
  await page.screenshot({ path: '/tmp/declaration.png', fullPage: false });

  // Find the file input and upload
  const fileInput = page.locator('input[type="file"]').first();
  const inputCount = await page.locator('input[type="file"]').count();
  console.log('--- file inputs found:', inputCount);

  if (inputCount > 0) {
    await fileInput.setInputFiles(pdfPath);
    console.log('--- file set, waiting for upload...');
    // Wait for upload to complete (look for the file in the committed list)
    await page.waitForTimeout(8000);
    await page.screenshot({ path: '/tmp/after-upload.png', fullPage: true });
    console.log('--- page text after upload (first 500 chars):');
    const bodyText = await page.locator('body').innerText();
    console.log(bodyText.slice(0, 500));
  } else {
    console.log('--- NO FILE INPUT FOUND');
  }
} catch (e) {
  console.log('--- ERROR:', e.message);
  await page.screenshot({ path: '/tmp/error.png', fullPage: true }).catch(() => {});
}

console.log('\n=== NETWORK ERRORS CAPTURED ===');
if (networkErrors.length === 0) console.log('(none)');
else networkErrors.forEach((e) => console.log(e));

await browser.close();
