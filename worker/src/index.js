import { createHash } from "node:crypto";
const encoder = new TextEncoder();
const COOKIE = "lunar_admin";
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_MANIFEST_BYTES = 160_000;
const GH_OWNER = "mazrouiradhwen12-art";
const GH_REPO = "lunar-platform";
const GH_BASE = "https://api.github.com/repos/" + GH_OWNER + "/" + GH_REPO;
const RELEASE_CACHE_SECONDS = 300;
const RELEASE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const APP_CATEGORIES = new Set(["Produttività", "Giochi", "Grafica e design", "Multimedia", "Internet", "Sviluppo", "Sistema", "Sicurezza", "Istruzione", "Utility", "Altro"]);
const REDIRECT_HOSTS = new Set(["api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-production-release-asset-2e65be.s3.amazonaws.com"]);

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra
    }
  });
}
function slug(value) {
  return String(value || "").normalize("NFKD").toLowerCase()
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "").slice(0, 72);
}
function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), ch => ch.charCodeAt(0));
}
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function createSession(secret) {
  const payload = toBase64Url(encoder.encode(JSON.stringify({
    sub: "admin",
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
    nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(18)))
  })));
  const key = await hmacKey(secret);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return payload + "." + toBase64Url(signature);
}
async function validSession(request, secret) {
  if (!secret) return false;
  const raw = request.headers.get("Cookie") || "";
  const token = raw.split(";").map(v => v.trim()).find(v => v.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  try {
    const key = await hmacKey(secret);
    const ok = await crypto.subtle.verify("HMAC", key, fromBase64Url(parts[1]), encoder.encode(parts[0]));
    if (!ok) return false;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    return payload.sub === "admin" && Number(payload.exp) > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}
function cookieHeader(value, maxAge) {
  return COOKIE + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge;
}
function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}
function safeText(value, max = 5000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function safeArray(value, max = 40) {
  return Array.isArray(value) ? value.slice(0, max) : [];
}
function validHttps(value) {
  if (!value) return true;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}
function parseLegacyRelease(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.hostname !== "github.com") return null;
    const prefix = "/" + GH_OWNER + "/" + GH_REPO + "/releases/";
    if (!url.pathname.startsWith(prefix)) return null;
    const tail = url.pathname.slice(prefix.length).split("/").filter(Boolean);
    if (tail[0] === "download" && tail.length >= 3) {
      return { tag: decodeURIComponent(tail[1]), fileName: decodeURIComponent(tail.slice(2).join("/")) };
    }
    if (tail[0] === "tag" && tail.length === 2) return { tag: decodeURIComponent(tail[1]), fileName: "" };
  } catch { }
  return null;
}
function numericSize(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : 0;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}
function normalizeArchitectures(values) {
  return safeArray(values, 8).map(value => safeText(value, 30).toLowerCase().replace("amd64", "x86_64"));
}
function validArchitectureList(values) {
  if (!Array.isArray(values)) return true;
  const normalized = values.map(value => String(value).trim().toLowerCase().replace("amd64", "x86_64"));
  return normalized.every(value => ["x64", "x86_64", "arm64", "aarch64", "x86"].includes(value))
    && new Set(normalized).size === normalized.length;
}
function packageReady(pkg, extension) {
  const name = pkg?.fileName || "";
  return Boolean(pkg && RELEASE_TAG_RE.test(pkg.releaseTag || "")
    && /^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(name)
    && name.toLowerCase().endsWith("." + extension)
    && numericSize(pkg.size) > 0
    && /^[a-f0-9]{64}$/.test(pkg.sha256 || ""));
}
function isPlaceholderGuide(value) {
  const text = safeText(value, 12000);
  return !text || /^(coming soon|coming soon\\.\\.\\.|coming soon…|da definire|in arrivo|tbd|todo)$/i.test(text);
}
function normalizeMediaUrl(value, origin) {
  const raw = safeText(value, 1000);
  if (!raw) return "";
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin || !url.pathname.startsWith("/media/")) return "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length !== 3 || !RELEASE_TAG_RE.test(decodeURIComponent(parts[1]))) return "";
    const name = decodeURIComponent(parts[2]);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}\\.(png|jpe?g|webp|gif)$/i.test(name)) return "";
    return url.origin + "/media/" + encodeURIComponent(parts[1]) + "/" + encodeURIComponent(name);
  } catch {
    const legacy = parseLegacyRelease(raw);
    if (legacy && /\\.(png|jpe?g|webp|gif)$/i.test(legacy.fileName)) {
      return origin + "/media/" + encodeURIComponent(legacy.tag) + "/" + encodeURIComponent(legacy.fileName);
    }
    return "";
  }
}
function normalizeManifest(input, id, origin) {
  const m = input && typeof input === "object" ? input : {};
  const packages = m.packages && typeof m.packages === "object" ? m.packages : {};
  const windowsInput = packages.windows && typeof packages.windows === "object" ? packages.windows : {};
  const rpmInput = packages.rpm && typeof packages.rpm === "object" ? packages.rpm : {};
  const graphics = m.graphics && typeof m.graphics === "object" ? m.graphics : {};
  const compatibility = m.compatibility && typeof m.compatibility === "object" ? m.compatibility : {};
  const guides = m.guides && typeof m.guides === "object" ? m.guides : {};
  const baseOrigin = origin || "https://quiet-pine-4913.mazroui-radhwen12.workers.dev";
  const status = ["draft", "published", "unavailable", "archived"].includes(m.status) ? m.status : "draft";
  const cleanPackage = value => {
    const p = value && typeof value === "object" ? value : {};
    const legacy = parseLegacyRelease(p.releaseUrl) || parseLegacyRelease(p.url);
    return {
      url: "",
      fileName: safeText(p.fileName, 180) || safeText(legacy?.fileName, 180),
      size: numericSize(p.size),
      sha256: safeText(p.sha256, 64).toLowerCase(),
      version: safeText(p.version || m.version, 40),
      releaseTag: safeText(p.releaseTag, 90) || safeText(legacy?.tag, 90),
      assetId: Number.isSafeInteger(Number(p.assetId)) && Number(p.assetId) > 0 ? Number(p.assetId) : null,
      architectures: normalizeArchitectures(p.architectures)
    };
  };
  const cleanCompatibility = value => {
    const p = value && typeof value === "object" ? value : {};
    return {
      available: p.available === true,
      minimumVersion: safeText(p.minimumVersion, 60),
      architectures: normalizeArchitectures(p.architectures),
      installModes: safeArray(p.installModes, 8).map(v => safeText(v, 40))
    };
  };
  const windows = cleanPackage(windowsInput);
  const rpm = cleanPackage(rpmInput);
  const windowsReady = packageReady(windows, "exe");
  const rpmReady = packageReady(rpm, "rpm");
  if (windowsReady) windows.url = baseOrigin + "/download/apps/" + encodeURIComponent(id) + "/windows?v=" + encodeURIComponent(windows.version) + "&sha256=" + windows.sha256;
  if (rpmReady) rpm.url = baseOrigin + "/download/apps/" + encodeURIComponent(id) + "/rpm?v=" + encodeURIComponent(rpm.version) + "&sha256=" + rpm.sha256;
  const cleanTextGuide = value => {
    const guide = value && typeof value === "object" ? value : {};
    const instructions = safeText(guide.instructions, 12000);
    return { instructions: isPlaceholderGuide(instructions) ? "" : instructions };
  };
  const terminal = guides.terminal && typeof guides.terminal === "object" ? guides.terminal : {};
  const cleanTroubleshooting = safeArray(guides.troubleshooting, 30).map(entry => {
    if (typeof entry === "string") return { problem: safeText(entry, 500), solution: "" };
    const item = entry && typeof entry === "object" ? entry : {};
    return { problem: safeText(item.problem, 500), solution: safeText(item.solution, 1500) };
  }).filter(item => item.problem && !isPlaceholderGuide(item.problem));
  const result = {
    id,
    name: safeText(m.name, 120),
    developer: safeText(m.developer, 120),
    category: safeText(m.category, 70),
    version: safeText(m.version, 50),
    title: safeText(m.title, 160),
    subtitle: safeText(m.subtitle, 180),
    shortDescription: safeText(m.shortDescription, 500),
    description: safeText(m.description, 8000),
    features: safeArray(m.features, 30).map(v => safeText(v, 300)),
    requirements: safeArray(m.requirements, 30).map(v => safeText(v, 300)),
    graphics: {
      icon: normalizeMediaUrl(graphics.icon, baseOrigin),
      banner: normalizeMediaUrl(graphics.banner, baseOrigin),
      cover: normalizeMediaUrl(graphics.cover, baseOrigin),
      screenshots: safeArray(graphics.screenshots, 12).map(v => normalizeMediaUrl(v, baseOrigin)).filter(Boolean),
      palette: ["lunar", "ocean", "forest", "sunset", "violet", "graphite", "rose", "amber"].includes(safeText(graphics.palette, 24)) ? safeText(graphics.palette, 24) : "lunar"
    },
    compatibility: {
      windows: cleanCompatibility(compatibility.windows),
      fedora: cleanCompatibility(compatibility.fedora),
      nobara: cleanCompatibility(compatibility.nobara)
    },
    packages: { windows, rpm },
    guides: {
      windows: cleanTextGuide(guides.windows),
      wine: cleanTextGuide(guides.wine),
      linuxGui: cleanTextGuide(guides.linuxGui),
      terminal: { commands: safeArray(terminal.commands, 30).map(v => safeText(v, 1000)).filter(v => !isPlaceholderGuide(v)) },
      troubleshooting: cleanTroubleshooting
    },
    changelog: safeArray(m.changelog, 30).map(v => safeText(v, 500)),
    status,
    createdAt: safeText(m.createdAt, 40),
    updatedAt: new Date().toISOString()
  };
  result.compatibility.windows.available = result.compatibility.windows.available && windowsReady;
  result.compatibility.fedora.available = result.compatibility.fedora.available && rpmReady;
  result.compatibility.nobara.available = result.compatibility.nobara.available && rpmReady;
  return result;
}
function isSafeManifest(m, origin) {
  if (!m || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(m.id || "")) return false;
  if (!m.name || !SEMVER_RE.test(m.version || "") || !APP_CATEGORIES.has(m.category)) return false;
  if (!m.shortDescription || !m.description) return false;
  for (const list of [
    m.packages.windows.architectures, m.packages.rpm.architectures,
    m.compatibility.windows.architectures, m.compatibility.fedora.architectures,
    m.compatibility.nobara.architectures
  ]) {
    if (!validArchitectureList(list)) return false;
  }
  const packageOk = (pkg, platform, extension) => {
    if (!packageReady(pkg, extension)) return false;
    const expected = origin + "/download/apps/" + encodeURIComponent(m.id) + "/" + platform
      + "?v=" + encodeURIComponent(pkg.version) + "&sha256=" + pkg.sha256;
    return pkg.url === expected;
  };
  if (m.compatibility.windows.available && !packageOk(m.packages.windows, "windows", "exe")) return false;
  if ((m.compatibility.fedora.available || m.compatibility.nobara.available)
    && !packageOk(m.packages.rpm, "rpm", "rpm")) return false;
  for (const raw of [m.graphics.icon, m.graphics.banner, m.graphics.cover, ...m.graphics.screenshots]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.origin !== origin || !url.pathname.startsWith("/media/")) return false;
    } catch { return false; }
  }
  return true;
}
async function parseBody(request) {
  const text = await request.text();
  if (encoder.encode(text).length > MAX_MANIFEST_BYTES) throw new Error("Payload troppo grande.");
  return JSON.parse(text);
}
async function loginRateLimit(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipKey = await hmacKey(env.SESSION_SECRET);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", ipKey, encoder.encode(ip)));
  const key = toBase64Url(digest);
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT window_start, attempts FROM lunar_admin_login_attempts WHERE ip_hash = ?").bind(key).first();
  if (row && now - row.window_start < 900 && row.attempts >= 8) return { limited: true, key, now };
  return { limited: false, key, now, row };
}
async function recordLoginFailure(env, rate) {
  const start = rate.row && rate.now - rate.row.window_start < 900 ? rate.row.window_start : rate.now;
  const attempts = rate.row && rate.now - rate.row.window_start < 900 ? rate.row.attempts + 1 : 1;
  await env.DB.prepare("INSERT INTO lunar_admin_login_attempts (ip_hash, window_start, attempts) VALUES (?, ?, ?) ON CONFLICT(ip_hash) DO UPDATE SET window_start=excluded.window_start, attempts=excluded.attempts")
    .bind(rate.key, start, attempts).run();
}
async function requireAdmin(request, env) {
  return validSession(request, env.SESSION_SECRET);
}
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/health") {
    try {
      await env.DB.prepare("SELECT COUNT(*) AS count FROM lunar_apps_v2").first();
      return json({ ok: true, service: "lunar-platform-api", version: 2, database: "connected" });
    } catch {
      return json({ ok: false, service: "lunar-platform-api", database: "unavailable" }, 503);
    }
  }
  if (path === "/api/catalog" && request.method === "GET") {
    try {
      const result = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE status = 'published' ORDER BY name COLLATE NOCASE").all();
      const apps = (result.results || []).map(row => {
        try { return JSON.parse(row.manifest_json); } catch { return null; }
      }).filter(Boolean);
      return json({ apps, updatedAt: new Date().toISOString() }, 200, { "cache-control": "public, max-age=60, stale-while-revalidate=300" });
    } catch (error) {
      return json({ error: "Catalogo temporaneamente non disponibile." }, 503);
    }
  }
  if (path.startsWith("/api/catalog/") && request.method === "GET") {
    const id = decodeURIComponent(path.slice("/api/catalog/".length));
    const row = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE id = ? AND status = 'published'").bind(id).first();
    if (!row) return json({ error: "Applicazione non trovata." }, 404);
    return json(JSON.parse(row.manifest_json));
  }
  if (path === "/api/downloads/lunar" && request.method === "GET") {
    const repo = GH_OWNER + "/" + GH_REPO;
    const tag = env.LUNAR_RELEASE_TAG || "v2.0.0";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !/^v?[0-9A-Za-z._-]+$/.test(tag)) {
      return json({ error: "Release di Lunar non configurata." }, 503);
    }
    const response = await fetch("https://api.github.com/repos/" + repo + "/releases/tags/" + encodeURIComponent(tag), {
      headers: { "Accept": "application/vnd.github+json", "User-Agent": "Lunar-Website" }
    });
    if (response.status === 404) return json({ error: "La release di Lunar non è ancora pubblicata." }, 404);
    if (!response.ok) return json({ error: "Release GitHub non disponibile." }, 502);
    const release = await response.json();
    const assets = release.assets || [];
    const select = asset => {
      if (!asset) return null;
      const downloadUrl = String(asset.browser_download_url || "");
      const digest = String(asset.digest || "").replace(/^sha256:/i, "").toLowerCase();
      if (!downloadUrl.startsWith("https://") || !/^[a-f0-9]{64}$/.test(digest)) return null;
      return {
        name: asset.name,
        url: downloadUrl,
        size: asset.size,
        sha256: digest,
        version: release.tag_name
      };
    };
    const windowsAsset = assets.find(asset => asset.name === "Lunar-Setup.exe");
    const rpmAssets = assets.filter(asset => /\.rpm$/i.test(asset.name));
    const rpmAsset = rpmAssets.find(asset => /x86_64\.rpm$/i.test(asset.name)) || rpmAssets[0] || null;
    return json({
      version: release.tag_name,
      publishedAt: release.published_at,
      windows: select(windowsAsset),
      rpm: select(rpmAsset)
    }, 200, { "cache-control": "public, max-age=300, stale-while-revalidate=900" });
  }
  if (path === "/api/admin/session" && request.method === "GET") {
    return json({ authenticated: await requireAdmin(request, env) });
  }
  if (path === "/api/admin/session" && request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Origine non valida." }, 403);
    if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32 || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return json({ error: "Autenticazione non configurata correttamente sul server. Entrambi i segreti devono essere lunghi almeno 32 caratteri." }, 503);
    let body;
    try { body = await parseBody(request); } catch { return json({ error: "Richiesta non valida." }, 400); }
    const rate = await loginRateLimit(request, env);
    if (rate.limited) return json({ error: "Troppi tentativi. Riprova tra 15 minuti." }, 429);
    const provided = encoder.encode(String(body.token || ""));
    const expected = encoder.encode(env.ADMIN_TOKEN);
    let match = provided.length === expected.length;
    if (match) { let diff = 0; for (let i = 0; i < provided.length; i++) diff |= provided[i] ^ expected[i]; match = diff === 0; }
    if (!match) {
      await recordLoginFailure(env, rate);
      return json({ error: "Credenziali non valide." }, 401);
    }
    await env.DB.prepare("DELETE FROM lunar_admin_login_attempts WHERE ip_hash = ?").bind(rate.key).run();
    const session = await createSession(env.SESSION_SECRET);
    return json({ authenticated: true }, 200, { "set-cookie": cookieHeader(session, SESSION_SECONDS) });
  }
  if (path === "/api/admin/session" && request.method === "DELETE") {
    if (!sameOrigin(request)) return json({ error: "Origine non valida." }, 403);
    return json({ authenticated: false }, 200, { "set-cookie": cookieHeader("", 0) });
  }
  if (path.startsWith("/api/admin/")) {
    if (!["GET", "HEAD"].includes(request.method) && !sameOrigin(request)) {
      return json({ error: "Origine non valida." }, 403);
    }
    if (!await requireAdmin(request, env)) {
      return json({ error: "Sessione scaduta. Accedi di nuovo." }, 401);
    }
  }
  if (path === "/api/admin/apps" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 ORDER BY updated_at DESC").all();
    const apps = (result.results || []).map(row => { try { return JSON.parse(row.manifest_json); } catch { return null; } }).filter(Boolean);
    return json({ apps });
  }
  if (path === "/api/admin/apps" && request.method === "POST") {
    let body;
    try { body = await parseBody(request); } catch (error) { return json({ error: String(error.message || "JSON non valido.") }, 400); }
    const id = slug(body.id || body.name);
    if (!id || !body.name || !body.version || !body.category || !body.description) {
      return json({ error: "Nome, versione, categoria e descrizione sono obbligatori." }, 400);
    }
    const manifest = normalizeManifest(body, id);
    if (!isSafeManifest(manifest)) return json({ error: "Gli URL devono essere HTTPS e gli SHA-256 devono contenere 64 caratteri esadecimali." }, 400);
    if (manifest.status === "published") {
      const windowsReady = manifest.compatibility.windows.available === true
        && Boolean(manifest.packages.windows.url)
        && /^[a-f0-9]{64}$/.test(manifest.packages.windows.sha256)
        && Boolean(manifest.packages.windows.fileName);
      const linuxReady = (manifest.compatibility.fedora.available === true || manifest.compatibility.nobara.available === true)
        && Boolean(manifest.packages.rpm.url)
        && /^[a-f0-9]{64}$/.test(manifest.packages.rpm.sha256)
        && Boolean(manifest.packages.rpm.fileName);
      if (!windowsReady && !linuxReady) {
        return json({ error: "Per pubblicare serve almeno un pacchetto HTTPS con nome file e SHA-256 valido, associato a una piattaforma compatibile." }, 400);
      }
    }
    const existing = await env.DB.prepare("SELECT id FROM lunar_apps_v2 WHERE id = ?").bind(id).first();
    if (existing) {
      return json({ error: "Esiste già un'applicazione con questo identificativo. Apri la scheda esistente e usa Modifica." }, 409);
    }
    const encoded = JSON.stringify(manifest);
    await env.DB.prepare("INSERT INTO lunar_apps_v2 (id, name, category, version, status, manifest_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)")
      .bind(id, manifest.name, manifest.category, manifest.version, manifest.status, encoded).run();
    return json({ ok: true, id, manifest });
  }
  const appMatch = path.match(/^\/api\/admin\/apps\/([a-z0-9-]+)$/);
  if (appMatch && request.method === "PUT") {
    let body;
    try { body = await parseBody(request); } catch (error) { return json({ error: String(error.message || "JSON non valido.") }, 400); }
    const id = appMatch[1];
    const exists = await env.DB.prepare("SELECT id FROM lunar_apps_v2 WHERE id = ?").bind(id).first();
    if (!exists) return json({ error: "Applicazione non trovata." }, 404);
    const manifest = normalizeManifest(body, id);
    if (!manifest.name || !manifest.version || !manifest.category || !manifest.description) return json({ error: "Completa nome, versione, categoria e descrizione." }, 400);
    if (!isSafeManifest(manifest)) return json({ error: "URL non sicuro o checksum SHA-256 non valido." }, 400);
    if (manifest.status === "published") {
      const windowsReady = manifest.compatibility.windows.available === true
        && Boolean(manifest.packages.windows.url)
        && /^[a-f0-9]{64}$/.test(manifest.packages.windows.sha256)
        && Boolean(manifest.packages.windows.fileName);
      const linuxReady = (manifest.compatibility.fedora.available === true || manifest.compatibility.nobara.available === true)
        && Boolean(manifest.packages.rpm.url)
        && /^[a-f0-9]{64}$/.test(manifest.packages.rpm.sha256)
        && Boolean(manifest.packages.rpm.fileName);
      if (!windowsReady && !linuxReady) {
        return json({ error: "Per pubblicare serve almeno un pacchetto HTTPS con nome file e SHA-256 valido, associato a una piattaforma compatibile." }, 400);
      }
    }
    await env.DB.prepare("UPDATE lunar_apps_v2 SET name=?, category=?, version=?, status=?, manifest_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(manifest.name, manifest.category, manifest.version, manifest.status, JSON.stringify(manifest), id).run();
    return json({ ok: true, id, manifest });
  }
  if (appMatch && request.method === "DELETE") {
    const row = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE id = ?").bind(appMatch[1]).first();
    if (!row) return json({ error: "Applicazione non trovata." }, 404);
    const manifest = JSON.parse(row.manifest_json);
    manifest.status = "archived";
    manifest.updatedAt = new Date().toISOString();
    await env.DB.prepare("UPDATE lunar_apps_v2 SET status='archived', manifest_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(JSON.stringify(manifest), appMatch[1]).run();
    return json({ ok: true, archived: appMatch[1] });
  }
  if (path === "/api/admin/github/upload" && request.method === "POST") {
    if (!env.GITHUB_TOKEN) {
      return json({ error: "Caricamento non configurato. Aggiungi al Worker un GITHUB_TOKEN con permesso Contents: Read and write." }, 503);
    }
    const repo = env.GITHUB_REPOSITORY || "mazrouiradhwen12-art/lunar-platform";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return json({ error: "Repository GitHub non configurato." }, 503);

    let form;
    try { form = await request.formData(); }
    catch { return json({ error: "Modulo di caricamento non valido." }, 400); }
    const file = form.get("file");
    const tag = safeText(form.get("tag"), 90);
    const fileName = safeText(form.get("name") || file?.name, 180);
    const maxBytes = 75 * 1024 * 1024;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag)) {
      return json({ error: "Inserisci il tag di una release GitHub esistente, ad esempio v1.0.0." }, 400);
    }
    if (!file || typeof file.arrayBuffer !== "function" || typeof file.size !== "number" || !file.name) {
      return json({ error: "Seleziona un file EXE o RPM da caricare." }, 400);
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(fileName)
      || !/\.(exe|rpm)$/i.test(fileName)) {
      return json({ error: "Sono accettati soltanto nomi file validi con estensione .exe o .rpm." }, 400);
    }
    if (file.size < 1 || file.size > maxBytes) {
      return json({ error: "Il file deve avere dimensione compresa tra 1 byte e 75 MB." }, 413);
    }
    const magic = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const isExe = /\\.exe$/i.test(fileName);
    const validMagic = isExe
      ? magic[0] === 0x4d && magic[1] === 0x5a
      : magic[0] === 0xed && magic[1] === 0xab && magic[2] === 0xee && magic[3] === 0xdb;
    if (!validMagic) return json({ error: isExe ? "Firma EXE MZ non valida." : "Firma RPM ED AB EE DB non valida." }, 400);

    const apiBase = "https://api.github.com/repos/" + GH_OWNER + "/" + GH_REPO;
    const githubHeaders = {
      "Accept": "application/vnd.github+json",
      "Authorization": "Bearer " + env.GITHUB_TOKEN,
      "User-Agent": "Lunar-Admin",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    const releaseResponse = await fetch(apiBase + "/releases/tags/" + encodeURIComponent(tag), { headers: githubHeaders });
    if (releaseResponse.status === 404) {
      return json({ error: "La release non esiste ancora. Crea prima la release GitHub e riprova." }, 404);
    }
    if (!releaseResponse.ok) return json({ error: "Impossibile leggere la release GitHub.", status: releaseResponse.status }, 502);
    const release = await releaseResponse.json();
    const uploadTemplate = String(release.upload_url || "");
    const uploadBase = uploadTemplate.replace(/\{\?name,label\}$/, "");
    let uploadUrl;
    try {
      uploadUrl = new URL(uploadBase);
      if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "uploads.github.com") throw new Error("host non consentito");
    } catch {
      return json({ error: "URL di caricamento GitHub non valido." }, 502);
    }
    uploadUrl.searchParams.set("name", fileName);

    const bytes = await file.arrayBuffer();
    const digestBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const sha256 = Array.from(digestBytes, value => value.toString(16).padStart(2, "0")).join("");
    const uploadResponse = await fetch(uploadUrl.toString(), {
      method: "POST",
      headers: {
        ...githubHeaders,
        "Content-Type": "application/octet-stream"
      },
      body: bytes
    });
    if (uploadResponse.status === 422) return json({ error: "La release contiene già un file con questo nome. Rinomina il pacchetto o usa un'altra release." }, 409);
    if (!uploadResponse.ok) return json({ error: "GitHub non ha accettato il pacchetto.", status: uploadResponse.status }, 502);
    const asset = await uploadResponse.json();
    return json({
      ok: true,
      release: { tag: release.tag_name, url: release.html_url },
      asset: {
        name: asset.name || fileName,
        url: asset.browser_download_url,
        size: asset.size ?? file.size,
        sha256: String(asset.digest || "").replace(/^sha256:/i, "") || sha256,
        contentType: asset.content_type || file.type || "application/octet-stream"
      }
    });
  }
  if (path === "/api/admin/github/image" && request.method === "POST") {
    if (!env.GITHUB_TOKEN) {
      return json({ error: "Caricamento immagini non configurato. Aggiungi al Worker il secret GITHUB_TOKEN con permesso Contents: Read and write." }, 503);
    }
    const repo = env.GITHUB_REPOSITORY || "mazrouiradhwen12-art/lunar-platform";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return json({ error: "Repository GitHub non configurato." }, 503);
    let form;
    try { form = await request.formData(); }
    catch { return json({ error: "Modulo di caricamento non valido." }, 400); }
    const file = form.get("file");
    const tag = safeText(form.get("tag") || "lunar-media", 90);
    const maxBytes = 10 * 1024 * 1024;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag)) {
      return json({ error: "Seleziona il tag di una Release GitHub esistente." }, 400);
    }
    if (!file || typeof file.arrayBuffer !== "function" || typeof file.size !== "number" || !file.name) {
      return json({ error: "Seleziona un'immagine dal computer." }, 400);
    }
    const extension = String(file.name).match(/\.([A-Za-z0-9]+)$/)?.[1]?.toLowerCase() || "";
    const mimeByExtension = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
    const acceptedMime = mimeByExtension[extension];
    if (!acceptedMime || (file.type && file.type.toLowerCase() !== acceptedMime)) {
      return json({ error: "Formato immagine non supportato. Usa PNG, JPG, WEBP o GIF; SVG non è ammesso." }, 400);
    }
    if (file.size < 1 || file.size > maxBytes) {
      return json({ error: "Ogni immagine deve pesare da 1 byte a 10 MB." }, 413);
    }
    const safeOriginal = String(file.name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || ("image." + extension);
    const fileName = crypto.randomUUID() + "-" + safeOriginal;
    const apiBase = "https://api.github.com/repos/" + repo;
    const githubHeaders = {
      "Accept": "application/vnd.github+json",
      "Authorization": "Bearer " + env.GITHUB_TOKEN,
      "User-Agent": "Lunar-Admin",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    let releaseResponse = await fetch(apiBase + "/releases/tags/" + encodeURIComponent(tag), { headers: githubHeaders });
    let release;
    if (releaseResponse.status === 404 && tag === "lunar-media") {
      releaseResponse = await fetch(apiBase + "/releases", {
        method: "POST",
        headers: { ...githubHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          tag_name: "lunar-media",
          name: "Lunar Media Library",
          body: "Archivio automatico delle immagini usate dal catalogo Lunar.",
          draft: false,
          prerelease: true
        })
      });
      if (!releaseResponse.ok) return json({ error: "Non è stato possibile creare l'archivio immagini GitHub.", status: releaseResponse.status }, 502);
      release = await releaseResponse.json();
    } else {
      if (!releaseResponse.ok) return json({ error: "Impossibile leggere la Release GitHub.", status: releaseResponse.status }, 502);
      release = await releaseResponse.json();
    }
    const uploadBase = String(release.upload_url || "").replace(/\{\?name,label\}$/, "");
    let uploadUrl;
    try {
      uploadUrl = new URL(uploadBase);
      if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "uploads.github.com") throw new Error("host non consentito");
    } catch {
      return json({ error: "URL di caricamento GitHub non valido." }, 502);
    }
    uploadUrl.searchParams.set("name", fileName);
    const bytes = await file.arrayBuffer();
    const uploadResponse = await fetch(uploadUrl.toString(), {
      method: "POST",
      headers: { ...githubHeaders, "Content-Type": acceptedMime },
      body: bytes
    });
    if (uploadResponse.status === 422) return json({ error: "GitHub ha rifiutato il file. Riprova con un altro nome." }, 409);
    if (!uploadResponse.ok) return json({ error: "GitHub non ha accettato l'immagine.", status: uploadResponse.status }, 502);
    const asset = await uploadResponse.json();
    const assetUrl = String(asset.browser_download_url || "");
    if (!assetUrl.startsWith("https://github.com/")) return json({ error: "GitHub non ha restituito un URL pubblico HTTPS valido." }, 502);
    return json({
      ok: true,
      release: { tag: release.tag_name, url: release.html_url },
      asset: { name: asset.name || fileName, url: assetUrl, size: asset.size ?? file.size, contentType: asset.content_type || acceptedMime }
    });
  }
  if (path === "/api/admin/github/releases" && request.method === "GET") {
    const repo = env.GITHUB_REPOSITORY || "mazrouiradhwen12-art/lunar-platform";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return json({ error: "Repository GitHub non configurato." }, 503);
    const headers = { "Accept": "application/vnd.github+json", "User-Agent": "Lunar-Admin" };
    if (env.GITHUB_TOKEN) headers.Authorization = "Bearer " + env.GITHUB_TOKEN;
    const response = await fetch("https://api.github.com/repos/" + repo + "/releases?per_page=30", { headers });
    if (!response.ok) return json({ error: "GitHub API non disponibile.", status: response.status }, 502);
    const releases = await response.json();
    return json({ releases: releases.map(r => ({
      tag: r.tag_name, name: r.name, url: r.html_url, publishedAt: r.published_at,
      assets: (r.assets || []).map(a => ({ name: a.name, url: a.browser_download_url, size: a.size, contentType: a.content_type, sha256: String(a.digest || "").replace(/^sha256:/i, "") }))
    })) });
  }
  return json({ error: "Endpoint non trovato." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env); }
      catch { return json({ error: "Errore interno del servizio." }, 500); }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Lunar assets non configurati.", { status: 503 });
  }
};
