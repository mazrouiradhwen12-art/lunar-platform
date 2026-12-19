import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class FakeD1 {
  constructor({ fail = false, existingIds = [], catalogApps = [] } = {}) {
    this.fail = fail;
    this.existingIds = new Set(existingIds);
    this.catalogApps = catalogApps;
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
        if (sql.includes("SELECT id FROM lunar_apps_v2 WHERE id = ?")) {
          const id = this.values[0];
          return db.existingIds.has(id) ? { id } : null;
        }
        return null;
      },
      async all() {
        if (db.fail) throw new Error("D1 unavailable");
        if (sql.includes("SELECT manifest_json FROM lunar_apps_v2 WHERE status = 'published'")) {
          return { results: db.catalogApps };
        }
        return { results: [] };
      },
      async run() {
        if (db.fail) throw new Error("D1 unavailable");
        db.executed.push({ sql, values: this.values });
        return { success: true };
      }
    };
    return statement;
  }
}

function createEnv(options = {}) {
  return {
    DB: new FakeD1(options),
    ADMIN_TOKEN: "lunar-test-admin-token-0123456789",
    SESSION_SECRET: "lunar-test-session-secret-0123456789",
    GITHUB_READ_TOKEN: "gh-read-test-token"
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
  return setCookie.split(";")[0];
}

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


test("public catalog preserves uploaded Worker media URLs and approved HTTPS image URLs", async () => {
  const origin = "https://lunar.example";
  const sha256 = "a".repeat(64);
  const manifest = {
    id: "image-app",
    name: "Image App",
    version: "1.0.0",
    category: "Grafica e design",
    shortDescription: "Image URL normalization test.",
    description: "Test application.",
    status: "published",
    graphics: {
      icon: origin + "/media/lunar-media/icon.png",
      banner: "https://cdn.example.test/banners/banner.webp?width=900",
      cover: "https://github.com/mazrouiradhwen12-art/lunar-platform/releases/download/lunar-media/cover.jpg",
      screenshots: [
        origin + "/media/lunar-media/screen.png",
        "https://cdn.example.test/screens/screen-2.webp"
      ]
    },
    compatibility: { windows: { available: false }, fedora: { available: false }, nobara: { available: false } },
    packages: {}
  };
  const env = createEnv({ catalogApps: [{ manifest_json: JSON.stringify(manifest) }] });
  const response = await worker.fetch(new Request(origin + "/api/catalog"), env);
  assert.equal(response.status, 200);
  const app = (await response.json()).apps[0];
  assert.equal(app.graphics.icon, origin + "/media/lunar-media/icon.png");
  assert.equal(app.graphics.banner, "https://cdn.example.test/banners/banner.webp?width=900");
  assert.equal(app.graphics.cover, origin + "/media/lunar-media/cover.jpg");
  assert.deepEqual(app.graphics.screenshots, [
    origin + "/media/lunar-media/screen.png",
    "https://cdn.example.test/screens/screen-2.webp"
  ]);
});

test("admin APIs reject requests without a session", async () => {
  const env = createEnv();
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps"), env);
  assert.equal(response.status, 401);
});

test("admin writes reject cross-origin requests", async () => {
  const env = createEnv();
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/apps", {
    method: "POST",
    headers: {
      "Origin": "https://attacker.example",
      "Content-Type": "application/json"
    },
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


test("staging blocks package and image uploads even when a write token is present", async () => {
  const env = createEnv();
  env.LUNAR_ENV = "staging";
  env.GITHUB_TOKEN = "must-not-be-used-in-staging";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  let githubCalls = 0;
  globalThis.fetch = async () => { githubCalls++; throw new Error("Staging must not call GitHub write APIs."); };
  try {
    const packageForm = new FormData();
    packageForm.set("tag", "v2.0.0");
    packageForm.set("file", new Blob([new Uint8Array([0xed, 0xab, 0xee, 0xdb])]), "demo.rpm");
    const packageResponse = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
      method: "POST", headers: { "Origin": "https://lunar.example", "Cookie": cookie }, body: packageForm
    }), env);
    assert.equal(packageResponse.status, 403);
    const imageResponse = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
      method: "POST", headers: { "Origin": "https://lunar.example", "Cookie": cookie }, body: new FormData()
    }), env);
    assert.equal(imageResponse.status, 403);
    assert.equal(githubCalls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("admin package upload requires a server-side GitHub write token", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const form = new FormData();
  form.set("tag", "v2.0.0");
  form.set("file", new Blob([new Uint8Array([0xed, 0xab, 0xee, 0xdb, 1, 2, 3, 4])]), "demo.rpm");
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
    method: "POST",
    headers: { "Origin": "https://lunar.example", "Cookie": cookie },
    body: form
  }), env);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /GITHUB_TOKEN/i);
});

