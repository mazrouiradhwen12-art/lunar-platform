import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import worker from "../src/index.js";

globalThis.crypto ??= webcrypto;
if (typeof globalThis.crypto.DigestStream !== "function") {
  class NodeDigestStream extends WritableStream {
    constructor(algorithm) {
      let resolveDigest;
      let rejectDigest;
      const digest = new Promise((resolve, reject) => {
        resolveDigest = resolve;
        rejectDigest = reject;
      });
      const hash = createHash(String(algorithm).toLowerCase().replace("-", ""));
      super({
        write(chunk) { hash.update(Buffer.from(chunk)); },
        close() {
          const result = hash.digest();
          resolveDigest(result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength));
        },
        abort(reason) { rejectDigest(reason); }
      });
      this.digest = digest;
    }
  }
  Object.defineProperty(globalThis.crypto, "DigestStream", { configurable: true, value: NodeDigestStream });
}

class FakeD1 {
  constructor({ fail = false, existingIds = [], catalogApps = [], appRows = [], fileRows = [], packageRefs = [], mediaRefs = [] } = {}) {
    this.fail = fail;
    this.existingIds = new Set(existingIds);
    this.catalogApps = catalogApps;
    this.appRows = new Map(appRows.map(row => [row.id, row]));
    this.fileRows = new Map(fileRows.map(row => [row.id, row]));
    this.packageRefs = [...packageRefs];
    this.mediaRefs = [...mediaRefs];
    this.executed = [];
  }

  prepare(sql) {
    const db = this;
    const statement = {
      values: [],
      bind(...values) {
        this.values = values;
        return this;
      },
      async first() {
        if (db.fail) throw new Error("D1 unavailable");
        if (sql.includes("SELECT COUNT(*) AS count FROM lunar_apps_v2")) return { count: 0 };
        if (sql.includes("SELECT window_start, attempts FROM lunar_admin_login_attempts")) return null;
        if (sql.includes("SELECT app_id FROM lunar_app_package_files WHERE file_id=?")) {
          return db.packageRefs.find(row => row.file_id === this.values[0]) || null;
        }
        if (sql.includes("SELECT app_id FROM lunar_app_media_files WHERE file_id=?")) {
          return db.mediaRefs.find(row => row.file_id === this.values[0]) || null;
        }
        if (sql.includes("SELECT * FROM lunar_files WHERE id = ?")) return db.fileRows.get(this.values[0]) || null;
        if (sql.includes("FROM lunar_files WHERE id=?")) return db.fileRows.get(this.values[0]) || null;
        if (sql.includes("SELECT status, manifest_json FROM lunar_apps_v2 WHERE id = ?")) return db.appRows.get(this.values[0]) || null;
        if (sql.includes("SELECT manifest_json FROM lunar_apps_v2 WHERE id = ?")) return db.appRows.get(this.values[0]) || null;
        if (sql.includes("SELECT id FROM lunar_apps_v2 WHERE id = ?")) {
          const id = this.values[0];
          return db.existingIds.has(id) ? { id } : null;
        }
        return null;
      },
      async all() {
        if (db.fail) throw new Error("D1 unavailable");
        if (sql.includes("FROM lunar_files")) return { results: [...db.fileRows.values()].filter(r => !sql.includes("id<>?") || r.id !== this.values[this.values.length - 1]) };
        if (sql.includes("SELECT manifest_json FROM lunar_apps_v2 WHERE status = 'published'")) {
          const publishedFromRows = [...db.appRows.values()]
            .filter(row => row.status === "published")
            .map(row => ({ manifest_json: row.manifest_json }));
          return { results: db.catalogApps.length ? db.catalogApps : publishedFromRows };
        }
        if (sql.includes("SELECT manifest_json FROM lunar_apps_v2")) {
          return { results: [...db.appRows.values()].map(row => ({ manifest_json: row.manifest_json })) };
        }
        return { results: [] };
      },
      async run() {
        if (db.fail) throw new Error("D1 unavailable");
        db.executed.push({ sql, values: this.values });
        if (sql.startsWith("INSERT INTO lunar_app_media_files")) {
          const [app_id, file_id] = this.values;
          db.mediaRefs = db.mediaRefs.filter(row => row.app_id !== app_id || row.file_id !== file_id);
          db.mediaRefs.push({ app_id, file_id });
        } else if (sql.startsWith("DELETE FROM lunar_app_media_files WHERE app_id=?")) {
          const [app_id] = this.values;
          db.mediaRefs = db.mediaRefs.filter(row => row.app_id !== app_id);
        } else if (sql.startsWith("INSERT INTO lunar_app_package_files")) {
          const [app_id, file_id, platform] = this.values;
          db.packageRefs = db.packageRefs.filter(row => row.app_id !== app_id || row.platform !== platform);
          db.packageRefs.push({ app_id, file_id, platform });
        } else if (sql.startsWith("DELETE FROM lunar_app_package_files WHERE app_id=? AND platform=?")) {
          const [app_id, platform] = this.values;
          db.packageRefs = db.packageRefs.filter(row => row.app_id !== app_id || row.platform !== platform);
        } else if (sql.startsWith("DELETE FROM lunar_app_package_files WHERE app_id=?")) {
          const [app_id] = this.values;
          db.packageRefs = db.packageRefs.filter(row => row.app_id !== app_id);
        } else if (sql.startsWith("INSERT INTO lunar_apps_v2")) {
          const [id, name, category, version, status, manifest_json] = this.values;
          db.existingIds.add(id);
          db.appRows.set(id, { id, name, category, version, status, manifest_json });
        } else if (sql.startsWith("UPDATE lunar_apps_v2 SET name=")) {
          const [name, category, version, status, manifest_json, id] = this.values;
          const previous = db.appRows.get(id) || { id };
          db.appRows.set(id, { ...previous, id, name, category, version, status, manifest_json });
        } else if (sql.startsWith("UPDATE lunar_apps_v2 SET status='archived'")) {
          const [manifest_json, id] = this.values;
          const previous = db.appRows.get(id) || { id };
          db.appRows.set(id, { ...previous, id, status: "archived", manifest_json });
        } else if (sql.startsWith("DELETE FROM lunar_files")) {
          const [id] = this.values;
          db.fileRows.delete(id);
        } else if (sql.startsWith("INSERT INTO lunar_files")) {
          const [id, github_repository, release_tag, github_asset_id, file_name, content_type, platform, size_bytes, sha256, app_id] = this.values;
          db.fileRows.set(id, {
            id, github_repository, release_tag, github_asset_id, file_name, content_type,
            file_kind: "package", platform, size_bytes, sha256, app_id, status: "active"
          });
        } else if (sql.startsWith("UPDATE lunar_apps_v2 SET manifest_json")) {
          const [manifest_json, id] = this.values;
          const previous = db.appRows.get(id) || { id, status: "draft" };
          db.appRows.set(id, { ...previous, id, manifest_json });
        } else if (sql.startsWith("UPDATE lunar_files SET status='orphaned'")) {
          const [id] = this.values;
          const previous = db.fileRows.get(id);
          if (previous) db.fileRows.set(id, { ...previous, status: "orphaned" });
        }
        return { success: true };
      }
    };
    return statement;
  }

