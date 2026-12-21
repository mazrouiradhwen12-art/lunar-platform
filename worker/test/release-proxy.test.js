import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { lunarMetadata, releaseDownload } from "../src/release-proxy.js";

const digest = "a".repeat(64);
const asset = {
  id: 41,
  name: "Lunar-Setup.exe",
  size: 100,
  digest: "sha256:" + digest,
  content_type: "application/x-msdownload"
};

function latestRelease(overrides = {}) {
  return {
    tag_name: "v3.0.0",
    published_at: "2026-12-19T10:00:00Z",
    assets: [{ ...asset, ...overrides }]
  };
}

function withCache() {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");
  const calls = { assetPuts: 0 };
  const cache = {
    async match() { return undefined; },
    async put(request) {
      if (String(request.url).includes("/__lunar_asset_cache__/")) calls.assetPuts++;
    }
  };
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    writable: true,
    value: { default: cache }
  });
  return {
    calls,
    restore() {
      if (descriptor) Object.defineProperty(globalThis, "caches", descriptor);
      else delete globalThis.caches;
    }
  };
}

function withFetch(handler) {
  const previous = globalThis.fetch;
  globalThis.fetch = handler;
  return () => { globalThis.fetch = previous; };
}

const env = {
  GITHUB_READ_TOKEN: "test-read-" + randomUUID(),
  APPS_REPOSITORY: "mazrouiradhwen12-art/lunar-apps",
  LUNAR_ENV: "production"
};

test("application release reads cannot cross the configured Lunar environment", async () => {
  for (const [LUNAR_ENV, APPS_REPOSITORY] of [
    ["staging", "mazrouiradhwen12-art/lunar-apps"],
    ["production", "mazrouiradhwen12-art/lunar-apps-staging"],
    ["unknown", "mazrouiradhwen12-art/lunar-apps"]
  ]) {
    await assert.rejects(
      () => releaseDownload(
        new Request("https://lunar.example/download/apps/demo-app/rpm?sha256=" + digest),
        { ...env, LUNAR_ENV, APPS_REPOSITORY }
      ),
      /ambiente Lunar/i
    );
  }
});

test("public GitHub release metadata is readable without a GitHub secret", async () => {
  const restoreFetch = withFetch(async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(new Headers(init.headers).get("Authorization"), null);
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await lunarMetadata(new Request("https://lunar.example/api/downloads/lunar"), {});
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.windows.name, "Lunar-Setup.exe");
    assert.equal(data.windows.sha256, digest);
  } finally {
    restoreFetch();
  }
});
test("staging read PAT is never sent to the public Lunar releases repository", async () => {
  const restoreFetch = withFetch(async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/repos/mazrouiradhwen12-art/lunar-platform/releases/latest");
    assert.equal(new Headers(init.headers).get("Authorization"), null);
    return Response.json(latestRelease());
  });
  try {
    const response = await lunarMetadata(new Request("https://lunar.example/api/downloads/lunar"), {
      GITHUB_READ_TOKEN: "test-read-" + randomUUID(),
      LUNAR_ENV: "staging",
      APPS_REPOSITORY: "mazrouiradhwen12-art/lunar-apps-staging"
    });
    assert.equal(response.status, 200);
  } finally { restoreFetch(); }
});

test("release proxy never falls back to the legacy write token", async () => {
  const restoreFetch = withFetch(async (input, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"), null);
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await lunarMetadata(new Request("https://lunar.example/api/downloads/lunar"), {
      GITHUB_TOKEN: "test-write-" + randomUUID()
    });
    assert.equal(response.status, 200);
  } finally { restoreFetch(); }
});

test("release proxy resolves new package fileId references from lunar_files", async () => {
  const sha = "c".repeat(64);
  const manifest = {
    packages: { rpm: { fileId: "file-uuid" } },
    compatibility: { windows: { available: false }, fedora: { available: true }, nobara: { available: false } }
  };
  const db = {
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("SELECT manifest_json FROM lunar_apps_v2")) return { manifest_json: JSON.stringify(manifest) };
          if (sql.includes("FROM lunar_files WHERE id=?")) return {
            github_repository: "mazrouiradhwen12-art/lunar-apps",
            release_tag: "app-demo-v1.0.0", github_asset_id: 44, file_name: "demo.rpm",
            size_bytes: 10, sha256: sha, app_id: "demo", platform: "rpm",
            file_kind: "package", status: "active"
          };
          return null;
        },
        async run() { return { success: true }; }
      };
    }
  };
  const testEnv = { ...env, DB: db };
  const restoreFetch = withFetch(async (input, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer " + env.GITHUB_READ_TOKEN);
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/tags/app-demo-v1.0.0")) return Response.json({
      tag_name: "app-demo-v1.0.0",
      assets: [{ id: 44, name: "demo.rpm", size: 10, digest: "sha256:" + sha }]
    });
    if (url.pathname.endsWith("/releases/assets/44")) return new Response("0123456789", {
      status: 200, headers: { "Content-Type": "application/octet-stream", "Content-Length": "10" }
    });
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/apps/demo/rpm?sha256=" + sha),
      testEnv
    );
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "0123456789");
  } finally { restoreFetch(); }
});