test("admin package upload sends the file to the existing GitHub release and returns SHA-256", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || "GET", headers: init.headers, body: init.body });
    if (url.endsWith("/releases/tags/v2.0.0")) {
      return Response.json({
        tag_name: "v2.0.0",
        html_url: "https://github.com/example/lunar/releases/tag/v2.0.0",
        upload_url: "https://uploads.github.com/repos/example/lunar/releases/123/assets{?name,label}"
      });
    }
    if (url.startsWith("https://uploads.github.com/")) {
      assert.equal(init.method, "POST");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer github-write-token-for-test");
      assert.equal(new Headers(init.headers).get("Content-Type"), "application/octet-stream");
      assert.ok(init.body instanceof ReadableStream, "GitHub upload must stream the File body instead of buffering it.");
      return Response.json({
        name: "demo.rpm",
        size: 12,
        digest: "sha256:" + "a".repeat(64),
        browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/demo.rpm",
        content_type: "application/x-rpm"
      });
    }
    throw new Error("Unexpected GitHub URL: " + url);
  };
  try {
    const form = new FormData();
    form.set("tag", "v2.0.0");
    form.set("file", new Blob([new Uint8Array([0xed, 0xab, 0xee, 0xdb, 1, 2, 3, 4])]), "demo.rpm");
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie },
      body: form
    }), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.asset.name, "demo.rpm");
    assert.equal(data.asset.sha256, "a".repeat(64));
    assert.equal(data.asset.url, "https://lunar.example/download/release/v2.0.0/demo.rpm");
    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("admin package upload obtains SHA-256 only from the GitHub release asset digest", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  const calls = [];
  let releaseReads = 0;
  const release = {
    tag_name: "v2.0.0",
    html_url: "https://github.com/example/lunar/releases/tag/v2.0.0",
    upload_url: "https://uploads.github.com/repos/example/lunar/releases/123/assets{?name,label}"
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/releases/tags/v2.0.0") && !init.method) {
      releaseReads++;
      if (releaseReads === 1) return Response.json({ ...release, assets: [] });
      return Response.json({
        ...release,
        assets: [{ id: 777, name: "digest-from-release.rpm", size: 12, digest: "sha256:" + "c".repeat(64) }]
      });
    }
    if (url.startsWith("https://uploads.github.com/")) {
      return Response.json({
        id: 777,
        name: "digest-from-release.rpm",
        size: 12,
        digest: null,
        browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/digest-from-release.rpm",
        content_type: "application/x-rpm"
      });
    }
    throw new Error("Unexpected GitHub URL: " + url);
  };
  try {
    const form = new FormData();
    form.set("tag", "v2.0.0");
    form.set("file", new Blob([new Uint8Array([0xed, 0xab, 0xee, 0xdb, 1, 2, 3, 4])]), "digest-from-release.rpm");
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie },
      body: form
    }), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.asset.sha256, "c".repeat(64));
    assert.equal(calls.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test("package upload enforces the 75 MB cap and streams the File body", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.ok(source.includes("const maxBytes = 75 * 1024 * 1024;"));
  assert.ok(source.indexOf("requestLength > maxBytes + 1024 * 1024") < source.indexOf("request.formData()"), "Content-Length must be checked before multipart parsing.");
  assert.ok(source.includes("body: file.stream()"));
  assert.ok(!source.includes("const bytes = await file.arrayBuffer()"));
});

test("admin package upload rejects files outside EXE and RPM formats", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const form = new FormData();
  form.set("tag", "v2.0.0");
  form.set("file", new Blob(["not a package"]), "notes.txt");
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
    method: "POST",
    headers: { "Origin": "https://lunar.example", "Cookie": cookie },
    body: form
  }), env);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /estensione \.exe o \.rpm/i);
});

test("admin image upload requires the server-side GitHub token", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const form = new FormData();
  form.set("tag", "v2.0.0");
  form.set("file", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" }), "icon.png");
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
    method: "POST",
    headers: { "Origin": "https://lunar.example", "Cookie": cookie },
    body: form
  }), env);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /GITHUB_TOKEN/i);
});

