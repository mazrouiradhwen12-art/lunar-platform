import { lunarMetadata, releaseDownload } from "./release-proxy.js";
const GH_OWNER = "mazrouiradhwen12-art";
const GH_REPO = "lunar-platform";
const encoder = new TextEncoder();
const COOKIE = "lunar_admin";
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_MANIFEST_BYTES = 160_000;
const SECURITY_HEADERS = Object.freeze({
  "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; media-src 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin"
});
function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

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
const APP_CATEGORIES = new Set([
  "Produttività", "Giochi", "Grafica e design", "Multimedia", "Internet",
  "Sviluppo", "Sistema", "Sicurezza", "Istruzione", "Utility", "Altro"
]);
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const ARCH_ALIASES = new Map([
  ["x64", "x86_64"], ["amd64", "x86_64"], ["x86_64", "x86_64"],
  ["arm64", "aarch64"], ["aarch64", "aarch64"], ["x86", "x86"]
]);
function numericBytes(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : 0;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const number = Number(value.trim());
    return Number.isSafeInteger(number) && number > 0 ? number : 0;
  }
  return 0;
}
function normalizeArchitectures(value) {
  return safeArray(value, 8).map(item => {
    const raw = safeText(item, 30).toLowerCase();
    return ARCH_ALIASES.get(raw) || raw;
  });
}
function hasUniqueAllowedArchitectures(value) {
  if (!Array.isArray(value)) return false;
  const canonical = value.map(item => ARCH_ALIASES.get(String(item).trim().toLowerCase()) || String(item).trim().toLowerCase());
  return canonical.every(item => ["x86_64", "aarch64", "x86"].includes(item))
    && new Set(canonical).size === canonical.length;
}
function isSemver(value) {
  return typeof value === "string" && SEMVER_PATTERN.test(value);
}
function isPlaceholder(value) {
  const clean = safeText(value, 12000);
  return !clean || /^(coming\s+soon|da\s+definire|in\s+arrivo|tbd|todo)(?:[.!…\s]*)$/i.test(clean);
}

