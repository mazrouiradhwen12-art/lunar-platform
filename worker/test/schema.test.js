import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("package references use D1 ON DELETE RESTRICT and backfill existing fileId manifests", async () => {
  const migration = await read("migrations/0003_package_references.sql");
  assert.match(migration, /REFERENCES lunar_apps_v2\(id\) ON DELETE RESTRICT/i);
  assert.match(migration, /REFERENCES lunar_files\(id\) ON DELETE RESTRICT/i);
  assert.match(migration, /json_extract\(a\.manifest_json, '\$\.packages\.windows\.fileId'\)/);
  assert.match(migration, /json_extract\(a\.manifest_json, '\$\.packages\.rpm\.fileId'\)/);
});

test("production and staging route API, download and media requests through the same Worker", async () => {
  const production = JSON.parse(await read("wrangler.jsonc"));
  const staging = JSON.parse(await read("wrangler.staging.jsonc"));
  assert.deepEqual(production.assets.run_worker_first, ["/api/*", "/download/*", "/media/*"]);
  assert.deepEqual(staging.assets.run_worker_first, production.assets.run_worker_first);
  assert.equal(production.vars.LUNAR_ENV, "production");
  assert.equal(staging.vars.LUNAR_ENV, "staging");
  assert.equal(production.vars.APPS_REPOSITORY, "mazrouiradhwen12-art/lunar-apps");
  assert.equal(staging.vars.APPS_REPOSITORY, "mazrouiradhwen12-art/lunar-apps-staging");
  assert.notEqual(production.name, staging.name);
  assert.notEqual(production.d1_databases[0].database_id, staging.d1_databases[0].database_id);
  assert.notEqual(production.d1_databases[0].database_name, staging.d1_databases[0].database_name);
});

test("website source keeps scripts and styles external and has responsive/reduced-motion tokens", async () => {
  const html = await read("../website/index.html");
  assert.equal((html.match(/<script\b[^>]*src=/gi) || []).length, 1);
  assert.doesNotMatch(html, /<script\b(?![^>]*src=)[^>]*>/i);
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  const css = await read("../website/styles.css");
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

