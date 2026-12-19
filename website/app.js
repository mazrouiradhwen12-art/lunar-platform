(() => {
  "use strict";
  const API = "/api";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const platformNames = { windows: "Windows", linux: "Fedora / Nobara (RPM)" };
  let apps = [];
  let activeApp = null;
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
  function storedPlatform() {
    try {
      const value = localStorage.getItem("lunar.platform");
      return value === "windows" || value === "linux" ? value : detectPlatform();
    } catch { return detectPlatform(); }
  }
  let globalPlatform = storedPlatform();
  function readMap(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "{}");
      if (!value || typeof value !== "object" || Array.isArray(value)) return {};
      return Object.fromEntries(Object.entries(value).filter(([id, platform]) =>
        typeof id === "string" && (platform === "windows" || platform === "linux")));
    } catch { return {}; }
  }
  function readFavorites() {
    try {
      const value = JSON.parse(localStorage.getItem("lunar.favorites") || "[]");
      return new Set(Array.isArray(value) ? value.filter(x => typeof x === "string").slice(0, 1000) : []);
    } catch { return new Set(); }
  }
  let appPlatforms = readMap("lunar.app-platforms");
  let favorites = readFavorites();
  function saveLocal() {
    try {
      localStorage.setItem("lunar.platform", globalPlatform);
      localStorage.setItem("lunar.app-platforms", JSON.stringify(appPlatforms));
      localStorage.setItem("lunar.favorites", JSON.stringify([...favorites]));
    } catch { toast("Il browser non consente di salvare le preferenze locali."); }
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
  function safePackageUrl(pkg, platform) {
    try {
      if (!pkg?.sha256 || !/^[a-f0-9]{64}$/i.test(pkg.sha256)) return "";
      const url = new URL(pkg.url);
      const routePlatform = platform === "windows" ? "windows" : "rpm";
      const parts = url.pathname.split("/").filter(Boolean);
      if (url.protocol !== "https:" || url.origin !== location.origin
        || url.username || url.password || url.hash
        || parts.length !== 4 || parts[0] !== "download" || parts[1] !== "apps"
        || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/.test(parts[2])
        || parts[2].includes("..") || parts[3] !== routePlatform
        || url.search !== "?sha256=" + pkg.sha256.toLowerCase()) return "";
      return url.href;
    } catch { return ""; }
  }
  function platformPackage(app, platform) {
    const compatibility = app.compatibility || {};
    const packages = app.packages || {};
    const pkg = platform === "windows" ? packages.windows : packages.rpm;
    const supported = platform === "windows"
      ? compatibility.windows?.available === true
      : (compatibility.fedora?.available === true || compatibility.nobara?.available === true);
    const verified = /^[a-f0-9]{64}$/i.test(pkg?.sha256 || "");
    return supported && pkg?.url && pkg?.fileName && verified && safePackageUrl(pkg, platform) ? pkg : null;
  }
  function appPreference(app) {
    return appPlatforms[app.id] || globalPlatform;
  }
  function effectivePlatform(app) {
    const preference = appPreference(app);
    if (platformPackage(app, preference)) return preference;
    const fallback = preference === "windows" ? "linux" : "windows";
    if (platformPackage(app, fallback)) return fallback;
    return preference;
  }
  function createIcon(app, sizeClass = "") {
    const icon = document.createElement("div");
    icon.className = "app-icon " + sizeClass;
    const src = safeHttpUrl(app.graphics?.icon || app.icon || "");
    if (src) {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      img.loading = "lazy";
      img.onerror = () => { icon.textContent = (app.name || "L").slice(0, 1).toUpperCase(); };
      icon.append(img);
    } else {
      icon.textContent = (app.name || "L").slice(0, 1).toUpperCase();
    }
    return icon;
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

  async function loadCatalog(force = false) {
    if (apps.length && !force) { renderStore(); return; }
    const status = $("#storeStatus");
    if (status) status.textContent = "Caricamento catalogo…";
    try {
      const response = await fetch(API + "/catalog", { headers: { "Accept": "application/json" }, cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      apps = Array.isArray(data.apps) ? data.apps : [];
      populateCategories();
      renderStore();
      if (status) status.textContent = apps.length + (apps.length === 1 ? " applicazione pubblicata." : " applicazioni pubblicate.");
    } catch (error) {
      if (status) status.textContent = "Catalogo non disponibile al momento. " + (apps.length ? "Mostro i dati già caricati." : "Riprova più tardi.");
      if (apps.length) renderStore();
    }
    const summary = $("#systemSummary");
    if (summary) summary.textContent = "Sistema rilevato: " + detectedPlatformLabel() + " · Pacchetto selezionato: " + platformNames[globalPlatform];
  }
  function populateCategories() {
    const select = $("#categoryFilter");
    if (!select) return;
    const previous = select.value;
    const categories = [...new Set(apps.map(app => app.category).filter(Boolean))].sort((a,b) => a.localeCompare(b, "it"));
    select.replaceChildren(new Option("Tutte le categorie", ""));
    categories.forEach(category => select.add(new Option(category, category)));
    if (categories.includes(previous)) select.value = previous;
  }
  function renderStore() {
    const grid = $("#storeGrid");
    if (!grid) return;
    const query = ($("#storeSearch")?.value || "").trim().toLocaleLowerCase("it");
    const category = $("#categoryFilter")?.value || "";
    const filter = $("#storeFilter")?.value || "all";
    const shown = apps.filter(app => {
      const searchable = [app.name, app.developer, app.category, app.subtitle, app.shortDescription, app.description].join(" ").toLocaleLowerCase("it");
      if (query && !searchable.includes(query)) return false;
      if (category && app.category !== category) return false;
      if (filter === "favorites" && !favorites.has(app.id)) return false;
      if (filter === "available" && !platformPackage(app, effectivePlatform(app))) return false;
      return true;
    });
    grid.replaceChildren();
    if (!shown.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = apps.length ? "Nessuna applicazione corrisponde ai filtri." : "Non ci sono ancora applicazioni pubblicate nel catalogo.";
      grid.append(empty);
      return;
    }
    for (const app of shown) grid.append(createAppCard(app));
  }
  function createAppCard(app) {
    const card = document.createElement("article");
    card.className = "app-card";
    applyAppPalette(card, app);
    const head = document.createElement("div");
    head.className = "app-card-head";
    head.append(createIcon(app));
    const label = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = app.name || "Applicazione";
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = [app.category, app.version ? "v" + app.version : "", app.developer].filter(Boolean).join(" · ");
    label.append(title, meta);
    head.append(label);
    card.append(head);
    const description = document.createElement("p");
    description.textContent = app.shortDescription || app.subtitle || app.description || "Nessuna descrizione disponibile.";
    card.append(description);
    const footer = document.createElement("div");
    footer.className = "app-card-footer";
    const platform = effectivePlatform(app);
    const pkg = platformPackage(app, platform);
    const install = document.createElement("a");
    install.className = "button button-green";
    install.textContent = pkg ? "INSTALLA PER " + (platform === "windows" ? "WINDOWS" : "FEDORA / NOBARA") : "NON DISPONIBILE";
    install.href = pkg ? safePackageUrl(pkg, platform) : "#";
    if (pkg) { install.target = "_blank"; install.rel = "noopener noreferrer"; }
    else { install.classList.add("is-disabled"); install.setAttribute("aria-disabled", "true"); install.addEventListener("click", e => e.preventDefault()); }
    const favorite = document.createElement("button");
    favorite.className = "button button-outline";
    favorite.type = "button";
    favorite.setAttribute("aria-label", favorites.has(app.id) ? "Rimuovi dai preferiti" : "Aggiungi ai preferiti");
    favorite.textContent = favorites.has(app.id) ? "♥" : "♡";
    favorite.addEventListener("click", () => {
      if (favorites.has(app.id)) favorites.delete(app.id); else favorites.add(app.id);
      saveLocal(); renderStore();
    });
    footer.append(install, favorite);
    card.append(footer);
    const secondary = document.createElement("button");
    secondary.className = "other-system";
    secondary.type = "button";
    secondary.textContent = "Non è il tuo sistema?";
    secondary.addEventListener("click", () => openPlatformModal(app));
    card.append(secondary);
    card.addEventListener("dblclick", () => openDetails(app));
    title.addEventListener("click", () => openDetails(app));
    title.classList.add("clickable-title");
    return card;
  }
  function openPlatformModal(app) {
    activeApp = app;
    $("#platformChoice").value = appPreference(app);
    $("#platformScope").value = "app";
    refreshAvailability();
    $("#platformModal").classList.add("show");
    $("#platformModal").setAttribute("aria-hidden", "false");
  }
  function refreshAvailability() {
    if (!activeApp) return;
    const platform = $("#platformChoice").value;
    const pkg = platformPackage(activeApp, platform);
    $("#platformAvailability").textContent = pkg
      ? "Pacchetto pubblicato e verificabile: " + pkg.fileName + (pkg.version ? " · versione " + pkg.version : "") + "."
      : "Non risulta un pacchetto pubblicato e verificabile per " + platformNames[platform] + ". La scelta verrà salvata, ma Lunar non mostrerà un download inesistente.";
  }
  $("#platformChoice")?.addEventListener("change", refreshAvailability);
  $("#confirmPlatform")?.addEventListener("click", () => {
    if (!activeApp) return;
    const platform = $("#platformChoice").value;
    if ($("#platformScope").value === "global") {
      globalPlatform = platform;
      localStorage.setItem("lunar.platform", platform);
    } else {
      appPlatforms[activeApp.id] = platform;
    }
    saveLocal();
    closeModals();
    renderStore();
    toast("Preferenza aggiornata.");
  });
  function closeModals() {
    $$(".modal").forEach(modal => {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
    });
  }
  $$("[data-close-modal]").forEach(button => button.addEventListener("click", closeModals));
  $$(".modal").forEach(modal => modal.addEventListener("click", event => { if (event.target === modal) closeModals(); }));
  $("#storeSearch")?.addEventListener("input", renderStore);
  $("#categoryFilter")?.addEventListener("change", renderStore);
  $("#storeFilter")?.addEventListener("change", renderStore);

  function openDetails(app) {
    activeApp = app;
    const root = $("#appDetail");
    root.replaceChildren();
    $("#detailModal .modal-card").dataset.palette = validPalette(app.graphics?.palette);
    const bannerUrl = safeHttpUrl(app.graphics?.banner || app.graphics?.cover || "");
    if (bannerUrl) {
      const banner = document.createElement("img");
      banner.className = "detail-banner";
      banner.src = bannerUrl;
      banner.alt = "";
      root.append(banner);
    }
    const head = document.createElement("div");
    head.className = "detail-head";
    head.append(createIcon(app));
    const identity = document.createElement("div");
    const h = document.createElement("h2");
    h.id = "detailTitle";
    h.textContent = app.name;
    const meta = document.createElement("div");
    meta.className = "detail-meta";
    meta.textContent = [app.developer, app.category, app.version ? "v" + app.version : ""].filter(Boolean).join(" · ");
    identity.append(h, meta);
    head.append(identity);
    root.append(head);
    const summary = document.createElement("p");
    summary.textContent = app.description || app.shortDescription || "Nessuna descrizione disponibile.";
    root.append(summary);
    const addList = (title, items) => {
      if (!Array.isArray(items) || !items.length) return;
      const section = document.createElement("section");
      section.className = "detail-section";
      const h3 = document.createElement("h3"); h3.textContent = title;
      const ul = document.createElement("ul");
      items.forEach(item => { const li = document.createElement("li"); li.textContent = item; ul.append(li); });
      section.append(h3, ul); root.append(section);
    };
    addList("Funzionalità", app.features);
    addList("Requisiti", app.requirements);
    const compatibility = app.compatibility || {};
    const compatibilitySection = document.createElement("section");
    compatibilitySection.className = "detail-section";
    const compatibilityTitle = document.createElement("h3");
    compatibilityTitle.textContent = "Compatibilità";
    const compatibilityList = document.createElement("ul");
    for (const [label, key] of [["Windows", "windows"], ["Fedora", "fedora"], ["Nobara", "nobara"]]) {
      const entry = compatibility[key] || {};
      const li = document.createElement("li");
      li.textContent = label + ": " + (entry.available ? "Disponibile" : "Non pubblicato")
        + (entry.minimumVersion ? " · versione minima " + entry.minimumVersion : "")
        + (Array.isArray(entry.architectures) && entry.architectures.length ? " · " + entry.architectures.join(", ") : "");
      compatibilityList.append(li);
    }
    compatibilitySection.append(compatibilityTitle, compatibilityList);
    root.append(compatibilitySection);
    const packages = app.packages || {};
    const packageRows = [["Windows", packages.windows], ["RPM", packages.rpm]].filter(([label, pkg]) => pkg?.fileName);
    if (packageRows.length) {
      const section = document.createElement("section");
      section.className = "detail-section";
      const h3 = document.createElement("h3"); h3.textContent = "Pacchetti";
      const ul = document.createElement("ul");
      packageRows.forEach(([label, pkg]) => {
        const li = document.createElement("li");
        li.textContent = label + ": " + pkg.fileName + (pkg.size ? " · " + pkg.size : "") + (pkg.version ? " · v" + pkg.version : "");
        ul.append(li);
      });
      section.append(h3, ul); root.append(section);
    }
    const guides = app.guides || {};
    const guideList = [
      ["Guida Windows", guides.windows?.instructions],
      ["Guida tramite Wine", guides.wine?.instructions],
      ["Guida grafica Linux", guides.linuxGui?.instructions]
    ].filter(x => x[1]);
    guideList.forEach(([title, text]) => {
      const section = document.createElement("section"); section.className = "detail-section";
      const h3 = document.createElement("h3"); h3.textContent = title;
      const p = document.createElement("p"); p.textContent = text;
      section.append(h3, p); root.append(section);
    });
    const commands = guides.terminal?.commands;
    if (Array.isArray(commands) && commands.length) {
      const section = document.createElement("section"); section.className = "detail-section";
      const h3 = document.createElement("h3"); h3.textContent = "Istruzioni terminale";
      const pre = document.createElement("pre"); pre.textContent = commands.join("\n");
      section.append(h3, pre); root.append(section);
    }
    const problems = Array.isArray(guides.troubleshooting) ? guides.troubleshooting : [];
    if (problems.length) {
      const section = document.createElement("section"); section.className = "detail-section";
      const h3 = document.createElement("h3"); h3.textContent = "Problemi comuni";
      const list = document.createElement("ul");
      problems.forEach(item => {
        const li = document.createElement("li");
        li.textContent = typeof item === "string" ? item : [item.problem, item.solution].filter(Boolean).join(" — ");
        list.append(li);
      });
      section.append(h3, list); root.append(section);
    }
    addList("Cronologia versioni", app.changelog);
    const screenshots = (app.graphics?.screenshots || []).map(safeHttpUrl).filter(Boolean);
    if (screenshots.length) {
      const section = document.createElement("section"); section.className = "detail-section";
      const h3 = document.createElement("h3"); h3.textContent = "Screenshot";
      const row = document.createElement("div"); row.className = "detail-screens";
      screenshots.forEach(src => { const img = document.createElement("img"); img.src = src; img.alt = "Screenshot di " + app.name; img.loading = "lazy"; row.append(img); });
      section.append(h3, row); root.append(section);
    }
    const action = document.createElement("div"); action.className = "modal-actions";
    const system = effectivePlatform(app), pkg = platformPackage(app, system);
    if (pkg) {
      const link = document.createElement("a"); link.className = "button button-green"; link.href = safePackageUrl(pkg, system);
      link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Scarica per " + platformNames[system]; action.append(link);
    }
    const alt = document.createElement("button"); alt.className = "button button-outline"; alt.textContent = "Non è il tuo sistema?"; alt.addEventListener("click", () => { closeModals(); openPlatformModal(app); }); action.append(alt);
    root.append(action);
    $("#detailModal").classList.add("show");
    $("#detailModal").setAttribute("aria-hidden", "false");
  }

  function renderSystemInfo() {
    const root = $("#systemInfo");
    if (!root || root.childElementCount) return;
    const ua = navigator.userAgent || "Non disponibile";
    const rows = [
      ["Sistema rilevato", detectedPlatformLabel()],
      ["Pacchetto preferito", platformNames[globalPlatform]],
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
    } catch (error) {
      toast(error.message);
    }
  }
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
  function applyAppPalette(element, app) {
    if (element) element.dataset.palette = validPalette(app?.graphics?.palette);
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
  async function uploadMedia(input) {
    const files = [...(input.files || [])];
    if (!files.length) return;
    const tag = $("#imageReleaseTag")?.value || "";
    const status = $("#imageUploadMessage");
    if (!tag) $("#imageReleaseTag").value = "lunar-media";
    const target = input.dataset.imageTarget;
    input.disabled = true;
    try {
      for (const file of files) {
        if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type) || !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
          throw new Error("Formato non supportato: usa PNG, JPG, WEBP o GIF.");
        }
        if (file.size < 1 || file.size > 10 * 1024 * 1024) {
          throw new Error("Ogni immagine deve pesare al massimo 10 MB.");
        }
        // Anteprima locale immediata, indipendente dal caricamento GitHub.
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
        status.textContent = "Anteprima pronta · caricamento online di " + file.name + "…";
        const payload = new FormData();
        payload.set("tag", tag);
        payload.set("file", file, file.name);
        const result = await api("/admin/github/image", { method: "POST", body: payload });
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
        status.textContent = "Caricata e salvata online: " + file.name;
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
      version: get("version"), architectures: prefix === "windows" ? csv(get("windowsArch")) : csv(get("fedoraArch") + "," + get("nobaraArch"))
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
      await api(endpoint, { method: editing ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(manifest) });
      message.textContent = "Applicazione salvata correttamente.";
      await loadAdminApps();
      const publicChanged = await fetch(API + "/catalog", { cache: "no-store" });
      if (publicChanged.ok) { const data = await publicChanged.json(); apps = data.apps || []; }
      toast("Catalogo aggiornato.");
      switchAdminTab("apps");
    } catch (error) { message.textContent = error.message; }
  });
  async function archiveApp(app) {
    if (!confirm("Archiviare " + app.name + "? Non verrà più mostrata nello Store pubblico.")) return;
    try {
      await api("/admin/apps/" + encodeURIComponent(app.id), { method: "DELETE" });
      await loadAdminApps(); toast("Applicazione archiviata.");
    } catch (error) { toast(error.message); }
  }
  $("#releaseUploadForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const message = $("#uploadMessage");
    const file = form.elements.namedItem("file")?.files?.[0];
    if (!file) {
      message.textContent = "Seleziona prima un file EXE o RPM.";
      return;
    }
    if (file.size < 1 || file.size > 75 * 1024 * 1024) {
      message.textContent = "Il file deve avere dimensione compresa tra 1 byte e 75 MB.";
      return;
    }
    message.textContent = "Caricamento su GitHub in corso…";
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const result = await api("/admin/github/upload", { method: "POST", body: new FormData(form) });
      const asset = result.asset || {};
      message.textContent = "Caricato: " + asset.name + " · SHA-256 " + (asset.sha256 || "non restituito") + ". Apri l'asset nell'elenco per associarlo a un'app.";
      form.reset();
      await loadGithubReleases();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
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