function normalizeManifest(input, id) {
  const m = input && typeof input === "object" ? input : {};
  const packages = m.packages && typeof m.packages === "object" ? m.packages : {};
  const windows = packages.windows && typeof packages.windows === "object" ? packages.windows : {};
  const rpm = packages.rpm && typeof packages.rpm === "object" ? packages.rpm : {};
  const graphics = m.graphics && typeof m.graphics === "object" ? m.graphics : {};
  const compatibility = m.compatibility && typeof m.compatibility === "object" ? m.compatibility : {};
  const guides = m.guides && typeof m.guides === "object" ? m.guides : {};
  const status = ["draft", "published", "unavailable", "archived"].includes(m.status) ? m.status : "draft";
  const cleanPackage = value => {
    const p = value && typeof value === "object" ? value : {};
    const fileId = safeText(p.fileId, 90);
    // New uploads are represented only by a D1 file ID. Package metadata is
    // resolved from lunar_files when a manifest is read.
    if (fileId) return { fileId, architectures: normalizeArchitectures(p.architectures) };
    return {
      url: safeText(p.url, 1000),
      fileName: safeText(p.fileName, 180),
      size: numericBytes(p.size),
      sha256: safeText(p.sha256, 64).toLowerCase(),
      version: safeText(p.version || m.version, 40),
      releaseUrl: safeText(p.releaseUrl, 1000),
      releaseTag: safeText(p.releaseTag, 90),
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
  const cleanTextGuide = value => {
    const guide = value && typeof value === "object" ? value : {};
    const instructions = safeText(guide.instructions, 12000);
    return { instructions: isPlaceholder(instructions) ? "" : instructions };
  };
  const terminal = guides.terminal && typeof guides.terminal === "object" ? guides.terminal : {};
  const cleanTroubleshooting = safeArray(guides.troubleshooting, 30).map(entry => {
    if (typeof entry === "string") return { problem: safeText(entry, 500), solution: "" };
    const item = entry && typeof entry === "object" ? entry : {};
    return { problem: safeText(item.problem, 500), solution: safeText(item.solution, 1500) };
  }).filter(item => item.problem && !isPlaceholder(item.problem));
  return {
    id,
    name: safeText(m.name, 120),
    developer: safeText(m.developer, 120),
    category: safeText(m.category, 70),
    version: safeText(m.version, 50),
    title: safeText(m.title, 160) || safeText(m.name, 120),
    subtitle: safeText(m.subtitle, 180) || safeText(m.shortDescription, 500),
    shortDescription: safeText(m.shortDescription, 500),
    description: safeText(m.description, 8000),
    features: safeArray(m.features, 30).map(v => safeText(v, 300)),
    requirements: safeArray(m.requirements, 30).map(v => safeText(v, 300)),
    graphics: {
      icon: safeText(graphics.icon, 1000),
      banner: safeText(graphics.banner, 1000),
      cover: safeText(graphics.cover, 1000),
      screenshots: safeArray(graphics.screenshots, 12).map(v => safeText(v, 1000)),
      palette: ["lunar", "ocean", "forest", "sunset", "violet", "graphite", "rose", "amber"].includes(safeText(graphics.palette, 24)) ? safeText(graphics.palette, 24) : "lunar"
    },
    compatibility: {
      windows: cleanCompatibility(compatibility.windows),
      fedora: cleanCompatibility(compatibility.fedora),
      nobara: cleanCompatibility(compatibility.nobara)
    },
    packages: { windows: cleanPackage(windows), rpm: cleanPackage(rpm) },
    guides: {
      windows: cleanTextGuide(guides.windows),
      wine: cleanTextGuide(guides.wine),
      linuxGui: cleanTextGuide(guides.linuxGui),
      terminal: { commands: safeArray(terminal.commands, 30).map(v => safeText(v, 1000)).filter(v => !isPlaceholder(v)) },
      troubleshooting: cleanTroubleshooting
    },
    changelog: safeArray(m.changelog, 30).map(v => safeText(v, 500)),
    status,
    createdAt: safeText(m.createdAt, 40),
    updatedAt: new Date().toISOString()
  };
}
function isSafeManifest(m) {
  if (!m.name || !isSemver(m.version) || !APP_CATEGORIES.has(m.category) || !m.shortDescription) return false;
  if (m.status === "published" && (!m.developer || !m.graphics.icon)) return false;
  const architectureLists = [
    m.packages.windows.architectures, m.packages.rpm.architectures,
    m.compatibility.windows.architectures, m.compatibility.fedora.architectures,
    m.compatibility.nobara.architectures
  ];
  if (!architectureLists.every(hasUniqueAllowedArchitectures)) return false;

  for (const pkg of [m.packages.windows, m.packages.rpm]) {
    if (pkg.fileId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pkg.fileId)) return false;
    const hasLegacyPackageField = Boolean(pkg.url || pkg.fileName || pkg.sha256 || pkg.releaseUrl || pkg.releaseTag || pkg.size);
    if (!pkg.fileId && hasLegacyPackageField
      && (!numericBytes(pkg.size) || !/^[a-f0-9]{64}$/.test(pkg.sha256 || ""))) return false;
    if (pkg.version && !isSemver(pkg.version)) return false;
  }

  const urls = [
    m.graphics.icon, m.graphics.banner, m.graphics.cover,
    ...m.graphics.screenshots,
    m.packages.windows.url, m.packages.windows.releaseUrl,
    m.packages.rpm.url, m.packages.rpm.releaseUrl
  ];
  if (!urls.every(validHttps)) return false;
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
function workerizeManifest(raw, origin, fileMap = new Map(), appsRepository = "") {
  const app = JSON.parse(JSON.stringify(raw || {}));
  app.packages = app.packages || {};
  app.compatibility = app.compatibility || {};
  const tagAndName = pkg => {
    let tag = String(pkg.releaseTag || ""), name = String(pkg.fileName || "");
    for (const candidate of [pkg.releaseUrl, pkg.url]) {
      try {
        const u = new URL(candidate);
        if (u.protocol !== "https:" || u.hostname !== "github.com") continue;
        const parts = u.pathname.split("/").filter(Boolean);
        if (parts[0] !== "mazrouiradhwen12-art" || parts[1] !== "lunar-platform") continue;
        const d = parts.indexOf("download");
        if (d >= 0 && parts[d + 1]) { tag ||= parts[d + 1]; name ||= parts.slice(d + 2).join("/"); }
      } catch {}
    }
    return { tag, name };
  };
  for (const [platform, ext] of [["windows", "exe"], ["rpm", "rpm"]]) {
    const pkg = app.packages[platform] || {};
    const referencedFile = pkg.fileId ? fileMap.get(String(pkg.fileId)) : null;
    if (pkg.fileId) {
      const expectedPlatform = platform === "windows" ? "windows" : "rpm";
      const fileValid = Boolean(referencedFile
        && referencedFile.app_id === app.id
        && referencedFile.platform === expectedPlatform
        && referencedFile.file_kind === "package"
        && referencedFile.status === "active"
        && referencedFile.github_repository === appsRepository
        && Number(referencedFile.github_asset_id) > 0
        && Number.isSafeInteger(Number(referencedFile.size_bytes))
        && Number(referencedFile.size_bytes) > 0
        && /^[a-f0-9]{64}$/i.test(String(referencedFile.sha256 || ""))
        && String(referencedFile.file_name || "").toLowerCase().endsWith("." + ext));
      if (fileValid) {
        const digest = String(referencedFile.sha256).toLowerCase();
        Object.assign(pkg, {
          fileName: referencedFile.file_name,
          size: Number(referencedFile.size_bytes),
          sha256: digest,
          version: app.version,
          releaseTag: referencedFile.release_tag,
          assetId: Number(referencedFile.github_asset_id),
          releaseUrl: "https://github.com/" + referencedFile.github_repository + "/releases/tag/" + encodeURIComponent(referencedFile.release_tag),
          url: origin + "/download/apps/" + encodeURIComponent(app.id) + "/" + platform + "?sha256=" + digest
        });
      } else {
        Object.assign(pkg, { fileName: "", size: 0, sha256: "", releaseTag: "", assetId: null, releaseUrl: "", url: "" });
      }
      app.packages[platform] = pkg;
      if (platform === "windows") {
        app.compatibility.windows = app.compatibility.windows || {};
        app.compatibility.windows.available = app.compatibility.windows.available === true && fileValid;
      } else {
        for (const os of ["fedora", "nobara"]) {
          app.compatibility[os] = app.compatibility[os] || {};
          app.compatibility[os].available = app.compatibility[os].available === true && fileValid;
        }
      }
      continue;
    }

    // Backward compatibility for manifests created before fileId references.
    const ref = tagAndName(pkg);
    const valid = /^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(ref.tag)
      && /^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(ref.name)
      && ref.name.toLowerCase().endsWith("." + ext)
      && Number.isSafeInteger(Number(pkg.size)) && Number(pkg.size) > 0
      && /^[a-f0-9]{64}$/i.test(String(pkg.sha256 || ""));
    pkg.releaseTag = ref.tag;
    pkg.fileName = ref.name;
    pkg.size = valid ? Number(pkg.size) : 0;
    pkg.url = valid ? origin + "/download/apps/" + encodeURIComponent(app.id) + "/" + platform + "?sha256=" + String(pkg.sha256).toLowerCase() : "";
    app.packages[platform] = pkg;
    if (platform === "windows") {
      app.compatibility.windows = app.compatibility.windows || {};
      app.compatibility.windows.available = app.compatibility.windows.available === true && valid;
    } else {
      for (const os of ["fedora", "nobara"]) {
        app.compatibility[os] = app.compatibility[os] || {};
        app.compatibility[os].available = app.compatibility[os].available === true && valid;
      }
    }
  }
  const media = value => {
    try {
      const u = new URL(value);
      if (u.protocol !== "https:" || u.username || u.password) return "";
      const validFileName = name => /^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(name) && !name.includes("..");
      const isRaster = name => [".png", ".jpg", ".jpeg", ".webp", ".gif"].some(extension => name.toLowerCase().endsWith(extension));
      if (u.origin === origin) {
        if (u.search || u.hash) return "";
        const parts = u.pathname.split("/").filter(Boolean);
        if (parts.length !== 3 || parts[0] !== "media") return "";
        const tag = parts[1], name = decodeURIComponent(parts[2]);
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag) || !validFileName(name) || !isRaster(name)) return "";
        return origin + "/media/" + encodeURIComponent(tag) + "/" + encodeURIComponent(name);
      }
      if (u.hostname === "github.com") {
        const parts = u.pathname.split("/").filter(Boolean);
        const download = parts.indexOf("download");
        const allowedRepos = ["mazrouiradhwen12-art/lunar-platform", appsRepository].filter(Boolean);
        const ownerRepo = parts.slice(0, 2).join("/");
        if (!allowedRepos.includes(ownerRepo) || download < 0 || !parts[download + 1] || !parts[download + 2] || parts.length !== download + 3) return "";
        const tag = parts[download + 1], name = decodeURIComponent(parts[download + 2]);
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag) || !validFileName(name) || !isRaster(name)) return "";
        return origin + "/media/" + encodeURIComponent(tag) + "/" + encodeURIComponent(name);
      }
      // Third-party images are not exposed directly: all site imagery must
      // resolve through this Worker so the CSP can stay img-src 'self'.
      return "";
    } catch { return ""; }
  };
  app.title = safeText(app.title, 160) || safeText(app.name, 120);
  app.subtitle = safeText(app.subtitle, 180) || safeText(app.shortDescription, 500);
  app.graphics = app.graphics || {};
  for (const key of ["icon", "banner", "cover"]) app.graphics[key] = media(app.graphics[key]);
  app.graphics.screenshots = (app.graphics.screenshots || []).map(media).filter(Boolean);

  app.guides = app.guides || {};
  app.guides.windows = app.guides.windows || {};
  app.guides.wine = app.guides.wine || {};
  app.guides.linuxGui = app.guides.linuxGui || {};
  app.guides.terminal = app.guides.terminal || { commands: [] };
  const windowsPackage = app.packages.windows || {};
  const rpmPackage = app.packages.rpm || {};
  if (!app.guides.windows.instructions && windowsPackage.fileName) {
    app.guides.windows.instructions = "Scarica " + windowsPackage.fileName + " (versione " + (windowsPackage.version || app.version) + ") e avvialo. Se Windows mostra Microsoft Defender SmartScreen, verifica la provenienza della release Lunar e controlla il checksum SHA-256 prima di scegliere Esegui.";
  }
  if (!app.guides.wine.instructions && windowsPackage.fileName) {
    app.guides.wine.instructions = "Su Fedora/Nobara installa prima Wine dai repository della distribuzione. Scarica " + windowsPackage.fileName + " e avvialo tramite Wine. La compatibilità dipende dall'applicazione.";
  }
  if (!app.guides.linuxGui.instructions && rpmPackage.fileName) {
    app.guides.linuxGui.instructions = "Scarica " + rpmPackage.fileName + " (versione " + (rpmPackage.version || app.version) + "), aprilo con il gestore software Fedora/Nobara e conferma l'installazione.";
  }
  if ((!Array.isArray(app.guides.terminal.commands) || !app.guides.terminal.commands.length) && rpmPackage.fileName) {
    app.guides.terminal.commands = ["sudo dnf install './" + rpmPackage.fileName + "'"];
  }
  return app;
}

