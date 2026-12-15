// Pulls Singapore businesses with NO website from OpenStreetMap (free, via the
// Overpass API) and writes businesses.json — the file the map site reads.
//
// Run it:   node scripts/fetch-data.mjs
// (Node 18+ — no packages to install.)

import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { buildOverpassQuery, normalizeElement } = require('./leadlib.js');

const OUT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'businesses.json');

// Public Overpass servers. If one is busy we try the next.
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const MIN_EXPECTED = 50; // safety: don't overwrite good data with an empty/failed result

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runQuery(query) {
  let lastError;
  for (const url of ENDPOINTS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`Querying ${url} (attempt ${attempt})…`);
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'sg-leads-map/1.0 (small web-design team lead finder)',
          },
          body: 'data=' + encodeURIComponent(query),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json.elements)) throw new Error('Unexpected response shape');
        return json;
      } catch (err) {
        lastError = err;
        console.warn(`  failed: ${err.message}`);
        await sleep(5000);
      }
    }
  }
  throw new Error(`All Overpass servers failed. Last error: ${lastError && lastError.message}`);
}

async function main() {
  const allowSmall = process.argv.includes('--allow-small');
  const raw = await runQuery(buildOverpassQuery());
  console.log(`Received ${raw.elements.length} raw elements.`);

  const seen = new Set();
  const businesses = [];
  for (const el of raw.elements) {
    const b = normalizeElement(el);
    if (!b || seen.has(b.id)) continue;
    seen.add(b.id);
    businesses.push(b);
  }
  businesses.sort((a, b) => a.name.localeCompare(b.name));

  if (businesses.length < MIN_EXPECTED && !allowSmall) {
    throw new Error(
      `Only ${businesses.length} businesses came back (expected at least ${MIN_EXPECTED}). ` +
        'Not overwriting businesses.json. Re-run, or use --allow-small if this is intended.'
    );
  }

  const out = {
    generated: new Date().toISOString(),
    source: 'OpenStreetMap contributors (ODbL), via the Overpass API',
    count: businesses.length,
    businesses,
  };
  await fs.writeFile(OUT_FILE, JSON.stringify(out));

  const byCat = {};
  for (const b of businesses) byCat[b.cat] = (byCat[b.cat] || 0) + 1;
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 10);
  console.log(`\nSaved ${businesses.length} businesses to businesses.json`);
  console.log('With phone numbers:', businesses.filter((b) => b.phones.length).length);
  console.log('Top categories:', top.map(([c, n]) => `${c} (${n})`).join(', '));
}

main().catch((err) => {
  console.error('\nERROR:', err.message);
  process.exit(1);
});
