import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class FakeD1 {
  constructor({ fail = false, existingIds = [] } = {}) {
    this.fail = fail;
    this.existingIds = new Set(existingIds);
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
          return { results: [] };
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
    SESSION_SECRET: "lunar-test-session-secret-0123456789"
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
    assert.match(String(input), /releases\/tags\/v2\.0\.0$/);
    return Response.json({
      tag_name: "v2.0.0",
      published_at: "2026-12-19T09:00:00Z",
      assets: [
        {
          name: "Lunar-Setup.exe",
          browser_download_url: "https://github.com/example/lunar/releases/download/v2.0.0/Lunar-Setup.exe",
          size: 1000,
          digest: "sha256:" + "a".repeat(64)
        },
        {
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
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  try {
    const response = await worker.fetch(new Request("https://lunar.example/api/downloads/lunar"), env);
    assert.equal(response.status, 404);
    assert.match((await response.json()).error, /release di Lunar non è ancora pubblicata/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
