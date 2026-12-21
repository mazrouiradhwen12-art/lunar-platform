import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const baseValue = String(process.env.LUNAR_STAGING_URL || "").trim();
const base = baseValue ? new URL(baseValue) : null;
const appId = String(process.env.LUNAR_TEST_APP_ID || "test-app");
const platform = String(process.env.LUNAR_TEST_PLATFORM || "rpm");
const verifyFullSha = process.env.LUNAR_VERIFY_FULL_SHA256 === "1";

test("LIVE staging: health, CSP, catalog, media, 401, Range 206 and optional full SHA-256", {
  skip: base ? false : "Imposta LUNAR_STAGING_URL per eseguire il test HTTP reale."
}, async () => {
  assert.equal(base.protocol, "https:", "Staging must use HTTPS.");
  assert.equal(platform === "windows" || platform === "rpm", true, "Choose windows or rpm.");
  const origin = base.origin;

  const healthResponse = await fetch(new URL("/api/health", origin));
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.ok, true);
  assert.equal(health.database, "connected");

  const siteResponse = await fetch(new URL("/", origin));
  assert.equal(siteResponse.status, 200);
  const csp = siteResponse.headers.get("Content-Security-Policy") || "";
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /img-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);

  const unauthenticatedWrites = [
    ["POST", "/api/admin/apps"],
    ["PUT", "/api/admin/apps/" + encodeURIComponent(appId)],
    ["DELETE", "/api/admin/files/not-a-real-id"]
  ];
  for (const [method, path] of unauthenticatedWrites) {
    const response = await fetch(new URL(path, origin), {
      method,
      headers: method === "POST" || method === "PUT" ? { "Content-Type": "application/json" } : {},
      body: method === "POST" || method === "PUT" ? "{}" : undefined
    });
    assert.equal(response.status, 401, method + " " + path + " must require a session.");
  }

  const catalogResponse = await fetch(new URL("/api/catalog", origin), { cache: "no-store" });
  assert.equal(catalogResponse.status, 200);
  const catalog = await catalogResponse.json();
  assert.ok(Array.isArray(catalog.apps));
  const app = catalog.apps.find(item => item.id === appId);
  assert.ok(app, "The requested staging app must exist in the live catalog.");
  assert.ok(app.developer, "Published catalog entry must have a developer.");
  assert.ok(app.title, "Published catalog entry must have a title.");
  assert.ok(app.subtitle, "Published catalog entry must have a subtitle.");
  assert.ok(app.graphics?.icon, "Published catalog entry must have an icon.");

  const imageUrl = new URL(app.graphics.icon);
  assert.equal(imageUrl.origin, origin);
  assert.match(imageUrl.pathname, /^\/media\//);
  const imageResponse = await fetch(imageUrl);
  assert.equal(imageResponse.status, 200);
  assert.match(imageResponse.headers.get("Content-Type") || "", /^image\//i);
  assert.ok((await imageResponse.arrayBuffer()).byteLength > 0);

  const packageInfo = platform === "windows" ? app.packages?.windows : app.packages?.rpm;
  const compatibility = platform === "windows"
    ? app.compatibility?.windows?.available
    : app.compatibility?.fedora?.available === true || app.compatibility?.nobara?.available === true;
  assert.equal(compatibility, true, "test-app must advertise the selected package platform.");
  assert.ok(packageInfo?.fileId, "Package must be linked by its D1 fileId.");
  assert.match(packageInfo.fileName || "", platform === "windows" ? /\.exe$/i : /\.rpm$/i);
  assert.match(packageInfo.sha256 || "", /^[a-f0-9]{64}$/i);
  assert.ok(Number.isSafeInteger(Number(packageInfo.size)) && Number(packageInfo.size) > 0);

  const downloadUrl = new URL(packageInfo.url);
  assert.equal(downloadUrl.origin, origin);
  assert.equal(downloadUrl.pathname, "/download/apps/" + appId + "/" + platform);
  assert.equal(downloadUrl.searchParams.get("sha256"), packageInfo.sha256.toLowerCase());

  const rangeResponse = await fetch(downloadUrl, { headers: { Range: "bytes=0-0" } });
  assert.equal(rangeResponse.status, 206);
  assert.match(rangeResponse.headers.get("Content-Range") || "", new RegExp("^bytes 0-0/" + packageInfo.size + "$"));
  const firstByte = new Uint8Array(await rangeResponse.arrayBuffer());
  assert.equal(firstByte.byteLength, 1);

  if (verifyFullSha) {
    const fullResponse = await fetch(downloadUrl);
    assert.equal(fullResponse.status, 200);
    const bytes = Buffer.from(await fullResponse.arrayBuffer());
    assert.equal(bytes.byteLength, Number(packageInfo.size));
    const actualSha = createHash("sha256").update(bytes).digest("hex");
    assert.equal(actualSha, packageInfo.sha256.toLowerCase());
  }
});
