// Merges the English "finance" translations into every locale file (keeps existing translations).
// Usage: node scripts/finance-i18n/merge.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const localesDir = join(here, '../../src/i18n/locales');
const source = JSON.parse(readFileSync(join(here, 'en.finance.json'), 'utf8'));

const merge = (target, src, overwrite, prune = true) => {
  const out = { ...(target ?? {}) };
  for (const [key, value] of Object.entries(src)) {
    if (value && typeof value === 'object') out[key] = merge(out[key], value, overwrite, prune);
    else if (overwrite || out[key] === undefined) out[key] = value;
  }
  // drop keys that no longer exist in the source
  if (prune) for (const key of Object.keys(out)) if (!(key in src)) delete out[key];
  return out;
};

// page titles for the new routes (document.title uses page.<route name>.title)
const pageAdditions = {
  wallet: { title: source.wallet.title },
  dashboard: { ai: { title: source.ai.title } }
};

for (const file of readdirSync(localesDir).filter((f) => f.endsWith('.json'))) {
  const path = join(localesDir, file);
  const json = JSON.parse(readFileSync(path, 'utf8'));
  json.finance = merge(json.finance, source, file === 'en.json');
  json.page = merge(json.page, pageAdditions, file === 'en.json', false);
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
  console.log(`updated ${file}`);
}
