const OWNER = "mazrouiradhwen12-art";
const REPO = "lunar-platform";
const DEFAULT_REPOSITORY = OWNER + "/" + REPO;

function repositoryFor(env, kind = "lunar") {
  if (kind === "apps") {
    const environment = String(env.LUNAR_ENV || "production");
    if (environment !== "production" && environment !== "staging") {
      throw new Error("Ambiente Lunar non riconosciuto.");
    }
    const expected = environment === "staging"
      ? "mazrouiradhwen12-art/lunar-apps-staging"
      : "mazrouiradhwen12-art/lunar-apps";
    if (String(env.APPS_REPOSITORY || "") !== expected) {
      throw new Error("Repository GitHub non corrispondente all'ambiente Lunar.");
    }
    return expected;
  }
  const value = String(env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY);
  if (value !== DEFAULT_REPOSITORY) throw new Error("Repository GitHub Lunar non autorizzato.");
  return value;
}
function apiFor(repository) { return "https://api.github.com/repos/" + repository; }
const RELEASE_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
  "github-production-release-asset-2e65be.s3.amazonaws.com"
]);

function githubHeaders(env, accept = "application/vnd.github+json", repository = DEFAULT_REPOSITORY) {
  const headers = new Headers({
    Accept: accept,
    "User-Agent": "Lunar-Worker",
    "X-GitHub-Api-Version": "2022-11-28"
  });
  const environment = String(env.LUNAR_ENV || "production");
  const expectedAppsRepository = environment === "staging"
    ? "mazrouiradhwen12-art/lunar-apps-staging"
    : environment === "production"
      ? "mazrouiradhwen12-art/lunar-apps"
      : "";
  const tokenIsScopedToThisRepository = Boolean(expectedAppsRepository)
    && String(env.APPS_REPOSITORY || "") === expectedAppsRepository
    && repository === expectedAppsRepository;
  // The read PAT is sent only to the configured app repository. Public
  // lunar-platform release metadata is always read without this credential.
  if (tokenIsScopedToThisRepository && env.GITHUB_READ_TOKEN) {
    headers.set("Authorization", "Bearer " + env.GITHUB_READ_TOKEN);
  }
  return headers;
}

async function githubJson(env, endpoint, repository = repositoryFor(env)) {
  const cacheKey = new Request("https://lunar-edge-cache.invalid/" + encodeURIComponent(repository) + "/" + endpoint);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached.json();
  }

  const response = await fetch(apiFor(repository) + "/" + endpoint, { headers: githubHeaders(env, "application/vnd.github+json", repository) });
  if (!response.ok) {
    const limited = response.status === 403 || response.status === 429;
    const message = limited
      ? "GitHub API rate limit raggiunto. Usa la cache e riprova dopo il reset."
      : "Release GitHub non disponibile.";
    throw Object.assign(new Error(message), {
      status: response.status,
      retryAfter: response.headers.get("Retry-After") || "",
      rateLimitReset: response.headers.get("X-RateLimit-Reset") || ""
    });
  }

  const data = await response.json();
  if (cache) {
    await cache.put(cacheKey, Response.json(data, {
      headers: { "Cache-Control": "public, max-age=300" }
    }));
  }
  return data;
}

function findAsset(release, name) {
  return (release.assets || []).find(asset =>
    asset.name === name && Number.isSafeInteger(Number(asset.id)) && Number(asset.id) > 0
  ) || null;
}

function releaseDigest(asset) {
  const value = String(asset?.digest || "").replace(/^sha256:/i, "").toLowerCase();
  return /^[a-f0-9]{64}$/.test(value) ? value : "";
}

function validAssetName(name, extensionPattern = /\.(exe|rpm)$/i) {
  return typeof name === "string"
    && /^[A-Za-z0-9][A-Za-z0-9._+() -]{0,179}$/.test(name)
    && !name.includes("..")
    && extensionPattern.test(name);
}

function queryParametersAllowed(url, allowSha256) {
  const entries = [...url.searchParams.entries()];
  if (!allowSha256) return entries.length === 0;
  if (entries.some(([key]) => key !== "sha256")) return false;
  return entries.filter(([key]) => key === "sha256").length <= 1;
}

function validRangeHeader(value, assetSize) {
  if (!value) return true;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return false;

  const start = match[1] ? Number(match[1]) : null;
  const end = match[2] ? Number(match[2]) : null;
  const size = Number(assetSize);

  if (start !== null && (!Number.isSafeInteger(start) || start < 0)) return false;
  if (end !== null && (!Number.isSafeInteger(end) || end < 0)) return false;
  if (start !== null && end !== null && end < start) return false;
  if (start === null && end === 0) return false;
  if (Number.isSafeInteger(size) && size > 0 && start !== null && start >= size) return false;
  return true;
}

