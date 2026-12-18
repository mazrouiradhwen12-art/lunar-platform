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