  async batch(statements) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

function createEnv(options = {}) {
  return {
    DB: new FakeD1(options),
    ADMIN_TOKEN: "test-admin-" + randomUUID(),
    SESSION_SECRET: "test-session-" + randomUUID(),
    GITHUB_READ_TOKEN: "test-read-" + randomUUID(),
    LUNAR_ENV: "production",
    APPS_REPOSITORY: "mazrouiradhwen12-art/lunar-apps"
  };
}

async function login(env) {
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/session", {
    method: "POST",
    headers: {
      "Origin": "https://lunar.example",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ token: env.ADMIN_TOKEN })
  }), env);

  assert.equal(response.status, 200);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie?.startsWith("lunar_admin="), "login must set the admin session cookie");
  assert.match(setCookie, /; Path=\//i);
  assert.match(setCookie, /; HttpOnly/i);
  assert.match(setCookie, /; Secure/i);
  assert.match(setCookie, /; SameSite=Strict/i);
  assert.match(setCookie, /; Max-Age=28800/i);
  return setCookie.split(";")[0];
}

test("worker sources and local examples contain no live GitHub token strings", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const path of ["../src/index.js", "../src/release-proxy.js", "../.dev.vars.example"]) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/);
  }
});

test("health reports a working D1 database", async () => {
  const env = createEnv();
  const response = await worker.fetch(new Request("https://lunar.example/api/health"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: "lunar-platform-api",
    version: 2,
    database: "connected"
  });
});

test("health fails when D1 is unavailable", async () => {
  const env = createEnv({ fail: true });
  const response = await worker.fetch(new Request("https://lunar.example/api/health"), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    service: "lunar-platform-api",
    database: "unavailable"
  });
});

test("public catalog responds with a stable empty catalog", async () => {
  const env = createEnv();
  const response = await worker.fetch(new Request("https://lunar.example/api/catalog"), env);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).apps, []);
});

test("public catalog exposes numeric package sizes for the desktop C# contract", async () => {
  const sha256 = "a".repeat(64);
  const manifest = {
    id: "demo-app",
    name: "Demo App",
    version: "1.2.3",
    category: "Utility",
    shortDescription: "A test utility.",
    description: "Test application.",
    status: "published",
    compatibility: {
      windows: { available: true, architectures: ["x86_64"] },
      fedora: { available: false },
      nobara: { available: false }
    },
    packages: {
      windows: {
        url: "https://github.com/mazrouiradhwen12-art/lunar-platform/releases/download/v1.2.3/Lunar-Setup.exe",
        fileName: "Lunar-Setup.exe",
        size: 12345,
        sha256,
        releaseTag: "v1.2.3",
        assetId: 41,
        architectures: ["x86_64"]
      },
      rpm: {}
    }
  };
  const env = createEnv({ catalogApps: [{ manifest_json: JSON.stringify(manifest) }] });
  const response = await worker.fetch(new Request("https://lunar.example/api/catalog"), env);
  assert.equal(response.status, 200);
  const app = (await response.json()).apps[0];
  assert.equal(app.compatibility.windows.available, true);
  assert.equal(typeof app.packages.windows.size, "number");
  assert.equal(app.packages.windows.size, 12345);
  assert.equal(app.packages.windows.releaseTag, "v1.2.3");
  assert.equal(app.packages.windows.assetId, 41);
  assert.equal(app.packages.windows.url, "https://lunar.example/download/apps/demo-app/windows?sha256=" + sha256);
});


test("public catalog proxies same-origin media and rejects third-party image URLs", async () => {
  const origin = "https://lunar.example";
  const manifest = {
    id: "image-app", name: "Image App", developer: "Test Team",
    version: "1.0.0", category: "Grafica e design",
    shortDescription: "Image URL normalization test.", status: "published",
    graphics: {
      icon: origin + "/media/lunar-media/icon.png",
      banner: "https://cdn.example.test/banners/banner.webp?width=900",
      cover: "https://github.com/mazrouiradhwen12-art/lunar-platform/releases/download/lunar-media/cover.jpg",
      screenshots: [origin + "/media/lunar-media/screen.png", "https://cdn.example.test/screens/screen-2.webp"]
    },
    compatibility: { windows: { available: false }, fedora: { available: false }, nobara: { available: false } },
    packages: {}
  };
  const env = createEnv({ catalogApps: [{ manifest_json: JSON.stringify(manifest) }] });
  const response = await worker.fetch(new Request(origin + "/api/catalog"), env);
  assert.equal(response.status, 200);
  const app = (await response.json()).apps[0];
  assert.equal(app.graphics.icon, origin + "/media/lunar-media/icon.png");
  assert.equal(app.graphics.banner, "");
  assert.equal(app.graphics.cover, origin + "/media/lunar-media/cover.jpg");
  assert.deepEqual(app.graphics.screenshots, [origin + "/media/lunar-media/screen.png"]);
});

