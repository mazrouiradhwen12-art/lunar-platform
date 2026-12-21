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


const adminToken = String(process.env.LUNAR_STAGING_ADMIN_TOKEN || "");
test("LIVE staging admin: login, GitHub read, manifest-to-D1 relations and in-use deletion guards", {
  skip: !base || !adminToken ? "Imposta LUNAR_STAGING_ADMIN_TOKEN con il prompt locale per provare le API admin reali." : false
}, async () => {
  assert.equal(base.protocol, "https:");
  const origin = base.origin;
  const loginResponse = await fetch(new URL("/api/admin/session", origin), {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token: adminToken })
  });
  assert.equal(loginResponse.status, 200);
  const cookie = String(loginResponse.headers.get("set-cookie") || "").split(";")[0];
  assert.match(cookie, /^lunar_admin=/);

  const headers = { Cookie: cookie };
  const [appsResponse, filesResponse, releasesResponse] = await Promise.all([
    fetch(new URL("/api/admin/apps", origin), { headers }),
    fetch(new URL("/api/admin/files", origin), { headers }),
    fetch(new URL("/api/admin/github/releases", origin), { headers })
  ]);
  assert.equal(appsResponse.status, 200);
  assert.equal(filesResponse.status, 200);
  assert.equal(releasesResponse.status, 200, "The read-only PAT must read releases from the staging app repository.");

  const adminApps = await appsResponse.json();
  const filesData = await filesResponse.json();
  const app = adminApps.apps?.find(item => item.id === appId);
  assert.ok(app, "The staging test app must be visible to the admin editor.");
  assert.equal(app.status, "published");
  assert.ok(app.developer && app.title && app.subtitle);
  const selectedPackage = platform === "windows" ? app.packages?.windows : app.packages?.rpm;
  assert.ok(selectedPackage?.fileId, "Admin manifest must keep the D1 fileId package reference.");
  const packageFile = filesData.files?.find(file => file.id === selectedPackage.fileId);
  assert.ok(packageFile, "The package fileId must point to a real lunar_files row.");
  assert.equal(packageFile.status, "active");
  assert.equal(packageFile.file_kind, "package");

  const icon = new URL(app.graphics?.icon || "");
  assert.equal(icon.origin, origin);
  assert.ok(icon.pathname.startsWith("/media/"), "Icon must use the Worker media proxy.");
  const mediaParts = icon.pathname.split("/").filter(Boolean);
  const imageFile = filesData.files?.find(file =>
    file.file_kind === "image" && file.status === "active"
    && file.release_tag === mediaParts[1] && file.file_name === decodeURIComponent(mediaParts[2]));
  assert.ok(imageFile, "The app icon must resolve to an active D1 image row.");

  // PUT the identical manifest to exercise the real app -> D1 relation transaction.
  const saveResponse = await fetch(new URL("/api/admin/apps/" + encodeURIComponent(appId), origin), {
    method: "PUT",
    headers: { ...headers, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(app)
  });
  assert.equal(saveResponse.status, 200);

  // Both attempts must be rejected before the GitHub DELETE API is invoked.
  for (const file of [packageFile, imageFile]) {
    const deletion = await fetch(new URL("/api/admin/files/" + encodeURIComponent(file.id), origin), {
      method: "DELETE",
      headers: { ...headers, Origin: origin }
    });
    assert.equal(deletion.status, 409, "In-use file deletion must be blocked: " + file.file_name);
  }

  const logout = await fetch(new URL("/api/admin/session", origin), {
    method: "DELETE",
    headers: { ...headers, Origin: origin }
  });
  assert.equal(logout.status, 200);
});