function rangeNotSatisfiable(assetSize) {
  const size = Number.isSafeInteger(Number(assetSize)) && Number(assetSize) >= 0
    ? String(Number(assetSize))
    : "*";
  return new Response(null, {
    status: 416,
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes */" + size,
      "Cache-Control": "private, no-store",
      "Content-Length": "0"
    }
  });
}

async function fetchGitHubAsset(env, asset, request, repository) {
  let url = new URL(apiFor(repository) + "/releases/assets/" + Number(asset.id));
  const method = request.method === "HEAD" ? "HEAD" : "GET";
  const range = request.headers.get("Range");

  let headers = githubHeaders(env, "application/octet-stream", repository);
  if (range) headers.set("Range", range);

  let response = await fetch(url, { method, headers, redirect: "manual" });
  for (let redirects = 0; [301, 302, 303, 307, 308].includes(response.status); redirects++) {
    if (redirects >= 3) return new Response("Troppi redirect GitHub.", { status: 502 });

    const location = response.headers.get("Location");
    if (!location) return new Response("Redirect GitHub senza Location.", { status: 502 });

    try {
      url = new URL(location, url);
    } catch {
      return new Response("Redirect GitHub non valido.", { status: 502 });
    }

    // Check every redirect target before performing the next request.
    if (url.protocol !== "https:" || !RELEASE_HOSTS.has(url.hostname)) {
      return new Response("Host di download non autorizzato.", { status: 502 });
    }

    // Never forward the private GitHub token to a signed asset host.
    headers = new Headers({ Accept: "application/octet-stream" });
    if (range) headers.set("Range", range);
    response = await fetch(url, { method, headers, redirect: "manual" });
  }
  return response;
}

function assetCacheKey(request, asset, digest) {
  return new Request(new URL(
    "/__lunar_asset_cache__/" + Number(asset.id) + "/" + digest,
    request.url
  ));
}