test("security headers apply to API and static assets without CORS or inline policy exceptions", async () => {
  const env = createEnv();
  env.ASSETS = { async fetch() { return new Response("<!doctype html><script src='/app.js'></script>"); } };
  const apiResponse = await worker.fetch(new Request("https://lunar.example/api/catalog", {
    headers: { Origin: "https://attacker.example" }
  }), env);
  const assetResponse = await worker.fetch(new Request("https://lunar.example/"), env);
  for (const response of [apiResponse, assetResponse]) {
    const csp = response.headers.get("Content-Security-Policy") || "";
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /style-src 'self'/);
    assert.match(csp, /connect-src 'self'/);
    assert.match(csp, /img-src 'self' blob:/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https:\/\//);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("X-Frame-Options"), "DENY");
  }
});

test("admin APIs reject requests without a session", async () => {
  const env = createEnv();
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps"), env);
  assert.equal(response.status, 401);
});

test("unauthenticated admin POST, PUT and DELETE always return 401 before Origin checking", async () => {
  const cases = [
    ["POST", "/api/admin/apps"],
    ["PUT", "/api/admin/apps/demo-app"],
    ["DELETE", "/api/admin/files/file-1"]
  ];
  for (const [method, path] of cases) {
    const response = await worker.fetch(new Request("https://lunar.example" + path, { method }), createEnv());
    assert.equal(response.status, 401, method + " " + path + " must require a session.");
  }
});

test("authenticated admin writes reject cross-origin requests", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: { Origin: "https://attacker.example", Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), env);
  assert.equal(response.status, 403);
});

test("creating an existing app ID returns 409 instead of overwriting it", async () => {
  const env = createEnv({ existingIds: ["demo-app"] });
  const cookie = await login(env);
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: {
      "Origin": "https://lunar.example",
      "Cookie": cookie,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      id: "demo-app",
      name: "Demo App",
      version: "1.0.0",
      category: "Utility",
      shortDescription: "A test utility.",
      description: "Test application",
      status: "draft"
    })
  }), env);

  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Esiste già un'applicazione/i);
  assert.equal(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_apps_v2")), false);
});


test("Lunar downloads expose only release assets with valid SHA-256 digests", async () => {
  const env = createEnv();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /releases\/latest$/);
    return Response.json({
      tag_name: "v2.0.0",
      published_at: "2026-12-19T09:00:00Z",
      assets: [
        {
          id: 1001,
          name: "Lunar-Setup.exe",
          browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/Lunar-Setup.exe",
          size: 1000,
          digest: "sha256:" + "a".repeat(64)
        },
        {
          id: 1002,
          name: "lunar-2.0.0-1.x86_64.rpm",
          browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/lunar-2.0.0-1.x86_64.rpm",
          size: 2000,
          digest: "sha256:" + "b".repeat(64)
        },
        {
          name: "lunar-2.0.0-1.arm64.rpm",
          browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/lunar-2.0.0-1.arm64.rpm",
          size: 1500,
          digest: "sha256:" + "c".repeat(64)
        },
        {
          name: "README.txt",
          browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/README.txt",
          size: 100,
          digest: "sha256:" + "d".repeat(64)
        },
        {
          name: "malformed.rpm",
          browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/malformed.rpm",
          size: 50,
          digest: ""
        }
      ]
    });
  };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/downloads/lunar"), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.version, "v2.0.0");
    assert.equal(data.windows.name, "Lunar-Setup.exe");
    assert.equal(data.windows.sha256, "a".repeat(64));
    assert.equal(data.rpm.name, "lunar-2.0.0-1.x86_64.rpm");
    assert.equal(data.rpm.sha256, "b".repeat(64));
    assert.equal(data.rpm.name, "lunar-2.0.0-1.x86_64.rpm");
    assert.equal(data.windows.name, "Lunar-Setup.exe");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Lunar downloads explain when the configured GitHub release is missing", async () => {
  const env = createEnv();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /releases\/latest$/);
    return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/downloads/lunar"), env);
    assert.equal(response.status, 404);
    assert.match((await response.json()).error, /Release GitHub non disponibile/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


function appUploadEnv(envName = "production") {
  const app = {
    id: "demo-app", name: "Demo App", version: "1.2.3", status: "draft",
    packages: { windows: {}, rpm: {} },
    compatibility: { windows: { available: false }, fedora: { available: false }, nobara: { available: false } }
  };
  const env = createEnv({ appRows: [{ id: "demo-app", manifest_json: JSON.stringify(app) }] });
  env.LUNAR_ENV = envName === "staging" ? "staging" : "production";
  env.APPS_REPOSITORY = envName === "staging"
    ? "mazrouiradhwen12-art/lunar-apps-staging"
    : "mazrouiradhwen12-art/lunar-apps";
  env.GITHUB_TOKEN = "github-write-token-for-test";
  return env;
}
function validRpmTestBytes(size = 128) {
  const bytes = new Uint8Array(size);
  bytes.set([0xed, 0xab, 0xee, 0xdb, 3, 0], 0);
  bytes.set([0x8e, 0xad, 0xe8, 0x01], 96);
  return bytes;
}
function rawPackageRequest(cookie, bytes, overrides = {}) {
  const headers = {
    Origin: "https://lunar.example",
    Cookie: cookie,
    "Content-Type": "application/octet-stream",
    "Content-Length": String(bytes.byteLength),
    "X-Lunar-App-Id": "demo-app",
    "X-Lunar-Platform": "rpm",
    "X-Lunar-File-Name": "demo.rpm",
    ...overrides
  };
  return new Request("https://lunar.example/api/admin/github/upload", { method: "POST", headers, body: bytes });
}
function mockPackageGitHub(expectedRepository, digestOverride = "", deleteStatus = 204, emptyRepository = false) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let emptyRepositoryInitialized = false;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || "GET", body: init.body });
    assert.ok(url.includes(expectedRepository), "All GitHub API calls must target the environment-specific app repository.");
    if (url === "https://api.github.com/repos/" + expectedRepository) return Response.json({ default_branch: "main" });
    if (url.endsWith("/branches/main")) return emptyRepository && !emptyRepositoryInitialized
      ? new Response("{}", { status: 404 })
      : Response.json({ name: "main" });
    if (url.endsWith("/contents/README.md") && init.method === "PUT") {
      emptyRepositoryInitialized = true;
      return Response.json({ content: { path: "README.md" } }, { status: 201 });
    }
    if (url.endsWith("/releases/tags/app-demo-app-v1.2.3")) return new Response("{}", { status: 404 });
    if (url.endsWith("/releases") && init.method === "POST") {
      return Response.json({
        tag_name: "app-demo-app-v1.2.3",
        html_url: "https://github.com/" + expectedRepository + "/releases/tag/app-demo-app-v1.2.3",
        upload_url: "https://uploads.github.com/repos/" + expectedRepository + "/releases/123/assets{?name,label}"
      });
    }
    if (url.startsWith("https://uploads.github.com/")) {
      assert.ok(init.body instanceof ReadableStream, "GitHub must receive a raw streaming request body.");
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      const digest = digestOverride || createHash("sha256").update(bytes).digest("hex");
      return Response.json({
        id: 777, name: "demo.rpm", size: bytes.byteLength, digest: "sha256:" + digest,
        content_type: "application/x-rpm"
      });
    }
    if (url.endsWith("/releases/assets/777") && init.method === "DELETE") return new Response(null, { status: deleteStatus });
    throw new Error("Unexpected GitHub request: " + url);
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