test("release proxy rejects redirect targets outside the fixed host allowlist", async () => {
  const calls = [];
  const restoreFetch = withFetch(async (input) => {
    const url = new URL(String(input));
    calls.push(url.hostname);
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    if (url.pathname.endsWith("/releases/assets/41")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://attacker.example/payload.exe" }
      });
    }
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows?sha256=" + digest),
      env,
      { waitUntil() { throw new Error("A rejected redirect must not be cached."); } }
    );
    assert.equal(response.status, 502);
    assert.ok(!calls.includes("attacker.example"), "The disallowed redirect host must never be fetched.");
  } finally {
    restoreFetch();
  }
});

test("release proxy forwards a valid Range through the GitHub redirect and streams a 206 response without caching it", async () => {
  const cache = withCache();
  const calls = [];
  const restoreFetch = withFetch(async (input, init = {}) => {
    const url = new URL(String(input));
    const range = new Headers(init.headers).get("Range");
    calls.push({ host: url.hostname, path: url.pathname, range });
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    if (url.pathname.endsWith("/releases/assets/41")) {
      assert.equal(range, "bytes=0-9");
      return new Response(null, {
        status: 302,
        headers: { Location: "https://release-assets.githubusercontent.com/lunar-asset" }
      });
    }
    if (url.hostname === "release-assets.githubusercontent.com") {
      assert.equal(range, "bytes=0-9", "Range must be forwarded after the redirect.");
      return new Response("0123456789", {
        status: 206,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": "10",
          "Content-Range": "bytes 0-9/100",
          "Accept-Ranges": "bytes"
        }
      });
    }
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const waitUntilCalls = [];
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows?sha256=" + digest, {
        headers: { Range: "bytes=0-9" }
      }),
      env,
      { waitUntil(promise) { waitUntilCalls.push(promise); } }
    );
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Content-Range"), "bytes 0-9/100");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(await response.text(), "0123456789");
    const assetCalls = calls.filter(call =>
      call.path.endsWith("/releases/assets/41") || call.host === "release-assets.githubusercontent.com"
    );
    assert.deepEqual(assetCalls.map(call => call.range), ["bytes=0-9", "bytes=0-9"]);
    assert.equal(cache.calls.assetPuts, 0);
    assert.equal(waitUntilCalls.length, 0);
  } finally {
    restoreFetch();
    cache.restore();
  }
});

test("release proxy returns 416 for an invalid or unsatisfiable Range without requesting or caching the asset", async () => {
  const cache = withCache();
  let assetRequests = 0;
  const restoreFetch = withFetch(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    if (url.pathname.endsWith("/releases/assets/41")) assetRequests++;
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows?sha256=" + digest, {
        headers: { Range: "bytes=90-10" }
      }),
      env,
      { waitUntil() { throw new Error("An invalid range must not be cached."); } }
    );
    assert.equal(response.status, 416);
    assert.equal(response.headers.get("Content-Range"), "bytes */100");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(assetRequests, 0);
    assert.equal(cache.calls.assetPuts, 0);
  } finally {
    restoreFetch();
    cache.restore();
  }
});

test("release proxy rejects arbitrary URL query parameters", async () => {
  let fetchCalls = 0;
  const restoreFetch = withFetch(async () => {
    fetchCalls++;
    throw new Error("GitHub must not be contacted for an arbitrary URL parameter.");
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows?url=https%3A%2F%2Fattacker.example%2Fpayload.exe"),
      env
    );
    assert.equal(response.status, 400);
    assert.equal(fetchCalls, 0);
  } finally {
    restoreFetch();
  }
});

test("release proxy does not cache a 206 response even when the caller did not send Range", async () => {
  const cache = withCache();
  const restoreFetch = withFetch(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    if (url.pathname.endsWith("/releases/assets/41")) {
      return new Response("0123456789", {
        status: 206,
        headers: { "Content-Type": "application/octet-stream", "Content-Range": "bytes 0-9/100" }
      });
    }
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows?sha256=" + digest),
      env,
      { waitUntil(promise) { promise.catch(() => {}); } }
    );
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(cache.calls.assetPuts, 0);
  } finally {
    restoreFetch();
    cache.restore();
  }
});

