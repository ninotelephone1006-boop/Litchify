/* ===== Litchy — lecteur local : seuls les fichiers ajoutés par l'utilisateur sont lus ===== */
(function () {
  "use strict";

  /* ---------- Raccourcis ---------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const VIEWS = ["accueil", "recherche", "bibliotheque", "premium"];
  const HISTORY_KEY = "litchy:recherches";
  const RECENTS_KEY = "litchy:ecoutes";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1.2" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1.2" fill="currentColor"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5"/></svg>';
  const ICON_NOTE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>';
  const ICON_CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
  const ICON_PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.3-3.3 4-4.8 7-4.8s5.7 1.5 7 4.8"/></svg>';
  const ICON_GRID = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/></svg>';

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return "";
    const s = Math.floor(sec % 60), m = Math.floor(sec / 60);
    return m + ":" + (s < 10 ? "0" : "") + s;
  }
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function hueFor(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  }

  /* ---------- Toast ---------- */
  const toastEl = $("#toast");
  let toastTimer = null;
  function toast(message, isError) {
    if (!toastEl || !message) return;
    toastEl.textContent = message;
    toastEl.classList.toggle("toast--error", !!isError);
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2800);
  }

  /* ---------- Salutation réelle selon l'heure ---------- */
  const greetingEl = $("#greeting");
  if (greetingEl) {
    const hour = new Date().getHours();
    greetingEl.textContent = hour >= 5 && hour < 18 ? "Bonjour !" : "Bonsoir !";
  }

  /* ---------- Navigation entre les vues (hash + boutons retour) ---------- */
  const viewPanels = {};
  $$("[data-view-panel]").forEach((el) => { viewPanels[el.dataset.viewPanel] = el; });
  const bnIndicator = $(".bn-indicator");
  const sideIndicator = $(".side-indicator");
  let currentView = null;

  function viewFromHash() {
    const name = location.hash.replace(/^#\/?/, "");
    return VIEWS.includes(name) ? name : "accueil";
  }

  function placeSideIndicator() {
    if (!sideIndicator) return;
    const active = $(".side-link.active");
    if (!active || active.offsetParent === null) return;
    sideIndicator.style.transform = "translateY(" + active.offsetTop + "px)";
    sideIndicator.style.height = active.offsetHeight + "px";
  }

  function showView(name) {
    if (!VIEWS.includes(name)) name = "accueil";
    if (name === currentView) return;
    const prevIndex = VIEWS.indexOf(currentView);
    const nextIndex = VIEWS.indexOf(name);

    if (currentView && viewPanels[currentView]) {
      viewPanels[currentView].hidden = true;
      viewPanels[currentView].classList.remove("view-in-forward", "view-in-back");
    }
    const next = viewPanels[name];
    next.hidden = false;
    const anim = prevIndex === -1 || nextIndex >= prevIndex ? "view-in-forward" : "view-in-back";
    next.classList.remove("view-in-forward", "view-in-back");
    void next.offsetWidth;
    next.classList.add(anim);
    currentView = name;

    $$(".side-link, .bn-item").forEach((el) => {
      const on = el.dataset.view === name;
      el.classList.toggle("active", on);
      if (on) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    });
    if (bnIndicator) bnIndicator.style.setProperty("--i", String(nextIndex));
    placeSideIndicator();
  }

  function navigate(name) {
    if (!VIEWS.includes(name)) name = "accueil";
    if (location.hash === "#" + name) showView(name);
    else location.hash = name;
  }

  $$("[data-view]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      navigate(el.dataset.view);
    });
  });
  window.addEventListener("hashchange", () => showView(viewFromHash()));
  showView(viewFromHash());
  window.addEventListener("resize", placeSideIndicator);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeSideIndicator);

  /* ---------- Onglets (catégories Accueil + filtres Bibliothèque) ---------- */
  function activateChip(nav, tab) {
    const target = document.getElementById(nav.dataset.target);
    if (!target) return;
    $$(".chip", nav).forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $$("[data-tab-panel]", target).forEach((panel) => {
      if (panel.dataset.tabPanel === tab) {
        panel.hidden = false;
        panel.classList.remove("tab-in");
        void panel.offsetWidth;
        panel.classList.add("tab-in");
      } else {
        panel.hidden = true;
      }
    });
  }
  $$(".chips[data-target]").forEach((nav) => {
    $$(".chip", nav).forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.classList.contains("active")) return;
        activateChip(nav, btn.dataset.tab);
      });
    });
  });

  /* =====================================================================
     BIBLIOTHÈQUE LOCALE (IndexedDB) — aucun titre inventé
     ===================================================================== */
  let tracks = []; // triés du plus récent au plus ancien
  const lists = {}; // clé -> liste d'ids (file de lecture)
  /* Catalogue du dossier Music/ (fichiers du dépôt, définis dans music-catalog.js) */
  const CATALOG = window.LITCHY_CATALOG && Array.isArray(window.LITCHY_CATALOG.tracks)
    ? window.LITCHY_CATALOG
    : { covers: [], tracks: [] };
  const CATALOG_HIDDEN_KEY = "litchy:catalogue-masques";
  let catalogHidden = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(CATALOG_HIDDEN_KEY) || "[]");
    if (Array.isArray(saved)) catalogHidden = new Set(saved.filter((x) => typeof x === "string"));
  } catch (e) { catalogHidden = new Set(); }
  function saveCatalogHidden() {
    try { localStorage.setItem(CATALOG_HIDDEN_KEY, JSON.stringify(Array.from(catalogHidden))); } catch (e) { /* mémoire seule */ }
  }
  function catalogTracks() {
    const out = [];
    CATALOG.tracks.forEach((c, i) => {
      if (!c || !c.src || catalogHidden.has(c.id)) return;
      const cover = typeof c.cover === "number" && CATALOG.covers[c.cover] ? CATALOG.covers[c.cover] : null;
      out.push({
        id: c.id,
        title: c.title || "Titre sans nom",
        artist: c.artist || "Artiste inconnu",
        album: c.album || "",
        genre: c.genre || "",
        cover,
        src: c.src,
        duration: c.duration || null,
        addedAt: 0,
        catalog: true,
      });
    });
    return out;
  }
  const coverUrls = new Map();
  const audioUrls = new Map();

  let dbPromise = null;
  function openDB() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB indisponible"));
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open("litchy", 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("tracks")) db.createObjectStore("tracks", { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  function dbGetAll() {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction("tracks", "readonly");
      const req = tx.objectStore("tracks").getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    }));
  }
  function dbPut(rec) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction("tracks", "readwrite");
      tx.objectStore("tracks").put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }));
  }
  function dbDelete(id) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction("tracks", "readwrite");
      tx.objectStore("tracks").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }));
  }

  function coverUrl(track) {
    if (!track.cover) return null;
    if (typeof track.cover === "string") return track.cover; // pochette du catalogue (data URL)
    if (!coverUrls.has(track.id)) coverUrls.set(track.id, URL.createObjectURL(track.cover));
    return coverUrls.get(track.id);
  }
  function audioUrl(track) {
    if (track.src) return track.src; // fichier du dossier Music/
    if (!audioUrls.has(track.id)) audioUrls.set(track.id, URL.createObjectURL(track.file));
    return audioUrls.get(track.id);
  }
  function revokeUrls(id) {
    if (coverUrls.has(id)) { URL.revokeObjectURL(coverUrls.get(id)); coverUrls.delete(id); }
    if (audioUrls.has(id)) { URL.revokeObjectURL(audioUrls.get(id)); audioUrls.delete(id); }
  }

  /* ---------- Lecture des tags ID3 (titre, artiste, album, genre, pochette) ---------- */
  function decodeBytes(bytes, enc) {
    try {
      if (enc === 0) return new TextDecoder("windows-1252").decode(bytes);
      if (enc === 3) return new TextDecoder("utf-8").decode(bytes);
      if (enc === 1 || enc === 2) {
        let data = bytes;
        let bigEndian = enc === 2;
        if (enc === 1 && bytes.length >= 2) {
          if (bytes[0] === 0xfe && bytes[1] === 0xff) { bigEndian = true; data = bytes.subarray(2); }
          else if (bytes[0] === 0xff && bytes[1] === 0xfe) { bigEndian = false; data = bytes.subarray(2); }
        }
        if (bigEndian) {
          const swapped = new Uint8Array(data.length - (data.length % 2));
          for (let i = 0; i + 1 < data.length; i += 2) { swapped[i] = data[i + 1]; swapped[i + 1] = data[i]; }
          data = swapped;
        }
        return new TextDecoder("utf-16le").decode(data);
      }
      return new TextDecoder("utf-8").decode(bytes);
    } catch (e) {
      return "";
    }
  }
  function cleanText(s) {
    return String(s || "").replace(/\u0000+$/g, "").replace(/\u0000/g, " ").trim();
  }
  function parseID3Header(buf) {
    const b = new Uint8Array(buf);
    if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;
    const ver = b[3];
    if (ver < 3) return null; // ID3v2.2 non géré : on retombe sur le nom du fichier
    const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    return { b, ver, end: Math.min(10 + size, b.length) };
  }
  function parseTags(file) {
    return file.slice(0, 786432).arrayBuffer().then((buf) => {
      const out = { title: "", artist: "", album: "", genre: "", cover: null };
      const header = parseID3Header(buf);
      if (!header) return out;
      const { b, ver, end } = header;
      let pos = 10;
      while (pos + 10 <= end) {
        const id = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
        if (!/^[A-Z0-9]{4}$/.test(id)) break;
        let fsize;
        if (ver === 4) fsize = ((b[pos + 4] & 0x7f) << 21) | ((b[pos + 5] & 0x7f) << 14) | ((b[pos + 6] & 0x7f) << 7) | (b[pos + 7] & 0x7f);
        else fsize = (b[pos + 4] << 24) | (b[pos + 5] << 16) | (b[pos + 6] << 8) | b[pos + 7];
        pos += 10;
        if (fsize <= 0 || pos + fsize > b.length) break;
        const data = b.subarray(pos, pos + fsize);
        if (id === "TIT2" || id === "TPE1" || id === "TALB" || id === "TCON") {
          const value = cleanText(decodeBytes(data.subarray(1), data[0]));
          if (id === "TIT2" && value) out.title = value;
          else if (id === "TPE1" && value) out.artist = value;
          else if (id === "TALB" && value) out.album = value;
          else if (id === "TCON" && value) out.genre = value.replace(/^\((\d+)\)/, "");
        } else if (id === "APIC" && !out.cover) {
          const enc = data[0];
          const mimeEnd = data.indexOf(0, 1);
          if (mimeEnd > 0) {
            let p = mimeEnd + 1; // saute le type d'image
            p += 1;
            if (enc === 1 || enc === 2) {
              let i = p;
              while (i + 1 < data.length && !(data[i] === 0 && data[i + 1] === 0)) i += 2;
              p = i + 2;
            } else {
              const z = data.indexOf(0, p);
              p = z >= 0 ? z + 1 : data.length;
            }
            let mime = "";
            try { mime = Array.from(data.subarray(1, mimeEnd)).map((c) => String.fromCharCode(c)).join(""); } catch (e) { mime = ""; }
            if (!/^image\//i.test(mime)) mime = "image/jpeg";
            const img = data.subarray(p);
            if (img.length > 500) out.cover = new Blob([img], { type: mime });
          }
        }
        pos += fsize;
      }
      return out;
    }).catch(() => ({ title: "", artist: "", album: "", genre: "", cover: null }));
  }

  function getDuration(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const probe = new Audio();
      let done = false;
      const finish = (d) => {
        if (done) return;
        done = true;
        probe.onloadedmetadata = null; probe.onerror = null;
        probe.removeAttribute("src");
        URL.revokeObjectURL(url);
        resolve(d);
      };
      probe.preload = "metadata";
      probe.onloadedmetadata = () => finish(isFinite(probe.duration) && probe.duration > 0 ? probe.duration : null);
      probe.onerror = () => finish(null);
      setTimeout(() => finish(null), 6000);
      probe.src = url;
    });
  }

  function fallbackFromName(fileName) {
    const base = String(fileName || "").replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
    const parts = base.split(/\s+-\s+/);
    if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
    return { artist: "Artiste inconnu", title: base || "Titre sans nom" };
  }

  /* ---------- Ajout de fichiers ---------- */
  const fileInput = $("#file-input");
  let adding = false;

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || adding) return;
    adding = true;
    let added = 0, skipped = 0;
    const beforeIds = new Set(tracks.map((t) => t.id));
    for (const file of files) {
      try {
        if (!file || !file.size) throw new Error("vide");
        const duration = await getDuration(file);
        if (duration === null) throw new Error("format");
        const tags = await parseTags(file);
        const fallback = fallbackFromName(file.name);
        const rec = {
          id: uid(),
          title: tags.title || fallback.title,
          artist: tags.artist || fallback.artist,
          album: tags.album || "",
          genre: tags.genre || "",
          cover: tags.cover || null,
          file,
          duration,
          addedAt: Date.now(),
        };
        try { await dbPut(rec); } catch (e) { /* stockage indisponible : le titre reste pour la session */ }
        rec.addedAt = Date.now();
        tracks.unshift(rec);
        added++;
        await new Promise((r) => setTimeout(r, 0));
      } catch (e) {
        skipped++;
      }
    }
    adding = false;
    if (fileInput) fileInput.value = "";
    tracks.sort((a, b) => b.addedAt - a.addedAt);
    void beforeIds;
    renderAll();
    if (added && skipped) toast(added + (added > 1 ? " titres ajoutés" : " titre ajouté") + ", " + skipped + " fichier(s) ignoré(s)");
    else if (added) toast(added > 1 ? added + " titres ajoutés" : "Titre ajouté");
    else if (skipped) toast("Format audio non pris en charge", true);
  }

  if (fileInput) {
    fileInput.addEventListener("change", (e) => addFiles(e.target.files));
  }
  const folderInput = $("#folder-input");
  const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|weba|webm)$/i;

  if (folderInput) {
    folderInput.addEventListener("change", (e) => {
      const files = Array.from(e.target.files || []).filter(
        (f) => (f.type && f.type.startsWith("audio/")) || AUDIO_EXT.test(f.name)
      );
      folderInput.value = "";
      if (!files.length) {
        toast("Aucun fichier audio dans ce dossier", true);
        return;
      }
      addFiles(files);
    });
  }

  document.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-add-music]");
    if (addBtn && fileInput) fileInput.click();
    const folderBtn = e.target.closest("[data-add-folder]");
    if (folderBtn && folderInput) folderInput.click();
  });

  /* ---------- Rendu : éléments communs ---------- */
  function coverInner(t) {
    const url = coverUrl(t);
    if (url) return '<img src="' + url + '" alt="" loading="lazy">';
    return '<span class="cover-ph" style="--h:' + hueFor(t.title + t.artist) + '">' + ICON_NOTE + "</span>";
  }

  const EQ_HTML = '<span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';

  function trackRowHTML(t, listKey, removable, index) {
    const artistLine = esc(t.artist) + (t.duration ? " · " + fmtTime(t.duration) : "");
    const delay = Math.min((index || 0) * 32, 320);
    return (
      '<li class="track-row" data-id="' + t.id + '" style="--i:' + delay + 'ms">' +
        '<button class="track-main btn-ripple" type="button" data-play-id="' + t.id + '" data-list="' + listKey + '" aria-label="Lire ' + esc(t.title) + ' par ' + esc(t.artist) + '">' +
          '<span class="track-thumb">' + coverInner(t) + EQ_HTML + "</span>" +
          '<span class="track-info">' +
            '<span class="track-title">' + esc(t.title) + "</span>" +
            '<span class="track-artist">' + artistLine + "</span>" +
          "</span>" +
        "</button>" +
        '<button class="track-play play-btn btn-ripple" type="button" data-play-id="' + t.id + '" data-list="' + listKey + '" data-title="' + esc(t.title) + '" aria-label="Lire ' + esc(t.title) + '">' + ICON_PLAY + "</button>" +
        (removable
          ? '<button class="track-remove btn-ripple" type="button" data-remove-id="' + t.id + '" aria-label="Retirer ' + esc(t.title) + ' de la bibliothèque">' + ICON_TRASH + "</button>"
          : "") +
      "</li>"
    );
  }

  function cardHTML(t, index) {
    const delay = Math.min((index || 0) * 60, 420);
    return (
      '<article class="card" style="--i:' + delay + 'ms">' +
        '<div class="cover">' + coverInner(t) +
          '<button class="play play-btn btn-ripple" type="button" data-play-id="' + t.id + '" data-list="home-cards" data-title="' + esc(t.title) + '" aria-label="Lire ' + esc(t.title) + '">' + ICON_PLAY + "</button>" +
        "</div>" +
        "<h3>" + esc(t.title) + "</h3>" +
        "<p>" + esc(t.artist) + "</p>" +
      "</article>"
    );
  }

  function artistsList() {
    const map = new Map();
    tracks.forEach((t) => { const a = t.artist || "Artiste inconnu"; map.set(a, (map.get(a) || 0) + 1); });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], "fr"));
  }
  function genresList() {
    const map = new Map();
    tracks.forEach((t) => {
      const g = String(t.genre || "").trim();
      if (!g || /^\d+$/.test(g)) return;
      map.set(g, (map.get(g) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], "fr"));
  }

  function renderPills(container, entries, type) {
    if (!container) return;
    container.innerHTML = "";
    const icon = type === "artist" ? ICON_PERSON : ICON_GRID;
    entries.forEach(([name, count], i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tag btn-ripple";
      btn.style.animationDelay = Math.min(i * 35, 210) + "ms";
      btn.innerHTML = icon;
      btn.appendChild(document.createTextNode(name + " (" + count + ")"));
      btn.setAttribute("aria-label", (type === "artist" ? "Voir les titres de " : "Voir les titres du genre ") + name);
      btn.addEventListener("click", () => openLibraryFilter(type, name));
      container.appendChild(btn);
    });
  }

  /* ---------- Rendu : Accueil ---------- */
  const homeSections = $("#home-sections");
  const homeEmpty = $("#home-empty");
  const homeCards = $("#home-cards");
  const homeForTitle = $("#home-for-title");
  const homeSeeAll = $("#home-see-all");
  const homeRecentsEmpty = $("#home-recents-empty");
  const homeRecentsEl = $("#home-recents");
  const genresEmpty = $("#genres-empty");
  const genresListEl = $("#genres-list");

  function renderHomeCards() {
    if (tracks.length) {
      const shown = tracks.slice(0, 6);
      if (homeEmpty) homeEmpty.hidden = true;
      if (homeCards) {
        homeCards.hidden = false;
        lists["home-cards"] = shown.map((t) => t.id);
        homeCards.innerHTML = shown.map((t, i) => cardHTML(t, i)).join("");
      }
      if (homeForTitle) homeForTitle.textContent = "Derniers ajouts";
      if (homeSeeAll) homeSeeAll.hidden = false;
      if (homeSections) homeSections.classList.add("stacked");
    } else {
      if (homeEmpty) homeEmpty.hidden = false;
      if (homeCards) { homeCards.hidden = true; homeCards.innerHTML = ""; }
      delete lists["home-cards"];
      if (homeForTitle) homeForTitle.textContent = "Pour toi";
      if (homeSeeAll) homeSeeAll.hidden = true;
      if (homeSections) homeSections.classList.remove("stacked");
    }
  }

  function renderHomeRecents() {
    const list = recents.map((id) => tracks.find((t) => t.id === id)).filter(Boolean);
    if (!homeRecentsEl) return;
    if (!list.length) {
      if (homeRecentsEmpty) homeRecentsEmpty.hidden = false;
      homeRecentsEl.hidden = true;
      homeRecentsEl.innerHTML = "";
      delete lists["home-recents"];
      return;
    }
    if (homeRecentsEmpty) homeRecentsEmpty.hidden = true;
    homeRecentsEl.hidden = false;
    lists["home-recents"] = list.map((t) => t.id);
    homeRecentsEl.innerHTML = list.map((t, i) => trackRowHTML(t, "home-recents", false, i)).join("");
  }

  function renderGenres() {
    if (!genresListEl) return;
    const entries = genresList();
    if (entries.length) {
      if (genresEmpty) genresEmpty.hidden = true;
      genresListEl.hidden = false;
      renderPills(genresListEl, entries, "genre");
    } else {
      if (genresEmpty) genresEmpty.hidden = false;
      genresListEl.hidden = true;
      genresListEl.innerHTML = "";
    }
  }

  /* ---------- Rendu : Bibliothèque ---------- */
  let libFilter = null; // { type: 'artist'|'genre', value }
  const libraryEmpty = $("#library-empty");
  const libraryList = $("#library-list");
  const libraryFilterBar = $("#library-filter");
  const libraryFilterLabel = $("#library-filter-label");
  const libraryFilterClear = $("#library-filter-clear");
  const artistsEmpty = $("#artists-empty");
  const artistsListEl = $("#artists-list");

  function renderLibrary() {
    let visible = tracks;
    if (libFilter) {
      if (libFilter.type === "artist") visible = tracks.filter((t) => (t.artist || "Artiste inconnu") === libFilter.value);
      else visible = tracks.filter((t) => String(t.genre || "").trim() === libFilter.value);
    }
    if (libraryFilterBar) {
      libraryFilterBar.hidden = !libFilter;
      if (libFilter && libraryFilterLabel) {
        libraryFilterLabel.textContent = (libFilter.type === "artist" ? "Artiste : " : "Genre : ") + libFilter.value;
      }
    }
    if (libraryList) {
      if (visible.length) {
        if (libraryEmpty) libraryEmpty.hidden = true;
        libraryList.hidden = false;
        lists["library"] = visible.map((t) => t.id);
        libraryList.innerHTML = visible.map((t, i) => trackRowHTML(t, "library", true, i)).join("");
      } else {
        if (libraryEmpty) libraryEmpty.hidden = false;
        libraryList.hidden = true;
        libraryList.innerHTML = "";
        delete lists["library"];
      }
    }
    if (artistsListEl) {
      const entries = artistsList();
      if (entries.length) {
        if (artistsEmpty) artistsEmpty.hidden = true;
        artistsListEl.hidden = false;
        renderPills(artistsListEl, entries, "artist");
      } else {
        if (artistsEmpty) artistsEmpty.hidden = false;
        artistsListEl.hidden = true;
        artistsListEl.innerHTML = "";
      }
    }
  }

  function openLibraryFilter(type, value) {
    libFilter = { type, value };
    const nav = $('.chips[data-target="library-panels"]');
    if (nav) activateChip(nav, "titres");
    renderLibrary();
    navigate("bibliotheque");
    updatePlayButtons();
  }

  if (libraryFilterClear) {
    libraryFilterClear.addEventListener("click", () => {
      libFilter = null;
      renderLibrary();
      updatePlayButtons();
    });
  }

  /* ---------- Rendu : Recherche ---------- */
  const searchForm = $("#search-form");
  const searchInput = $("#search-input");
  const homeForm = $("#home-search-form");
  const homeInput = $("#home-search-input");
  const idleEl = $("#search-idle");
  const resultsEl = $("#search-results");
  const emptyEl = $("#search-empty");
  const resultTitle = $("#search-empty-title");
  const resultDesc = $("#search-empty-desc");
  const historyEl = $("#search-history");
  const historyEmptyEl = $("#search-history-empty");
  const clearBtn = $("#clear-history");
  let lastSavedQuery = "";

  function renderSearch() {
    if (!searchInput) return;
    const q = searchInput.value.trim();
    if (!q) {
      if (idleEl) idleEl.hidden = false;
      if (resultsEl) { resultsEl.hidden = true; resultsEl.innerHTML = ""; }
      if (emptyEl) emptyEl.hidden = true;
      delete lists["search"];
      return;
    }
    const ql = q.toLowerCase();
    const res = tracks.filter((t) =>
      (t.title + " " + t.artist + " " + (t.album || "") + " " + (t.genre || "")).toLowerCase().includes(ql)
    );
    if (idleEl) idleEl.hidden = true;
    if (res.length) {
      if (resultsEl) {
        resultsEl.hidden = false;
        lists["search"] = res.map((t) => t.id);
        resultsEl.innerHTML = res.map((t, i) => trackRowHTML(t, "search", false, i)).join("");
      }
      if (emptyEl) emptyEl.hidden = true;
      updatePlayButtons();
    } else {
      if (resultsEl) { resultsEl.hidden = true; resultsEl.innerHTML = ""; }
      delete lists["search"];
      if (emptyEl) emptyEl.hidden = false;
      if (resultTitle) resultTitle.textContent = "Aucun résultat pour « " + q + " »";
      if (resultDesc) {
        resultDesc.textContent = tracks.length
          ? "Aucun titre de votre bibliothèque ne correspond à cette recherche."
          : "Votre bibliothèque est vide. Ajoutez des fichiers audio pour lancer une recherche.";
      }
      if (emptyEl && !reducedMotion.matches) {
        emptyEl.classList.remove("pop");
        void emptyEl.offsetWidth;
        emptyEl.classList.add("pop");
      }
    }
  }

  /* ---------- Historique de recherche (local) ---------- */
  let history = [];
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    if (Array.isArray(saved)) history = saved.filter((q) => typeof q === "string" && q.trim()).slice(0, 8);
  } catch (e) { history = []; }

  function saveHistory() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch (e) { /* mémoire seule */ }
  }
  function renderHistory() {
    if (!historyEl) return;
    historyEl.innerHTML = "";
    history.forEach((q, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tag btn-ripple";
      btn.style.animationDelay = Math.min(i * 35, 210) + "ms";
      btn.innerHTML = ICON_CLOCK;
      btn.appendChild(document.createTextNode(q));
      btn.setAttribute("aria-label", "Relancer la recherche " + q);
      btn.addEventListener("click", () => {
        if (!searchInput) return;
        searchInput.value = q;
        searchInput.focus();
        renderSearch();
      });
      historyEl.appendChild(btn);
    });
    const has = history.length > 0;
    if (historyEmptyEl) historyEmptyEl.hidden = has;
    if (clearBtn) clearBtn.hidden = !has;
  }
  function addHistory(q) {
    history = [q, ...history.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
    saveHistory();
    renderHistory();
  }

  if (searchForm) {
    searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = searchInput.value.trim();
      if (!q) {
        searchForm.classList.remove("shake");
        void searchForm.offsetWidth;
        searchForm.classList.add("shake");
        searchInput.focus();
        return;
      }
      addHistory(q);
      renderSearch();
    });
    searchInput.addEventListener("input", () => {
      renderSearch();
      if (idleEl) {
        idleEl.classList.remove("pop");
        void idleEl.offsetWidth;
        idleEl.classList.add("pop");
      }
    });
  }
  if (homeForm) {
    homeForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = homeInput.value.trim();
      navigate("recherche");
      if (searchInput) searchInput.value = q;
      if (q) addHistory(q);
      renderSearch();
      setTimeout(() => {
        if (searchInput) { searchInput.focus({ preventScroll: true }); searchInput.select(); }
      }, 140);
    });
  }
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      history = [];
      saveHistory();
      renderHistory();
      lastSavedQuery = "";
      toast("Recherches effacées");
    });
  }
  renderHistory();
  void lastSavedQuery;

  /* =====================================================================
     LECTEUR AUDIO RÉEL
     ===================================================================== */
  const audio = new Audio();
  audio.preload = "metadata";
  let currentId = null;
  let queue = [];
  let queueIndex = -1;
  let seeking = false;

  const miniPlayer = $("#mini-player");
  const mpThumb = $("#mp-thumb");
  const mpTitle = $("#mp-title");
  const mpArtist = $("#mp-artist");
  const mpToggle = $("#mp-toggle");
  const mpPrev = $("#mp-prev");
  const mpNext = $("#mp-next");
  const mpClose = $("#mp-close");
  const mpProgress = $("#mp-progress");
  const mpFill = $("#mp-progress-fill");

  /* ---------- Lecteur agrandi ---------- */
  const playerOverlay = $("#player-overlay");
  const playerOverlayBackdrop = $("#player-overlay-backdrop");
  const playerSheet = $("#player-sheet");
  const playerCover = $("#player-cover");
  const playerTitle = $("#player-title");
  const playerArtist = $("#player-artist");
  const playerToggle = $("#player-toggle");
  const playerPrev = $("#player-prev");
  const playerNext = $("#player-next");
  const playerShuffle = $("#player-shuffle");
  const playerRepeat = $("#player-repeat");
  const playerProgress = $("#player-progress");
  const playerFill = $("#player-progress-fill");
  const playerCur = $("#player-cur");
  const playerDur = $("#player-dur");
  const playerClose = $("#player-close");

  let shuffleOn = false;
  let repeatMode = 0; // 0 = aucun, 1 = tout, 2 = un titre
  let playHistory = [];
  try { shuffleOn = localStorage.getItem("litchy:shuffle") === "1"; } catch (e) { shuffleOn = false; }
  try { repeatMode = parseInt(localStorage.getItem("litchy:repeat") || "0", 10) || 0; } catch (e) { repeatMode = 0; }
  if (repeatMode < 0 || repeatMode > 2) repeatMode = 0;

  /* ---------- Écoutes récentes (local) ---------- */
  let recents = [];
  try {
    const saved = JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
    if (Array.isArray(saved)) recents = saved.filter((x) => typeof x === "string").slice(0, 10);
  } catch (e) { recents = []; }
  function saveRecents() {
    try { localStorage.setItem(RECENTS_KEY, JSON.stringify(recents)); } catch (e) { /* mémoire seule */ }
  }
  function addRecent(id) {
    recents = [id, ...recents.filter((x) => x !== id)].slice(0, 10);
    saveRecents();
    renderHomeRecents();
    updatePlayButtons();
  }

  function currentTrack() {
    return currentId ? tracks.find((t) => t.id === currentId) || null : null;
  }

  /* Teinte dynamique (pochette ou titre) pour les halos et fonds du lecteur */
  function setTint(el, t, withCover) {
    if (!el || !t) return;
    const h = hueFor(t.title + t.artist);
    el.style.setProperty("--tint-h", String(h));
    if (withCover) {
      const url = coverUrl(t);
      if (url) el.style.setProperty("--cover", 'url("' + url.replace(/"/g, '%22') + '")');
      else el.style.removeProperty("--cover");
    }
  }

  function updatePlayButtons() {
    const playing = currentId && !audio.paused;
    $$(".play-btn[data-play-id]").forEach((btn) => {
      const id = btn.dataset.playId;
      const on = id === currentId && playing;
      const state = on ? "1" : "0";
      if (btn.dataset.state === state) return;
      btn.dataset.state = state;
      btn.innerHTML = on ? ICON_PAUSE : ICON_PLAY;
      const title = btn.dataset.title || "";
      btn.setAttribute("aria-label", (on ? "Mettre en pause " : "Lire ") + title);
    });
    $$(".track-row").forEach((row) => {
      const id = row.dataset.id;
      row.classList.toggle("is-current", id === currentId);
      row.classList.toggle("is-playing", id === currentId && playing);
    });
    $$(".card").forEach((card) => {
      const btn = card.querySelector(".play-btn[data-play-id]");
      const on = !!btn && btn.dataset.playId === currentId;
      card.classList.toggle("is-current", on);
      card.classList.toggle("is-playing", on && playing);
    });
    updatePlayerOverlay();
  }

  let lastCurText = null;
  let lastDurText = null;
  let progressRaf = null;
  function updateProgress() {
    const d = audio.duration;
    const ct = audio.currentTime;
    const pct = currentId && isFinite(d) && d > 0 ? Math.min(100, Math.max(0, (ct / d) * 100)) : 0;
    const pctStr = pct.toFixed(2) + "%";
    if (mpFill) mpFill.style.width = pctStr;
    if (playerFill) playerFill.style.width = pctStr;
    if (mpProgress && currentId) {
      mpProgress.setAttribute("aria-valuetext", fmtTime(ct) + " sur " + fmtTime(isFinite(d) ? d : 0));
    }
    const curText = fmtTime(ct);
    if (playerCur && curText !== lastCurText) { playerCur.textContent = curText; lastCurText = curText; }
    const durText = fmtTime(isFinite(d) ? d : 0);
    if (playerDur && durText !== lastDurText) { playerDur.textContent = durText; lastDurText = durText; }
  }
  /* La barre avance en continu, image par image, pendant la lecture */
  function progressLoop() {
    progressRaf = null;
    if (!currentId || audio.paused) return;
    updateProgress();
    progressRaf = requestAnimationFrame(progressLoop);
  }
  function startProgressLoop() {
    if (!progressRaf && !audio.paused) progressRaf = requestAnimationFrame(progressLoop);
  }
  function stopProgressLoop() {
    if (progressRaf) { cancelAnimationFrame(progressRaf); progressRaf = null; }
  }

  function updatePlayerOverlay() {
    const t = currentTrack();
    if (!playerOverlay) return;
    if (!t) return;
    if (playerShownId !== t.id) {
      playerShownId = t.id;
      if (playerCover) playerCover.innerHTML = coverInner(t);
      if (playerTitle) playerTitle.textContent = t.title;
      if (playerArtist) playerArtist.textContent = t.artist;
      setTint(playerSheet || playerOverlay, t, true);
    }
    if (playerToggle) {
      const playing = !audio.paused;
      playerToggle.classList.toggle("is-paused", !playing);
      playerToggle.setAttribute("aria-label", playing ? "Mettre en pause" : "Lire");
    }
    if (playerShuffle) {
      playerShuffle.classList.toggle("is-active", shuffleOn);
      playerShuffle.setAttribute("aria-pressed", shuffleOn ? "true" : "false");
    }
    if (playerRepeat) {
      playerRepeat.dataset.mode = String(repeatMode);
      playerRepeat.setAttribute("aria-pressed", repeatMode > 0 ? "true" : "false");
      playerRepeat.setAttribute("aria-label", repeatMode === 0 ? "Répétition désactivée" : repeatMode === 1 ? "Répéter tout" : "Répéter le titre");
    }
  }

  /* ---------- La barre se transforme en page : morphing (p = 0 barre → p = 1 page) ---------- */
  const playerSheetBg = $("#player-sheet-bg");
  const playerTop = playerOverlay ? playerOverlay.querySelector(".player-top") : null;
  const playerTimes = playerOverlay ? playerOverlay.querySelector(".player-times") : null;
  const playerControls = playerOverlay ? playerOverlay.querySelector(".player-controls") : null;

  let overlayOpen = false;
  let morphP = 0;
  let morphGeo = null;
  let morphAnim = null;
  let morphRaf = null;
  let morphQueued = 0;
  let miniDrag = null;
  let sheetDrag = null;
  let suppressMiniClick = false;
  let miniShownId = null;
  let playerShownId = null;

  function clamp01(v) { return Math.min(1, Math.max(0, v)); }
  function lerp(a, b, p) { return a + (b - a) * p; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeOutQuart(t) { return 1 - Math.pow(1 - t, 4); }

  function clearMorphInline() {
    if (playerSheetBg) playerSheetBg.style.cssText = "";
    if (playerCover) { playerCover.style.transform = ""; playerCover.style.borderRadius = ""; }
    if (playerTitle) playerTitle.style.transform = "";
    if (playerArtist) playerArtist.style.transform = "";
    [playerTop, playerTimes, playerProgress, playerControls].forEach((el) => {
      if (!el) return;
      el.style.opacity = "";
      el.style.transform = "";
    });
    if (playerOverlayBackdrop) playerOverlayBackdrop.style.opacity = "";
  }

  /* Mesure la position de la barre et la position finale de la page */
  function captureMorphGeo() {
    clearMorphInline();
    const sheetR = playerSheet ? playerSheet.getBoundingClientRect() : null;
    const vw = sheetR && sheetR.width ? sheetR.width : window.innerWidth;
    const vh = sheetR && sheetR.height ? sheetR.height : window.innerHeight;
    const miniR = miniPlayer.getBoundingClientRect();
    const thumbR = mpThumb.getBoundingClientRect();
    const miniTitleR = mpTitle.getBoundingClientRect();
    const miniArtistR = mpArtist.getBoundingClientRect();
    const coverR = playerCover.getBoundingClientRect();
    const titleR = playerTitle.getBoundingClientRect();
    const artistR = playerArtist.getBoundingClientRect();
    const fs = (el, fallback) => parseFloat(getComputedStyle(el).fontSize) || fallback;
    return {
      vw: vw,
      vh: vh,
      miniR: { left: miniR.left, top: miniR.top, width: miniR.width, height: miniR.height },
      cover: {
        dx: thumbR.left - coverR.left,
        dy: thumbR.top - coverR.top,
        scale: thumbR.width / (coverR.width || 1),
      },
      title: {
        dx: miniTitleR.left - titleR.left,
        dy: miniTitleR.top - titleR.top,
        scale: fs(mpTitle, 13.5) / fs(playerTitle, 22),
      },
      artist: {
        dx: miniArtistR.left - artistR.left,
        dy: miniArtistR.top - artistR.top,
        scale: fs(mpArtist, 11.5) / fs(playerArtist, 14),
      },
    };
  }

  /* Applique l'état intermédiaire entre la barre (0) et la page (1) */
  function applyMorph(p) {
    const g = morphGeo;
    if (!g) return;
    const e = clamp01(p);
    if (playerSheetBg) {
      const r = g.miniR;
      /* Fond animé uniquement par transform (processeur graphique) */
      const ax = lerp(r.width / g.vw, 1, e);
      const ay = lerp(r.height / g.vh, 1, e);
      playerSheetBg.style.transform =
        "translate3d(" + lerp(r.left, 0, e) + "px," + lerp(r.top, 0, e) + "px,0) scale(" + ax + "," + ay + ")";
      const rad = 16 * (1 - e);
      playerSheetBg.style.borderRadius = rad < 0.05 ? "0px" : (rad / ax) + "px / " + (rad / ay) + "px";
      playerSheetBg.style.setProperty("--solid", String(1 - e));
    }
    if (playerCover) {
      const s = lerp(g.cover.scale, 1, e);
      playerCover.style.transform =
        "translate(" + lerp(g.cover.dx, 0, e) + "px," + lerp(g.cover.dy, 0, e) + "px) scale(" + s + ")";
      playerCover.style.borderRadius = (lerp(10, 16, e) / s) + "px";
    }
    if (playerTitle) {
      playerTitle.style.transform =
        "translate(" + lerp(g.title.dx, 0, e) + "px," + lerp(g.title.dy, 0, e) + "px) scale(" + lerp(g.title.scale, 1, e) + ")";
    }
    if (playerArtist) {
      playerArtist.style.transform =
        "translate(" + lerp(g.artist.dx, 0, e) + "px," + lerp(g.artist.dy, 0, e) + "px) scale(" + lerp(g.artist.scale, 1, e) + ")";
    }
    const kTop = clamp01((e - 0.1) / 0.3);
    const kLow = clamp01((e - 0.42) / 0.42);
    if (playerTop) {
      playerTop.style.opacity = String(kTop);
      playerTop.style.transform = "translateY(" + ((1 - kTop) * 10) + "px)";
    }
    [playerTimes, playerProgress, playerControls].forEach((el) => {
      if (!el) return;
      el.style.opacity = String(kLow);
      el.style.transform = "translateY(" + ((1 - kLow) * 14) + "px)";
    });
    if (playerOverlayBackdrop) playerOverlayBackdrop.style.opacity = String(e);
  }

  function cancelScheduledMorph() {
    if (morphRaf) { cancelAnimationFrame(morphRaf); morphRaf = null; }
  }
  function stopMorphAnim() {
    cancelScheduledMorph();
    if (morphAnim) { cancelAnimationFrame(morphAnim); morphAnim = null; }
  }
  /* Une seule application par image, même si le doigt bouge plusieurs fois */
  function scheduleMorph(p) {
    morphQueued = p;
    if (morphRaf) return;
    morphRaf = requestAnimationFrame(() => {
      morphRaf = null;
      applyMorph(morphQueued);
    });
  }

  /* Animation douce : la durée suit la distance restante et la vitesse du geste */
  function tweenMorph(target, baseDuration, ease, done, startSpeed) {
    stopMorphAnim();
    const start = morphP;
    if (reducedMotion.matches) {
      morphP = target;
      applyMorph(morphP);
      if (done) done();
      return;
    }
    const delta = Math.abs(target - start);
    const kick = Math.min(1, Math.abs(startSpeed || 0) / 0.9);
    const duration = Math.max(140, baseDuration * (0.4 + 0.6 * delta) * (1 - 0.35 * kick));
    const t0 = performance.now();
    function step(now) {
      const t = Math.min(1, (now - t0) / duration);
      morphP = start + (target - start) * ease(t);
      applyMorph(morphP);
      if (t < 1) {
        morphAnim = requestAnimationFrame(step);
      } else {
        morphAnim = null;
        morphP = target;
        if (done) done();
      }
    }
    morphAnim = requestAnimationFrame(step);
  }

  function openPlayerOverlay(startP, startSpeed) {
    if (!currentId || !playerOverlay || !miniPlayer) return;
    stopMorphAnim();
    updatePlayerOverlay();
    if (!overlayOpen || playerOverlay.hidden) {
      overlayOpen = true;
      document.body.classList.add("player-open");
      document.documentElement.classList.add("player-open");
      playerOverlay.classList.remove("is-open");
      playerOverlay.hidden = false;
      morphGeo = captureMorphGeo();
      morphP = typeof startP === "number" ? clamp01(startP) : 0;
      applyMorph(morphP);
    }
    tweenMorph(1, 380, easeOutQuart, () => {
      if (!overlayOpen) return;
      playerOverlay.classList.add("is-open");
      clearMorphInline();
      morphGeo = null;
      morphP = 1;
    }, startSpeed);
  }

  function closePlayerOverlay(startSpeed) {
    if (!playerOverlay) return;
    stopMorphAnim();
    overlayOpen = false;
    document.body.classList.remove("player-open");
    document.documentElement.classList.remove("player-open");
    if (playerOverlay.hidden || !morphGeo) {
      playerOverlay.classList.remove("is-open");
      playerOverlay.hidden = true;
      clearMorphInline();
      morphGeo = null;
      morphP = 0;
      return;
    }
    playerOverlay.classList.remove("is-open");
    applyMorph(morphP);
    tweenMorph(0, 340, easeOutCubic, () => {
      if (overlayOpen) return;
      playerOverlay.classList.remove("is-open");
      playerOverlay.hidden = true;
      clearMorphInline();
      morphGeo = null;
      morphP = 0;
    }, startSpeed);
  }

  function updateMiniPlayer() {
    const t = currentTrack();
    if (!miniPlayer) return;
    if (!t) {
      miniPlayer.classList.remove("show");
      document.body.classList.remove("has-player");
      setTimeout(() => {
        if (currentId) return;
        miniPlayer.hidden = true;
        document.body.classList.remove("has-player");
      }, 280);
      return;
    }
    if (miniShownId !== t.id) {
      miniShownId = t.id;
      if (mpThumb) mpThumb.innerHTML = coverInner(t);
      if (mpTitle) mpTitle.textContent = t.title;
      if (mpArtist) mpArtist.textContent = t.artist;
      setTint(miniPlayer, t, false);
    }
    const playing = !audio.paused;
    if (mpToggle) {
      mpToggle.classList.toggle("is-paused", !playing);
      mpToggle.setAttribute("aria-label", playing ? "Mettre en pause" : "Lire");
    }
    if (miniPlayer.hidden) {
      miniPlayer.hidden = false;
      requestAnimationFrame(() => {
        if (currentId) {
          miniPlayer.classList.add("show");
          document.body.classList.add("has-player");
        }
      });
    } else {
      miniPlayer.classList.add("show");
      document.body.classList.add("has-player");
    }
    updateProgress();
    updatePlayerOverlay();
    if ("mediaSession" in navigator) {
      try {
        const cover = coverUrl(t);
        navigator.mediaSession.metadata = new MediaMetadata({
          title: t.title,
          artist: t.artist,
          album: t.album || "",
          artwork: cover ? [{ src: cover }] : [],
        });
      } catch (e) { /* non supporté */ }
    }
  }

  function playTrack(id) {
    const track = tracks.find((t) => t.id === id);
    if (!track) return;
    if (id === currentId) {
      try { audio.currentTime = 0; } catch (e) {}
    } else {
      if (currentId) {
        playHistory.push(currentId);
        if (playHistory.length > 50) playHistory.shift();
      }
      currentId = id;
      try {
        audio.src = audioUrl(track);
        audio.currentTime = 0;
      } catch (e) {
        toast("Impossible de lire ce fichier", true);
        stopPlayback();
        return;
      }
    }
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        toast("Impossible de lire ce fichier", true);
        if (currentId === id) stopPlayback();
      });
    }
    addRecent(id);
    updateMiniPlayer();
    updatePlayButtons();
  }

  function togglePlay() {
    if (!currentId) return;
    if (audio.paused) {
      const p = audio.play();
      if (p && typeof p.catch === "function") p.catch(() => toast("Impossible de lire ce fichier", true));
    } else {
      audio.pause();
    }
  }

  function ensureQueue(id, listKey) {
    const src = listKey && Array.isArray(lists[listKey]) ? lists[listKey] : tracks.map((t) => t.id);
    queue = src.filter((x) => tracks.some((t) => t.id === x));
    if (!queue.includes(id)) queue = [id, ...queue];
    queueIndex = queue.indexOf(id);
  }

  function handlePlayClick(id, listKey) {
    if (id === currentId) {
      togglePlay();
      return;
    }
    ensureQueue(id, listKey);
    playTrack(id);
  }

  function playOffset(delta) {
    if (!tracks.length) return;
    if (!currentId) { playTrack(tracks[0].id); return; }
    if (shuffleOn) {
      if (delta > 0) {
        const candidates = tracks.map((t) => t.id).filter((id) => id !== currentId);
        if (!candidates.length) { if (repeatMode === 2) playTrack(currentId); return; }
        playTrack(candidates[Math.floor(Math.random() * candidates.length)]);
        return;
      }
      const prev = playHistory.pop();
      if (prev && tracks.some((t) => t.id === prev)) { playTrack(prev); return; }
      const c = tracks.map((t) => t.id).filter((id) => id !== currentId);
      if (c.length) playTrack(c[Math.floor(Math.random() * c.length)]);
      return;
    }
    const idx = tracks.findIndex((t) => t.id === currentId);
    let nextIdx = idx + delta;
    if (nextIdx < 0) {
      if (repeatMode === 1) nextIdx = tracks.length - 1; else return;
    }
    if (nextIdx >= tracks.length) {
      if (repeatMode === 1) nextIdx = 0; else return;
    }
    playTrack(tracks[nextIdx].id);
  }

  function stopPlayback() {
    stopProgressLoop();
    audio.pause();
    try { audio.removeAttribute("src"); audio.load(); } catch (e) { /* ignore */ }
    currentId = null;
    queue = [];
    queueIndex = -1;
    playHistory = [];
    if (mpFill) mpFill.style.width = "0%";
    if (playerFill) playerFill.style.width = "0%";
    closePlayerOverlay();
    updateMiniPlayer();
    updatePlayButtons();
  }

  audio.addEventListener("play", () => { updateMiniPlayer(); updatePlayButtons(); startProgressLoop(); });
  audio.addEventListener("pause", () => { stopProgressLoop(); updateProgress(); updateMiniPlayer(); updatePlayButtons(); });
  audio.addEventListener("playing", () => {
    // une écoute réelle a démarré : on la garde en tête des écoutes récentes
    if (currentId) addRecent(currentId);
    updateMiniPlayer();
    updatePlayButtons();
    startProgressLoop();
  });
  audio.addEventListener("timeupdate", updateProgress);
  audio.addEventListener("loadedmetadata", updateProgress);
  audio.addEventListener("ended", () => {
    stopProgressLoop();
    if (!currentId) return;
    if (repeatMode === 2) { playTrack(currentId); return; }
    if (shuffleOn) {
      const c = tracks.map((t) => t.id).filter((id) => id !== currentId);
      if (c.length) { playTrack(c[Math.floor(Math.random() * c.length)]); return; }
      if (repeatMode === 1) playTrack(currentId);
      else stopPlayback();
      return;
    }
    const idx = tracks.findIndex((t) => t.id === currentId);
    const nextIdx = idx + 1;
    if (nextIdx < tracks.length) playTrack(tracks[nextIdx].id);
    else if (repeatMode === 1 && tracks.length) playTrack(tracks[0].id);
    else stopPlayback();
  });
  audio.addEventListener("error", () => {
    if (currentId) {
      stopProgressLoop();
      toast("Impossible de lire ce fichier", true);
      stopPlayback();
    }
  });

  if (mpToggle) mpToggle.addEventListener("click", togglePlay);
  if (mpPrev) mpPrev.addEventListener("click", () => playOffset(-1));
  if (mpNext) mpNext.addEventListener("click", () => playOffset(1));
  if (mpClose) mpClose.addEventListener("click", stopPlayback);

  /* ---------- Lecteur agrandi ---------- */
  if (miniPlayer) miniPlayer.addEventListener("click", (e) => {
    if (suppressMiniClick) { suppressMiniClick = false; return; }
    if (e.target.closest("button, .mp-progress")) return;
    openPlayerOverlay();
  });
  if (playerClose) playerClose.addEventListener("click", closePlayerOverlay);
  if (playerOverlayBackdrop) playerOverlayBackdrop.addEventListener("click", closePlayerOverlay);

  /* ---------- Glisser vers le haut sur la barre : elle se transforme en page ---------- */
  function isControl(el) {
    return !!(el && el.closest("button, input, a"));
  }
  if (miniPlayer) {
    miniPlayer.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (overlayOpen || !currentId) return;
      if (isControl(e.target)) return;
      miniDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), active: false };
    });
    miniPlayer.addEventListener("pointermove", (e) => {
      if (!miniDrag || e.pointerId !== miniDrag.id) return;
      const dx = e.clientX - miniDrag.x;
      const dy = miniDrag.y - e.clientY; // vers le haut = positif
      if (!miniDrag.active) {
        if (Math.abs(dx) > 10 || dy < -10) { miniDrag = null; return; }
        if (dy < 8 || Math.abs(dy) < Math.abs(dx)) return;
        miniDrag.active = true;
        suppressMiniClick = true;
        try { miniPlayer.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        stopMorphAnim();
        overlayOpen = true;
        document.body.classList.add("player-open");
        document.documentElement.classList.add("player-open");
        playerOverlay.classList.remove("is-open");
        updatePlayerOverlay();
        clearMorphInline();
        playerOverlay.hidden = false;
        morphGeo = captureMorphGeo();
        morphP = 0;
        applyMorph(0);
      }
      if (!morphGeo) return;
      const dist = Math.max(120, morphGeo.miniR.top * 0.6);
      morphP = clamp01(dy / dist);
      scheduleMorph(morphP);
      e.preventDefault();
    });
    const endMiniDrag = (e) => {
      if (!miniDrag || (e && e.pointerId !== miniDrag.id)) return;
      const g = miniDrag;
      miniDrag = null;
      if (!g.active) return;
      const dy = g.y - (e ? e.clientY : g.y);
      const v = dy / Math.max(1, performance.now() - g.t);
      const cancelled = e && e.type === "pointercancel";
      const shouldOpen = !cancelled && (morphP > 0.25 || v > 0.4);
      if (shouldOpen) openPlayerOverlay(morphP, v);
      else closePlayerOverlay(v);
      setTimeout(() => { suppressMiniClick = false; }, 150);
    };
    miniPlayer.addEventListener("pointerup", endMiniDrag);
    miniPlayer.addEventListener("pointercancel", endMiniDrag);
  }

  /* ---------- Glisser vers le bas sur la page : elle redevient la barre ---------- */
  if (playerSheet) {
    playerSheet.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (!overlayOpen || playerOverlay.hidden) return;
      if (isControl(e.target)) return;
      sheetDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), active: false, lastP: 1 };
    });
    playerSheet.addEventListener("pointermove", (e) => {
      if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
      const dx = e.clientX - sheetDrag.x;
      const dy = e.clientY - sheetDrag.y; // vers le bas = positif
      if (!sheetDrag.active) {
        if (Math.abs(dx) > 10 || dy < -10) { sheetDrag = null; return; }
        if (dy < 8 || Math.abs(dy) < Math.abs(dx)) return;
        sheetDrag.active = true;
        try { playerSheet.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        stopMorphAnim();
        if (!morphGeo) morphGeo = captureMorphGeo();
        playerOverlay.classList.remove("is-open");
        morphP = 1;
        applyMorph(1);
      }
      if (!morphGeo) return;
      const dist = Math.max(160, morphGeo.miniR.top);
      morphP = clamp01(1 - dy / dist);
      sheetDrag.lastP = morphP;
      scheduleMorph(morphP);
      e.preventDefault();
    });
    const endSheetDrag = (e) => {
      if (!sheetDrag || (e && e.pointerId !== sheetDrag.id)) return;
      const g = sheetDrag;
      sheetDrag = null;
      if (!g.active) return;
      const cancelled = e && e.type === "pointercancel";
      const p = cancelled ? g.lastP : morphP;
      const v = cancelled ? 0 : (e.clientY - g.y) / Math.max(1, performance.now() - g.t);
      const shouldClose = !cancelled && (p < 0.7 || v > 0.5);
      if (shouldClose) {
        closePlayerOverlay(v);
      } else {
        tweenMorph(1, 320, easeOutQuart, () => {
          if (!overlayOpen) return;
          playerOverlay.classList.add("is-open");
          clearMorphInline();
          morphGeo = null;
          morphP = 1;
        });
      }
    };
    playerSheet.addEventListener("pointerup", endSheetDrag);
    playerSheet.addEventListener("pointercancel", endSheetDrag);
  }
  if (playerToggle) playerToggle.addEventListener("click", togglePlay);
  if (playerPrev) playerPrev.addEventListener("click", () => playOffset(-1));
  if (playerNext) playerNext.addEventListener("click", () => playOffset(1));
  if (playerShuffle) playerShuffle.addEventListener("click", () => {
    shuffleOn = !shuffleOn;
    try { localStorage.setItem("litchy:shuffle", shuffleOn ? "1" : "0"); } catch (e) { /* ignore */ }
    playHistory = [];
    updatePlayerOverlay();
    updatePlayButtons();
  });
  if (playerRepeat) playerRepeat.addEventListener("click", () => {
    repeatMode = (repeatMode + 1) % 3;
    try { localStorage.setItem("litchy:repeat", String(repeatMode)); } catch (e) { /* ignore */ }
    updatePlayerOverlay();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && playerOverlay && !playerOverlay.hidden) closePlayerOverlay();
  });

  /* ---------- Barre de progression : clic, glisser, clavier ---------- */
  function seekFromPointer(e, el) {
    const target = el || mpProgress;
    const fill = target === playerProgress ? playerFill : mpFill;
    const d = audio.duration;
    if (!currentId || !isFinite(d) || d <= 0 || !target) return;
    const rect = target.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * d;
    if (fill) fill.style.width = ratio * 100 + "%";
  }
  function seekFromPointerMp(e) { seekFromPointer(e, mpProgress); }
  if (mpProgress) {
    mpProgress.addEventListener("pointerdown", (e) => {
      if (!currentId) return;
      seeking = true;
      try { mpProgress.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      seekFromPointerMp(e);
      e.preventDefault();
    });
    mpProgress.addEventListener("pointermove", (e) => { if (seeking) seekFromPointerMp(e); });
    const endSeek = () => { seeking = false; };
    mpProgress.addEventListener("pointerup", endSeek);
    mpProgress.addEventListener("pointercancel", endSeek);
    mpProgress.addEventListener("keydown", (e) => {
      if (!currentId || !isFinite(audio.duration)) return;
      if (e.key === "ArrowRight") { audio.currentTime = Math.min(audio.duration, audio.currentTime + 5); e.preventDefault(); }
      else if (e.key === "ArrowLeft") { audio.currentTime = Math.max(0, audio.currentTime - 5); e.preventDefault(); }
    });
  }

  if (playerProgress) {
    playerProgress.addEventListener("pointerdown", (e) => {
      if (!currentId) return;
      seeking = true;
      try { playerProgress.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      seekFromPointer(e, playerProgress);
      e.preventDefault();
    });
    playerProgress.addEventListener("pointermove", (e) => { if (seeking) seekFromPointer(e, playerProgress); });
    const endSeekP = () => { seeking = false; };
    playerProgress.addEventListener("pointerup", endSeekP);
    playerProgress.addEventListener("pointercancel", endSeekP);
  }

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => { if (currentId) togglePlay(); });
      navigator.mediaSession.setActionHandler("pause", togglePlay);
      navigator.mediaSession.setActionHandler("previoustrack", () => playOffset(-1));
      navigator.mediaSession.setActionHandler("nexttrack", () => playOffset(1));
    } catch (e) { /* actions non supportées */ }
  }

  /* ---------- Suppression d'un titre ---------- */
  async function removeTrack(id) {
    const t = tracks.find((x) => x.id === id);
    if (!t) return;
    if (id === currentId) stopPlayback();
    tracks = tracks.filter((x) => x.id !== id);
    recents = recents.filter((x) => x !== id);
    saveRecents();
    if (queue) queue = queue.filter((x) => x !== id);
    if (libFilter && libFilter.type === "artist" && !tracks.some((x) => (x.artist || "Artiste inconnu") === libFilter.value)) libFilter = null;
    if (libFilter && libFilter.type === "genre" && !tracks.some((x) => String(x.genre || "").trim() === libFilter.value)) libFilter = null;
    if (t.catalog) {
      catalogHidden.add(id);
      saveCatalogHidden();
    } else {
      revokeUrls(id);
      try { await dbDelete(id); } catch (e) { /* stockage indisponible */ }
    }
    renderAll();
    toast("Titre retiré");
  }

  /* ---------- Clics délégués : lecture, retrait ---------- */
  document.addEventListener("click", (e) => {
    const playEl = e.target.closest("[data-play-id]");
    if (playEl) {
      handlePlayClick(playEl.dataset.playId, playEl.dataset.list || "");
      return;
    }
    const removeEl = e.target.closest("[data-remove-id]");
    if (removeEl) removeTrack(removeEl.dataset.removeId);
  });

  /* ---------- Rendu global ---------- */
  function renderAll() {
    renderHomeCards();
    renderHomeRecents();
    renderGenres();
    renderLibrary();
    renderSearch();
    updatePlayButtons();
    updateMiniPlayer();
  }

  /* ---------- PANNEAUX : notifications et compte ---------- */
  const backdrop = $("#panel-backdrop");
  const panels = {
    notifications: $("#panel-notifications"),
    account: $("#panel-account"),
  };
  const triggers = {
    notifications: $("#btn-notifications"),
    account: $("#btn-account"),
  };
  let openKey = null;
  let lastTrigger = null;
  let closeTimer = null;

  function hardClose() {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    Object.keys(panels).forEach((key) => {
      if (!panels[key]) return;
      panels[key].classList.remove("open");
      panels[key].hidden = true;
      triggers[key].setAttribute("aria-expanded", "false");
    });
    backdrop.classList.remove("open");
    backdrop.hidden = true;
    openKey = null;
  }
  function openPanel(key) {
    const panel = panels[key];
    const trigger = triggers[key];
    if (!panel || openKey === key) return;
    hardClose();
    openKey = key;
    lastTrigger = trigger;
    backdrop.hidden = false;
    panel.hidden = false;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (openKey !== key) return;
        backdrop.classList.add("open");
        panel.classList.add("open");
      });
    });
    trigger.setAttribute("aria-expanded", "true");
    const closeBtn = $(".panel-close", panel);
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }
  function closePanels(restoreFocus) {
    if (!openKey) return;
    const key = openKey;
    openKey = null;
    panels[key].classList.remove("open");
    backdrop.classList.remove("open");
    triggers[key].setAttribute("aria-expanded", "false");
    if (restoreFocus && lastTrigger) lastTrigger.focus({ preventScroll: true });
    closeTimer = setTimeout(() => {
      if (openKey) return;
      panels.notifications.hidden = true;
      panels.account.hidden = true;
      backdrop.hidden = true;
      closeTimer = null;
    }, 230);
  }
  Object.keys(triggers).forEach((key) => {
    triggers[key].addEventListener("click", () => {
      if (openKey === key) closePanels(true);
      else openPanel(key);
    });
  });
  backdrop.addEventListener("click", () => closePanels(true));
  Object.keys(panels).forEach((key) => {
    $$(".panel-close", panels[key]).forEach((btn) => btn.addEventListener("click", () => closePanels(true)));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openKey) closePanels(true);
  });

  /* ---------- Effet ripple sur les boutons ---------- */
  document.addEventListener("pointerdown", (e) => {
    if (reducedMotion.matches) return;
    const target = e.target.closest(".btn-ripple");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2;
    const ripple = document.createElement("span");
    ripple.className = "ripple";
    ripple.style.width = ripple.style.height = size + "px";
    ripple.style.left = e.clientX - rect.left - size / 2 + "px";
    ripple.style.top = e.clientY - rect.top - size / 2 + "px";
    target.appendChild(ripple);
    ripple.addEventListener("animationend", () => ripple.remove());
  });

  /* ---------- Démarrage : catalogue Music/ + titres ajoutés par l'utilisateur ---------- */
  function startWith(localList) {
    const local = (localList || []).filter((t) => t && t.file).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    tracks = local.concat(catalogTracks());
    renderAll();
  }
  dbGetAll().then(startWith).catch(() => startWith([]));
})();