test("package uploads use the environment-specific apps repository, create a prerelease and store verified metadata", async () => {
  for (const [environment, repository] of [
    ["production", "mazrouiradhwen12-art/lunar-apps"],
    ["staging", "mazrouiradhwen12-art/lunar-apps-staging"]
  ]) {
    const env = appUploadEnv(environment);
    const cookie = await login(env);
    const mock = mockPackageGitHub(repository);
    try {
      const bytes = validRpmTestBytes();
      const expectedSha = createHash("sha256").update(bytes).digest("hex");
      const request = rawPackageRequest(cookie, bytes);
      assert.equal(request.headers.get("X-Lunar-SHA256"), null);
      assert.equal(request.headers.get("X-Lunar-File-Size"), null);
      const response = await worker.fetch(request, env);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.asset.releaseTag, "app-demo-app-v1.2.3");
      assert.match(data.asset.fileId, /^[0-9a-f-]{36}$/i);
      assert.equal(data.asset.sha256, expectedSha);
      const storedApp = JSON.parse(env.DB.appRows.get("demo-app").manifest_json);
      assert.deepEqual(storedApp.packages.rpm, { fileId: data.asset.fileId, architectures: [] });
      assert.deepEqual(env.DB.packageRefs, [{ app_id: "demo-app", file_id: data.asset.fileId, platform: "rpm" }]);
      const storedFile = env.DB.fileRows.get(data.asset.fileId);
      assert.equal(storedFile.github_asset_id, 777);
      assert.equal(storedFile.sha256, expectedSha);
      assert.equal(storedFile.status, "active");
      assert.equal(data.asset.url, "https://lunar.example/download/apps/demo-app/rpm?sha256=" + expectedSha);
      assert.ok(mock.calls.some(call => call.url.endsWith("/releases") && call.method === "POST"), "A per-app prerelease must be created.");
      assert.ok(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_files")), "The package must be registered in D1.");
      assert.ok(env.DB.executed.some(entry => entry.sql.startsWith("UPDATE lunar_apps_v2 SET manifest_json")), "The app manifest must be linked to the uploaded package.");
    } finally { mock.restore(); }
  }
});

test("admin package upload UI preserves fileId and auto-populates server metadata", async () => {
  const { readFile } = await import("node:fs/promises");
  const js = await readFile(new URL("../../website/app.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../../website/index.html", import.meta.url), "utf8");
  assert.match(js, /\$\$\("\[data-package-upload\]"\)\.forEach/);
  assert.match(js, /xhr\.withCredentials\s*=\s*true/);
  assert.match(js, /setField\(form, prefix \+ "FileId", asset\.fileId/);
  assert.match(js, /setField\(form, prefix \+ "Sha", asset\.sha256/);
  assert.match(js, /fileId: get\(prefix \+ "FileId"\)/);
  assert.match(html, /name="windowsFileId"/);
  assert.match(html, /name="rpmFileId"/);
});

test("draft apps can be saved without package URLs or checksums", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: { Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      id: "draft-without-package", name: "Draft Without Package", version: "1.0.0",
      category: "Utility", shortDescription: "Draft upload test.", description: "Save this draft before upload.",
      status: "draft", compatibility: { windows: { available: false }, fedora: { available: false }, nobara: { available: false } },
      packages: { windows: {}, rpm: {} }
    })
  }), env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).manifest.status, "draft");
  assert.ok(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_apps_v2")));
});