function packageMatchesPlatform(pkg, extension) {
  return Boolean(pkg
    && typeof pkg.url === "string" && validHttps(pkg.url)
    && typeof pkg.fileName === "string"
    && pkg.fileName.toLowerCase().endsWith("." + extension)
    && /^[a-f0-9]{64}$/.test(String(pkg.sha256 || "").toLowerCase()));
}
async function activePackageFiles(env) {
  const repository = appRepositoryForUpload(env);
  const result = await env.DB.prepare(
    "SELECT id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status FROM lunar_files WHERE file_kind='package' AND status='active' AND github_repository=?"
  ).bind(repository).all();
  return new Map((result.results || []).map(row => [String(row.id), row]));
}
async function packageFileIsActive(env, appId, platform, fileId) {
  if (!fileId) return false;
  const repository = appRepositoryForUpload(env);
  const row = await env.DB.prepare(
    "SELECT id FROM lunar_files WHERE id=? AND app_id=? AND platform=? AND file_kind='package' AND status='active' AND github_repository=?"
  ).bind(fileId, appId, platform, repository).first();
  return Boolean(row);
}
async function packageReferenceStatements(env, appId, manifest, platformOnly = "") {
  const statements = [
    platformOnly
      ? env.DB.prepare("DELETE FROM lunar_app_package_files WHERE app_id=? AND platform=?").bind(appId, platformOnly)
      : env.DB.prepare("DELETE FROM lunar_app_package_files WHERE app_id=?").bind(appId)
  ];
  const entries = [
    ["windows", manifest.packages?.windows?.fileId],
    ["rpm", manifest.packages?.rpm?.fileId]
  ].filter(([platform, fileId]) => fileId && (!platformOnly || platform === platformOnly));
  for (const [platform, fileId] of entries) {
    if (!await packageFileIsActive(env, appId, platform, fileId)) {
      throw new Error("Il riferimento fileId non è attivo, non appartiene all'applicazione o non è compatibile con l'ambiente.");
    }
    statements.push(
      env.DB.prepare("INSERT INTO lunar_app_package_files (app_id, file_id, platform) VALUES (?, ?, ?)")
        .bind(appId, fileId, platform)
    );
  }
  return [...statements, ...await mediaReferenceStatements(env, appId, manifest)];
}
async function mediaReferenceStatements(env, appId, manifest) {
  const repository = appRepositoryForUpload(env);
  const files = await env.DB.prepare(
    "SELECT id, github_repository, release_tag, file_name, file_kind, status FROM lunar_files WHERE file_kind='image' AND status='active' AND github_repository=?"
  ).bind(repository).all();
  const statements = [
    env.DB.prepare("DELETE FROM lunar_app_media_files WHERE app_id=?").bind(appId)
  ];
  for (const file of files.results || []) {
    if (file.file_kind !== "image" || file.status !== "active" || file.github_repository !== repository) continue;
    if (imageAssetReferencedByManifest(manifest, file)) {
      statements.push(
        env.DB.prepare("INSERT INTO lunar_app_media_files (app_id, file_id) VALUES (?, ?)")
          .bind(appId, file.id)
      );
    }
  }
  return statements;
}

function imageAssetReferencedByManifest(manifest, file) {
  const tag = String(file.release_tag || "");
  const name = String(file.file_name || "");
  if (!tag || !name) return false;
  const graphics = manifest?.graphics || {};
  const values = [
    graphics.icon, graphics.banner, graphics.cover,
    ...(Array.isArray(graphics.screenshots) ? graphics.screenshots : [])
  ].filter(value => typeof value === "string" && value.length > 0);
  return values.some(value => {
    try {
      const parts = new URL(value).pathname.split("/").filter(Boolean).map(decodeURIComponent);
      for (let i = 0; i < parts.length - 2; i++) {
        if (parts[i] === "media" && parts[i + 1] === tag && parts[i + 2] === name) return true;
        if (parts[i] === "releases" && parts[i + 1] === "download"
          && parts[i + 2] === tag && parts[i + 3] === name) return true;
      }
    } catch {}
    return false;
  });
}

async function platformAvailabilityError(manifest, env, appId) {
  if (manifest.compatibility.windows.available) {
    const pkg = manifest.packages.windows || {};
    const valid = pkg.fileId
      ? await packageFileIsActive(env, appId, "windows", pkg.fileId)
      : packageMatchesPlatform(pkg, "exe");
    if (!valid) return "Windows è indicato come disponibile ma manca un pacchetto EXE valido caricato nell'archivio Lunar.";
  }
  if (manifest.compatibility.fedora.available || manifest.compatibility.nobara.available) {
    const pkg = manifest.packages.rpm || {};
    const valid = pkg.fileId
      ? await packageFileIsActive(env, appId, "rpm", pkg.fileId)
      : packageMatchesPlatform(pkg, "rpm");
    if (!valid) return "Fedora/Nobara sono indicate come disponibili ma manca un pacchetto RPM valido caricato nell'archivio Lunar.";
  }
  return "";
}


async function replayBodyAfterMagic(request, prefixLength = 4) {
  if (!request.body) throw new Error("Corpo file mancante.");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (total < prefixLength) {
    const part = await reader.read();
    if (part.done) break;
    const chunk = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value);
    chunks.push(chunk);
    total += chunk.byteLength;
  }
  if (total < prefixLength) {
    await reader.cancel();
    throw new Error("File troppo corto per verificarne il formato.");
  }
  const magic = new Uint8Array(prefixLength);
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(prefixLength - offset, chunk.byteLength);
    magic.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset === prefixLength) break;
  }
  const body = new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk); },
    async pull(controller) {
      try {
        const part = await reader.read();
        if (part.done) controller.close();
        else controller.enqueue(part.value);
      } catch (error) { controller.error(error); }
    },
    cancel(reason) { return reader.cancel(reason); }
  });
  return { magic, body };
}

function readDeclaredUploadSize(request, minBytes, maxBytes) {
  const raw = request.headers.get("Content-Length");
  if (raw === null) return { size: null, error: "" };
  if (!/^\d+$/.test(raw)) return { size: null, error: "Header Content-Length non valido." };
  const size = Number(raw);
  if (!Number.isSafeInteger(size) || size < minBytes || size > maxBytes) {
    return { size: null, error: "La dimensione dichiarata non rientra nei limiti consentiti." };
  }
  return { size, error: "" };
}

function hexDigest(buffer) {
  return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, "0")).join("");
}

// uploads.github.com rejects chunked bodies ("Bad Content-Length"): on Workers
// a streamed body only gets a real Content-Length through FixedLengthStream.
function fixedLengthBody(stream, size) {
  if (typeof FixedLengthStream === "undefined" || !Number.isSafeInteger(size) || size <= 0) return stream;
  const fixed = new FixedLengthStream(size);
  stream.pipeTo(fixed.writable).catch(() => {});
  return fixed.readable;
}

function limitAndDigestUpload(body, maxBytes, declaredSize) {
  const digestStream = new crypto.DigestStream("SHA-256");
  const digestWriter = digestStream.getWriter();
  let receivedBytes = 0;
  let failure = null;
  const sha256 = digestStream.digest.then(hexDigest);
  // A downstream cancellation can reject the digest before the upload handler awaits it.
  sha256.catch(() => {});

  const limitedBody = body.pipeThrough(new TransformStream({
    async transform(chunk, controller) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      receivedBytes += bytes.byteLength;
      if (receivedBytes > maxBytes) {
        failure = new Error("UPLOAD_TOO_LARGE");
        await digestWriter.abort(failure).catch(() => {});
        throw failure;
      }
      await digestWriter.write(bytes);
      controller.enqueue(bytes);
    },
    async flush() {
      if (declaredSize !== null && receivedBytes !== declaredSize) {
        failure = new Error("UPLOAD_SIZE_MISMATCH");
        await digestWriter.abort(failure).catch(() => {});
        throw failure;
      }
      await digestWriter.close();
    }
  }));

  return {
    body: limitedBody,
    sha256,
    get size() { return receivedBytes; },
    get failure() { return failure; }
  };
}

