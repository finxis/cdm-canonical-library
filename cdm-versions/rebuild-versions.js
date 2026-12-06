#!/usr/bin/env node
/*
 * rebuild-versions.js
 * ------------------------------------------------------------------
 * Rebuilds a CDM library into one self-consistent folder per EXACT CDM
 * version, working from the per-product SIDECARS as the source of truth.
 *
 * A sidecar is "<slug>.manifest.json" (schema cdm-product/2) sitting next
 * to its canonical model "<slug>.json". This tool:
 *
 *   1. Walks <source>/canonical/ and finds every sidecar.
 *   2. Corrects three fields in each sidecar:
 *        version   "v6"/"v7"               -> exact ("6.29.0"/"7.2.0")
 *        canonical "canonical/cdm/v6/.../x.json" -> "canonical/.../x.json"
 *        spec      "specs/cdm/v7/.../x.json"      -> "specs/.../x.json"
 *        id        "cdm:v6:irs-basis"       -> "cdm:6.29.0:irs-basis"
 *   3. Writes the corrected sidecar + copies its model (and spec) into
 *        <out>/<exact-version>/canonical/<class>/<slug>.json
 *        <out>/<exact-version>/canonical/<class>/<slug>.manifest.json
 *        <out>/<exact-version>/specs/<...>            (if a spec exists)
 *   4. Rebuilds the AGGREGATE at <out>/<exact-version>/manifest.json from
 *      the corrected sidecars (this is the only manifest the console reads;
 *      it sits at the version-folder root).
 *
 * Exact version per product comes from the existing aggregate's
 * `cdmVersions` map (e.g. {"v6":"6.29.0","v7":"7.2.0"}); failing that, a
 * provenanceNote like "CDM 6.29.0"; failing that, a version tag already in
 * x.y.z form. Top-level vocab (families, tagVocabulary, note, schema,
 * libraryVersion) is carried from <source>/canonical/manifest.json when
 * present; everything derivable (productClasses, sources, counts) is
 * recomputed from the sidecars.
 *
 * Usage:
 *   node rebuild-versions.js <source-dir> [out-dir]
 *     <source-dir>  folder that contains canonical/ (your library root)
 *     [out-dir]     where version folders go (default: ./cdm-versions)
 * ------------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');

// --- args: positionals + optional --version/-v override -------------
const argv = process.argv.slice(2);
let FORCED = null;
for (let i = 0; i < argv.length; i++) {
  if ((argv[i] === '--version' || argv[i] === '-v') && argv[i + 1]) { FORCED = argv[i + 1]; argv.splice(i, 2); i--; }
  else if (/^--version=/.test(argv[i])) { FORCED = argv[i].split('=')[1]; argv.splice(i, 1); i--; }
}
const SRC = argv[0];
const OUT = argv[1] || path.join(process.cwd(), 'cdm-versions');
if (!SRC) { console.error('Usage: node rebuild-versions.js <source-dir> [out-dir] [--version X.Y.Z]'); process.exit(1); }

const CANON_ROOT = path.join(SRC, 'canonical');
if (!fs.existsSync(CANON_ROOT)) { console.error(`No canonical/ under ${SRC}`); process.exit(1); }

// --- load existing aggregate as a vocab template (look in both spots) ---
let template = {}, templatePath = null;
for (const cand of [path.join(CANON_ROOT, 'manifest.json'), path.join(SRC, 'manifest.json')]) {
  if (fs.existsSync(cand)) { try { template = JSON.parse(fs.readFileSync(cand, 'utf8')); templatePath = cand; break; } catch (_) {} }
}
const versionMap = template.cdmVersions || {};

// --- helpers --------------------------------------------------------
const reVer = /CDM\s+(\d+\.\d+\.\d+)/;
const isExact = v => /^\d+\.\d+\.\d+$/.test(v || '');
const OUT_ABS = path.resolve(OUT);
const OUT_BASE = path.basename(OUT_ABS);

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (path.resolve(full) === OUT_ABS) continue;       // never descend into output
    if (e.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}
const isSidecar = f => f.endsWith('.manifest.json') && path.basename(f) !== 'manifest.json';

// Does this source tree carry exactly one distinct version tag across all
// sidecars? If so it's a single-version library and we can infer the exact
// version from the aggregate's cdmVersion, or from the output folder name.
let SINGLE_TAG = false, INFERRED = null;

function exactVersionFor(sc) {
  if (FORCED) return FORCED;                                         // --version X.Y.Z
  if (isExact(sc.version)) return sc.version;                        // already exact
  if (versionMap[sc.version]) return versionMap[sc.version];         // aggregate cdmVersions map
  if (sc.provenanceNote) { const m = sc.provenanceNote.match(reVer); if (m) return m[1]; } // "CDM x.y.z"
  if (SINGLE_TAG && INFERRED) return INFERRED;                       // single-version tree
  return null;
}
// "canonical/cdm/v6/irs/x.json" -> "canonical/irs/x.json"
function stripCdmVer(rel) {
  if (!rel) return rel;
  const p = rel.split('/');
  if (p.length >= 3 && p[1] === 'cdm' && /^v\d+$/.test(p[2])) return [p[0], ...p.slice(3)].join('/');
  return rel;
}
const firstExisting = (...cands) => cands.find(c => c && fs.existsSync(c)) || null;
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2)); }
function copyTo(from, toAbs) { fs.mkdirSync(path.dirname(toAbs), { recursive: true }); fs.copyFileSync(from, toAbs); }

// --- collect sidecars + figure out version resolution ---------------
const sidecars = walk(CANON_ROOT).filter(isSidecar);
const parsed = [];
for (const p of sidecars) { try { parsed.push({ p, sc: JSON.parse(fs.readFileSync(p, 'utf8')) }); } catch {} }

const distinctTags = [...new Set(parsed.map(x => x.sc.version))];
SINGLE_TAG = distinctTags.length === 1;
if (SINGLE_TAG) {
  // infer the single exact version: aggregate's cdmVersion, else an x.y.z out-dir name
  INFERRED = isExact(template.cdmVersion) ? template.cdmVersion : (isExact(OUT_BASE) ? OUT_BASE : null);
}

console.log('--- resolution ---');
console.log('  template:', templatePath || '(none found)');
console.log('  cdmVersions map:', JSON.stringify(versionMap));
console.log('  sidecar version tags:', JSON.stringify(distinctTags));
console.log('  forced (--version):', FORCED || '(none)');
if (SINGLE_TAG) console.log('  single-version tree -> inferred exact:', INFERRED || '(could not infer)');
console.log('');

const groups = {};                 // exact -> [{fixed, srcModel, srcSpec, cleanCanon, cleanSpec}]
const origTags = {};               // exact -> Set(tag)
const unresolved = [], missingModel = [];

for (const { p: scPath, sc } of parsed) {
  const slug = sc.slug || path.basename(scPath).replace(/\.manifest\.json$/, '');
  const exact = exactVersionFor(sc);
  if (!exact) { unresolved.push(slug); continue; }

  const cleanCanon = stripCdmVer(sc.canonical);           // version-root-relative, no cdm/vN
  const cleanSpec  = sc.spec ? stripCdmVer(sc.spec) : null;
  const scDir = path.dirname(scPath);
  const modelBase = path.basename(sc.canonical || (slug + '.json'));

  // find the model to copy: next to the sidecar, else the declared path, else stripped
  const srcModel = firstExisting(
    path.join(scDir, modelBase),
    path.join(SRC, sc.canonical || ''),
    path.join(SRC, cleanCanon || '')
  );
  if (!srcModel) { missingModel.push(slug); }

  const srcSpec = sc.spec ? firstExisting(path.join(SRC, sc.spec), path.join(SRC, cleanSpec)) : null;

  const fixed = { ...sc, version: exact, canonical: cleanCanon, spec: cleanSpec, id: `cdm:${exact}:${slug}` };

  (groups[exact] = groups[exact] || []).push({ fixed, slug, srcModel, srcSpec, cleanCanon, cleanSpec });
  (origTags[exact] = origTags[exact] || new Set()).add(sc.version);
}

// --- write each version folder --------------------------------------
fs.mkdirSync(OUT, { recursive: true });
const summary = [];

for (const [version, items] of Object.entries(groups)) {
  let models = 0, specs = 0, miss = 0;

  for (const it of items) {
    // corrected sidecar, next to where the model will live
    const scOut = path.join(OUT, version, it.cleanCanon.replace(/\.json$/, '.manifest.json'));
    writeJson(scOut, it.fixed);
    // model
    if (it.srcModel) { copyTo(it.srcModel, path.join(OUT, version, it.cleanCanon)); models++; } else miss++;
    // spec
    if (it.cleanSpec && it.srcSpec) { copyTo(it.srcSpec, path.join(OUT, version, it.cleanSpec)); specs++; }
  }

  // aggregate entries = corrected sidecars minus the per-file `schema` key
  const products = items.map(it => { const { schema, ...rest } = it.fixed; return rest; });
  const byClass = {};
  products.forEach(p => { byClass[p.productClass] = (byClass[p.productClass] || 0) + 1; });

  const aggregate = {
    schema: template.schema || 'cdm-viewer-manifest/2',
    note: template.note,
    generated: new Date().toISOString(),
    libraryVersion: (version === template.cdmVersion) ? (template.libraryVersion || '') : '',
    cdmVersion: version,
    cdmVersions: { [[...origTags[version]][0] || 'cdm']: version },
    productClasses: (template.productClasses || [...new Set(products.map(p => p.productClass))]).filter(c => byClass[c]),
    sources: template.sources || [...new Set(products.map(p => p.source).filter(Boolean))],
    families: template.families,
    tagVocabulary: template.tagVocabulary,
    lifecycleVocabulary: template.lifecycleVocabulary,
    counts: {
      total: products.length,
      byClass,
      byProvenance: products.reduce((a, p) => { a[p.provenance] = (a[p.provenance] || 0) + 1; return a; }, {}),
    },
    products,
  };
  writeJson(path.join(OUT, version, 'manifest.json'), aggregate);

  summary.push({ version, products: products.length, fromTags: [...origTags[version]], models, specs, miss });
}

// --- report ---------------------------------------------------------
console.log('\n=== rebuild complete ===');
summary.forEach(s => console.log(
  `  ${s.version}  (from ${s.fromTags.join(',')})  products:${s.products}  models:${s.models}  specs:${s.specs}` +
  (s.miss ? `  MODEL-MISSING:${s.miss}` : '')));
if (unresolved.length) {
  console.log(`  ! unresolved version (skipped): ${unresolved.length} -> ${unresolved.slice(0, 8).join(', ')}`);
  console.log(`    none of the version signals matched. Fix either by:`);
  console.log(`      - passing the version explicitly:  node rebuild-versions.js ${SRC} ${OUT} --version X.Y.Z`);
  console.log(`      - or ensuring the source aggregate (canonical/manifest.json or manifest.json) has`);
  console.log(`        a cdmVersion / cdmVersions entry for tag(s): ${JSON.stringify(distinctTags)}`);
}
if (missingModel.length) console.log(`  ! model file not found for: ${missingModel.length} -> ${missingModel.slice(0, 8).join(', ')}`);
console.log(`  output: ${OUT}`);