test("package upload initializes an empty private GitHub repository before creating its prerelease", async () => {
  const env = appUploadEnv("staging");
  const cookie = await login(env);
  const mock = mockPackageGitHub(env.APPS_REPOSITORY, "", 204, true);
  try {
    const bytes = validRpmTestBytes();
    const response = await worker.fetch(rawPackageRequest(cookie, bytes), env);
    assert.equal(response.status, 200);
    assert.ok(mock.calls.some(call => call.url.endsWith("/contents/README.md") && call.method === "PUT"), "An empty repository must be seeded through the Contents API.");
    assert.ok(!mock.calls.some(call => call.url.includes("/git/")), "The Git Database API must not be used.");
    assert.ok(mock.calls.some(call => call.url.endsWith("/releases") && call.method === "POST"));
  } finally { mock.restore(); }
});

test("package upload requires the environment write token and an approved app repository", async () => {
  const env = appUploadEnv();
  env.GITHUB_TOKEN = "";
  const cookie = await login(env);
  const bytes = validRpmTestBytes();
  const response = await worker.fetch(rawPackageRequest(cookie, bytes), env);
  assert.equal(response.status, 503);
});

test("package upload rejects a repository that belongs to a different or unknown environment", async () => {
  for (const [environment, repository] of [
    ["staging", "mazrouiradhwen12-art/lunar-apps"],
    ["production", "mazrouiradhwen12-art/lunar-apps-staging"],
    ["preview", "mazrouiradhwen12-art/lunar-apps"]
  ]) {
    const env = appUploadEnv();
    env.LUNAR_ENV = environment;
    env.APPS_REPOSITORY = repository;
    const cookie = await login(env);
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw new Error("GitHub must not be contacted."); };
    try {
      const bytes = validRpmTestBytes();
      const response = await worker.fetch(rawPackageRequest(cookie, bytes), env);
      assert.equal(response.status, 503);
      assert.equal(calls, 0);
    } finally { globalThis.fetch = originalFetch; }
  }
});

test("package upload rejects random data that only imitates the RPM lead magic", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("GitHub must not be contacted."); };
  try {
    const bytes = new Uint8Array(128);
    bytes.set([0xed, 0xab, 0xee, 0xdb], 0);
    const response = await worker.fetch(rawPackageRequest(cookie, bytes), env);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Struttura RPM/i);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("package upload rejects invalid magic bytes before contacting GitHub", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("GitHub must not be contacted."); };
  try {
    const response = await worker.fetch(rawPackageRequest(cookie, new Uint8Array([1, 2, 3, 4])), env);
    assert.equal(response.status, 400);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("package upload removes a GitHub asset when its digest differs from the browser SHA-256", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const mock = mockPackageGitHub(env.APPS_REPOSITORY, "b".repeat(64));
  try {
    const response = await worker.fetch(rawPackageRequest(cookie, validRpmTestBytes()), env);
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, /eliminato da GitHub/i);
    assert.ok(mock.calls.some(call => call.url.endsWith("/releases/assets/777") && call.method === "DELETE"));
  } finally { mock.restore(); }
});

test("package upload rejects a Content-Length mismatch before registering an asset in D1", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init = {}) => {
    calls++;
    const url = String(input);
    if (url.endsWith("/releases/tags/app-demo-app-v1.2.3")) return new Response("{}", { status: 404 });
    if (url === "https://api.github.com/repos/" + env.APPS_REPOSITORY) return Response.json({ default_branch: "main" });
    if (url.endsWith("/branches/main")) return Response.json({ name: "main" });
    if (url.endsWith("/releases") && init.method === "POST") return Response.json({ id: 1, upload_url: "https://uploads.github.com/repos/x/y/releases/1/assets{?name,label}" }, { status: 201 });
    if (url.startsWith("https://uploads.github.com/")) {
      await new Response(init.body).arrayBuffer().catch(() => {});
      throw new Error("Expected declared-size mismatch.");
    }
    throw new Error("Unexpected GitHub request: " + url);
  };
  try {
    const bytes = validRpmTestBytes();
    const response = await worker.fetch(rawPackageRequest(cookie, bytes, { "Content-Length": String(bytes.byteLength + 1) }), env);
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, /Content-Length/i);
    assert.ok(calls >= 4, "The release lookup/bootstrap and streamed upload should have been attempted.");
    assert.equal(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_files")), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("Worker upload routes do not parse multipart bodies or buffer complete files", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /request\.formData\s*\(/);
  assert.doesNotMatch(source, /file\.arrayBuffer\s*\(/);
  assert.doesNotMatch(source, /request\.arrayBuffer\s*\(/);
  assert.match(source, /request\.body\.getReader\(\)/);
  assert.match(source, /new ReadableStream/);
});

test("raw image upload validates raster magic bytes and registers the asset in D1", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || "GET" });
    if (url === "https://api.github.com/repos/" + env.APPS_REPOSITORY) return Response.json({ default_branch: "main" });
    if (url.endsWith("/branches/main")) return Response.json({ name: "main" });
    if (url.endsWith("/releases/tags/lunar-media")) return new Response("{}", { status: 404 });
    if (url.endsWith("/releases") && init.method === "POST") return Response.json({
      tag_name: "lunar-media",
      html_url: "https://github.com/" + env.APPS_REPOSITORY + "/releases/tag/lunar-media",
      upload_url: "https://uploads.github.com/repos/" + env.APPS_REPOSITORY + "/releases/456/assets{?name,label}"
    });
    if (url.startsWith("https://uploads.github.com/")) {
      assert.ok(init.body instanceof ReadableStream);
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      return Response.json({
        id: 888, name: "image.png", size: bytes.byteLength,
        digest: "sha256:" + createHash("sha256").update(bytes).digest("hex"),
        content_type: "image/png"
      });
    }
    throw new Error("Unexpected GitHub URL: " + url);
  };
  try {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]);
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
      method: "POST",
      headers: {
        Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "image/png",
        "Content-Length": "12", "X-Lunar-File-Name": "image.png", "X-Lunar-Release-Tag": "lunar-media"
      },
      body: bytes
    }), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.match(data.asset.url, /\/media\/lunar-media\//);
    const imageInsert = env.DB.executed.find(entry => entry.sql.includes("'image'") && entry.sql.startsWith("INSERT INTO lunar_files"));
    assert.ok(imageInsert, "Image metadata must be stored in D1.");
    assert.match(String(imageInsert.values[7]), /^[a-f0-9]{64}$/);
  } finally { globalThis.fetch = originalFetch; }
});