function safeDownloadName(name) {
  return String(name || "download")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/["\r\n]/g, "_");
}

async function streamReleaseAsset(request, env, asset, digest, context, isImage = false, repository = repositoryFor(env)) {
  const range = request.headers.get("Range");
  if (range && !/^bytes=\d*-\d*$/i.test(range.trim())) {
    return new Response("Header Range non valido.", {
      status: 400,
      headers: { "Cache-Control": "private, no-store", "Content-Length": "0" }
    });
  }
  if (range && !validRangeHeader(range, asset.size)) {
    return rangeNotSatisfiable(asset.size);
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = assetCacheKey(request, asset, digest);
  if (cache && request.method === "GET" && !range) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const upstream = await fetchGitHubAsset(env, asset, request, repository);
  if (![200, 206, 416].includes(upstream.status)) {
    return new Response("Asset GitHub non disponibile.", {
      status: upstream.status === 404 ? 404 : 502
    });
  }

  const contentType = String(
   (isImage ? asset.content_type : "") || upstream.headers.get("Content-Type") || asset.content_type || ""
 ).split(";")[0].trim().toLowerCase();

  if (isImage && (
    !contentType.startsWith("image/")
    || !Number.isSafeInteger(Number(asset.size))
    || Number(asset.size) < 1
    || Number(asset.size) > 10 * 1024 * 1024
  )) {
    await upstream.body?.cancel();
    return new Response("L'asset non è un'immagine valida o supera 10 MB.", { status: 415 });
  }

  const cacheableFullBody = request.method === "GET"
    && !range
    && upstream.status === 200;
  const headers = new Headers({
    "Content-Type": isImage ? contentType : "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Cache-Control": cacheableFullBody ? "public, max-age=3600, s-maxage=86400, immutable" : "private, no-store"
  });

  for (const name of ["Content-Length", "Content-Range", "ETag", "Last-Modified"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }

  if (!isImage) {
    headers.set("Content-Disposition", "attachment; filename=\"" + safeDownloadName(asset.name) + "\"");
  }

  // Keep the upstream ReadableStream as the response body; never buffer the asset.
  const result = new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers
  });

  // Count one download only for a complete request or a range beginning at byte zero.
  if (!isImage && request.method === "GET" && env.DB
    && (upstream.status === 200 || upstream.status === 206)
    && (!range || (/^bytes=0-(?:\d+)?$/i.test(range.trim()) && !/^bytes=0-0$/i.test(range.trim())))
    && context?.waitUntil) {
    const update = env.DB.prepare(
      "UPDATE lunar_files SET download_count=download_count+1, last_downloaded_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE github_repository=? AND github_asset_id=? AND status='active'"
    ).bind(repository, Number(asset.id)).run().catch(() => {});
    context.waitUntil(update);
  }

  // Cache only complete 200 GET responses. Never cache partial or unsatisfiable ranges.
  if (cache && context && cacheableFullBody) {
    context.waitUntil(cache.put(cacheKey, result.clone()).catch(() => {}));
  }
  return result;
}

export async function lunarMetadata(request, env) {
  try {
    const repository = repositoryFor(env);
    const release = await githubJson(env, "releases/latest", repository);
    const origin = new URL(request.url).origin;

    const makePackage = async (asset, platform) => {
      if (!asset) return null;
      const sha256 = releaseDigest(asset);
      if (!sha256) return null;
      return {
        name: asset.name,
        size: Number(asset.size),
        sha256,
        version: release.tag_name,
        url: origin + "/download/lunar/" + platform + "?sha256=" + sha256
      };
    };

    const windows = await makePackage(findAsset(release, "Lunar-Setup.exe"), "windows");
    const rpmAsset = (release.assets || []).find(asset =>
      /\.rpm$/i.test(asset.name || "") && /x86_64\.rpm$/i.test(asset.name || "")
    );
    const rpm = await makePackage(rpmAsset, "rpm");

    return Response.json({
      version: release.tag_name,
      publishedAt: release.published_at,
      windows,
      rpm
    }, {
      headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" }
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: error.status || 502 });
  }
}

export async function releaseDownload(request, env, context) {
  const url = new URL(request.url);
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response("Metodo non consentito.", { status: 405 });
  }

  const lunarMatch = url.pathname.match(/^\/download\/lunar\/(windows|rpm)$/);
  const appMatch = url.pathname.match(/^\/download\/apps\/([a-z0-9-]+)\/(windows|rpm)$/);
  const releaseMatch = url.pathname.match(/^\/download\/release\/([A-Za-z0-9][A-Za-z0-9._-]{0,89})\/([^/]+)$/);
  const mediaMatch = url.pathname.match(/^\/media\/([A-Za-z0-9][A-Za-z0-9._-]{0,89})\/([^/]+)$/);
  const acceptsSha = Boolean(lunarMatch || appMatch);

  if (!queryParametersAllowed(url, acceptsSha)) {
    return new Response("Parametri URL non consentiti.", { status: 400 });
  }

  if (lunarMatch) {
    const repository = repositoryFor(env);
    const release = await githubJson(env, "releases/latest", repository);
    const asset = lunarMatch[1] === "windows"
      ? findAsset(release, "Lunar-Setup.exe")
      : (release.assets || []).find(item =>
        /\.rpm$/i.test(item.name || "") && /x86_64\.rpm$/i.test(item.name || "")
      );

    if (!asset) return new Response("Pacchetto non disponibile nell'ultima release stabile.", { status: 404 });

    const digest = releaseDigest(asset);
    if (!digest) return new Response("Digest SHA-256 GitHub non disponibile.", { status: 503 });
    if (url.searchParams.has("sha256") && url.searchParams.get("sha256") !== digest) {
      return new Response("Checksum aggiornato: ricarica la pagina.", { status: 409 });
    }
    return streamReleaseAsset(request, env, asset, digest, context, false, repository);
  }

  if (appMatch) {
    const repository = repositoryFor(env, "apps");
    const [, id, platform] = appMatch;
    const row = await env.DB.prepare(
      "SELECT manifest_json FROM lunar_apps_v2 WHERE id = ? AND status = 'published'"
    ).bind(id).first();
    if (!row) return new Response("Applicazione non trovata o non pubblicata.", { status: 404 });

    let manifest;
    try {
      manifest = JSON.parse(row.manifest_json);
    } catch {
      return new Response("Manifest catalogo non valido.", { status: 500 });
    }

    const packageInfo = platform === "windows"
      ? manifest.packages?.windows
      : manifest.packages?.rpm;
    const available = platform === "windows"
      ? manifest.compatibility?.windows?.available === true
      : manifest.compatibility?.fedora?.available === true
        || manifest.compatibility?.nobara?.available === true;
    if (!available || !packageInfo) {
      return new Response("Pacchetto non disponibile per la piattaforma selezionata.", { status: 404 });
    }

    let tag = "";
    let fileName = "";
    let expectedDigest = "";
    let expectedSize = 0;
    let expectedAssetId = null;

    if (packageInfo.fileId) {
      // New manifests carry only a fileId. lunar_files is the sole source of
      // package metadata; reject stale, cross-app, cross-platform or cross-env refs.
      const file = await env.DB.prepare(
        "SELECT github_repository, release_tag, github_asset_id, file_name, size_bytes, sha256, app_id, platform, file_kind, status FROM lunar_files WHERE id=?"
      ).bind(String(packageInfo.fileId)).first();
      if (!file || file.status !== "active" || file.file_kind !== "package"
        || file.github_repository !== repository || file.app_id !== id
        || file.platform !== platform || !Number.isSafeInteger(Number(file.github_asset_id))
        || Number(file.github_asset_id) < 1) {
        return new Response("Riferimento pacchetto non valido o non attivo nell'archivio Lunar.", { status: 404 });
      }
      tag = String(file.release_tag || "");
      fileName = String(file.file_name || "");
      expectedDigest = String(file.sha256 || "").toLowerCase();
      expectedSize = Number(file.size_bytes);
      expectedAssetId = Number(file.github_asset_id);
    } else {
      // Legacy manifests remain readable until migrated; all new uploads use fileId.
      tag = String(packageInfo.releaseTag || "");
      fileName = String(packageInfo.fileName || "");
      expectedDigest = String(packageInfo.sha256 || "").toLowerCase();
      expectedSize = Number(packageInfo.size);
      expectedAssetId = packageInfo.assetId ? Number(packageInfo.assetId) : null;
    }

    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag)
      || !validAssetName(fileName, platform === "windows" ? /\.exe$/i : /\.rpm$/i)
      || !/^[a-f0-9]{64}$/.test(expectedDigest)
      || !Number.isSafeInteger(expectedSize) || expectedSize < 1) {
      return new Response("Metadati pacchetto non validi nell'archivio Lunar.", { status: 409 });
    }
    if (url.searchParams.get("sha256") !== expectedDigest) {
      return new Response("Riferimento pacchetto scaduto. Aggiorna il catalogo.", { status: 409 });
    }

    const release = await githubJson(env, "releases/tags/" + encodeURIComponent(tag), repository);
    const asset = expectedAssetId
      ? (release.assets || []).find(item => Number(item.id) === expectedAssetId && item.name === fileName)
      : findAsset(release, fileName);
    const digest = asset ? releaseDigest(asset) : "";
    if (!asset || !digest || digest !== expectedDigest || Number(asset.size) !== expectedSize) {
      return new Response("L'asset GitHub non corrisponde a ID, dimensione o checksum registrati nell'archivio Lunar.", { status: 409 });
    }
    return streamReleaseAsset(request, env, asset, digest, context, false, repository);
  }

  if (releaseMatch) {
    let tag;
    let fileName;
    try {
      tag = decodeURIComponent(releaseMatch[1]);
      fileName = decodeURIComponent(releaseMatch[2]);
    } catch {
      return new Response("Percorso release non valido.", { status: 400 });
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag) || !validAssetName(fileName)) {
      return new Response("Asset release non consentito.", { status: 400 });
    }

    const release = await githubJson(env, "releases/tags/" + encodeURIComponent(tag));
    const asset = findAsset(release, fileName);
    const digest = asset ? releaseDigest(asset) : "";
    if (!asset || !digest) return new Response("Asset o digest GitHub non disponibile.", { status: 404 });
    return streamReleaseAsset(request, env, asset, digest, context);
  }

  if (mediaMatch) {
    const repository = repositoryFor(env, "apps");
    let tag;
    let fileName;
    try {
      tag = decodeURIComponent(mediaMatch[1]);
      fileName = decodeURIComponent(mediaMatch[2]);
    } catch {
      return new Response("Percorso immagine non valido.", { status: 400 });
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(tag)
      || !validAssetName(fileName, /\.(png|jpe?g|webp|gif)$/i)) {
      return new Response("Nome immagine non consentito.", { status: 400 });
    }

    const file = await env.DB.prepare(
      "SELECT github_asset_id, file_name, content_type, size_bytes, sha256, status FROM lunar_files WHERE github_repository=? AND release_tag=? AND file_name=? AND file_kind='image'"
    ).bind(repository, tag, fileName).first();
    if (!file || file.status !== "active") {
      return new Response("Immagine non trovata o non attiva nell'archivio Lunar.", { status: 404 });
    }
    const asset = {
      id: Number(file.github_asset_id),
      name: file.file_name,
      content_type: file.content_type,
      size: Number(file.size_bytes)
    };
    const digest = String(file.sha256 || "").toLowerCase();
    if (!Number.isSafeInteger(asset.id) || asset.id < 1
      || !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 10 * 1024 * 1024
      || !String(asset.content_type || "").toLowerCase().startsWith("image/")
      || !/^[a-f0-9]{64}$/.test(digest)) {
      return new Response("Metadati immagine non validi nell'archivio Lunar.", { status: 415 });
    }
    return streamReleaseAsset(request, env, asset, digest, context, true, repository);
  }

  return new Response("Download non trovato.", { status: 404 });
}