function appRepositoryForUpload(env) {
  const environment = String(env.LUNAR_ENV || "production");
  if (environment !== "production" && environment !== "staging") {
    throw new Error("Ambiente Lunar non riconosciuto.");
  }
  const expected = environment === "staging"
    ? "mazrouiradhwen12-art/lunar-apps-staging"
    : "mazrouiradhwen12-art/lunar-apps";
  const repository = String(env.APPS_REPOSITORY || "");
  if (repository !== expected) {
    throw new Error("Repository GitHub non corrispondente all'ambiente Lunar.");
  }
  return repository;
}
async function ensureGitHubDefaultBranch(apiBase, repository, headers) {
  let repositoryResponse;
  try {
    repositoryResponse = await fetch("https://api.github.com/repos/" + repository, { headers });
  } catch {
    return { error: "GitHub non raggiungibile mentre si verifica il repository dei pacchetti." };
  }
  if (!repositoryResponse.ok) {
    return { error: "Repository GitHub non leggibile (HTTP " + repositoryResponse.status + "). Verifica accesso e permessi del token sul repository " + repository + "." };
  }
  const metadata = await repositoryResponse.json();
  const branch = String(metadata.default_branch || "main");
  let branchResponse;
  try {
    branchResponse = await fetch(apiBase + "/branches/" + encodeURIComponent(branch), { headers });
  } catch {
    return { error: "Connessione GitHub interrotta durante la verifica del branch predefinito." };
  }
  if (branchResponse.ok) return { branch };
  if (branchResponse.status !== 404) {
    return { error: "Impossibile verificare il branch GitHub (HTTP " + branchResponse.status + ")." };
  }

  // Empty repositories have no commit/branch: the Contents API creates the
  // first commit and the default branch (the Git Database API returns 409).
  let seeded;
  try {
    seeded = await fetch(apiBase + "/contents/README.md", {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "Initialize Lunar package archive",
        content: btoa("This repository stores Lunar application release assets.\n"),
        branch
      })
    });
  } catch {
    return { error: "Connessione GitHub interrotta durante l'inizializzazione del repository." };
  }
  if (!seeded.ok && seeded.status !== 422) {
    return { error: "Inizializzazione repository vuoto fallita (HTTP " + seeded.status + "). Verifica Contents: write." };
  }
  try {
    branchResponse = await fetch(apiBase + "/branches/" + encodeURIComponent(branch), { headers });
  } catch {
    return { error: "Connessione GitHub interrotta dopo l'inizializzazione del repository." };
  }
  if (!branchResponse.ok) return { error: "GitHub non conferma il branch predefinito dopo l'inizializzazione (HTTP " + branchResponse.status + ")." };
  return { branch };
}