test("image size mismatch with failed GitHub deletion is persisted for reconciliation", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://api.github.com/repos/" + env.APPS_REPOSITORY) return Response.json({ default_branch: "main" });
    if (url.endsWith("/branches/main")) return Response.json({ name: "main" });
    if (url.endsWith("/releases/tags/lunar-media")) return new Response("{}", { status: 404 });
    if (url.endsWith("/releases") && init.method === "POST") return Response.json({
      tag_name: "lunar-media",
      html_url: "https://github.com/" + env.APPS_REPOSITORY + "/releases/tag/lunar-media",
      upload_url: "https://uploads.github.com/repos/" + env.APPS_REPOSITORY + "/releases/456/assets{?name,label}"
    });
    if (url.startsWith("https://uploads.github.com/")) {
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      return Response.json({ id: 889, name: "image.png", size: bytes.byteLength + 1, content_type: "image/png" });
    }
    if (url.endsWith("/releases/assets/889") && init.method === "DELETE") return new Response(null, { status: 500 });
    throw new Error("Unexpected GitHub URL: " + url);
  };
  try {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]);
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
      method: "POST",
      headers: {
        Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "image/png",
        "Content-Length": "12", "X-Lunar-File-Name": "image.png", "X-Lunar-Release-Tag": "lunar-media"
      },
      body: bytes
    }), env);
    assert.equal(response.status, 422);
    assert.equal((await response.json()).reconciliation, true);
    const row = env.DB.executed.find(entry => entry.sql.includes("'reconciliation'") && entry.sql.includes("'image'"));
    assert.ok(row, "The orphaned GitHub image must remain visible in D1.");
    assert.equal(row.values[3], 889);
    assert.match(String(row.values[7]), /^[a-f0-9]{64}$/);
  } finally { globalThis.fetch = originalFetch; }
});

test("raw image upload rejects SVG and invalid raster signatures", async () => {
  const env = appUploadEnv();
  const cookie = await login(env);
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
    method: "POST",
    headers: {
      Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "image/svg+xml",
      "Content-Length": "12", "X-Lunar-File-Name": "fake.svg", "X-Lunar-Release-Tag": "lunar-media"
    },
    body: new Uint8Array(12)
  }), env);
  assert.equal(response.status, 400);
});

test("admin file dashboard returns D1 registry metadata", async () => {
  const file = {
    id: "file-1", github_repository: "mazrouiradhwen12-art/lunar-apps",
    github_asset_id: 77, file_name: "demo.rpm", file_kind: "package",
    platform: "rpm", size_bytes: 4096, status: "active", download_count: 12
  };
  const env = createEnv({ fileRows: [file] });
  const cookie = await login(env);
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/files", {
    headers: { Cookie: cookie }
  }), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.files[0].file_name, "demo.rpm");
  assert.equal(data.files[0].download_count, 12);
});

test("image deletion is blocked when a draft or published app references its media URL", async () => {
  const image = {
    id: "image-file-id",
    github_repository: "mazrouiradhwen12-art/lunar-apps",
    release_tag: "lunar-media",
    github_asset_id: 818,
    file_name: "test-app-icon.png",
    content_type: "image/png",
    file_kind: "image",
    platform: null,
    size_bytes: 4096,
    sha256: "c".repeat(64),
    app_id: null,
    status: "active"
  };
  const manifest = {
    id: "test-app",
    name: "Test App",
    graphics: { icon: "https://lunar.example/media/lunar-media/test-app-icon.png" }
  };
  const env = createEnv({
    fileRows: [image],
    appRows: [{ id: "test-app", status: "draft", manifest_json: JSON.stringify(manifest) }],
    mediaRefs: [{ app_id: "test-app", file_id: "image-file-id" }]
  });
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("Image must not be deleted while referenced."); };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/image-file-id", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 409);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("file deletion is blocked when a published manifest references its D1 fileId", async () => {
  const manifest = { packages: { windows: {}, rpm: { fileId: "file-linked-uuid" } } };
  const env = createEnv({
    fileRows: [{
      id: "file-linked-uuid", github_repository: "mazrouiradhwen12-art/lunar-apps",
      github_asset_id: 177, app_id: "demo-app", platform: "rpm", file_kind: "package", status: "active"
    }],
    appRows: [{ id: "demo-app", status: "published", manifest_json: JSON.stringify(manifest) }],
    packageRefs: [{ app_id: "demo-app", file_id: "file-linked-uuid", platform: "rpm" }]
  });
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("In-use package must not be deleted."); };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/file-linked-uuid", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 409);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("saving an app manifest creates a durable D1 reference for its uploaded icon", async () => {
  const image = {
    id: "icon-image-id",
    github_repository: "mazrouiradhwen12-art/lunar-apps",
    release_tag: "lunar-media",
    github_asset_id: 828,
    file_name: "test-app-icon.png",
    content_type: "image/png",
    file_kind: "image",
    platform: null,
    size_bytes: 4096,
    sha256: "d".repeat(64),
    app_id: null,
    status: "active"
  };
  const env = createEnv({ fileRows: [image] });
  const cookie = await login(env);
  const manifest = {
    id: "icon-linked-app", name: "Icon Linked App", developer: "Test Team",
    version: "1.0.0", category: "Utility", shortDescription: "Image reference test.",
    graphics: { icon: "https://lunar.example/media/lunar-media/test-app-icon.png" },
    compatibility: { windows: { available: false }, fedora: { available: false }, nobara: { available: false } },
    packages: {}, status: "draft"
  };
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: { Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(manifest)
  }), env);
  assert.equal(response.status, 200);
  assert.deepEqual(env.DB.mediaRefs, [{ app_id: "icon-linked-app", file_id: "icon-image-id" }]);
});