test("admin image upload stores a raster asset in an existing GitHub release", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/releases/tags/v2.0.0")) {
      return Response.json({
        tag_name: "v2.0.0",
        html_url: "https://github.com/example/lunar/releases/tag/v2.0.0",
        upload_url: "https://uploads.github.com/repos/example/lunar/releases/123/assets{?name,label}"
      });
    }
    if (url.startsWith("https://uploads.github.com/")) {
      assert.equal(init.method, "POST");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer github-write-token-for-test");
      assert.equal(new Headers(init.headers).get("Content-Type"), "image/png");
      assert.ok(init.body instanceof ReadableStream, "Image upload must stream the File body instead of buffering it.");
      return Response.json({
        name: "icon.png",
        size: 3,
        browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/icon.png",
        content_type: "image/png"
      });
    }
    throw new Error("Unexpected GitHub URL: " + url);
  };
  try {
    const form = new FormData();
    form.set("tag", "v2.0.0");
    form.set("file", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" }), "icon.png");
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie },
      body: form
    }), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.asset.name, "icon.png");
    assert.equal(data.asset.url, "https://lunar.example/media/v2.0.0/icon.png");
    assert.equal(data.asset.contentType, "image/png");
    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("admin image upload rejects SVG and non-image file extensions", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const form = new FormData();
  form.set("tag", "v2.0.0");
  form.set("file", new Blob(["<svg/>"], { type: "image/svg+xml" }), "icon.svg");
  const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
    method: "POST",
    headers: { "Origin": "https://lunar.example", "Cookie": cookie },
    body: form
  }), env);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /SVG non è ammesso/i);
});

test("admin image upload creates the dedicated Lunar media release when it does not exist", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/releases/tags/lunar-media")) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (url.endsWith("/releases")) {
      assert.equal(init.method, "POST");
      const body = JSON.parse(init.body);
      assert.equal(body.tag_name, "lunar-media");
      assert.equal(body.prerelease, true);
      return Response.json({
        tag_name: "lunar-media",
        html_url: "https://github.com/example/lunar/releases/tag/lunar-media",
        upload_url: "https://uploads.github.com/repos/example/lunar/releases/456/assets{?name,label}"
      });
    }
    if (url.startsWith("https://uploads.github.com/")) {
      return Response.json({
        name: "logo.png",
        size: 3,
        browser_download_url: "https://github.com/example/lunar/releases/download/lunar-media/logo.png",
        content_type: "image/png"
      });
    }
    throw new Error("Unexpected GitHub URL: " + url);
  };
  try {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" }), "logo.png");
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/image", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie },
      body: form
    }), env);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.release.tag, "lunar-media");
    assert.equal(data.asset.url, "https://lunar.example/media/lunar-media/logo.png");
    assert.equal(calls.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("admin upload rejects an EXE whose first bytes are not MZ", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("GitHub must not be contacted for an invalid EXE"); };
  try {
    const form = new FormData();
    form.set("tag", "v2.0.0");
    form.set("file", new Blob([new Uint8Array([0x00, 0x01, 0x02, 0x03])]), "invalid.exe");
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie },
      body: form
    }), env);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /MZ/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("admin upload rejects an RPM whose first bytes are not ED AB EE DB", async () => {
  const env = createEnv();
  env.GITHUB_TOKEN = "github-write-token-for-test";
  const cookie = await login(env);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("GitHub must not be contacted for an invalid RPM"); };
  try {
    const form = new FormData();
    form.set("tag", "v2.0.0");
    form.set("file", new Blob([new Uint8Array([0x7f, 0x45, 0x4c, 0x46])]), "invalid.rpm");
    const response = await worker.fetch(new Request("https://lunar.example/api/admin/github/upload", {
      method: "POST",
      headers: { "Origin": "https://lunar.example", "Cookie": cookie },
      body: form
    }), env);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /RPM|ED AB EE DB/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("published catalog rejects Fedora/Nobara availability without an RPM even when Windows is packaged", async () => {
  const env = createEnv();
  const cookie = await login(env);
  const manifest = {
    id: "linux-without-rpm",
    name: "Linux Without RPM",
    version: "1.0.0",
    category: "Utility",
    shortDescription: "Manifest di prova.",
    description: "Test manifest",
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
    shortDescription: "Windows package validation test.",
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