async function uploadPackage(request, env) {
  if (!env.GITHUB_TOKEN) return json({ error: "Caricamento non configurato: manca il token GitHub di scrittura per il repository app di questo ambiente." }, 503);
  let repository;
  try { repository = appRepositoryForUpload(env); }
  catch (error) { return json({ error: error.message }, 503); }

  const appId = safeText(request.headers.get("X-Lunar-App-Id"), 90);
  const platform = safeText(request.headers.get("X-Lunar-Platform"), 10);
  const fileName = safeText(request.headers.get("X-Lunar-File-Name"), 180);
  const isExe = platform === "windows" && /\.exe$/i.test(fileName);
  const isRpm = platform === "rpm" && /\.rpm$/i.test(fileName);
  if (!/^[a-z0-9-]{1,90}$/.test(appId) || (!isExe && !isRpm)
    || !/^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(fileName)) {
    return json({ error: "Metadati upload non validi: controlla app, piattaforma e nome file." }, 400);
  }
  const declared = readDeclaredUploadSize(request, 4, 75 * 1024 * 1024);
  if (declared.error) return json({ error: declared.error }, 413);
  const appRow = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE id = ?").bind(appId).first();
  if (!appRow) return json({ error: "Salva prima l'applicazione come bozza, poi carica il pacchetto." }, 404);
  let manifest;
  try { manifest = JSON.parse(appRow.manifest_json); }
  catch { return json({ error: "Manifest applicazione non valido." }, 500); }

  let replay;
  // RPM validation reads the complete 96-byte lead plus its first signature
  // header prefix. Checking only ED AB EE DB accepts arbitrary/random files.
  try { replay = await replayBodyAfterMagic(request, isRpm ? 112 : 4); }
  catch (error) { return json({ error: error.message }, 400); }
  const magic = replay.magic;
  const validRpm = isRpm
    && magic[0] === 0xed && magic[1] === 0xab && magic[2] === 0xee && magic[3] === 0xdb
    && magic[4] === 3 && magic[5] === 0
    && magic[96] === 0x8e && magic[97] === 0xad && magic[98] === 0xe8 && magic[99] === 0x01;
  const validMagic = isExe
    ? magic[0] === 0x4d && magic[1] === 0x5a
    : validRpm;
  if (!validMagic) {
    await replay.body.cancel().catch(() => {});
    return json({ error: isExe ? "Firma EXE MZ non valida." : "Struttura RPM non valida: lead RPM 3.0 o header firma assente." }, 400);
  }

  const uploadStream = limitAndDigestUpload(replay.body, 75 * 1024 * 1024, declared.size);
  const safeVersion = String(manifest.version || "").replace(/[^A-Za-z0-9._-]/g, "-");
  const tag = "app-" + appId + "-v" + safeVersion;
  if (!isSemver(manifest.version) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag)) {
    await replay.body.cancel().catch(() => {});
    return json({ error: "Versione app non valida: impossibile creare la release dedicata." }, 400);
  }
  const apiBase = "https://api.github.com/repos/" + repository;
  const githubHeaders = {
    Accept: "application/vnd.github+json",
    Authorization: "Bearer " + env.GITHUB_TOKEN,
    "User-Agent": "Lunar-Worker",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  const releaseUrl = apiBase + "/releases/tags/" + encodeURIComponent(tag);
  let releaseResponse;
  try {
    releaseResponse = await fetch(releaseUrl, { headers: githubHeaders });
  } catch {
    await replay.body.cancel().catch(() => {});
    return json({ error: "Connessione all'API GitHub non riuscita durante la lettura della release." }, 502);
  }
  if (releaseResponse.status === 404) {
    const branch = await ensureGitHubDefaultBranch(apiBase, repository, githubHeaders);
    if (!branch.branch) {
      await replay.body.cancel().catch(() => {});
      return json({ error: branch.error || "Repository GitHub non pronto per creare una release." }, 502);
    }
    try {
      releaseResponse = await fetch(apiBase + "/releases", {
        method: "POST",
        headers: { ...githubHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          tag_name: tag,
          target_commitish: branch.branch,
          name: manifest.name + " " + manifest.version,
          body: "Pacchetti pubblicati tramite Lunar Admin per " + manifest.name + ".",
          draft: false,
          prerelease: true
        })
      });
    } catch {
      await replay.body.cancel().catch(() => {});
      return json({ error: "Connessione GitHub interrotta durante la creazione della release." }, 502);
    }
    // A concurrent upload may have created this release after our first GET.
    if (releaseResponse.status === 422) {
      releaseResponse = await fetch(releaseUrl, { headers: githubHeaders }).catch(() => null);
    }
  }
  if (!releaseResponse.ok) {
    await replay.body.cancel().catch(() => {});
    return json({ error: "Impossibile creare o leggere la release dedicata nell'archivio app.", status: releaseResponse.status }, 502);
  }
  const release = await releaseResponse.json();
  let uploadUrl;
  try {
    uploadUrl = new URL(String(release.upload_url || "").replace(/\{\?name,label\}$/, ""));
    if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "uploads.github.com") throw new Error("host non autorizzato");
  } catch {
    await replay.body.cancel().catch(() => {});
    return json({ error: "URL upload GitHub non valido." }, 502);
  }
  uploadUrl.searchParams.set("name", fileName);
  let uploadResponse;
  try {
    uploadResponse = await fetch(uploadUrl.toString(), {
      method: "POST",
      headers: { ...githubHeaders, "Content-Type": "application/octet-stream" },
      body: fixedLengthBody(uploadStream.body, declared.size)
    });
  } catch {
    const reason = uploadStream.failure?.message;
    if (reason === "UPLOAD_TOO_LARGE") return json({ error: "Il file supera il limite massimo di 75 MB." }, 413);
    if (reason === "UPLOAD_SIZE_MISMATCH") return json({ error: "I byte ricevuti non corrispondono al Content-Length dichiarato." }, 422);
    return json({ error: "Trasferimento verso GitHub interrotto. Riprova il caricamento." }, 502);
  }
  if (uploadResponse.status === 422) return json({ error: "La release contiene già un file con questo nome. Aggiorna la versione dell'app o rimuovi l'asset precedente." }, 409);
  if (!uploadResponse.ok) {
    const details = await uploadResponse.clone().json().catch(() => ({}));
    const reason = typeof details.message === "string" ? " " + details.message : "";
    const permissionHint = uploadResponse.status === 401 || uploadResponse.status === 403
      ? " Verifica che il token staging abbia Contents: read and write sul repository " + repository + "."
      : "";
    return json({ error: "GitHub non ha accettato il pacchetto (HTTP " + uploadResponse.status + ")." + permissionHint + reason, status: uploadResponse.status }, 502);
  }
  const asset = await uploadResponse.json();
  let computedSha;
  try { computedSha = await uploadStream.sha256; }
  catch { return json({ error: "Non è stato possibile completare il calcolo SHA-256 del file." }, 422); }
  const uploadedSize = uploadStream.size;
  let actualSha = String(asset.digest || "").replace(/^sha256:/i, "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(actualSha)) {
    const refreshed = await fetch(releaseUrl, { headers: githubHeaders });
    if (refreshed.ok) {
      const current = await refreshed.json();
      const found = (current.assets || []).find(item => Number(item.id) === Number(asset.id));
      actualSha = String(found?.digest || "").replace(/^sha256:/i, "").toLowerCase();
    }
  }

  const cleanup = async () => {
    const response = await fetch(apiBase + "/releases/assets/" + Number(asset.id), { method: "DELETE", headers: githubHeaders });
    return response.status === 204 || response.status === 404;
  };
  const recordReconciliation = async reason => {
    await env.DB.prepare("INSERT OR REPLACE INTO lunar_files (id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status, reconciliation_error) VALUES (?, ?, ?, ?, ?, ?, 'package', ?, ?, ?, ?, 'reconciliation', ?)")
      .bind(crypto.randomUUID(), repository, tag, Number(asset.id), fileName, isExe ? "application/vnd.microsoft.portable-executable" : "application/x-rpm", platform, Number(asset.size ?? uploadedSize), /^[a-f0-9]{64}$/.test(actualSha) ? actualSha : computedSha, appId, reason).run();
  };
  if (!/^[a-f0-9]{64}$/.test(actualSha) || actualSha !== computedSha) {
    let removed = false;
    try { removed = await cleanup(); } catch {}
    if (!removed) {
      try { await recordReconciliation("Checksum SHA-256 Worker/GitHub non corrispondente; eliminazione GitHub non riuscita."); } catch {}
    }
    return json({ error: removed
      ? "Checksum SHA-256 non corrispondente: asset eliminato da GitHub."
      : "Checksum non corrispondente e asset non eliminato. È stato segnalato per riconciliazione.", reconciliation: !removed }, 422);
  }

  const assetSize = Number(asset.size);
  if (!Number.isSafeInteger(assetSize) || assetSize !== uploadedSize) {
    let removed = false;
    try { removed = await cleanup(); } catch {}
    if (!removed) { try { await recordReconciliation("Dimensione file ricevuta/registrata da GitHub non corrispondente; eliminazione GitHub non riuscita."); } catch {} }
    return json({ error: removed ? "Dimensione del file non corrispondente: asset eliminato da GitHub." : "Dimensione non corrispondente e asset non eliminato; richiede riconciliazione.", reconciliation: !removed }, 422);
  }
  const fileId = crypto.randomUUID();
  try {
    const previousPackageFiles = await env.DB.prepare(
      "SELECT id FROM lunar_files WHERE app_id=? AND platform=? AND file_kind='package' AND status='active'"
    ).bind(appId, platform).all();
    manifest.packages ||= {};
    const previousPackage = manifest.packages[platform] || {};
    manifest.packages[platform] = {
      fileId,
      architectures: normalizeArchitectures(previousPackage.architectures)
    };
    manifest.updatedAt = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO lunar_files (id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status) VALUES (?, ?, ?, ?, ?, ?, 'package', ?, ?, ?, ?, 'active')")
        .bind(fileId, repository, tag, Number(asset.id), fileName, isExe ? "application/vnd.microsoft.portable-executable" : "application/x-rpm", platform, assetSize, actualSha, appId),
      env.DB.prepare("UPDATE lunar_apps_v2 SET manifest_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(JSON.stringify(manifest), appId),
      env.DB.prepare("DELETE FROM lunar_app_package_files WHERE app_id=? AND platform=?").bind(appId, platform),
      env.DB.prepare("INSERT INTO lunar_app_package_files (app_id, file_id, platform) VALUES (?, ?, ?)").bind(appId, fileId, platform),
      ...(previousPackageFiles.results || []).map(previous =>
        env.DB.prepare("UPDATE lunar_files SET status='orphaned', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='active'").bind(previous.id)
      )
    ]);
  } catch (error) {
    let removed = false;
    try { removed = await cleanup(); } catch {}
    if (!removed) {
      try { await recordReconciliation("Scrittura D1 fallita dopo upload GitHub: " + String(error.message || error).slice(0, 300)); } catch {}
    }
    return json({ error: removed
      ? "D1 non ha salvato il pacchetto: asset rimosso da GitHub."
      : "D1 non ha salvato il pacchetto e GitHub non ha potuto eliminarlo. Asset da riconciliare.", reconciliation: !removed }, 503);
  }
  return json({
    ok: true,
    appId,
    platform,
    release: { tag, url: release.html_url || "" },
    asset: {
      id: Number(asset.id), fileId, name: fileName, fileName, releaseTag: tag,
      url: new URL("/download/apps/" + encodeURIComponent(appId) + "/" + platform + "?sha256=" + actualSha, new URL(request.url).origin).toString(),
      size: assetSize, sha256: actualSha, contentType: isExe ? "application/vnd.microsoft.portable-executable" : "application/x-rpm"
    }
  });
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
      const origin = new URL(request.url).origin;
      const fileMap = await activePackageFiles(env);
      const apps = (result.results || []).map(row => {
        try { return workerizeManifest(JSON.parse(row.manifest_json), origin, fileMap, env.APPS_REPOSITORY); } catch { return null; }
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
    const fileMap = await activePackageFiles(env);
    return json(workerizeManifest(JSON.parse(row.manifest_json), new URL(request.url).origin, fileMap, env.APPS_REPOSITORY));
  }
  if (path === "/api/downloads/lunar" && request.method === "GET") {
    return lunarMetadata(request, env);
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
    if (!await requireAdmin(request, env)) {
      return json({ error: "Sessione scaduta. Accedi di nuovo." }, 401);
    }
    if (!sameOrigin(request)) return json({ error: "Origine non valida." }, 403);
    return json({ authenticated: false }, 200, { "set-cookie": cookieHeader("", 0) });
  }
  if (path.startsWith("/api/admin/")) {
    if (!await requireAdmin(request, env)) {
      return json({ error: "Sessione scaduta. Accedi di nuovo." }, 401);
    }
    if (!["GET", "HEAD"].includes(request.method) && !sameOrigin(request)) {
      return json({ error: "Origine non valida." }, 403);
    }
  }
  if (path === "/api/admin/apps" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 ORDER BY updated_at DESC").all();
    const fileMap = await activePackageFiles(env);
    const origin = new URL(request.url).origin;
    const apps = (result.results || []).map(row => {
      try { return workerizeManifest(JSON.parse(row.manifest_json), origin, fileMap, env.APPS_REPOSITORY); } catch { return null; }
    }).filter(Boolean);
    return json({ apps });
  }
  if (path === "/api/admin/apps" && request.method === "POST") {
    let body;
    try { body = await parseBody(request); } catch (error) { return json({ error: String(error.message || "JSON non valido.") }, 400); }
    const id = slug(body.id || body.name);
    if (!id || !body.name || !body.version || !body.category || !body.shortDescription) {
      return json({ error: "Nome, versione, categoria e descrizione breve sono obbligatori." }, 400);
    }
    const manifest = normalizeManifest(body, id);
    if (manifest.status === "published" && (!manifest.developer || !manifest.graphics.icon)) {
      return json({ error: "Per pubblicare sono obbligatori sviluppatore e icona. Carica anche almeno un pacchetto EXE o RPM e associalo alla piattaforma corretta." }, 400);
    }
    if (manifest.status === "published" && (!manifest.developer || !manifest.graphics.icon)) {
      return json({ error: "Per pubblicare sono obbligatori sviluppatore e icona. Carica anche almeno un pacchetto EXE o RPM e associalo alla piattaforma corretta." }, 400);
    }
    if (!isSafeManifest(manifest)) return json({ error: "Verifica versione SemVer, categoria ammessa, descrizione breve, dimensioni in byte, architetture uniche, URL HTTPS e SHA-256." }, 400);
    if (manifest.status === "published") {
      const availabilityError = await platformAvailabilityError(manifest, env, id);
      if (availabilityError) return json({ error: availabilityError }, 400);
      const windowsReady = manifest.compatibility.windows.available === true
        && (manifest.packages.windows.fileId || packageMatchesPlatform(manifest.packages.windows, "exe"));
      const linuxReady = (manifest.compatibility.fedora.available === true || manifest.compatibility.nobara.available === true)
        && (manifest.packages.rpm.fileId || packageMatchesPlatform(manifest.packages.rpm, "rpm"));
      if (!windowsReady && !linuxReady) {
        return json({ error: "Per pubblicare serve almeno un pacchetto caricato nell'archivio Lunar e associato a una piattaforma disponibile." }, 400);
      }
    }
    const existing = await env.DB.prepare("SELECT id FROM lunar_apps_v2 WHERE id = ?").bind(id).first();
    if (existing) {
      return json({ error: "Esiste già un'applicazione con questo identificativo. Apri la scheda esistente e usa Modifica." }, 409);
    }
    const encoded = JSON.stringify(manifest);
    let references;
    try { references = await packageReferenceStatements(env, id, manifest); }
    catch (error) { return json({ error: error.message }, 400); }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO lunar_apps_v2 (id, name, category, version, status, manifest_json, created_at, updated_at)")
        .bind(id, manifest.name, manifest.category, manifest.version, manifest.status, encoded),
      ...references
    ]);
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
    if (!manifest.name || !manifest.version || !manifest.category || !manifest.shortDescription) return json({ error: "Completa nome, versione, categoria e descrizione breve." }, 400);
    if (!isSafeManifest(manifest)) return json({ error: "Verifica versione SemVer, categoria ammessa, descrizione breve, dimensioni in byte, architetture uniche, URL HTTPS e SHA-256." }, 400);
    if (manifest.status === "published") {
      const availabilityError = await platformAvailabilityError(manifest, env, id);
      if (availabilityError) return json({ error: availabilityError }, 400);
      const windowsReady = manifest.compatibility.windows.available === true
        && (manifest.packages.windows.fileId || packageMatchesPlatform(manifest.packages.windows, "exe"));
      const linuxReady = (manifest.compatibility.fedora.available === true || manifest.compatibility.nobara.available === true)
        && (manifest.packages.rpm.fileId || packageMatchesPlatform(manifest.packages.rpm, "rpm"));
      if (!windowsReady && !linuxReady) {
        return json({ error: "Per pubblicare serve almeno un pacchetto caricato nell'archivio Lunar e associato a una piattaforma disponibile." }, 400);
      }
    }
    let references;
    try { references = await packageReferenceStatements(env, id, manifest); }
    catch (error) { return json({ error: error.message }, 400); }
    await env.DB.batch([
      env.DB.prepare("UPDATE lunar_apps_v2 SET name=?, category=?, version=?, status=?, manifest_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(manifest.name, manifest.category, manifest.version, manifest.status, JSON.stringify(manifest), id),
      ...references
    ]);
    return json({ ok: true, id, manifest });
  }
  if (appMatch && request.method === "DELETE") {
    const row = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2 WHERE id = ?").bind(appMatch[1]).first();
    if (!row) return json({ error: "Applicazione non trovata." }, 404);
    const manifest = JSON.parse(row.manifest_json);
    manifest.status = "archived";
    manifest.updatedAt = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE lunar_apps_v2 SET status='archived', manifest_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(JSON.stringify(manifest), appMatch[1]),
      env.DB.prepare("DELETE FROM lunar_app_package_files WHERE app_id=?").bind(appMatch[1]),
      env.DB.prepare("DELETE FROM lunar_app_media_files WHERE app_id=?").bind(appMatch[1])
    ]);
    return json({ ok: true, archived: appMatch[1] });
  }
  if (path === "/api/admin/files" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status, download_count, last_downloaded_at, reconciliation_error, created_at, updated_at FROM lunar_files ORDER BY created_at DESC LIMIT 500"
    ).all();
    return json({ files: result.results || [] });
  }
  const fileMatch = path.match(/^\/api\/admin\/files\/([A-Za-z0-9-]{1,90})$/);
  if (fileMatch && request.method === "DELETE") {
    const row = await env.DB.prepare("SELECT * FROM lunar_files WHERE id = ?").bind(fileMatch[1]).first();
    if (!row) return json({ error: "File non trovato nell'archivio." }, 404);
    let repository;
    try { repository = appRepositoryForUpload(env); }
    catch (error) { return json({ error: error.message }, 503); }
    if (String(row.github_repository || "") !== repository) {
      return json({ error: "Il file appartiene a un repository diverso dall'ambiente Lunar corrente." }, 403);
    }
    const assetId = Number(row.github_asset_id);
    if (!Number.isSafeInteger(assetId) || assetId < 1) {
      return json({ error: "ID asset GitHub non valido: eliminazione bloccata." }, 409);
    }
    if (row.file_kind === "image") {
      let linkedMedia;
      try {
        linkedMedia = await env.DB.prepare("SELECT app_id FROM lunar_app_media_files WHERE file_id=?").bind(row.id).first();
      } catch {
        return json({ error: "Riferimenti immagine non verificabili. Eliminazione bloccata per sicurezza." }, 503);
      }
      if (linkedMedia) {
        return json({ error: "Immagine collegata a un'applicazione. Scollega o sostituisci prima l'icona, il banner o lo screenshot." }, 409);
      }
      let appRows;
      try {
        appRows = await env.DB.prepare("SELECT manifest_json FROM lunar_apps_v2").all();
        if (!Array.isArray(appRows?.results)) {
          return json({ error: "Riferimenti alle immagini non verificabili. Eliminazione bloccata per sicurezza." }, 503);
        }
      } catch {
        return json({ error: "Impossibile verificare le immagini in uso. Eliminazione bloccata per sicurezza." }, 503);
      }
      for (const app of appRows.results) {
        let manifest;
        try { manifest = JSON.parse(app.manifest_json || "{}"); }
        catch {
          return json({ error: "Un manifest applicazione non è leggibile. Eliminazione bloccata per sicurezza." }, 503);
        }
        if (imageAssetReferencedByManifest(manifest, row)) {
          return json({ error: "Immagine collegata a un'applicazione. Scollega o sostituisci prima l'icona, il banner o lo screenshot." }, 409);
        }
      }
    }
    if (row.file_kind !== "image") {
      let linkedReference;
      try {
        linkedReference = await env.DB.prepare("SELECT app_id FROM lunar_app_package_files WHERE file_id=?").bind(row.id).first();
      } catch {
        return json({ error: "Riferimenti pacchetto non verificabili. Eliminazione bloccata per sicurezza." }, 503);
      }
      if (linkedReference) {
        return json({ error: "File collegato a un'applicazione. Scollega o archivia prima l'app." }, 409);
      }
      let publishedApps;
      try {
        publishedApps = await env.DB.prepare(
          "SELECT manifest_json FROM lunar_apps_v2 WHERE status = 'published'"
        ).all();
        if (!Array.isArray(publishedApps?.results)) {
          return json({ error: "Elenco applicazioni pubblicate non verificabile. Eliminazione bloccata per sicurezza." }, 503);
        }
      } catch {
        return json({ error: "Impossibile verificare i pacchetti pubblicati. Eliminazione bloccata per sicurezza." }, 503);
      }
      for (const app of publishedApps.results || []) {
        let manifest;
        try {
          manifest = JSON.parse(app.manifest_json || "{}");
        } catch {
          return json({ error: "Un manifest pubblicato non è leggibile. Eliminazione bloccata per sicurezza." }, 503);
        }
        const linked = [manifest.packages?.windows, manifest.packages?.rpm]
          .some(pkg => String(pkg?.fileId || "") === String(row.id)
            || Number(pkg?.assetId) === assetId);
        if (linked) {
          return json({ error: "File collegato a un'app pubblicata. Scollega o sostituisci prima il pacchetto." }, 409);
        }
      }
    }
    if (!env.GITHUB_TOKEN) return json({ error: "Token GitHub di scrittura non configurato." }, 503);
    await env.DB.prepare("UPDATE lunar_files SET status='deleting', updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(row.id).run();
    let response;
    try {
      response = await fetch("https://api.github.com/repos/" + repository + "/releases/assets/" + Number(row.github_asset_id), {
        method: "DELETE",
        headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + env.GITHUB_TOKEN, "User-Agent": "Lunar-Worker", "X-GitHub-Api-Version": "2022-11-28" }
      });
    } catch (error) {
      await env.DB.prepare("UPDATE lunar_files SET status='reconciliation', reconciliation_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind("Connessione GitHub non riuscita: " + String(error.message || error).slice(0, 250), row.id).run();
      return json({ error: "GitHub non raggiungibile. File marcato da riconciliare.", reconciliation: true }, 502);
    }
    if (response.status === 204 || response.status === 404) {
      await env.DB.prepare("DELETE FROM lunar_files WHERE id=?").bind(row.id).run();
      return json({ ok: true, deleted: row.id });
    }
    await env.DB.prepare("UPDATE lunar_files SET status='reconciliation', reconciliation_error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind("GitHub delete HTTP " + response.status, row.id).run();
    return json({ error: "GitHub non ha confermato l'eliminazione. File marcato da riconciliare.", reconciliation: true }, 502);
  }
  if (path === "/api/admin/github/upload" && request.method === "POST") {
    return uploadPackage(request, env);
  }
  if (path === "/api/admin/github/image" && request.method === "POST") {
    if (!env.GITHUB_TOKEN) return json({ error: "Token GitHub di scrittura non configurato." }, 503);
    let repository;
    try { repository = appRepositoryForUpload(env); }
    catch (error) { return json({ error: error.message }, 503); }
    const fileName = safeText(request.headers.get("X-Lunar-File-Name"), 180);
    const tag = safeText(request.headers.get("X-Lunar-Release-Tag") || "lunar-media", 90);
    const contentType = safeText(request.headers.get("Content-Type"), 80).toLowerCase();
    const declared = readDeclaredUploadSize(request, 12, 10 * 1024 * 1024);
    const extension = fileName.match(/\.([A-Za-z0-9]+)$/)?.[1]?.toLowerCase() || "";
    const mimeByExtension = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
    const acceptedMime = mimeByExtension[extension];
    if (!acceptedMime || contentType !== acceptedMime || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag)
      || !/^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(fileName)) {
      return json({ error: "Metadati immagine non validi. Usa PNG, JPG, WEBP o GIF." }, 400);
    }
    if (declared.error) return json({ error: declared.error + " Le immagini possono pesare al massimo 10 MB." }, 413);
    let replay;
    try { replay = await replayBodyAfterMagic(request, 12); }
    catch (error) { return json({ error: error.message }, 400); }
    const signature = replay.magic;
    const validImage = extension === "png" ? signature[0] === 0x89 && signature[1] === 0x50 && signature[2] === 0x4e && signature[3] === 0x47
      : (extension === "jpg" || extension === "jpeg") ? signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff
      : extension === "gif" ? /^GIF8[79]a$/.test(String.fromCharCode(...signature.slice(0, 6)))
      : extension === "webp" ? String.fromCharCode(...signature.slice(0, 4)) === "RIFF" && String.fromCharCode(...signature.slice(8, 12)) === "WEBP"
      : false;
    if (!validImage) {
      await replay.body.cancel().catch(() => {});
      return json({ error: "Il contenuto non corrisponde al formato immagine dichiarato." }, 400);
    }
    const uploadStream = limitAndDigestUpload(replay.body, 10 * 1024 * 1024, declared.size);
    const safeOriginal = fileName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || ("image." + extension);
    const storedName = crypto.randomUUID() + "-" + safeOriginal;
    const apiBase = "https://api.github.com/repos/" + repository;
    const headers = { Accept: "application/vnd.github+json", Authorization: "Bearer " + env.GITHUB_TOKEN, "User-Agent": "Lunar-Worker", "X-GitHub-Api-Version": "2022-11-28" };
    let releaseResponse;
    try {
      releaseResponse = await fetch(apiBase + "/releases/tags/" + encodeURIComponent(tag), { headers });
    } catch {
      await replay.body.cancel().catch(() => {});
      return json({ error: "Connessione all'API GitHub non riuscita durante la lettura della release immagini." }, 502);
    }
    if (releaseResponse.status === 404 && tag === "lunar-media") {
      const branch = await ensureGitHubDefaultBranch(apiBase, repository, headers);
      if (!branch.branch) {
        await replay.body.cancel().catch(() => {});
        return json({ error: branch.error || "Repository GitHub non pronto per l'archivio immagini." }, 502);
      }
      try {
        releaseResponse = await fetch(apiBase + "/releases", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            tag_name: tag, target_commitish: branch.branch, name: "Lunar Media Library",
            body: "Archivio immagini gestito da Lunar Admin.", draft: false, prerelease: true
          })
        });
      } catch {
        await replay.body.cancel().catch(() => {});
        return json({ error: "Connessione GitHub interrotta durante la creazione dell'archivio immagini." }, 502);
      }
      if (releaseResponse.status === 422) {
        releaseResponse = await fetch(apiBase + "/releases/tags/" + encodeURIComponent(tag), { headers }).catch(() => null);
      }
    }
    if (!releaseResponse.ok) {
      await replay.body.cancel().catch(() => {});
      return json({ error: "Impossibile creare o leggere l'archivio immagini GitHub.", status: releaseResponse.status }, 502);
    }
    const release = await releaseResponse.json();
    let uploadUrl;
    try {
      uploadUrl = new URL(String(release.upload_url || "").replace(/\{\?name,label\}$/, ""));
      if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "uploads.github.com") throw new Error("host non autorizzato");
    } catch {
      await replay.body.cancel().catch(() => {});
      return json({ error: "URL upload GitHub non valido." }, 502);
    }
    uploadUrl.searchParams.set("name", storedName);
    let uploaded;
    try {
      uploaded = await fetch(uploadUrl.toString(), {
        method: "POST",
        headers: { ...headers, "Content-Type": acceptedMime },
        body: fixedLengthBody(uploadStream.body, declared.size)
      });
    } catch {
      const reason = uploadStream.failure?.message;
      if (reason === "UPLOAD_TOO_LARGE") return json({ error: "L'immagine supera il limite massimo di 10 MB." }, 413);
      if (reason === "UPLOAD_SIZE_MISMATCH") return json({ error: "I byte ricevuti non corrispondono al Content-Length dichiarato." }, 422);
      return json({ error: "Trasferimento dell'immagine verso GitHub interrotto. Riprova." }, 502);
    }
    if (uploaded.status === 422) return json({ error: "GitHub ha rifiutato il file. Riprova con un altro nome." }, 409);
    if (!uploaded.ok) return json({ error: "GitHub non ha accettato l'immagine.", status: uploaded.status }, 502);
    const asset = await uploaded.json();
    let computedSha;
    try { computedSha = await uploadStream.sha256; }
    catch { return json({ error: "Non è stato possibile completare il calcolo SHA-256 dell'immagine." }, 422); }
    const receivedSize = uploadStream.size;
    const assetSize = Number(asset.size);
    const assetId = Number(asset.id);
    if (!Number.isSafeInteger(assetId) || assetId < 1) {
      return json({ error: "GitHub non ha restituito un ID valido per l'immagine caricata." }, 502);
    }
    const recordImageReconciliation = async reason => {
      await env.DB.prepare("INSERT OR REPLACE INTO lunar_files (id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status, reconciliation_error) VALUES (?, ?, ?, ?, ?, ?, 'image', NULL, ?, ?, NULL, 'reconciliation', ?)")
        .bind(crypto.randomUUID(), repository, release.tag_name, assetId, asset.name || storedName, acceptedMime, receivedSize, computedSha, reason).run();
    };
    let githubDigest = String(asset.digest || "").replace(/^sha256:/i, "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(githubDigest)) {
      try {
        const refreshed = await fetch(apiBase + "/releases/tags/" + encodeURIComponent(release.tag_name), { headers });
        if (refreshed.ok) {
          const current = await refreshed.json();
          const found = (current.assets || []).find(item => Number(item.id) === assetId);
          githubDigest = String(found?.digest || "").replace(/^sha256:/i, "").toLowerCase();
        }
      } catch {}
    }
    const digestMismatch = !/^[a-f0-9]{64}$/.test(githubDigest) || githubDigest !== computedSha;
    if (!Number.isSafeInteger(assetSize) || assetSize !== receivedSize || digestMismatch) {
      let removed = false;
      try {
        const deleted = await fetch(apiBase + "/releases/assets/" + assetId, { method: "DELETE", headers });
        removed = deleted.status === 204 || deleted.status === 404;
      } catch {}
      if (!removed) {
        try {
          await recordImageReconciliation(digestMismatch
            ? "Checksum SHA-256 immagine Worker/GitHub non corrispondente; eliminazione GitHub non riuscita."
            : "Dimensione immagine ricevuta/registrata da GitHub non corrispondente; eliminazione GitHub non riuscita.");
        } catch {}
      }
      return json({
        error: removed
          ? (digestMismatch ? "Digest SHA-256 GitHub immagine mancante o diverso: asset eliminato." : "Dimensione immagine non corrispondente: asset eliminato.")
          : "Immagine non verificata (digest GitHub mancante/diverso o dimensione errata) e asset non eliminato; registrata per riconciliazione.",
        reconciliation: !removed
      }, 422);
    }
    const fileId = crypto.randomUUID();
    try {
      await env.DB.prepare("INSERT INTO lunar_files (id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status) VALUES (?, ?, ?, ?, ?, ?, 'image', NULL, ?, ?, NULL, 'active')")
        .bind(fileId, repository, release.tag_name, assetId, asset.name || storedName, acceptedMime, receivedSize, computedSha).run();
    } catch (error) {
      let removed = false;
      try {
        const deleted = await fetch(apiBase + "/releases/assets/" + assetId, { method: "DELETE", headers });
        removed = deleted.status === 204 || deleted.status === 404;
      } catch {}
      if (!removed) {
        try {
          await env.DB.prepare("INSERT OR REPLACE INTO lunar_files (id, github_repository, release_tag, github_asset_id, file_name, content_type, file_kind, platform, size_bytes, sha256, app_id, status, reconciliation_error) VALUES (?, ?, ?, ?, ?, ?, 'image', NULL, ?, ?, NULL, 'reconciliation', ?)")
            .bind(fileId, repository, release.tag_name, assetId, asset.name || storedName, acceptedMime, receivedSize, computedSha, "D1 non ha registrato l'immagine dopo l'upload GitHub.").run();
        } catch {}
      }
      return json({ error: removed ? "D1 non ha salvato l'immagine: asset rimosso da GitHub." : "Immagine caricata ma non registrata; richiede riconciliazione.", reconciliation: !removed }, 503);
    }
    const assetUrl = new URL("/media/" + encodeURIComponent(release.tag_name) + "/" + encodeURIComponent(asset.name || storedName), new URL(request.url).origin).toString();
    return json({ ok: true, release: { tag: release.tag_name, url: release.html_url }, asset: { id: assetId, name: asset.name || storedName, url: assetUrl, size: receivedSize, sha256: computedSha, contentType: asset.content_type || acceptedMime } });
  }
  if (path === "/api/admin/github/releases" && request.method === "GET") {
    let repo;
    try { repo = appRepositoryForUpload(env); }
    catch (error) { return json({ error: error.message }, 503); }
    const headers = { "Accept": "application/vnd.github+json", "User-Agent": "Lunar-Admin", "X-GitHub-Api-Version": "2022-11-28" };
    // Read and write credentials stay separate. Never use GITHUB_TOKEN as a
    // fallback for release listing, which is a read-only operation.
    const readToken = env.GITHUB_READ_TOKEN;
    if (readToken) headers.Authorization = "Bearer " + readToken;
    let response;
    try {
      response = await fetch("https://api.github.com/repos/" + repo + "/releases?per_page=30", { headers });
    } catch {
      return json({ error: "GitHub non raggiungibile: impossibile caricare l'elenco release." }, 502);
    }
    if (!response.ok) {
      const details = await response.clone().json().catch(() => ({}));
      const reason = typeof details.message === "string" ? " " + details.message : "";
      const permissionHint = response.status === 401 || response.status === 403 || response.status === 404
        ? " Verifica che il token abbia accesso in lettura al repository " + repo + "."
        : "";
      return json({ error: "GitHub API non disponibile (HTTP " + response.status + ")." + permissionHint + reason, status: response.status }, 502);
    }
    const releases = await response.json();
    return json({ releases: releases.map(r => ({
      tag: r.tag_name, name: r.name, url: r.html_url, publishedAt: r.published_at,
      assets: (r.assets || []).map(a => ({ name: a.name, url: a.browser_download_url, size: a.size, contentType: a.content_type, sha256: String(a.digest || "").replace(/^sha256:/i, "") }))
    })) });
  }
  return json({ error: "Endpoint non trovato." }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    let response;
    if (url.pathname.startsWith("/api/")) {
      try { response = await handleApi(request, env); }
      catch { response = json({ error: "Errore interno del servizio." }, 500); }
    } else if (url.pathname.startsWith("/download/") || url.pathname.startsWith("/media/")) {
      try { response = await releaseDownload(request, env, ctx); }
      catch (error) { response = json({ error: error.message || "Download non disponibile." }, error.status || 502); }
    } else if (env.ASSETS) {
      response = await env.ASSETS.fetch(request);
    } else {
      response = new Response("Lunar assets non configurati.", { status: 503 });
    }
    return withSecurityHeaders(response);
  }
};