test("published apps require developer and icon and default title/subtitle from name and short description", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const base = {
    id: "publish-metadata", name: "Publish Metadata", version: "1.2.3",
    category: "Utility", shortDescription: "Short description required for the store.",
    compatibility: { windows: { available: true, architectures: ["x86_64"] }, fedora: { available: false }, nobara: { available: false } },
    packages: { windows: { url: "https://downloads.example.test/setup.exe", fileName: "setup.exe", size: 1024, sha256: "a".repeat(64), architectures: ["x86_64"] } },
    status: "published"
  };
  const missing = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: { Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(base)
  }), env);
  assert.equal(missing.status, 400);

  const complete = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: { Origin: "https://lunar.example", Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ ...base, developer: "Lunar Test Team", graphics: { icon: "https://github.com/mazrouiradhwen12-art/lunar-apps/releases/download/v1/icon.png" } })
  }), env);
  assert.equal(complete.status, 200);
  const result = await complete.json();
  assert.equal(result.manifest.title, "Publish Metadata");
  assert.equal(result.manifest.subtitle, "Short description required for the store.");
});

test("public catalog generates install guides from the real D1 file metadata", async () => {
  const fileId = "11111111-1111-4111-8111-111111111111";
  const manifest = {
    id: "test-app", name: "Test App", developer: "Test Team", category: "Utility",
    version: "1.0.0", shortDescription: "Catalog guide fixture.", status: "published",
    compatibility: { windows: { available: false }, fedora: { available: true }, nobara: { available: true } },
    packages: { windows: {}, rpm: { fileId, architectures: ["x86_64"] } }
  };
  const file = {
    id: fileId, github_repository: "mazrouiradhwen12-art/lunar-apps", release_tag: "test-app-v1.0.0",
    github_asset_id: 991, file_name: "test-app-1.0.0.rpm", content_type: "application/x-rpm",
    file_kind: "package", platform: "rpm", size_bytes: 4096,
    sha256: "b".repeat(64), app_id: "test-app", status: "active"
  };
  const env = createEnv({ catalogApps: [{ manifest_json: JSON.stringify(manifest) }], fileRows: [file] });
  const response = await worker.fetch(new Request("https://lunar.example/api/catalog"), env);
  assert.equal(response.status, 200);
  const app = (await response.json()).apps[0];
  assert.equal(app.title, "Test App");
  assert.equal(app.subtitle, "Catalog guide fixture.");
  assert.equal(app.packages.rpm.fileName, "test-app-1.0.0.rpm");
  assert.match(app.guides.linuxGui.instructions, /test-app-1\.0\.0\.rpm/);
  assert.deepEqual(app.guides.terminal.commands, ["sudo dnf install './test-app-1.0.0.rpm'"]);
});

test("file deletion is blocked while a package is linked to a published app", async () => {
  const manifest = { packages: { windows: {}, rpm: { assetId: 77 } } };
  const env = createEnv({
    fileRows: [{ id: "file-1", github_repository: "mazrouiradhwen12-art/lunar-apps", github_asset_id: 77, app_id: "demo-app", file_kind: "package" }],
    appRows: [{ id: "demo-app", status: "published", manifest_json: JSON.stringify(manifest) }]
  });
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("Published package must not be deleted."); };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/file-1", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 409);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("file deletion is blocked when a published manifest references an asset with a missing app_id", async () => {
  const manifest = { packages: { windows: {}, rpm: { assetId: 90 } } };
  const env = createEnv({
    fileRows: [{ id: "file-legacy", github_repository: "mazrouiradhwen12-art/lunar-apps", github_asset_id: 90, app_id: null, file_kind: "package" }],
    catalogApps: [{ manifest_json: JSON.stringify(manifest) }]
  });
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("Published package must not be deleted."); };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/file-legacy", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 409);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("file deletion cannot cross from staging into the production GitHub repository", async () => {
  const env = createEnv({
    fileRows: [{ id: "file-cross-env", github_repository: "mazrouiradhwen12-art/lunar-apps", github_asset_id: 91, app_id: null, file_kind: "image" }]
  });
  env.LUNAR_ENV = "staging";
  env.APPS_REPOSITORY = "mazrouiradhwen12-art/lunar-apps-staging";
  env.GITHUB_TOKEN = "github-staging-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("Cross-environment deletion must be blocked."); };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/file-cross-env", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 403);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("orphaned file deletion removes GitHub asset and D1 registry row", async () => {
  const env = createEnv({
    fileRows: [{ id: "file-2", github_repository: "mazrouiradhwen12-art/lunar-apps", github_asset_id: 88, app_id: null }]
  });
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let deletedUrl = "";
  globalThis.fetch = async input => {
    deletedUrl = String(input);
    return new Response(null, { status: 204 });
  };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/file-2", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 200);
    assert.ok(deletedUrl.endsWith("/repos/mazrouiradhwen12-art/lunar-apps/releases/assets/88"));
    assert.ok(env.DB.executed.some(entry => entry.sql.startsWith("DELETE FROM lunar_files")));
  } finally { globalThis.fetch = originalFetch; }
});

test("GitHub deletion network failures mark the file for reconciliation", async () => {
  const env = createEnv({
    fileRows: [{ id: "file-3", github_repository: "mazrouiradhwen12-art/lunar-apps", github_asset_id: 99, app_id: null }]
  });
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network unavailable"); };
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/files/file-3", {
      method: "DELETE", headers: { Origin: "https://lunar.example", Cookie: cookie }
    }), env);
    assert.equal(response.status, 502);
    assert.ok(env.DB.executed.some(entry => entry.sql.includes("status='reconciliation'")));
  } finally { globalThis.fetch = originalFetch; }
});

