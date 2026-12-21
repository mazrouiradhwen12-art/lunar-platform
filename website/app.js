(() => {
  "use strict";
  const API = "/api";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const platformNames = { windows: "Windows", linux: "Fedora / Nobara (RPM)", unsupported: "Sistema non supportato" };
  let apps = [];
  let activeApp = null;
  let catalogLoaded = false;
  let modalReturnFocus = null;
  let globalPlatform = readStoredPlatform();
  let appPlatforms = readStoredMap("lunar.app-platforms");
  let favorites = readStoredFavorites();
  let adminApps = [];
  let sessionReady = false;
  let toastTimer = 0;

  function detectPlatform() {
    const ua = navigator.userAgent || "";
    if (/Windows/i.test(ua)) return "windows";
    if (/Android|iPhone|iPad|iPod|Macintosh|Mac OS X/i.test(ua)) return "unsupported";
    if (/Linux|X11/i.test(ua)) return "linux";
    return "unsupported";
  }
  function detectedPlatformLabel() {
    switch (detectPlatform()) {
      case "windows": return "Windows";
      case "linux": return "Linux · distribuzione da verificare";
      default: return "Sistema non riconosciuto o non supportato";
    }
  }
  function detectArchitecture() {
    const ua = navigator.userAgent || "";
    const hint = navigator.userAgentData?.architecture || "";
    const value = ua + " " + hint;
    if (/aarch64|arm64/i.test(value)) return "arm64";
    if (/x86_64|x64|amd64|win64/i.test(value)) return "x64";
    if (/i[3-6]86|\\bx86\\b/i.test(value)) return "x86";
    return "unknown";
  }
  function readStoredPlatform() {
    try {
      const value = localStorage.getItem("lunar.platform");
      if (value === "windows" || value === "linux") return value;
    } catch {}
    return detectPlatform();
  }
  function readStoredMap(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "{}");
      if (!value || typeof value !== "object" || Array.isArray(value)) return {};
      return Object.fromEntries(Object.entries(value).filter(([id, platform]) =>
        typeof id === "string" && (platform === "windows" || platform === "linux")));
    } catch { return {}; }
  }
  function readStoredFavorites() {
    try {
      const value = JSON.parse(localStorage.getItem("lunar.favorites") || "[]");
      return new Set(Array.isArray(value) ? value.filter(item => typeof item === "string").slice(0, 1000) : []);
    } catch { return new Set(); }
  }
  function saveLocal() {
    try {
      if (globalPlatform === "windows" || globalPlatform === "linux")
        localStorage.setItem("lunar.platform", globalPlatform);
      localStorage.setItem("lunar.app-platforms", JSON.stringify(appPlatforms));
      localStorage.setItem("lunar.favorites", JSON.stringify([...favorites]));
    } catch {
      toast("Il browser non consente di salvare le preferenze locali.");
    }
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
    const publicRoutes = ["home", "presentazione", "store", "download", "installazione", "supporto", "system"];
    const active = publicRoutes.includes(route) ? route : route === "admin" ? "admin" : "home";
    $$(".page").forEach(el => el.classList.toggle("active", el.dataset.page === active));
    $$(".main-nav a").forEach(el => el.classList.toggle("active", el.dataset.route === active));
    $("#mobileNav")?.setAttribute("hidden", "");
    $("#mobileMenu")?.setAttribute("aria-expanded", "false");
    if (active === "admin") checkAdminSession();
    if (active === "store") loadCatalog();
    if (active === "system") renderSystemInfo();
    document.title = active === "admin" ? "Lunar — Amministrazione" : active === "store" ? "Lunar — Software Store" : "Lunar — " + (active === "home" ? "Il tuo software, in un solo posto" : active);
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
      showReleaseStatus(reason + " I download si attiveranno quando GitHub pubblicherà una release stabile con installer e checksum validi.");
    }
  }

  function safeStoreImageUrl(value) {
    try {
      const url = new URL(value, location.origin);
      if (url.protocol !== "https:" || url.origin !== location.origin
        || url.username || url.password || url.search || url.hash
        || !url.pathname.startsWith("/media/")) return "";
      return url.href;
    } catch { return ""; }
  }
  function safePackageUrl(pkg, platform) {
    try {
      const sha256 = String(pkg?.sha256 || "").toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sha256)) return "";
      const url = new URL(pkg.url);
      const routePlatform = platform === "windows" ? "windows" : "rpm";
      const segments = url.pathname.split("/").filter(Boolean);
      if (url.protocol !== "https:" || url.origin !== location.origin
        || url.username || url.password || url.hash
        || segments.length !== 4 || segments[0] !== "download" || segments[1] !== "apps"
        || !/^[a-z0-9-]{1,90}$/.test(segments[2])
        || segments[2].includes("..") || segments[3] !== routePlatform
        || url.search !== "?sha256=" + sha256) return "";
      return url.href;
    } catch { return ""; }
  }
  function normalizedArchitecture(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (["x64", "amd64", "x86_64", "x86-64"].includes(raw)) return "x64";
    if (["arm64", "aarch64"].includes(raw)) return "arm64";
    if (["x86", "i386", "i686"].includes(raw)) return "x86";
    return raw;
  }
  function platformPackage(app, platform) {
    if (platform !== "windows" && platform !== "linux") return null;
    const compatibility = app.compatibility || {};
    const packages = app.packages || {};
    const pkg = platform === "windows" ? packages.windows : packages.rpm;
    const available = platform === "windows"
      ? compatibility.windows?.available === true
      : compatibility.fedora?.available === true || compatibility.nobara?.available === true;
    if (!available || !pkg?.fileName || !safePackageUrl(pkg, platform)) return null;
    if (platform === "windows" && !/\.exe$/i.test(pkg.fileName)) return null;
    if (platform === "linux" && !/\.rpm$/i.test(pkg.fileName)) return null;
    const host = normalizedArchitecture(detectArchitecture());
    if (host === "unknown") return null;
    const packageArchitectures = (pkg.architectures || []).map(normalizedArchitecture).filter(Boolean);
    const osArchitectures = platform === "windows"
      ? (compatibility.windows?.architectures || []).map(normalizedArchitecture).filter(Boolean)
      : [...(compatibility.fedora?.architectures || []), ...(compatibility.nobara?.architectures || [])].map(normalizedArchitecture).filter(Boolean);
    if (packageArchitectures.length && !packageArchitectures.includes(host)) return null;
    if (osArchitectures.length && !osArchitectures.includes(host)) return null;
    if (!packageArchitectures.length && !osArchitectures.length && host !== "x64") return null;
    return pkg;
  }
  function appPreference(app) {
    return appPlatforms[app.id] || globalPlatform;
  }
  function effectivePlatform(app) {
    const preferred = appPreference(app);
    if (preferred !== "windows" && preferred !== "linux") return "unsupported";
    const candidates = preferred === "windows" ? ["windows", "linux"] : ["linux", "windows"];
    return candidates.find(platform => platformPackage(app, platform)) || preferred;
  }
  function availabilitySummary(app, preferred, selected) {
    if (platformPackage(app, selected)) {
      if (selected !== preferred) {
        const preferredLabel = platformNames[preferred] || "il sistema rilevato";
        return "Non disponibile per " + preferredLabel + ". Pacchetto disponibile per " + platformNames[selected] + ".";
      }
      return availabilityReason(app, selected);
    }
    return "Non disponibile per questo sistema: " + availabilityReason(app, preferred);
  }
  function availabilityReason(app, platform) {
    if (platform === "unsupported") return "Il browser non riconosce un sistema desktop supportato.";
    const compatibility = app.compatibility || {};
    const packageInfo = platform === "windows" ? app.packages?.windows : app.packages?.rpm;
    const osEntries = platform === "windows"
      ? [compatibility.windows].filter(Boolean)
      : [compatibility.fedora, compatibility.nobara].filter(Boolean);
    if (!osEntries.some(entry => entry.available === true))
      return "L'applicazione non dichiara disponibilità per " + platformNames[platform] + ".";
    if (!packageInfo?.fileId && !packageInfo?.fileName)
      return "Non è collegato un pacchetto attivo nell'archivio GitHub/D1.";
    if (!packageInfo.fileName || !/^[a-f0-9]{64}$/i.test(packageInfo.sha256 || ""))
      return "Nome file o checksum SHA-256 non valido.";
    if (!safePackageUrl(packageInfo, platform))
      return "Il download non punta al proxy HTTPS ufficiale Lunar.";
    const architecture = normalizedArchitecture(detectArchitecture());
    const packageArchitectures = (packageInfo.architectures || []).map(normalizedArchitecture).filter(Boolean);
    const osArchitectures = osEntries.flatMap(entry => entry.architectures || []).map(normalizedArchitecture).filter(Boolean);
    if (architecture === "unknown") return "L'architettura del dispositivo non è esposta dal browser.";
    if (packageArchitectures.length && !packageArchitectures.includes(architecture))
      return "Il pacchetto supporta " + packageArchitectures.join(", ") + ", non " + architecture + ".";
    if (osArchitectures.length && !osArchitectures.includes(architecture))
      return "La piattaforma pubblicata non dichiara il supporto per " + architecture + ".";
    if (!packageArchitectures.length && !osArchitectures.length && architecture !== "x64")
      return "Il pacchetto non dichiara l'architettura: è offerto solo per x64.";
    return platform === "linux" ? "RPM disponibile; la distribuzione deve essere Fedora o Nobara." : "Pacchetto Windows verificato.";
  }
  function createIcon(app, sizeClass = "") {
    const icon = document.createElement("div");
    icon.className = "app-icon " + sizeClass;
    const source = safeStoreImageUrl(app.graphics?.icon || "");
    if (source) {
      const image = document.createElement("img");
      image.src = source;
      image.alt = "";
      image.loading = "lazy";
      image.onerror = () => { icon.textContent = (app.name || "L").slice(0, 1).toUpperCase(); };
      icon.append(image);
    } else {
      icon.textContent = (app.name || "L").slice(0, 1).toUpperCase();
    }
    return icon;
  }
  function renderStoreHero() {
    const root = $("#storeHeroApps");
    if (!root) return;
    root.replaceChildren();

    const count = $("#storeHeroCount");
    if (count) {
      count.textContent = apps.length
        ? apps.length + (apps.length === 1 ? " applicazione nel catalogo" : " applicazioni nel catalogo")
        : "Il catalogo si aggiorna automaticamente";
    }

    const featured = apps.slice(0, 3);
    if (!featured.length) {
      const empty = document.createElement("div");
      empty.className = "store-hero-empty";
      const mark = document.createElement("span");
      mark.className = "store-hero-empty-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = "☾";
      const copy = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = "Il tuo prossimo strumento parte da qui";
      const note = document.createElement("span");
      note.textContent = "Le applicazioni pubblicate appariranno automaticamente in questa sezione.";
      copy.append(title, note);
      empty.append(mark, copy);
      root.append(empty);
      return;
    }

    featured.forEach((app, index) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "store-hero-app store-hero-app-" + (index + 1);
      tile.setAttribute("aria-label", "Apri i dettagli di " + (app.title || app.name || "applicazione"));
      tile.append(createIcon(app, "store-hero-icon"));

      const copy = document.createElement("span");
      copy.className = "store-hero-app-copy";
      const title = document.createElement("strong");
      title.textContent = app.title || app.name || "Applicazione";
      const meta = document.createElement("span");
      meta.textContent = app.category || app.developer || "Software";
      copy.append(title, meta);
      tile.append(copy);
      tile.addEventListener("click", () => openDetails(app));
      root.append(tile);
    });
  }

  function populateCategories() {
    const select = $("#categoryFilter");
    if (!select) return;
    const previous = select.value;
    const categories = [...new Set(apps.map(app => app.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it"));
    select.replaceChildren(new Option("Tutte le categorie", ""));
    categories.forEach(category => select.add(new Option(category, category)));
    if (categories.includes(previous)) select.value = previous;
  }
  async function loadCatalog(force = false) {
    if (catalogLoaded && !force) { renderStore(); return; }
    const status = $("#storeStatus");
    const grid = $("#storeGrid");
    if (status) status.textContent = "Sincronizzazione del catalogo…";
    if (grid && !catalogLoaded) {
      grid.replaceChildren();
      for (let index = 0; index < 6; index++) {
        const skeleton = document.createElement("div");
        skeleton.className = "app-card store-skeleton";
        skeleton.setAttribute("aria-hidden", "true");
        grid.append(skeleton);
      }
    }
    try {
      const data = await api("/catalog", { cache: "no-store" });
      apps = Array.isArray(data.apps) ? data.apps : [];
      catalogLoaded = true;
      renderStoreHero();
      populateCategories();
      renderStore();
      if (status) status.textContent = apps.length + (apps.length === 1 ? " applicazione pubblicata." : " applicazioni pubblicate.") + " · sincronizzato";
    } catch (error) {
      renderStoreHero();
      if (status) status.textContent = "Catalogo non disponibile: " + (error.message || "errore di connessione.");
      if (grid) {
        grid.replaceChildren();
        const empty = document.createElement("div");
        empty.className = "empty-state";
        const message = document.createElement("p");
        message.textContent = apps.length ? "Non riesco ad aggiornare il catalogo. Mostro i dati già caricati." : "Non è stato possibile caricare le applicazioni.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "button button-outline";
        retry.textContent = "Riprova";
        retry.addEventListener("click", () => loadCatalog(true));
        empty.append(message, retry);
        grid.append(empty);
      }
      if (apps.length) renderStore();
    }
  }
  function renderStore() {
    const grid = $("#storeGrid");
    if (!grid) return;
    const systemSummary = $("#systemSummary");
    if (systemSummary) {
      const preference = platformNames[globalPlatform] || platformNames.unsupported;
      systemSummary.textContent = "Sistema rilevato: " + detectedPlatformLabel() + " · Preferenza: " + preference;
    }
    const query = ($("#storeSearch")?.value || "").trim().toLocaleLowerCase("it");
    const category = $("#categoryFilter")?.value || "";
    const filter = $("#storeFilter")?.value || "all";
    const shown = apps.filter(app => {
      const searchable = [app.name, app.title, app.developer, app.category, app.subtitle, app.shortDescription, app.description].join(" ").toLocaleLowerCase("it");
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
      const message = document.createElement("p");
      message.textContent = apps.length
        ? "Nessuna applicazione corrisponde ai filtri."
        : "Il catalogo non contiene ancora applicazioni pubblicate.";
      empty.append(message);
      if (!apps.length) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "button button-outline";
        retry.textContent = "Aggiorna catalogo";
        retry.addEventListener("click", () => loadCatalog(true));
        empty.append(retry);
      }
      grid.append(empty);
      return;
    }
    shown.forEach(app => grid.append(createAppCard(app)));
  }
  function createAppCard(app) {
    const card = document.createElement("article");
    card.className = "app-card";
    applyAppPalette(card, app);
    const head = document.createElement("div");
    head.className = "app-card-head";
    head.append(createIcon(app));
    const identity = document.createElement("div");
    identity.className = "app-card-identity";
    const title = document.createElement("h3");
    const detailButton = document.createElement("button");
    detailButton.type = "button";
    detailButton.className = "clickable-title";
    detailButton.textContent = app.title || app.name || "Applicazione";
    detailButton.addEventListener("click", () => openDetails(app));
    title.append(detailButton);
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = [app.category, app.version ? "v" + app.version : "", app.developer].filter(Boolean).join(" · ");
    identity.append(title, meta);
    head.append(identity);
    card.append(head);
    if (app.subtitle) {
      const subtitle = document.createElement("p");
      subtitle.className = "app-subtitle";
      subtitle.textContent = app.subtitle;
      card.append(subtitle);
    }
    const description = document.createElement("p");
    description.textContent = app.shortDescription || app.description || "Nessuna descrizione disponibile.";
    card.append(description);

    const preferred = appPreference(app);
    const platform = effectivePlatform(app);
    const pkg = platformPackage(app, platform);
    const footer = document.createElement("div");
    footer.className = "app-card-footer";
    if (pkg) {
      const link = document.createElement("a");
      link.className = "button button-green";
      link.href = safePackageUrl(pkg, platform);
      link.download = pkg.fileName;
      link.textContent = "Scarica per " + platformNames[platform];
      footer.append(link);
    } else {
      const disabled = document.createElement("button");
      disabled.type = "button";
      disabled.className = "button button-disabled";
      disabled.disabled = true;
      disabled.textContent = "Non disponibile";
      disabled.title = availabilityReason(app, platform);
      footer.append(disabled);
    }
    const favorite = document.createElement("button");
    favorite.className = "button button-outline favorite-button";
    favorite.type = "button";
    favorite.setAttribute("aria-label", favorites.has(app.id) ? "Rimuovi dai preferiti" : "Aggiungi ai preferiti");
    favorite.setAttribute("aria-pressed", String(favorites.has(app.id)));
    favorite.textContent = favorites.has(app.id) ? "♥" : "♡";
    favorite.addEventListener("click", () => {
      if (favorites.has(app.id)) favorites.delete(app.id); else favorites.add(app.id);
      saveLocal();
      renderStore();
    });
    footer.append(favorite);
    card.append(footer);

    const availability = document.createElement("p");
    availability.className = "app-availability";
    availability.textContent = availabilitySummary(app, preferred, platform);
    card.append(availability);

    const alternative = document.createElement("button");
    alternative.className = "other-system";
    alternative.type = "button";
    alternative.textContent = "Scegli un altro sistema";
    alternative.addEventListener("click", () => openPlatformModal(app));
    card.append(alternative);
    return card;
  }
  function showStoreModal(modalId) {
    modalReturnFocus = document.activeElement;
    const modal = $("#" + modalId);
    if (!modal) return;
    modal.classList.add("show");
    modal.setAttribute("aria-hidden", "false");
    modal.querySelector("[data-close-modal]")?.focus();
  }
  function openPlatformModal(app) {
    activeApp = app;
    $("#platformChoice").value = appPreference(app) === "linux" ? "linux" : "windows";
    $("#platformScope").value = "app";
    refreshAvailability();
    showStoreModal("platformModal");
  }
  function refreshAvailability() {
    if (!activeApp) return;
    const platform = $("#platformChoice").value;
    $("#platformAvailability").textContent = availabilityReason(activeApp, platform);
  }
  $("#platformChoice")?.addEventListener("change", refreshAvailability);
  $("#confirmPlatform")?.addEventListener("click", () => {
    if (!activeApp) return;
    const selected = $("#platformChoice").value;
    if ($("#platformScope").value === "global") globalPlatform = selected;
    else appPlatforms[activeApp.id] = selected;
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
    if (modalReturnFocus && typeof modalReturnFocus.focus === "function") modalReturnFocus.focus();
    modalReturnFocus = null;
  }
  $$("[data-close-modal]").forEach(button => button.addEventListener("click", closeModals));
  $$(".modal").forEach(modal => modal.addEventListener("click", event => {
    if (event.target === modal) closeModals();
  }));
  document.addEventListener("keydown", event => {
    const modal = $(".modal.show")[0];
    if (!modal) return;
    if (event.key === "Escape") {
      closeModals();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...modal.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
      .filter(element => !element.hidden && element.getAttribute("aria-hidden") !== "true");
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  $("#storeSearch")?.addEventListener("input", renderStore);
  $("#categoryFilter")?.addEventListener("change", renderStore);
  $("#storeFilter")?.addEventListener("change", renderStore);
  $("#storeRefresh")?.addEventListener("click", () => loadCatalog(true));
  $("#storeHeroExplore")?.addEventListener("click", () => {
    const target = $("#storeCatalog");
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    $("#storeSearch")?.focus({ preventScroll: true });
  });

  function openDetails(app) {
    activeApp = app;
    const root = $("#appDetail");
    if (!root) return;
    root.replaceChildren();
    $("#detailModal .modal-card").dataset.palette = validPalette(app.graphics?.palette);
    const bannerUrl = safeStoreImageUrl(app.graphics?.banner || app.graphics?.cover || "");
    if (bannerUrl) {
      const banner = document.createElement("img");
      banner.className = "detail-banner";
      banner.src = bannerUrl;
      banner.alt = "";
      root.append(banner);
    }
    const header = document.createElement("div");
    header.className = "detail-head";
    header.append(createIcon(app, "detail-app-icon"));
    const identity = document.createElement("div");
    const heading = document.createElement("h2");
    heading.id = "detailTitle";
    heading.textContent = app.title || app.name;
    const meta = document.createElement("div");
    meta.className = "detail-meta";
    meta.textContent = [app.developer, app.category, app.version ? "v" + app.version : ""].filter(Boolean).join(" · ");
    identity.append(heading, meta);
    header.append(identity);
    root.append(header);
    if (app.subtitle) {
      const subtitle = document.createElement("p");
      subtitle.className = "detail-subtitle";
      subtitle.textContent = app.subtitle;
      root.append(subtitle);
    }
    const description = document.createElement("p");
    description.textContent = app.description || app.shortDescription || "Nessuna descrizione disponibile.";
    root.append(description);

    const addList = (title, values) => {
      if (!Array.isArray(values) || !values.length) return;
      const section = document.createElement("section");
      section.className = "detail-section";
      const heading = document.createElement("h3");
      heading.textContent = title;
      const list = document.createElement("ul");
      values.forEach(value => {
        const item = document.createElement("li");
        item.textContent = value;
        list.append(item);
      });
      section.append(heading, list);
      root.append(section);
    };
    addList("Funzionalità", app.features);
    addList("Requisiti", app.requirements);

    const compatibility = app.compatibility || {};
    const section = document.createElement("section");
    section.className = "detail-section";
    const compatibilityHeading = document.createElement("h3");
    compatibilityHeading.textContent = "Compatibilità";
    const list = document.createElement("ul");
    for (const [label, key] of [["Windows", "windows"], ["Fedora", "fedora"], ["Nobara", "nobara"]]) {
      const entry = compatibility[key] || {};
      const item = document.createElement("li");
      item.textContent = label + ": " + (entry.available ? "Disponibile" : "Non pubblicato")
        + (entry.minimumVersion ? " · versione minima " + entry.minimumVersion : "")
        + (Array.isArray(entry.architectures) && entry.architectures.length ? " · " + entry.architectures.join(", ") : "");
      list.append(item);
    }
    section.append(compatibilityHeading, list);
    root.append(section);

    const packages = app.packages || {};
    const rows = [["Windows", packages.windows], ["RPM", packages.rpm]].filter(([, pkg]) => pkg?.fileName);
    if (rows.length) {
      const packageSection = document.createElement("section");
      packageSection.className = "detail-section";
      const packageHeading = document.createElement("h3");
      packageHeading.textContent = "Pacchetti pubblicati";
      const packageList = document.createElement("ul");
      rows.forEach(([label, pkg]) => {
        const item = document.createElement("li");
        const size = Number(pkg.size) > 0 ? " · " + new Intl.NumberFormat("it-IT").format(pkg.size) + " byte" : "";
        item.textContent = label + ": " + pkg.fileName + size + (pkg.version ? " · v" + pkg.version : "");
        packageList.append(item);
      });
      packageSection.append(packageHeading, packageList);
      root.append(packageSection);
    }

    const guides = app.guides || {};
    [
      ["Guida Windows", guides.windows?.instructions],
      ["Guida tramite Wine", guides.wine?.instructions],
      ["Guida grafica Linux", guides.linuxGui?.instructions]
    ].filter(([, value]) => value).forEach(([title, value]) => {
      const guide = document.createElement("section");
      guide.className = "detail-section";
      const h3 = document.createElement("h3");
      h3.textContent = title;
      const paragraph = document.createElement("p");
      paragraph.textContent = value;
      guide.append(h3, paragraph);
      root.append(guide);
    });
    const commands = guides.terminal?.commands;
    if (Array.isArray(commands) && commands.length) {
      const terminal = document.createElement("section");
      terminal.className = "detail-section";
      const h3 = document.createElement("h3");
      h3.textContent = "Istruzioni terminale";
      const pre = document.createElement("pre");
      pre.textContent = commands.join("\n");
      terminal.append(h3, pre);
      root.append(terminal);
    }

    const issues = Array.isArray(guides.troubleshooting) ? guides.troubleshooting : [];
    if (issues.length) {
      const problems = document.createElement("section");
      problems.className = "detail-section";
      const h3 = document.createElement("h3");
      h3.textContent = "Problemi comuni";
      const ul = document.createElement("ul");
      issues.forEach(issue => {
        const li = document.createElement("li");
        li.textContent = typeof issue === "string" ? issue : [issue.problem, issue.solution].filter(Boolean).join(" — ");
        ul.append(li);
      });
      problems.append(h3, ul);
      root.append(problems);
    }
    addList("Cronologia versioni", app.changelog);

    const screenshots = (app.graphics?.screenshots || []).map(safeStoreImageUrl).filter(Boolean);
    if (screenshots.length) {
      const screenshotsSection = document.createElement("section");
      screenshotsSection.className = "detail-section";
      const h3 = document.createElement("h3");
      h3.textContent = "Screenshot";
      const row = document.createElement("div");
      row.className = "detail-screens";
      screenshots.forEach(source => {
        const image = document.createElement("img");
        image.src = source;
        image.alt = "Screenshot di " + app.name;
        image.loading = "lazy";
        row.append(image);
      });
      screenshotsSection.append(h3, row);
      root.append(screenshotsSection);
    }

    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const preferred = appPreference(app);
    const platform = effectivePlatform(app);
    const pkg = platformPackage(app, platform);
    if (pkg) {
      const link = document.createElement("a");
      link.className = "button button-green";
      link.href = safePackageUrl(pkg, platform);
      link.download = pkg.fileName;
      link.textContent = "Scarica per " + platformNames[platform];
      actions.append(link);
      if (platform !== preferred) {
        const note = document.createElement("p");
        note.className = "app-availability";
        note.textContent = availabilitySummary(app, preferred, platform);
        actions.append(note);
      }
    } else {
      const unavailable = document.createElement("p");
      unavailable.className = "app-availability";
      unavailable.textContent = availabilitySummary(app, preferred, platform);
      actions.append(unavailable);
    }
    const alternative = document.createElement("button");
    alternative.type = "button";
    alternative.className = "button button-outline";
    alternative.textContent = "Scegli un altro sistema";
    alternative.addEventListener("click", () => {
      closeModals();
      openPlatformModal(app);
    });
    actions.append(alternative);
    root.append(actions);
    showStoreModal("detailModal");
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
      setField(form, prefix + "FileId", platform?.fileId);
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
  function applyAppPalette(element, app) {
    if (element) element.dataset.palette = validPalette(app?.graphics?.palette);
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
      const url = safeStoreImageUrl(field?.value || "") || (String(field?.value || "").startsWith("blob:") ? field.value : "");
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
        const safe = safeStoreImageUrl(url) || (String(url).startsWith("blob:") ? url : "");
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
      fileId: get(prefix + "FileId"),
      url: get(prefix + "Url"), fileName: get(prefix + "File"), size: get(prefix + "Size"),
      sha256: get(prefix + "Sha").toLowerCase(), releaseUrl: get(prefix + "Release"),
      version: get("version"), releaseTag: get(prefix + "ReleaseTag"), assetId: Number(get(prefix + "AssetId")) || null,
      architectures: prefix === "windows" ? [...new Set(csv(get("windowsArch")).map(value => value.toLowerCase()))] : [...new Set([...csv(get("fedoraArch")), ...csv(get("nobaraArch"))].map(value => value.toLowerCase()))]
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
    if (manifest.status === "published") {
      const hasPackage = Boolean(manifest.packages.windows.fileId || manifest.packages.rpm.fileId);
      const missing = [];
      if (!manifest.developer) missing.push("sviluppatore");
      if (!manifest.graphics.icon) missing.push("icona");
      if (!hasPackage) missing.push("almeno un pacchetto EXE/RPM caricato");
      if (missing.length) {
        message.textContent = "Per pubblicare completa: " + missing.join(", ") + ". Puoi salvare prima una bozza e caricare i file nella sezione Pacchetti.";
        return;
      }
    }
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
    input.disabled = true;
    const submit = $("#appEditor button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      status.textContent = "Invio sicuro al Worker… 0%";
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", API + "/admin/github/upload");
        xhr.withCredentials = true;
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.setRequestHeader("X-Lunar-App-Id", appId);
        xhr.setRequestHeader("X-Lunar-Platform", platform);
        xhr.setRequestHeader("X-Lunar-File-Name", file.name);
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
        setField(form, prefix + "FileId", asset.fileId || "");
        setField(form, prefix + "Url", asset.url || "");
        setField(form, prefix + "File", asset.fileName || asset.name || file.name);
        setField(form, prefix + "Size", String(asset.size || file.size));
        setField(form, prefix + "Sha", asset.sha256 || "");
        setField(form, prefix + "Release", result.release?.url || "");
        setField(form, prefix + "ReleaseTag", asset.releaseTag || "");
        setField(form, prefix + "AssetId", String(asset.id || ""));
        status.textContent = "Caricato e verificato dal Worker: " + file.name + " · SHA-256 calcolato sul flusso e confrontato con GitHub.";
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
          if (!/\.(png|jpe?g|webp|gif)$/i.test(asset.name)) {
            const label = document.createElement("span");
            label.className = "release-asset-label";
            label.textContent = asset.name + " · " + formatBytes(asset.size) + " · pacchetto";
            assets.append(label);
            return;
          }
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = asset.name + " · " + formatBytes(asset.size);
          btn.addEventListener("click", () => {
            switchAdminTab("editor");
            const form = $("#appEditor");
            const target = $("#mediaAssetTarget")?.value || "icon";
            if (target === "screenshots") setField(form, "screenshots", [...lines(form.elements.namedItem("screenshots").value), asset.url].slice(0,12).join("\n"));
            else setField(form, target, asset.url);
            refreshMediaPreviews();
            toast("Immagine collegata: " + target + ".");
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

