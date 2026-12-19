(() => {
  "use strict";
  const API = "/api";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  let adminApps = [];
  let sessionReady = false;
  let toastTimer = 0;

  function detectPlatform() {
    const ua = navigator.userAgent || "";
    if (/Windows/i.test(ua)) return "windows";
    if (/Linux|X11/i.test(ua)) return "linux";
    return "windows";
  }
  function detectedPlatformLabel() {
    return detectPlatform() === "windows"
      ? "Windows"
      : "Linux (la distribuzione non è rilevabile dal browser)";
  }
  function toast(message) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }
  function safeHttpUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.href : "";
    } catch { return ""; }
  }
  function safeLunarDownloadUrl(file, platform) {
    try {
      const sha256 = String(file?.sha256 || "").toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sha256)) return "";
      const url = new URL(file.url);
      if (url.protocol !== "https:" || url.origin !== location.origin
        || url.username || url.password || url.hash
        || url.pathname !== "/download/lunar/" + platform
        || url.search !== "?sha256=" + sha256) return "";
      return url.href;
    } catch { return ""; }
  }
  function routeTo(name) {
    location.hash = name;
    if (name === "admin") {
      const url = new URL(location.href);
      url.searchParams.set("admin", "");
      history.replaceState(null, "", url);
    }
  }
  function currentRoute() {
    const hasAdminQuery = new URLSearchParams(location.search).has("admin");
    const hashRoute = (location.hash || "").slice(1);
    if (hasAdminQuery && (!hashRoute || hashRoute === "admin")) return "admin";
    if (hasAdminQuery && hashRoute !== "admin") {
      const url = new URL(location.href);
      url.searchParams.delete("admin");
      history.replaceState(null, "", url.pathname + url.search + location.hash);
    }
    return hashRoute || "home";
  }
  function renderRoute() {
    const route = currentRoute();
    const publicRoutes = ["home", "presentazione", "download", "installazione", "supporto", "system"];
    const active = publicRoutes.includes(route) ? route : route === "admin" ? "admin" : "home";
    $$(".page").forEach(el => el.classList.toggle("active", el.dataset.page === active));
    $$(".main-nav a").forEach(el => el.classList.toggle("active", el.dataset.route === active));
    $("#mobileNav")?.setAttribute("hidden", "");
    $("#mobileMenu")?.setAttribute("aria-expanded", "false");
    if (active === "admin") checkAdminSession();
    if (active === "system") renderSystemInfo();
    document.title = active === "admin" ? "Lunar — Amministrazione" : "Lunar — " + (active === "home" ? "Il tuo software, in un solo posto" : active);
  }
  window.addEventListener("hashchange", renderRoute);
  $("#mobileMenu")?.addEventListener("click", () => {
    const nav = $("#mobileNav");
    const open = nav.hasAttribute("hidden");
    if (open) nav.removeAttribute("hidden"); else nav.setAttribute("hidden", "");
    $("#mobileMenu").setAttribute("aria-expanded", String(open));
  });
  $("#mobileNav")?.addEventListener("click", event => {
    if (event.target.closest("a")) {
      $("#mobileNav").setAttribute("hidden", "");
      $("#mobileMenu").setAttribute("aria-expanded", "false");
    }
  });
  $$("[data-route]").forEach(link => link.addEventListener("click", () => {
    if (link.dataset.route === "admin") routeTo("admin");
  }));

  async function loadLunarDownloads() {
    const windows = $("#windowsDownload");
    const rpm = $("#rpmDownload");
    const status = $("#downloadStatus");
    const reset = (element, label) => {
      if (!element) return;
      element.removeAttribute("href");
      element.removeAttribute("target");
      element.removeAttribute("rel");
      element.setAttribute("aria-disabled", "true");
      element.classList.add("button-disabled");
      element.classList.remove("button-dark");
      element.textContent = label;
    };
    const showReleaseStatus = message => {
      if (!status) return;
      status.replaceChildren(document.createTextNode(message + " "));
      const link = document.createElement("a");
      link.href = "https://github.com/mazrouiradhwen12-art/lunar-platform/releases";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Apri le release GitHub";
      status.append(link);
    };

    reset(windows, "Setup Windows non ancora disponibile");
    reset(rpm, "RPM non ancora disponibile");
    if (status) status.textContent = "Verifica dei pacchetti pubblicati…";

    try {
      const data = await api("/downloads/lunar");
      const configure = (element, file, label, platform) => {
        const url = safeLunarDownloadUrl(file, platform);
        const checksumValid = /^[a-f0-9]{64}$/i.test(file?.sha256 || "");
        if (!element || !url || !checksumValid) return false;
        element.href = url;
        element.target = "_blank";
        element.rel = "noopener noreferrer";
        element.classList.remove("button-disabled");
        element.classList.add("button-dark");
        element.removeAttribute("aria-disabled");
        element.textContent = label + (file.version ? " · " + file.version : "");
        return true;
      };
      const windowsReady = configure(windows, data.windows, "Scarica Lunar per Windows", "windows");
      const rpmReady = configure(rpm, data.rpm, "Scarica Lunar per Fedora / Nobara", "rpm");
      const version = data.version ? "Release " + data.version + "." : "Release verificata.";
      if (windowsReady && rpmReady) {
        if (status) status.textContent = version + " Installer Windows e pacchetto RPM disponibili.";
      } else if (windowsReady) {
        showReleaseStatus(version + " Installer Windows disponibile; pacchetto RPM assente o senza checksum valido.");
      } else if (rpmReady) {
        showReleaseStatus(version + " RPM disponibile; installer Windows assente o senza checksum valido.");
      } else {
        showReleaseStatus("La release non contiene ancora gli installer verificabili. I pulsanti restano disattivati per evitare download incompleti.");
      }
    } catch (error) {
      const reason = error?.message || "La verifica della release GitHub non è riuscita.";
      showReleaseStatus(reason + " I download si attiveranno quando la release v2.0.0 includerà i file e i checksum corretti.");
    }
  }

  function renderSystemInfo() {
    const root = $("#systemInfo");
    if (!root || root.childElementCount) return;
    const ua = navigator.userAgent || "Non disponibile";
    const rows = [
      ["Sistema rilevato", detectedPlatformLabel()],
      ["Browser / ambiente", ua.slice(0, 150)],
      ["Architettura", navigator.userAgentData?.architecture || "Non esposta dal browser"],
      ["Memorizzazione", "Locale su questo dispositivo"]
    ];
    rows.forEach(([label, value]) => {
      const row = document.createElement("div"); row.className = "system-row";
      const a = document.createElement("span"); a.textContent = label;
      const b = document.createElement("span"); b.textContent = value;
      row.append(a, b); root.append(row);
    });
  }

  async function api(path, options = {}) {
    const response = await fetch(API + path, { credentials: "same-origin", ...options, headers: { "Accept": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Richiesta non riuscita: " + response.status);
    return data;
  }
  function setAdminAuthenticated(value) {
    $("#adminLogin").hidden = value;
    $("#adminDashboard").hidden = !value;
    $("#adminLogout").hidden = !value;
    sessionReady = value;
  }
  async function checkAdminSession() {
    if (sessionReady) return;
    try {
      const result = await api("/admin/session");
      setAdminAuthenticated(Boolean(result.authenticated));
      if (result.authenticated) await loadAdminApps();
    } catch {
      setAdminAuthenticated(false);
      $("#loginMessage").textContent = "Servizio amministrativo non raggiungibile.";
    }
  }
  $("#adminLogin")?.addEventListener("submit", async event => {
    event.preventDefault();
    const message = $("#loginMessage");
    message.textContent = "Verifica in corso…";
    try {
      await api("/admin/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: $("#adminToken").value }) });
      $("#adminToken").value = "";
      setAdminAuthenticated(true);
      message.textContent = "";
      await loadAdminApps();
      toast("Accesso eseguito.");
    } catch (error) {
      message.textContent = error.message;
    }
  });
  $("#adminLogout")?.addEventListener("click", async () => {
    try { await api("/admin/session", { method: "DELETE" }); } catch {}
    setAdminAuthenticated(false);
    sessionReady = false;
    toast("Sessione terminata.");
  });
  async function loadAdminApps() {
    try {
      const data = await api("/admin/apps");
      adminApps = Array.isArray(data.apps) ? data.apps : [];
      renderAdminApps();
      await loadFileDashboard();
    } catch (error) {
      toast(error.message);
    }
  }
  async function loadFileDashboard() {
    const root = $("#fileDashboardList");
    if (!root) return;
    root.textContent = "Caricamento archivio…";
    try {
      const data = await api("/admin/files");
      root.replaceChildren();
      const files = Array.isArray(data.files) ? data.files : [];
      if (!files.length) {
        root.textContent = "Nessun file caricato tramite il nuovo archivio Lunar.";
        return;
      }
      files.forEach(file => {
        const card = document.createElement("article");
        card.className = "release-item";
        const title = document.createElement("h3");
        title.textContent = file.file_name || "File senza nome";
        const details = document.createElement("p");
        details.textContent = [
          file.file_kind,
          file.platform || "media",
          file.app_id ? "app " + file.app_id : "",
          formatBytes(Number(file.size_bytes)),
          Number(file.download_count || 0) + " download",
          file.last_downloaded_at ? "ultimo " + new Date(file.last_downloaded_at).toLocaleString("it-IT") : "mai scaricato",
          file.status
        ].filter(Boolean).join(" · ");
        card.append(title, details);
        if (file.reconciliation_error) {
          const warning = document.createElement("p");
          warning.className = "form-message";
          warning.textContent = "Da riconciliare: " + file.reconciliation_error;
          card.append(warning);
        }
        const actions = document.createElement("div");
        actions.className = "admin-actions";
        const remove = document.createElement("button");
        remove.className = "danger";
        remove.type = "button";
        remove.textContent = file.status === "reconciliation" ? "Riprova eliminazione" : "Elimina file";
        remove.addEventListener("click", async () => {
          if (!confirm("Eliminare " + file.file_name + " dal repository GitHub?")) return;
          remove.disabled = true;
          try {
            await api("/admin/files/" + encodeURIComponent(file.id), { method: "DELETE" });
            await loadFileDashboard();
            toast("Archivio aggiornato.");
          } catch (error) {
            toast(error.message);
            remove.disabled = false;
            await loadFileDashboard();
          }
        });
        actions.append(remove);
        card.append(actions);
        root.append(card);
      });
    } catch (error) {
      root.textContent = error.message || "Archivio non disponibile.";
    }
  }
  $("#loadFiles")?.addEventListener("click", loadFileDashboard);

  function renderAdminApps() {
    const list = $("#adminAppList");
    list.replaceChildren();
    if (!adminApps.length) {
      const p = document.createElement("p"); p.className = "body-copy"; p.textContent = "Il catalogo è vuoto. Crea la prima applicazione."; list.append(p); return;
    }
    adminApps.forEach(app => {
      const item = document.createElement("div"); item.className = "admin-app-item";
      const info = document.createElement("div");
      const b = document.createElement("b"); b.textContent = app.name + " · " + app.version;
      const small = document.createElement("small"); small.textContent = app.category + " · " + app.status + " · aggiornato " + (app.updatedAt || "—");
      info.append(b, small);
      const actions = document.createElement("div"); actions.className = "admin-actions";
      const edit = document.createElement("button"); edit.textContent = "Modifica"; edit.addEventListener("click", () => editApp(app));
      const archive = document.createElement("button"); archive.className = "danger"; archive.textContent = "Archivia"; archive.addEventListener("click", () => archiveApp(app));
      actions.append(edit, archive); item.append(info, actions); list.append(item);
    });
  }
  function switchAdminTab(name) {
    $$(".admin-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.adminTab === name));
    $$(".admin-panel").forEach(panel => panel.classList.toggle("active", panel.id === (name === "apps" ? "adminApps" : name === "editor" ? "adminEditor" : "adminReleases")));
  }
  $$(".admin-tab").forEach(tab => tab.addEventListener("click", () => switchAdminTab(tab.dataset.adminTab)));
  $("#newApp")?.addEventListener("click", () => resetEditor());
  $("#cancelEdit")?.addEventListener("click", () => switchAdminTab("apps"));
  function setField(form, name, value) {
    const field = form.elements.namedItem(name);
    if (field && field.type === "checkbox") field.checked = Boolean(value);
    else if (field) field.value = value ?? "";
  }
  function editApp(app) {
    const form = $("#appEditor");
    form.reset();
    setField(form, "id", app.id);
    const categoryField = form.elements.namedItem("category");
    if (categoryField && app.category && ![...categoryField.options].some(option => option.value === app.category)) {
      categoryField.add(new Option(app.category, app.category));
    }
    for (const key of ["name", "version", "developer", "category", "title", "subtitle", "shortDescription", "description", "status"]) setField(form, key, app[key]);
    const g = app.graphics || {};
    for (const key of ["icon", "banner", "cover"]) setField(form, key, g[key]);
    setField(form, "screenshots", (g.screenshots || []).join("\n"));
    setField(form, "palette", validPalette(g.palette));
    $("#editorTitle").textContent = "Modifica applicazione";
    $("#editorMode").textContent = "Modifica · " + (app.name || app.id);
    resetAccordionState();
    refreshMediaPreviews();
    refreshPalettePreview();
    setField(form, "features", (app.features || []).join("\n"));
    setField(form, "requirements", (app.requirements || []).join("\n"));
    const c = app.compatibility || {};
    for (const os of ["windows", "fedora", "nobara"]) {
      setField(form, os + "Available", c[os]?.available);
      setField(form, os + "Min", c[os]?.minimumVersion);
      setField(form, os + "Arch", (c[os]?.architectures || []).join(", "));
      if (os === "windows") setField(form, "windowsModes", (c[os]?.installModes || []).join(", "));
    }
    const p = app.packages || {};
    for (const [prefix, platform] of [["windows", p.windows], ["rpm", p.rpm]]) {
      setField(form, prefix + "Url", platform?.url);
      setField(form, prefix + "File", platform?.fileName);
      setField(form, prefix + "Size", platform?.size);
      setField(form, prefix + "Sha", platform?.sha256);
      setField(form, prefix + "Release", platform?.releaseUrl);
      setField(form, prefix + "ReleaseTag", platform?.releaseTag);
      setField(form, prefix + "AssetId", platform?.assetId);
    }
    const guides = app.guides || {};
    setField(form, "guideWindows", guides.windows?.instructions);
    setField(form, "guideWine", guides.wine?.instructions);
    setField(form, "guideLinux", guides.linuxGui?.instructions);
    setField(form, "guideTerminal", (guides.terminal?.commands || []).join("\n"));
    setField(form, "troubleshooting", (guides.troubleshooting || []).map(x => typeof x === "string" ? x : (x.problem || "") + " — " + (x.solution || "")).join("\n"));
    setField(form, "changelog", (app.changelog || []).map(x => typeof x === "string" ? x : JSON.stringify(x)).join("\n"));
    switchAdminTab("editor");
  }
  function resetEditor() {
    $("#appEditor").reset();
    setField($("#appEditor"), "id", "");
    $("#editorMessage").textContent = "";
    $("#imageUploadMessage").textContent = "";
    $("#editorTitle").textContent = "Nuova applicazione";
    $("#editorMode").textContent = "Bozza nuova";
    setField($("#appEditor"), "palette", "lunar");
    resetAccordionState();
    refreshMediaPreviews();
    refreshPalettePreview();
    switchAdminTab("editor");
  }
  function validPalette(value) {
    const allowed = ["lunar", "ocean", "forest", "sunset", "violet", "graphite", "rose", "amber"];
    return allowed.includes(value) ? value : "lunar";
  }
  function resetAccordionState() {
    $$(".editor-accordion").forEach((section, index) => { section.open = index === 0; });
  }
  $$(".editor-accordion").forEach(section => section.addEventListener("toggle", () => {
    if (section.open) $$(".editor-accordion").forEach(other => { if (other !== section) other.open = false; });
  }));
  function refreshPalettePreview() {
    const palette = validPalette($("#appPalette")?.value);
    const preview = $("#palettePreview");
    if (preview) preview.dataset.palette = palette;
  }
  $("#appPalette")?.addEventListener("change", refreshPalettePreview);
  function refreshMediaPreviews() {
    const form = $("#appEditor");
    if (!form) return;
    for (const [fieldName, previewId] of [["icon", "iconPreview"], ["banner", "bannerPreview"], ["cover", "coverPreview"]]) {
      const field = form.elements.namedItem(fieldName);
      const img = $("#" + previewId);
      const url = safeHttpUrl(field?.value || "");
      img.onerror = () => {
        img.hidden = true;
        const status = $("#imageUploadMessage");
        if (status) status.textContent = "Anteprima non disponibile: usa un link HTTPS diretto a un'immagine pubblica.";
      };
      if (url) { img.src = url; img.hidden = false; }
      else { img.removeAttribute("src"); img.hidden = true; }
    }
    const root = $("#screenshotPreviews");
    if (root) {
      root.replaceChildren();
      lines(form.elements.namedItem("screenshots")?.value).slice(0,12).forEach(url => {
        const safe = safeHttpUrl(url);
        if (!safe) return;
        const img = document.createElement("img");
        img.src = safe; img.alt = "Anteprima screenshot"; img.loading = "lazy";
        img.onerror = () => img.remove();
        root.append(img);
      });
    }
  }
  $$("[data-media-url]").forEach(field => field.addEventListener("input", refreshMediaPreviews));
  function uploadRawImage(file, tag, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", API + "/admin/github/image");
      xhr.withCredentials = true;
      xhr.setRequestHeader("Content-Type", file.type);
      xhr.setRequestHeader("X-Lunar-File-Name", file.name);
      xhr.setRequestHeader("X-Lunar-Release-Tag", tag);
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && onProgress) onProgress(Math.round(event.loaded / event.total * 100));
      };
      xhr.onerror = () => reject(new Error("Connessione interrotta durante il caricamento dell'immagine."));
      xhr.onload = () => {
        let result = {};
        try { result = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(result.error || "Caricamento immagine non riuscito: HTTP " + xhr.status));
        resolve(result);
      };
      xhr.send(file);
    });
  }
  async function uploadMedia(input) {
    const files = [...(input.files || [])];
    if (!files.length) return;
    const tag = $("#imageReleaseTag")?.value || "lunar-media";
    const status = $("#imageUploadMessage");
    const target = input.dataset.imageTarget;
    input.disabled = true;
    try {
      for (const file of files) {
        if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type) || !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
          throw new Error("Formato non supportato: usa PNG, JPG, WEBP o GIF.");
        }
        if (file.size < 12 || file.size > 10 * 1024 * 1024) {
          throw new Error("Ogni immagine deve pesare da 12 byte a 10 MB.");
        }
        const localUrl = URL.createObjectURL(file);
        if (target === "screenshots") {
          const preview = document.createElement("img");
          preview.src = localUrl;
          preview.alt = "Anteprima locale: " + file.name;
          preview.onerror = () => preview.remove();
          $("#screenshotPreviews")?.append(preview);
        } else {
          const previewId = ({ icon: "iconPreview", banner: "bannerPreview", cover: "coverPreview" })[target];
          const preview = previewId ? $("#" + previewId) : null;
          if (preview) { preview.src = localUrl; preview.hidden = false; }
        }
        status.textContent = "Anteprima pronta · caricamento online di " + file.name + "… 0%";
        const result = await uploadRawImage(file, tag, percent => {
          status.textContent = "Caricamento immagine su GitHub… " + percent + "%";
        });
        const url = safeHttpUrl(result.asset?.url || "");
        if (!url) throw new Error("GitHub non ha restituito un URL HTTPS valido.");
        const form = $("#appEditor");
        if (target === "screenshots") {
          const field = form.elements.namedItem("screenshots");
          field.value = [...lines(field.value), url].slice(0,12).join("\n");
        } else {
          setField(form, target, url);
        }
        refreshMediaPreviews();
        URL.revokeObjectURL(localUrl);
        status.textContent = "Caricata e salvata online: " + file.name;
        await loadFileDashboard();
      }
      toast(files.length === 1 ? "Immagine caricata e collegata." : "Immagini caricate e collegate.");
    } catch (error) {
      status.textContent = error.message || "Caricamento immagine non riuscito.";
    } finally {
      input.disabled = false;
      input.value = "";
    }
  }
  $$("[data-image-upload]").forEach(input => input.addEventListener("change", () => uploadMedia(input)));
  $("#refreshImageReleases")?.addEventListener("click", loadGithubReleases);

  function lines(value) { return String(value || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean); }
  function csv(value) { return String(value || "").split(",").map(x => x.trim()).filter(Boolean); }
  function parseTroubleshooting(value) {
    return lines(value).map(line => {
      const separator = line.indexOf(" — ");
      return separator < 0
        ? { problem: line, solution: "" }
        : { problem: line.slice(0, separator).trim(), solution: line.slice(separator + 3).trim() };
    });
  }
  function manifestFromForm(form) {
    const data = new FormData(form);
    const get = name => String(data.get(name) || "").trim();
    const bool = name => {
      const field = form.elements.namedItem(name);
      if (field?.type === "checkbox") return Boolean(field.checked);
      return get(name) === "true";
    };
    const pkg = prefix => ({
      url: get(prefix + "Url"), fileName: get(prefix + "File"), size: get(prefix + "Size"),
      sha256: get(prefix + "Sha").toLowerCase(), releaseUrl: get(prefix + "Release"),
      version: get("version"), releaseTag: get(prefix + "ReleaseTag"), assetId: Number(get(prefix + "AssetId")) || null,
      architectures: prefix === "windows" ? csv(get("windowsArch")) : csv(get("fedoraArch") + "," + get("nobaraArch"))
    });
    const os = (name, modes) => ({
      available: bool(name + "Available"),
      minimumVersion: get(name + "Min"),
      architectures: csv(get(name + "Arch")),
      installModes: modes ? csv(get(name + "Modes")) : []
    });
    const id = get("id") || get("name").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return {
      id, name: get("name"), version: get("version"), developer: get("developer"), category: get("category"),
      title: get("title"), subtitle: get("subtitle"), shortDescription: get("shortDescription"), description: get("description"),
      features: lines(get("features")), requirements: lines(get("requirements")),
      graphics: { icon: get("icon"), banner: get("banner"), cover: get("cover"), screenshots: lines(get("screenshots")).slice(0,12), palette: validPalette(get("palette")) },
      compatibility: { windows: os("windows", true), fedora: os("fedora", false), nobara: os("nobara", false) },
      packages: { windows: pkg("windows"), rpm: pkg("rpm") },
      guides: {
        windows: { instructions: get("guideWindows") },
        wine: { instructions: get("guideWine") },
        linuxGui: { instructions: get("guideLinux") },
        terminal: { commands: lines(get("guideTerminal")) },
        troubleshooting: parseTroubleshooting(get("troubleshooting"))
      },
      changelog: lines(get("changelog")),
      status: get("status")
    };
  }
  $("#appEditor")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const message = $("#editorMessage");
    message.textContent = "Salvataggio…";
    const manifest = manifestFromForm(form);
    const editing = Boolean(form.elements.namedItem("id").value);
    const endpoint = editing ? "/admin/apps/" + encodeURIComponent(manifest.id) : "/admin/apps";
    try {
      const saved = await api(endpoint, { method: editing ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(manifest) });
      setField(form, "id", saved.id || manifest.id);
      message.textContent = "Applicazione salvata correttamente. Ora puoi caricare i pacchetti nella sezione 05.";
      await loadAdminApps();
      toast("Catalogo aggiornato.");
      switchAdminTab("editor");
    } catch (error) { message.textContent = error.message; }
  });
  async function archiveApp(app) {
    if (!confirm("Archiviare " + app.name + "? Non sarà più visibile nel catalogo pubblico.")) return;
    try {
      await api("/admin/apps/" + encodeURIComponent(app.id), { method: "DELETE" });
      await loadAdminApps(); toast("Applicazione archiviata.");
    } catch (error) { toast(error.message); }
  }
  async function uploadPackageFile(file, platform, input) {
    const form = $("#appEditor");
    const appId = String(form.elements.namedItem("id")?.value || "").trim();
    const status = $("#" + (platform === "windows" ? "windowsUploadMessage" : "rpmUploadMessage"));
    if (!appId) {
      status.textContent = "Salva prima l'applicazione come bozza. Poi potrai caricare il pacchetto.";
      input.value = "";
      return;
    }
    const expectedExtension = platform === "windows" ? /\.exe$/i : /\.rpm$/i;
    if (!expectedExtension.test(file.name)) {
      status.textContent = platform === "windows" ? "Seleziona un file .exe." : "Seleziona un file .rpm.";
      input.value = "";
      return;
    }
    if (file.size < 4 || file.size > 75 * 1024 * 1024) {
      status.textContent = "Il file deve pesare da 4 byte a 75 MB.";
      input.value = "";
      return;
    }
    if (!crypto?.subtle?.digest) {
      status.textContent = "Questo browser non supporta il calcolo SHA-256 sicuro.";
      input.value = "";
      return;
    }
    input.disabled = true;
    const submit = $("#appEditor button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      status.textContent = "Calcolo SHA-256 del file…";
      const bytes = await file.arrayBuffer();
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
        .map(value => value.toString(16).padStart(2, "0")).join("");
      status.textContent = "Invio a GitHub… 0%";
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", API + "/admin/github/upload");
        xhr.withCredentials = true;
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.setRequestHeader("X-Lunar-App-Id", appId);
        xhr.setRequestHeader("X-Lunar-Platform", platform);
        xhr.setRequestHeader("X-Lunar-File-Name", file.name);
        xhr.setRequestHeader("X-Lunar-SHA256", digest);
        xhr.upload.onprogress = event => {
          if (event.lengthComputable) status.textContent = "Caricamento su GitHub… " + Math.round(event.loaded / event.total * 100) + "%";
        };
        xhr.onerror = () => reject(new Error("Connessione interrotta durante il caricamento."));
        xhr.onload = () => {
          let result = {};
          try { result = JSON.parse(xhr.responseText || "{}"); } catch {}
          if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(result.error || "Upload non riuscito: HTTP " + xhr.status));
          resolve(result);
        };
        xhr.send(file);
      }).then(async result => {
        const asset = result.asset || {};
        const prefix = platform === "windows" ? "windows" : "rpm";
        setField(form, prefix + "Url", asset.url || "");
        setField(form, prefix + "File", asset.fileName || asset.name || file.name);
        setField(form, prefix + "Size", String(asset.size || file.size));
        setField(form, prefix + "Sha", asset.sha256 || digest);
        setField(form, prefix + "Release", result.release?.url || "");
        setField(form, prefix + "ReleaseTag", asset.releaseTag || "");
        setField(form, prefix + "AssetId", String(asset.id || ""));
        status.textContent = "Caricato e verificato: " + file.name + " · SHA-256 corrispondente.";
        await loadAdminApps();
        await loadFileDashboard();
        toast("Pacchetto caricato e associato all'app.");
      });
    } catch (error) {
      status.textContent = error.message || "Caricamento non riuscito.";
    } finally {
      input.disabled = false;
      input.value = "";
      if (submit) submit.disabled = false;
    }
  }
  $$("[data-package-upload]").forEach(input => input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) uploadPackageFile(file, input.dataset.packageUpload, input);
  }));
  $("#loadReleases")?.addEventListener("click", loadGithubReleases);
  async function loadGithubReleases() {
    const root = $("#releaseList");
    root.textContent = "Caricamento release GitHub…";
    try {
      const data = await api("/admin/github/releases");
      const imageTag = $("#imageReleaseTag");
      if (imageTag) {
        const previousTag = imageTag.value || "lunar-media";
        imageTag.replaceChildren(new Option("Archivio immagini Lunar · automatico", "lunar-media"));
        (data.releases || []).filter(release => release.tag !== "lunar-media").forEach(release => imageTag.add(new Option(release.tag + (release.name ? " · " + release.name : ""), release.tag)));
        if (previousTag === "lunar-media" || (data.releases || []).some(release => release.tag === previousTag)) imageTag.value = previousTag;
      }
      root.replaceChildren();
      if (!data.releases?.length) { root.textContent = "Nessuna release trovata."; return; }
      data.releases.forEach(release => {
        const card = document.createElement("article"); card.className = "release-item";
        const title = document.createElement("h3"); title.textContent = release.name || release.tag;
        const desc = document.createElement("p"); desc.textContent = release.tag + " · " + (release.publishedAt ? new Date(release.publishedAt).toLocaleDateString("it-IT") : "data non disponibile");
        const assets = document.createElement("div"); assets.className = "release-assets";
        (release.assets || []).forEach(asset => {
          const btn = document.createElement("button"); btn.type = "button"; btn.textContent = asset.name + " · " + formatBytes(asset.size);
          btn.addEventListener("click", () => {
            // Keep the editor contents so Windows and RPM assets can be selected in sequence; images can be attached here too.
            switchAdminTab("editor");
            const form = $("#appEditor");
            if (/\.(png|jpe?g|webp|gif)$/i.test(asset.name)) {
              const target = $("#mediaAssetTarget")?.value || "icon";
              if (target === "screenshots") setField(form, "screenshots", [...lines(form.elements.namedItem("screenshots").value), asset.url].slice(0,12).join("\n"));
              else setField(form, target, asset.url);
              refreshMediaPreviews();
              toast("Immagine collegata: " + target + ".");
              return;
            }
            setField(form, "version", release.tag.replace(/^v/i, ""));
            setField(form, "changelog", "Release GitHub: " + release.url);
            if (/\.exe$/i.test(asset.name)) {
              setField(form, "windowsUrl", asset.url); setField(form, "windowsFile", asset.name); setField(form, "windowsSha", asset.sha256); setField(form, "windowsRelease", release.url); setField(form, "windowsAvailable", true);
            } else if (/\.rpm$/i.test(asset.name)) {
              setField(form, "rpmUrl", asset.url); setField(form, "rpmFile", asset.name); setField(form, "rpmSha", asset.sha256); setField(form, "rpmRelease", release.url); setField(form, "fedoraAvailable", true); setField(form, "nobaraAvailable", true);
            }
            toast("Release associata al modulo app: completa gli altri campi.");
          });
          assets.append(btn);
        });
        card.append(title, desc, assets); root.append(card);
      });
    } catch (error) {
      root.textContent = error.message;
    }
  }
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return "dimensione non disponibile";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  if (new URLSearchParams(location.search).has("admin")) {
    if (!location.hash) history.replaceState(null, "", location.pathname + location.search + "#admin");
  } else if (!location.hash) {
    history.replaceState(null, "", location.pathname + location.search + "#home");
  }
  renderRoute();
  loadLunarDownloads();
})();

