import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

test("package references use D1 ON DELETE RESTRICT and backfill existing fileId manifests", async () => {
  const migration = await read("migrations/0003_package_references.sql");
  const mediaMigration = await read("migrations/0004_media_references.sql");
  assert.match(mediaMigration, /REFERENCES lunar_apps_v2\(id\) ON DELETE RESTRICT/i);
  assert.match(mediaMigration, /REFERENCES lunar_files\(id\) ON DELETE RESTRICT/i);
  assert.match(mediaMigration, /CREATE TABLE IF NOT EXISTS lunar_app_media_files/);
  assert.match(mediaMigration, /graphics\.icon/);
  assert.match(mediaMigration, /graphics\.screenshots/);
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

test("desktop and website Store use the same visual palette, radii and spacing scale", async () => {
  const tokens = await read("../desktop/LunarDesignTokens.cs");
  const css = await read("../website/styles.css");
  const cssLower = css.toLowerCase();
  for (const [name, value] of [
    ["Ink", "#20242A"],
    ["Muted", "#6D7580"],
    ["Line", "#E4E7EB"],
    ["Paper", "#FFF"],
    ["Background", "#F6F7F8"],
    ["Accent", "#2F81F7"],
    ["Success", "#167B49"],
    ["Danger", "#BD3440"],
    ["SurfaceRaised", "#F6F8FA"]
  ]) {
    assert.ok(tokens.includes(name + ' = "' + value + '"'), "Desktop token must match " + name);
    assert.ok(cssLower.includes(value.toLowerCase()), "Website palette must include " + name);
  }
  assert.match(tokens, /RadiusCard = 12/);
  assert.match(tokens, /RadiusControl = 9/);
  assert.match(tokens, /Space1 = 4/);
  assert.match(tokens, /Space4 = 16/);
  assert.match(css, /--radius-card:\s*12px/);
  assert.match(css, /--radius-control:\s*9px/);
  assert.match(css, /--space-1:\s*4px/);
  assert.match(css, /--space-4:\s*16px/);
});

test("Windows installer is per-user and RPM application files use least-privilege modes", async () => {
  const installer = await read("../installer/Lunar.iss");
  assert.match(installer, /DefaultDirName=\{localappdata\}\\Programs\\Lunar/i);
  assert.match(installer, /PrivilegesRequired=lowest/i);
  assert.match(installer, /ArchitecturesAllowed=x64/i);
  assert.doesNotMatch(installer, /PrivilegesRequired=admin/i);

  const rpm = await read("../desktop/packaging/lunar.spec");
  assert.match(rpm, /chmod 0755 %\{buildroot\}\/opt\/lunar\/Lunar/);
  assert.match(rpm, /install -m 0644 %\{_sourcedir\}\/lunar\.desktop/);
  assert.match(rpm, /install -m 0644 %\{_sourcedir\}\/lunar\.svg/);
});

test("desktop preferences, logs and downloads resolve only to user-owned directories", async () => {
  const main = await read("../desktop/MainWindow.cs");
  const installer = await read("../desktop/Services/PackageInstaller.cs");
  const log = await read("../desktop/Services/LunarLog.cs");
  assert.match(main, /Environment\.SpecialFolder\.LocalApplicationData/);
  assert.match(main, /XDG_DATA_HOME/);
  assert.match(main, /\.local.*share/);
  assert.match(installer, /Environment\.SpecialFolder\.UserProfile/);
  assert.match(installer, /Downloads.*Lunar/);
  assert.match(log, /Environment\.SpecialFolder\.LocalApplicationData/);
  assert.match(log, /XDG_DATA_HOME/);
  assert.doesNotMatch(main, /File\.WriteAllText\(["']\/etc/);
  assert.doesNotMatch(installer, /File\.WriteAllText\(["']\/etc/);
});

test("website Store restores catalog, details, platform choice and publication requirements", async () => {
  const html = await read("../website/index.html");
  const app = await read("../website/app.js");
  assert.match(html, /href="#store" data-route="store"/);
  assert.match(html, /id="page-store" data-page="store"/);
  assert.match(html, /class="store-hero"/);
  assert.match(html, /id="storeHeroApps"/);
  assert.match(html, /id="storeCatalog"/);
  assert.match(app, /function renderStoreHero\(\)/);
  assert.match(app, /storeHeroExplore/);
  assert.match(html, /id="platformModal"/);
  assert.match(html, /id="detailModal"/);
  assert.match(app, /api\("\/catalog"/);
  assert.match(app, /function renderStore\(\)/);
  assert.match(app, /function applyAppPalette\(element, app\)/);
  assert.match(app, /function effectivePlatform\(app\)/);
  assert.match(app, /if \(preferred !== "windows" && preferred !== "linux"\) return "unsupported"/);

  assert.match(app, /return candidates\.find\(platform => platformPackage\(app, platform\)\) \|\| preferred/);
  assert.match(app, /function availabilitySummary\(app, preferred, selected\)/);
  assert.match(app, /function validPalette\(value\)/);
  assert.match(app, /function openDetails\(app\)/);
  assert.match(app, /async function loadCatalog\(force = false\)/);
  assert.match(app, /manifest\.status === "published"/);
  assert.match(app, /almeno un pacchetto EXE\/RPM caricato/);
  assert.match(app, /Scegli un altro sistema/);
  assert.match(app, /Non disponibile per questo sistema/);
});

test("local development example contains only empty secret names, never placeholder credentials", async () => {
  const { readFile } = await import("node:fs/promises");
  const example = await readFile(new URL("../.dev.vars.example", import.meta.url), "utf8");
  for (const name of ["ADMIN_TOKEN", "SESSION_SECRET", "GITHUB_TOKEN", "GITHUB_READ_TOKEN"]) {
    const line = example.split("\n").find(value => value.startsWith(name + "="));
    assert.equal(line, name + "=", name + " must be present without an example value.");
  }
  assert.doesNotMatch(example, /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|token-with-|replace-with-/i);
});

test("published metadata guard is applied once on create and shared by create/update validation", async () => {
  const source = await read("src/index.js");
  assert.match(source, /if \(m\.status === "published" && \(!m\.developer \|\| !m\.graphics\.icon\)\) return false;/);
  assert.equal((source.match(/if \(manifest\.status === "published" && \(!manifest\.developer \|\| !manifest\.graphics\.icon\)\)/g) || []).length, 1);
});

test("website source keeps scripts and styles external and has responsive/reduced-motion tokens", async () => {
  const html = await read("../website/index.html");
  assert.equal((html.match(/<script\b[^>]*src=/gi) || []).length, 1);
  assert.doesNotMatch(html, /<script\b(?![^>]*src=)[^>]*>/i);
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  const css = await read("../website/styles.css");
  assert.match(css, /color-scheme:\s*light/);
  assert.doesNotMatch(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /max-width:\s*980px/);
  assert.match(css, /max-width:\s*700px/);
  assert.match(css, /max-width:\s*380px/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /min-height:\s*44px/);
  assert.ok(css.includes("button,select,textarea,input:not([type=checkbox]):not([type=radio]){min-height:44px}"));
  assert.ok(css.includes("input[type=checkbox],input[type=radio]{min-width:20px;min-height:20px;width:20px;height:20px}"));
  assert.ok(css.includes(".check-label{min-height:44px}"));
  assert.ok(css.includes("admin-actions button,.release-assets button,.admin-tab,.mobile-menu{min-height:44px}"));
});

test("desktop Store uses a light Apple-inspired shell and a catalog-driven discovery banner", async () => {
  const main = await read("../desktop/MainWindow.cs");
  assert.match(main, /Background = Brushes\\.White;/);
  assert.match(main, /private Control CreateStoreHero\\(TextBox search\\)/);
  assert.match(main, /Text = "Scopri qualcosa di nuovo\\."/);
  assert.match(main, /var featuredApps = _catalog\\.Take\\(3\\)\\.ToList\\(\\);/);
  assert.match(main, /Background = Brush\\.Parse\\("#0071E3"\\)/);
  assert.match(main, /item\\.Value\\.Background = active \\? Brush\\.Parse\\("#EEF5FF"\\)/);
  assert.match(main, /explore\\.Click \\+= \\(_, _\\) => search\\.Focus\\(\\);/);
});