test("published catalog rejects Fedora/Nobara availability without an RPM even when Windows is packaged", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const manifest = {
    id: "linux-without-rpm",
    name: "Linux Without RPM",
    version: "1.0.0",
    category: "Utility",
    developer: "Test Team",
    shortDescription: "Manifest di prova.",
    description: "Test manifest",
    graphics: { icon: "https://github.com/mazrouiradhwen12-art/lunar-apps/releases/download/test/icon.png" },
    status: "published",
    compatibility: {
      windows: { available: true },
      fedora: { available: true },
      nobara: { available: true }
    },
    packages: {
      windows: {
        url: "https://downloads.example.test/windows.exe",
        fileName: "windows.exe",
        size: "1024",
        sha256: "a".repeat(64)
      },
      rpm: {}
    }
  };
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: {
      "Origin": "https://lunar.example",
      "Cookie": cookie,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(manifest)
  }), env);
  assert.equal(response.status, 400);
  assert.ok((await response.json()).error.includes("Fedora/Nobara"));
  assert.equal(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_apps_v2")), false);
});

test("published catalog rejects Windows availability without an EXE even when an RPM is packaged", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const manifest = {
    id: "windows-without-exe",
    name: "Windows Without EXE",
    developer: "Test Team",
    shortDescription: "Windows package validation test.",
    graphics: { icon: "https://github.com/mazrouiradhwen12-art/lunar-apps/releases/download/test/icon.png" },
    version: "1.0.0",
    category: "Utility",
    description: "Test manifest",
    status: "published",
    compatibility: {
      windows: { available: true },
      fedora: { available: true },
      nobara: { available: false }
    },
    packages: {
      windows: {},
      rpm: {
        url: "https://downloads.example.test/package.rpm",
        fileName: "package.rpm",
        size: "1024",
        sha256: "b".repeat(64)
      }
    }
  };
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: {
      "Origin": "https://lunar.example",
      "Cookie": cookie,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(manifest)
  }), env);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Windows.*EXE/i);
  assert.equal(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_apps_v2")), false);
});


test("catalog rejects non-semver versions, unknown categories, and missing short descriptions", async () => {
  const cases = [
    { version: "v1.2", category: "Utility", shortDescription: "Descrizione breve." },
    { version: "1.2.3", category: "Categoria inventata", shortDescription: "Descrizione breve." },
    { version: "1.2.3", category: "Utility", shortDescription: " " }
  ];
  for (let index = 0; index < cases.length; index++) {
    const env = createEnv();
    const cookie = await login(env);
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "invalid-manifest-" + index,
        name: "Invalid Manifest",
        version: cases[index].version,
        category: cases[index].category,
        shortDescription: cases[index].shortDescription,
        description: "Valid full description.",
        status: "draft"
      })
    }), env);
    assert.equal(response.status, 400);
    assert.equal(env.DB.executed.some(entry => entry.sql.startsWith("INSERT INTO lunar_apps_v2")), false);
  }
});

test("catalog rejects non-numeric or non-positive package sizes", async () => {
  for (const size of ["25 MB", "0", "-1", "1.5", null]) {
    const env = createEnv();
    const cookie = await login(env);
    const manifest = {
      id: "bad-size",
      name: "Bad Size",
      version: "1.0.0",
      category: "Utility",
      shortDescription: "Package size test.",
      description: "Valid full description.",
      status: "draft",
      packages: {
        windows: {
          url: "https://downloads.example.test/setup.exe",
          fileName: "setup.exe",
          size,
          sha256: "a".repeat(64)
        }
      }
    };
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie, "Content-Type": "application/json" },
      body: JSON.stringify(manifest)
    }), env);
    assert.equal(response.status, 400, "Invalid size should be rejected: " + String(size));
  }
});

test("catalog rejects duplicate and unsupported architecture entries", async () => {
  for (const architectures of [["x64", "amd64"], ["sparc"], ["x86_64", "x86_64"]]) {
    const env = createEnv();
    const cookie = await login(env);
    const manifest = {
      id: "duplicate-architectures",
      name: "Duplicate Architectures",
      version: "1.0.0",
      category: "Utility",
      shortDescription: "Architecture validation test.",
      description: "Valid full description.",
      status: "draft",
      compatibility: { windows: { architectures } }
    };
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie, "Content-Type": "application/json" },
      body: JSON.stringify(manifest)
    }), env);
    assert.equal(response.status, 400);
  }
});

test("manifest normalization removes placeholder guides and empty troubleshooting rows", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const manifest = {
    id: "guide-cleanup",
    name: "Guide Cleanup",
    version: "1.0.0",
    category: "Utility",
    shortDescription: "Placeholder guide test.",
    description: "Valid full description.",
    status: "draft",
    guides: {
      windows: { instructions: "Coming soon..." },
      wine: { instructions: "   " },
      linuxGui: { instructions: "Install using the software center." },
      terminal: { commands: ["COMING SOON", "sudo dnf install ./demo.rpm"] },
      troubleshooting: [
        { problem: "Coming soon", solution: "Coming soon" },
        { problem: "Cannot start", solution: "Check dependencies" }
      ]
    }
  };
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: { "Origin": "https://lunar.example", "Cookie": cookie, "Content-Type": "application/json" },
    body: JSON.stringify(manifest)
  }), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.manifest.guides.windows.instructions, "");
  assert.equal(data.manifest.guides.wine.instructions, "");
  assert.deepEqual(data.manifest.guides.terminal.commands, ["sudo dnf install ./demo.rpm"]);
  assert.deepEqual(data.manifest.guides.troubleshooting, [{ problem: "Cannot start", solution: "Check dependencies" }]);
});