test("release proxy accepts only the digest published on the GitHub release asset", async () => {
  const restoreFetch = withFetch(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease({ digest: null }));
    throw new Error("The proxy must not download or recalculate an asset digest.");
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows"),
      env
    );
    assert.equal(response.status, 503);
    assert.match(await response.text(), /SHA-256 GitHub/);
  } finally {
    restoreFetch();
  }
});

test("release proxy never buffers asset bodies with arrayBuffer or text", async () => {
  const source = await readFile(new URL("../src/release-proxy.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\.arrayBuffer\s*\(/);
  assert.doesNotMatch(source, /\.text\s*\(/);
});


test("media proxy resolves image metadata from D1 and streams the registered GitHub asset", async () => {
  const digest = "a".repeat(64);
  const mediaEnv = {
    ...env,
    DB: {
      prepare(sql) {
        return {
          values: [],
          bind(...values) { this.values = values; return this; },
          async first() {
            assert.match(sql, /FROM lunar_files/);
            assert.deepEqual(this.values, ["mazrouiradhwen12-art/lunar-apps", "lunar-media", "icon.png"]);
            return {
              github_asset_id: 99, file_name: "icon.png", content_type: "image/png",
              size_bytes: 8, sha256: digest, status: "active"
            };
          },
          async run() { return { success: true }; }
        };
      }
    }
  };
  const restoreFetch = withFetch(async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/assets/99")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://release-assets.githubusercontent.com/lunar-media/icon.png" }
      });
    }
    if (url.hostname === "release-assets.githubusercontent.com") {
      return new Response("png-data", {
        status: 200,
        headers: { "Content-Type": "image/png", "Content-Length": "8" }
      });
    }
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/media/lunar-media/icon.png"),
      mediaEnv
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "image/png");
    assert.equal(await response.text(), "png-data");
  } finally {
    restoreFetch();
  }
});


test("download counts include full requests and byte-zero ranges but exclude resumed ranges", async () => {
  const digestValue = "d".repeat(64);
  const updates = [];
  const manifest = {
    packages: {
      rpm: {
        releaseTag: "app-demo-v1.0.0",
        fileName: "demo.rpm",
        sha256: digestValue,
        size: 100,
        assetId: 44
      }
    },
    compatibility: { fedora: { available: true }, nobara: { available: false } }
  };
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() { return { manifest_json: JSON.stringify(manifest) }; },
        async run() { updates.push({ sql, values: this.values }); return { success: true }; }
      };
      return statement;
    }
  };
  const testEnv = { ...env, DB: db };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/tags/app-demo-v1.0.0")) {
      return Response.json({
        tag_name: "app-demo-v1.0.0",
        assets: [{ id: 44, name: "demo.rpm", size: 100, digest: "sha256:" + digestValue }]
      });
    }
    if (url.pathname.endsWith("/releases/assets/44")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://release-assets.githubusercontent.com/demo.rpm" }
      });
    }
    if (url.hostname === "release-assets.githubusercontent.com") {
      const range = new Headers(init.headers).get("Range");
      return new Response("0123456789", {
        status: range ? 206 : 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": "10",
          ...(range ? { "Content-Range": range.replace("bytes=", "bytes ") + "/100" } : {})
        }
      });
    }
    throw new Error("Unexpected request: " + url.href);
  };
  try {
    for (const range of [null, "bytes=20-29", "bytes=0-9", "bytes=0-0"]) {
      const waits = [];
      const response = await releaseDownload(
        new Request("https://lunar.example/download/apps/demo/rpm?sha256=" + digestValue, {
          headers: range ? { Range: range } : {}
        }),
        testEnv,
        { waitUntil(promise) { waits.push(promise); } }
      );
      assert.ok(response.status === 200 || response.status === 206);
      await response.text();
      await Promise.all(waits);
    }
    assert.equal(updates.length, 2, "Only the full download and a meaningful range starting at byte zero should be counted.");
    assert.ok(updates.every(update => update.sql.includes("download_count=download_count+1")));
    assert.deepEqual(updates.map(update => update.values), [
      ["mazrouiradhwen12-art/lunar-apps", 44],
      ["mazrouiradhwen12-art/lunar-apps", 44]
    ]);
  } finally { globalThis.fetch = originalFetch; }
});

test("release proxy returns 400 for malformed Range without fetching the asset", async () => {
  let assetRequests = 0;
  const restoreFetch = withFetch(async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases/latest")) return Response.json(latestRelease());
    if (url.pathname.endsWith("/releases/assets/41")) assetRequests++;
    throw new Error("Unexpected request: " + url.href);
  });
  try {
    const response = await releaseDownload(
      new Request("https://lunar.example/download/lunar/windows?sha256=" + digest, { headers: { Range: "bytes=not-a-range" } }),
      env
    );
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(assetRequests, 0);
  } finally { restoreFetch(); }
});
