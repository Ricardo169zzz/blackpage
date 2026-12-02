/**
 * Blackpage Offline Music Player
 * Supports local offline MP3s (Capacitor Filesystem), MediaSession controls,
 * and Android BlackpageNative Foreground Service notification sync.
 */

import { getTrackFallbackCover } from "./music-covers.js";
import { cacheOfflineThumb } from "./download.js";
import { PLACEHOLDER_ARTIST, cleanSongTitle, pickBestCover, titleMatchScore } from "./cover-match.mjs";

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const SPOTIFY_SVG = `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#1DB954" stroke="#141414" stroke-width="1.8"/><path d="M7.2 9.7c3.3-1 6.9-.8 9.8.7M7.8 12.6c2.7-.8 5.7-.6 8.1.6M8.5 15.3c2.1-.6 4.4-.4 6.2.5" fill="none" stroke="#141414" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const QUEUE_ORDER_KEY = "bp_music_queue_order_v1";
const SEARCH_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.5" y2="16.5"/></svg>`;
const PLAY_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"/></svg>`;
const PAUSE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4.5" height="16" rx="1"/><rect x="13.5" y="4" width="4.5" height="16" rx="1"/></svg>`;
const PREV_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="5" width="2.5" height="14"/><polygon points="20,5 9,12 20,19"/></svg>`;
const NEXT_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="4,5 15,12 4,19"/><rect x="17.5" y="5" width="2.5" height="14"/></svg>`;
const CLOSE_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const DL_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><polyline points="7 11 12 16 17 11"/><path d="M5 20h14"/></svg>`;
const CIRCLE_EQ_SVG = `<svg width="9" height="9" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="1" y="5" width="2" height="6" rx="1"/><rect x="5" y="2" width="2" height="9" rx="1"/><rect x="9" y="4" width="2" height="7" rx="1"/></svg>`;
const CIRCLE_PAUSE_SVG = `<svg width="9" height="9" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2.5" y="2" width="2.5" height="8" rx="0.8"/><rect x="7" y="2" width="2.5" height="8" rx="0.8"/></svg>`;

const POPULAR_SONGS = [
  { title: "Karena Kamu", artist: "Geisha" },
  { title: "Komang", artist: "Raim Laode" },
  { title: "Sial", artist: "Mahalini" },
  { title: "Runtuh", artist: "Feby Putri" },
  { title: "Tak Segampang Itu", artist: "Anggi Marito" },
  { title: "Monokrom", artist: "Tulus" },
];

export function createMusicPlayer({
  loadGalleryItems,
  renameGalleryItem,
  updateTrackThumb,
  saveTrack,
  downloadTrack,
  resolveOfflineMediaSrc,
  resolveOfflineMediaBlobSrc,
  resolveOfflineThumbSrc,
  getApiBase,
  getLang,
  onStateChange,
}) {
  const isEn = () => (typeof getLang === "function" ? getLang() === "en" : false);
  const audio = new Audio();
  audio.preload = "auto";
  let probingAudio = false;

  function playSrc(src, timeoutMs = 8000) {
    audio.src = src;
    audio.load();
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error("timeout")); }
      }, timeoutMs);
      audio.play().then(() => {
        if (!settled) { settled = true; clearTimeout(timer); resolve(); }
      }).catch((err) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(err); }
      });
    });
  }

  const state = {
    tracks: [],
    currentIdx: -1,
    isPlaying: false,
    isOffline: false,
    repeat: "all", // "off" | "all" | "one"
    shuffle: false,
    currentTime: 0,
    duration: 0,
    error: "",
    queueRev: 0,
  };

  let loadSeq = 0;
  let loadedTrackKey = "";
  const stateListeners = new Set();

  function subscribe(fn) {
    if (typeof fn !== "function") return () => { };
    stateListeners.add(fn);
    return () => stateListeners.delete(fn);
  }

  function getTrackKey(track) {
    if (!track) return "";
    return `${track.mediaUrl || ""}|${track.url || ""}|${track.filename || ""}|${track.downloadedAt || ""}`;
  }

  function readQueueOrder() {
    try {
      const raw = localStorage.getItem(QUEUE_ORDER_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((k) => typeof k === "string" && k) : [];
    } catch { return []; }
  }

  function writeQueueOrder(keys) {
    try { localStorage.setItem(QUEUE_ORDER_KEY, JSON.stringify(keys.slice(0, 500))); } catch { }
  }

  function applyQueueOrder(tracks) {
    const order = readQueueOrder();
    if (!order.length) return tracks;
    const rank = new Map(order.map((k, i) => [k, i]));
    return tracks
      .map((t, i) => ({ t, i, r: rank.has(getTrackKey(t)) ? rank.get(getTrackKey(t)) : i - 100000 }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.t);
  }

  function persistQueueOrder() {
    writeQueueOrder(state.tracks.map(getTrackKey));
  }

  function getNativeBridge() {
    return typeof window !== "undefined" ? window.BlackpageNative : null;
  }

  function isAndroidApp() {
    return Boolean(window.Capacitor?.isNativePlatform?.() || getNativeBridge());
  }

  function hasBackgroundPermission() {
    const bridge = getNativeBridge();
    if (bridge && typeof bridge.hasBackgroundMusicPermission === "function") {
      try {
        return Boolean(bridge.hasBackgroundMusicPermission());
      } catch {
        return false;
      }
    }
    if (typeof Notification !== "undefined") {
      return Notification.permission === "granted";
    }
    return true;
  }

  async function requestBackgroundPermission() {
    const bridge = getNativeBridge();
    if (bridge && typeof bridge.requestBackgroundMusicPermission === "function") {
      try {
        bridge.requestBackgroundMusicPermission();
      } catch { }
      setTimeout(() => notify(), 600);
      return hasBackgroundPermission();
    }
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch { }
    }
    notify();
    return hasBackgroundPermission();
  }

  function getTrackCoverSrc(track) {
    if (track?.thumbnail) {
      const apiBase = getApiBase();
      return `${apiBase}/api/media?${new URLSearchParams({ url: track.thumbnail }).toString()}`;
    }
    return getTrackFallbackCover(track);
  }

  function renameTrack(galleryIdx, newTitle) {
    const clean = String(newTitle || "").trim();
    if (!clean || typeof renameGalleryItem !== "function") return false;
    const ok = renameGalleryItem(galleryIdx, clean);
    if (!ok) return false;
    refreshTracks();
    syncNativeNotification();
    notify();
    return true;
  }

  function showRenameModal(track) {
    if (!track || document.querySelector("#bpMusicRenameModal")) return;
    const en = isEn();
    const host = document.querySelector(".app-shell") || document.body;
    const curTitle = track.title?.trim() || track.author?.trim() || "Blackpage Audio";
    const el = document.createElement("div");
    el.id = "bpMusicRenameModal";
    el.className = "bp-modal-backdrop";
    el.innerHTML = `
      <div class="bp-modal-card">
        <div class="bp-modal-head">
          <span class="tag">${en ? "RENAME TRACK" : "GANTI JUDUL LAGU"}</span>
          <button type="button" class="btn btn-sm" id="musicRenameCancelBtn">✕</button>
        </div>
        <input type="text" class="brutal-input" id="musicRenameInput" value="${escapeHtml(curTitle)}" maxlength="120" placeholder="${en ? "Enter track title..." : "Masukkan judul lagu..."}" />
        <div class="bp-modal-actions" style="margin-top:12px;">
          <button type="button" class="btn btn-primary" id="musicRenameSaveBtn">${en ? "Save Title" : "Simpan Judul"}</button>
        </div>
      </div>
    `;
    host.appendChild(el);
    const input = el.querySelector("#musicRenameInput");
    input?.focus();
    input?.select();
    const save = () => {
      const val = input?.value?.trim();
      if (val) renameTrack(track.galleryIdx, val);
      el.remove();
    };
    el.querySelector("#musicRenameCancelBtn")?.addEventListener("click", () => el.remove());
    el.querySelector("#musicRenameSaveBtn")?.addEventListener("click", save);
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") save();
    });
  }

  function syncNativeNotification() {
    const track = getCurrentTrack();
    const bridge = getNativeBridge();
    if (bridge) {
      try {
        if (!track || (!state.isPlaying && state.currentTime === 0)) {
          bridge.stopMusicNotification?.();
        } else {
          const title = track.title || "Blackpage Music";
          const artist = track.author || "Offline Audio";
          const remoteCover = getTrackCoverSrc(track);
          const start = (coverUrl) => {
            if (typeof bridge.startMusicNotificationWithCover === "function") {
              bridge.startMusicNotificationWithCover(title, artist, Boolean(state.isPlaying), coverUrl || "");
            } else {
              bridge.startMusicNotification?.(title, artist, Boolean(state.isPlaying));
            }
          };
          resolveOfflineThumbSrc(getApiBase(), track).then((localCover) => start(localCover || remoteCover)).catch(() => start(remoteCover));
        }
      } catch { }
    }

    if ("mediaSession" in navigator && track) {
      const thumb = getTrackCoverSrc(track);
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title || "Blackpage Music",
          artist: track.author || "Blackpage Offline",
          album: state.isOffline ? "Offline Library" : "Blackpage",
          artwork: [{ src: thumb, sizes: "512x512", type: track.thumbnail ? "image/png" : "image/svg+xml" }],
        });
        navigator.mediaSession.playbackState = state.isPlaying ? "playing" : "paused";
      } catch { }
    }
  }

  function notify() {
    const snap = getSnapshot();
    onStateChange?.(snap);
    stateListeners.forEach((fn) => {
      try { fn(snap); } catch { }
    });
  }

  function refreshTracks() {
    const prevTrack = getCurrentTrack();
    const all = loadGalleryItems();
    state.tracks = applyQueueOrder(
      all
        .map((item, galleryIdx) => ({ ...item, galleryIdx }))
        .filter((item) => item.mediaType === "audio")
        .sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0))
    );

    if (prevTrack) {
      const prevKey = getTrackKey(prevTrack);
      const keptIdx = state.tracks.findIndex((t) => {
        if (prevTrack.mediaUrl && t.mediaUrl === prevTrack.mediaUrl) return true;
        if (prevTrack.url && t.url === prevTrack.url && t.title === prevTrack.title) return true;
        if (prevTrack.filename && t.filename === prevTrack.filename) return true;
        return getTrackKey(t) === prevKey;
      });
      if (keptIdx >= 0) {
        state.currentIdx = keptIdx;
      } else {
        // Active track was deleted: clear stale audio.src so Play loads the new banner track
        ++loadSeq;
        loadedTrackKey = "";
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        state.isPlaying = false;
        state.currentTime = 0;
        state.duration = 0;
        state.isOffline = false;
        state.currentIdx = state.tracks.length ? Math.min(Math.max(0, state.currentIdx), state.tracks.length - 1) : -1;
        syncNativeNotification();
      }
    } else if (state.currentIdx >= state.tracks.length) {
      state.currentIdx = state.tracks.length - 1;
    }
    return state.tracks;
  }

  function getCurrentTrack() {
    return state.currentIdx >= 0 ? state.tracks[state.currentIdx] || null : null;
  }

  function getSnapshot() {
    return {
      ...state,
      track: getCurrentTrack(),
      hasBgPerm: hasBackgroundPermission(),
      isAndroid: isAndroidApp(),
    };
  }

  async function playIndex(idx) {
    refreshTracks();
    if (!state.tracks.length) return;
    const targetIdx = ((idx % state.tracks.length) + state.tracks.length) % state.tracks.length;
    const track = state.tracks[targetIdx];
    if (!track) return;

    const seq = ++loadSeq;
    state.currentIdx = targetIdx;
    state.error = "";
    state.isOffline = false;
    state.currentTime = 0;
    state.duration = 0;
    notify();

    let localSrc = "";
    try { localSrc = await resolveOfflineMediaSrc(track); } catch { }
    if (seq !== loadSeq) return;

    const candidates = [];
    if (localSrc) candidates.push({ src: localSrc, offline: true });
    if (track.mediaUrl) {
      const rawUrl = String(track.mediaUrl);
      const remote = /^(blob:|data:|capacitor:|file:|https?:\/\/localhost[:/])/i.test(rawUrl)
        ? rawUrl
        : `${getApiBase()}/api/media?${new URLSearchParams({ url: rawUrl }).toString()}`;
      if (remote && remote !== localSrc) candidates.push({ src: remote, offline: false });
    }

    if (!candidates.length) {
      state.error = "Sumber audio tidak tersedia.";
      state.isPlaying = false;
      notify();
      return;
    }

    loadedTrackKey = getTrackKey(track);
    let played = false;
    let lastPlayErr = null;
    probingAudio = true;
    for (const cand of candidates) {
      if (seq !== loadSeq) { probingAudio = false; return; }
      state.isOffline = cand.offline;
      try {
        await playSrc(cand.src);
        played = true;
        break;
      } catch (err) { lastPlayErr = err; }
    }
    // ponytail: some Android WebViews refuse the file:// / localhost URL but can fetch+blob it.
    if (!played && localSrc) {
      try {
        const res = await fetch(localSrc);
        if (res.ok) {
          const raw = await res.blob();
          const ext = String(track.filename || track.title || "").toLowerCase().split(".").pop();
          const mime = raw.type || ({ mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", aac: "audio/aac", opus: "audio/ogg" }[ext] || "audio/mpeg");
          const blob = raw.type ? raw : new Blob([raw], { type: mime });
          const blobUrl = URL.createObjectURL(blob);
          if (seq !== loadSeq) { probingAudio = false; return; }
          await playSrc(blobUrl);
          played = true;
        }
      } catch (err) { lastPlayErr = err; }
    }
    // ponytail: native APK fallback - read via Filesystem plugin when WebView can't play local URI.
    if (!played && typeof resolveOfflineMediaBlobSrc === "function") {
      try {
        const blobSrc = await resolveOfflineMediaBlobSrc(track);
        if (blobSrc && seq === loadSeq) {
          state.isOffline = true;
          await playSrc(blobSrc);
          played = true;
        }
      } catch (err) { lastPlayErr = err; }
    }
    probingAudio = false;
    state.isPlaying = played;
    if (!played) {
      const hint = lastPlayErr?.name ? ` (${lastPlayErr.name})` : "";
      const file = track.filename || track.title || "";
      state.error = `Audio gagal diputar${hint}${file ? ` — ${file}` : ""}. Pastikan file ada di folder unduhan.`;
    }
    syncNativeNotification();
    notify();
  }

  function togglePlay() {
    const cur = getCurrentTrack();
    if (!cur) {
      refreshTracks();
      if (state.tracks.length) return playIndex(0);
      return;
    }
    if (!audio.src || loadedTrackKey !== getTrackKey(cur)) {
      return playIndex(state.currentIdx);
    }
    if (audio.paused) {
      // ponytail: retry through playIndex (local -> remote fallback) when the cached src is dead.
      audio.play().catch(() => playIndex(state.currentIdx));
    } else {
      audio.pause();
    }
  }

  function next() {
    refreshTracks();
    if (!state.tracks.length) return;
    if (state.shuffle && state.tracks.length > 1) {
      let r = state.currentIdx;
      while (r === state.currentIdx) r = Math.floor(Math.random() * state.tracks.length);
      return playIndex(r);
    }
    return playIndex(state.currentIdx + 1);
  }

  function prev() {
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    refreshTracks();
    if (!state.tracks.length) return;
    return playIndex(state.currentIdx - 1);
  }

  function reorderTrack(fromIdx, toIdx) {
    refreshTracks();
    const n = state.tracks.length;
    if (fromIdx < 0 || fromIdx >= n || toIdx < 0 || toIdx >= n || fromIdx === toIdx) return;
    const curKey = getTrackKey(getCurrentTrack());
    const [moved] = state.tracks.splice(fromIdx, 1);
    state.tracks.splice(toIdx, 0, moved);
    if (curKey) {
      const newIdx = state.tracks.findIndex((t) => getTrackKey(t) === curKey);
      if (newIdx >= 0) state.currentIdx = newIdx;
    }
    state.queueRev = (state.queueRev || 0) + 1;
    persistQueueOrder();
    notify();
  }

  function pause() {
    if (!audio.paused) {
      audio.pause();
    }
    state.isPlaying = false;
    syncNativeNotification();
    notify();
  }

  function stop() {
    audio.pause();
    audio.currentTime = 0;
    state.isPlaying = false;
    state.currentTime = 0;
    syncNativeNotification();
    notify();
  }

  function seekRatio(ratio) {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    audio.currentTime = Math.max(0, Math.min(1, ratio)) * audio.duration;
    state.currentTime = audio.currentTime;
    notify();
  }

  function cycleRepeat() {
    state.repeat = state.repeat === "all" ? "one" : state.repeat === "one" ? "off" : "all";
    notify();
  }

  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    notify();
  }

  audio.addEventListener("play", () => {
    state.isPlaying = true;
    syncNativeNotification();
    notify();
  });

  audio.addEventListener("pause", () => {
    state.isPlaying = false;
    syncNativeNotification();
    notify();
  });

  audio.addEventListener("timeupdate", () => {
    state.currentTime = audio.currentTime || 0;
    state.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    notify();
  });

  audio.addEventListener("loadedmetadata", () => {
    state.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    notify();
  });

  audio.addEventListener("ended", () => {
    if (state.repeat === "one") {
      audio.currentTime = 0;
      audio.play().catch(() => { });
      return;
    }
    if (state.repeat === "all" || state.currentIdx < state.tracks.length - 1) {
      next();
    } else {
      state.isPlaying = false;
      syncNativeNotification();
      notify();
    }
  });

  audio.addEventListener("error", () => {
    if (probingAudio) return;
    state.isPlaying = false;
    state.error = "Gagal memutar audio (cek koneksi atau file offline).";
    syncNativeNotification();
    notify();
  });

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => togglePlay());
      navigator.mediaSession.setActionHandler("pause", () => togglePlay());
      navigator.mediaSession.setActionHandler("previoustrack", () => prev());
      navigator.mediaSession.setActionHandler("nexttrack", () => next());
      navigator.mediaSession.setActionHandler("stop", () => stop());
    } catch { }
  }

  window.__bpMusicAction = (action) => {
    if (action === "toggle") togglePlay();
    else if (action === "next") next();
    else if (action === "prev") prev();
    else if (action === "stop") stop();
  };

  window.__bpMusicPermChanged = () => {
    notify();
  };

  function renderMusicTabHtml() {
    refreshTracks();
    const snap = getSnapshot();
    const apiBase = getApiBase();
    const cur = snap.track;
    const pct = snap.duration > 0 ? Math.min(100, (snap.currentTime / snap.duration) * 100) : 0;

    const en = isEn();
    const permBanner = !snap.hasBgPerm
      ? `
        <div class="bp-music-perm-card">
          <div class="bp-music-perm-text">
            <strong>${en ? "BACKGROUND &amp; NOTIFICATION PERMISSION" : "IZIN BACKGROUND &amp; NOTIFIKASI"}</strong>
            <p>${en ? "Enable notifications &amp; ignore battery optimization so music keeps playing in the background with Blackpage media controls." : "Aktifkan izin notifikasi &amp; abaikan optimasi baterai agar musik tetap jalan saat keluar aplikasi dengan banner kontrol Blackpage."}</p>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="musicAllowBgBtn">${en ? "ALLOW NOW" : "IZINKAN SEKARANG"}</button>
        </div>
      `
      : `
        <div class="bp-music-perm-ok">
          <span>${en ? "BACKGROUND PLAY &amp; NOTIFICATIONS ACTIVE" : "BACKGROUND PLAY &amp; NOTIFIKASI AKTIF"}</span>
          <span class="tag">${en ? "READY" : "SIAP"}</span>
        </div>
      `;

    const noteHtml = `
      <div class="bp-sticker-apology">
        <span class="bp-sticker-apology-badge">NOTE DEVELOPER</span>
        <p>Cari lagu favorit kamu, nanti akan muncul banyak pilihan</p>
      </div>
    `;

    const searchBarHtml = `
      <button type="button" class="bp-sp-cta-card" id="musicOpenSearchBtn">
        <div class="bp-sp-cta-left">
          <span class="bp-sp-cta-logo">${SPOTIFY_SVG}</span>
          <div class="bp-sp-cta-text">
            <strong>${en ? "FIND YOUR FAVORITE SONG" : "CARI LAGU FAVORITMU"}</strong>
            <span>${en ? "Search and download directly for offline playback!" : "Cari dan langsung unduh agar bisa diputar saat offline!"}</span>
          </div>
        </div>
        <span class="bp-sp-cta-icon">${SEARCH_SVG}</span>
      </button>
    `;

    if (!snap.tracks.length) {
      return `
        ${noteHtml}
        ${searchBarHtml}
        ${permBanner}
        <div class="alert alert-info">${en ? "No saved music/MP3 yet. Search a song above or download audio to play here." : "Belum ada musik/MP3 tersimpan. Cari lagu di atas atau download audio untuk diputar di sini."}</div>
      `;
    }

    const curThumb = cur ? getTrackCoverSrc(cur) : "";
    const curFallback = cur ? getTrackFallbackCover(cur) : "";
    const curTitle = cur?.title?.trim() || cur?.author?.trim() || "Blackpage Audio";
    const curArtist = cur?.author?.trim() || (snap.isOffline ? (en ? "Saved Offline" : "Tersimpan Offline") : "Blackpage Music");

    const isSavedOffline = snap.isOffline || Boolean(cur?.offlineSaved);

    const playerCard = cur
      ? `
        <div class="bp-spotify-hero ${snap.isPlaying ? "is-playing" : "is-paused"}">
          <div class="bp-spotify-top">
            <div class="bp-disc-stage">
              <div class="bp-spotify-art-wrap bp-disc ${snap.isPlaying ? "is-playing" : ""}">
                <img class="bp-spotify-art" src="${escapeHtml(curThumb)}" alt="Cover" data-music-cover-idx="${cur.galleryIdx}" onerror="this.onerror=null;this.src='${escapeHtml(curFallback)}';" />
                <span class="bp-disc-groove" aria-hidden="true"></span>
                <span class="bp-disc-spindle" aria-hidden="true"></span>
              </div>
            </div>
            <div class="bp-spotify-meta">
              <div class="bp-music-badges">
                <span class="tag ${isSavedOffline ? "is-offline-tag" : "is-online-tag"}">${isSavedOffline ? (en ? "OFFLINE READY" : "OFFLINE SIAP") : "ONLINE"}</span>
                <span class="tag bp-music-state-tag">${snap.isPlaying ? (en ? "PLAYING" : "MEMUTAR") : (en ? "PAUSED" : "JEDA")}</span>
              </div>
              <div class="bp-spotify-title-row">
                <strong class="bp-spotify-title">${escapeHtml(curTitle)}</strong>
                <button type="button" class="btn btn-sm bp-sp-rename-btn" id="musicRenameBtn" title="${en ? "Rename" : "Ganti Judul"}">✎</button>
              </div>
              <span class="bp-spotify-artist">${escapeHtml(curArtist)}</span>
            </div>
          </div>

          ${!isSavedOffline
        ? `<div class="bp-sp-offline-notice">
                <span>${en ? "Not downloaded yet. Download to listen offline without data." : "Lagu ini belum diunduh. Unduh agar bisa didengar offline tanpa kuota."}</span>
                <button type="button" class="btn btn-sm btn-success" id="musicDownloadOfflineBtn">${en ? "⬇ DOWNLOAD OFFLINE" : "⬇ UNDUH OFFLINE"}</button>
              </div>`
        : ""}

          ${snap.error ? `<div class="alert alert-error" style="margin-top:8px;">${escapeHtml(snap.error)}</div>` : ""}

          <div class="bp-music-seek-wrap">
            <div class="bp-music-seek-track">
              <input type="range" class="bp-music-seek" id="musicSeekInput" min="0" max="1000" value="${Math.round(pct * 10)}" aria-label="${en ? "Track position" : "Posisi lagu"}" />
            </div>
            <div class="bp-music-times">
              <span id="musicCurTime">${fmtTime(snap.currentTime)}</span>
              <span id="musicDurTime">${fmtTime(snap.duration)}</span>
            </div>
          </div>

          <div class="bp-spotify-controls">
            <button type="button" class="bp-sp-icon-btn ${snap.shuffle ? "is-on" : ""}" id="musicShuffleBtn" title="${en ? "Shuffle" : "Acak"}" aria-label="${en ? "Shuffle" : "Acak"}">⇄</button>
            <button type="button" class="bp-sp-icon-btn" id="musicPrevBtn" title="${en ? "Previous" : "Sebelumnya"}" aria-label="${en ? "Previous" : "Sebelumnya"}">${PREV_ICON_SVG}</button>
            <button type="button" class="bp-sp-play-btn" id="musicPlayBtn" aria-label="${snap.isPlaying ? (en ? "Pause" : "Jeda") : (en ? "Play" : "Putar")}">${snap.isPlaying ? PAUSE_ICON_SVG : PLAY_ICON_SVG}</button>
            <button type="button" class="bp-sp-icon-btn" id="musicNextBtn" title="${en ? "Next" : "Berikutnya"}" aria-label="${en ? "Next" : "Berikutnya"}">${NEXT_ICON_SVG}</button>
            <button type="button" class="bp-sp-icon-btn ${snap.repeat !== "off" ? "is-on" : ""}" id="musicRepeatBtn" title="${en ? "Repeat" : "Ulangi"}" aria-label="${en ? "Repeat" : "Ulangi"}">${snap.repeat === "one" ? "1↻" : "↻"}</button>
          </div>
        </div>
      `
      : `
        <div class="bp-music-hint">
          <span>${en ? "Tap a track below to play offline &amp; in the background." : "Ketuk lagu di bawah untuk memutar secara offline &amp; latar belakang."}</span>
        </div>
      `;

    const listHtml = snap.tracks
      .map((item, idx) => {
        const isCurrent = idx === snap.currentIdx;
        const fallbackUri = getTrackFallbackCover(item);
        const thumbSrc = getTrackCoverSrc(item);
        const coverHtml = `<span class="bp-sp-thumb-wrap gallery-thumb-wrap is-loading"><img class="gallery-thumb" data-thumb-idx="${item.galleryIdx}" src="${escapeHtml(thumbSrc)}" alt="Sampul" loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(fallbackUri)}';" /></span>`;
        const rowTitle = item.title?.trim() || item.author?.trim() || `Track ${idx + 1}`;
        const rowArtist = item.author?.trim() || "Audio";

        return `
          <div class="bp-sp-row ${isCurrent ? "is-active" : ""}" style="--i:${Math.min(idx, 12)}" data-queue-row="${idx}">
            <button type="button" class="bp-sp-row-main" data-open-gallery="${item.galleryIdx}" aria-label="${escapeHtml(rowTitle)}">
              <span class="bp-sp-num">${isCurrent && snap.isPlaying ? `<span class="bp-eq"><i></i><i></i><i></i></span>` : idx + 1}</span>
              ${coverHtml}
              <div class="bp-sp-row-body">
                <strong class="bp-sp-row-title">${escapeHtml(rowTitle)}</strong>
                <span class="bp-sp-row-artist">${escapeHtml(rowArtist)}</span>
              </div>
            </button>
            <button type="button" class="bp-sp-grip" data-queue-grip="${idx}" aria-label="${en ? "Drag to reorder" : "Seret untuk ubah antrean"}" title="${en ? "Drag to reorder" : "Seret untuk ubah antrean"}">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="3" r="1.5"/><circle cx="11" cy="3" r="1.5"/><circle cx="5" cy="8" r="1.5"/><circle cx="11" cy="8" r="1.5"/><circle cx="5" cy="13" r="1.5"/><circle cx="11" cy="13" r="1.5"/></svg>
            </button>
          </div>
        `;
      })
      .join("");

    const coverNoticeHtml = `<div class="bp-cover-notice" id="musicCoverNotice" hidden></div>`;
    return `
      ${noteHtml}
      ${coverNoticeHtml}
      ${searchBarHtml}
      ${permBanner}
      ${playerCard}
      <div class="bp-sp-queue-head">${en ? "TRACK QUEUE" : "ANTREAN LAGU"} (${snap.tracks.length})</div>
      <div class="bp-sp-queue">${listHtml}</div>
    `;
  }

  function openSpotifySearchModal() {
    if (document.querySelector("#bpSpotifyModal")) return;
    const en = isEn();
    const host = document.querySelector(".app-shell") || document.body;
    const el = document.createElement("div");
    el.id = "bpSpotifyModal";
    el.className = "bp-modal-backdrop";

    const popHtml = POPULAR_SONGS.map(
      (s) => `
        <button type="button" class="bp-sp-pop-chip" data-pop-q="${escapeHtml(`${s.title} ${s.artist}`)}">
          <strong>${escapeHtml(s.title)}</strong>
          <span>${escapeHtml(s.artist)}</span>
        </button>
      `
    ).join("");

    el.innerHTML = `
      <div class="bp-modal-card bp-sp-modal-card">
        <button type="button" class="btn btn-sm bp-sp-modal-close" id="spModalCloseBtn" aria-label="${en ? "Close" : "Tutup"}">✕</button>
        <div class="bp-sp-modal-body">
          <div class="bp-sp-modal-brand">
            ${SPOTIFY_SVG}
            <span>Spotify</span>
          </div>
          <form class="bp-sp-search-row" id="spModalForm">
            <input type="text" class="brutal-input" id="spModalInput" autocomplete="off" placeholder="${en ? "Type song title or artist..." : "Ketik judul lagu atau artis..."}" />
            <button type="submit" class="btn bp-sp-search-btn" id="spModalSubmitBtn" aria-label="${en ? "Search" : "Cari"}">${SEARCH_SVG}</button>
          </form>
          <div class="bp-sp-select-bar">
            <button type="button" class="btn btn-sm" id="spSelectToggle">${en ? "Select" : "Pilih"}</button>
            <span id="spSelectCount">${en ? "Select multiple songs" : "Pilih beberapa lagu"}</span>
          </div>
          <div id="spModalResult" style="margin-top:12px;"></div>
          <div class="bp-sp-pop-section">
            <div class="bp-sp-queue-head">${en ? "POPULAR TRACKS" : "LAGU POPULER"}</div>
            <div class="bp-sp-pop-grid">${popHtml}</div>
          </div>
        </div>
      </div>
    `;

    host.appendChild(el);
    const input = el.querySelector("#spModalInput");
    const resultEl = el.querySelector("#spModalResult");
    const submitBtn = el.querySelector("#spModalSubmitBtn");
    input?.focus();

    const SEARCH_CACHE_KEY = "bp_music_search_cache_v1";
    const readSearchCache = () => { try { return JSON.parse(localStorage.getItem(SEARCH_CACHE_KEY) || "{}"); } catch { return {}; } };
    const writeSearchCache = (q, results) => {
      try {
        const cache = readSearchCache();
        cache[q] = { at: Date.now(), results: results.slice(0, 10) };
        const keys = Object.keys(cache).sort((a, b) => (cache[b]?.at || 0) - (cache[a]?.at || 0)).slice(0, 20);
        const trimmed = {};
        keys.forEach((k) => { trimmed[k] = cache[k]; });
        localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(trimmed));
      } catch { }
    };

    let previewAudio = null;
    let previewKey = "";
    let searchTimer = null;
    let searchSeq = 0;
    let selectMode = false;
    const selectedKeys = new Set();

    const stopPreview = () => {
      try { previewAudio?.pause(); } catch { }
      previewAudio = null;
      previewKey = "";
      el.querySelectorAll("[data-sp-preview]").forEach((b) => { b.textContent = "▶"; b.classList.remove("is-on"); });
    };

    const close = () => { stopPreview(); clearTimeout(searchTimer); el.remove(); };
    el.querySelector("#spModalCloseBtn")?.addEventListener("click", close);
    el.addEventListener("click", (e) => { if (e.target === el) close(); });

    async function resolveFullMp3(item) {
      const q = `${item.title || ""} ${item.artist || ""}`.trim();
      try {
        const res = await fetch(`${getApiBase()}/api/spotify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q }),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.mp3Url) return json;
      } catch { }
      try { return await searchMusicDirectNative(q); } catch { return null; }
    }

    async function searchMusicDirectNative(q) {
      const capHttp = window.Capacitor?.Plugins?.CapacitorHttp;
      if (!capHttp?.post || !capHttp?.get) return null;

      let meta = null;
      try {
        const itRes = await capHttp.get({
          url: `https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: "song", limit: "1", country: "ID" }).toString()}`,
        });
        const itJson = typeof itRes?.data === "string" ? JSON.parse(itRes.data) : itRes?.data;
        meta = itJson?.results?.[0] || null;
      } catch { }

      const refinedQ = meta?.trackName && meta?.artistName ? `${meta.trackName} ${meta.artistName}` : q;
      const ytSearchRes = await capHttp.post({
        url: "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
        headers: { "Content-Type": "application/json" },
        data: {
          context: { client: { clientName: "WEB", clientVersion: "2.20241126.01.00", hl: "id", gl: "ID" } },
          query: `${refinedQ} audio`,
        },
      });
      const ytText = typeof ytSearchRes?.data === "string" ? ytSearchRes.data : JSON.stringify(ytSearchRes?.data || "");
      const idMatch = ytText.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
      if (!idMatch?.[1]) return null;

      const convHeaders = {
        Origin: "https://media.ytmp3.gg",
        Referer: "https://media.ytmp3.gg/",
        "Content-Type": "application/json",
      };
      const initRes = await capHttp.post({
        url: "https://hub.convert1s.com/api/download",
        headers: convHeaders,
        data: {
          url: `https://www.youtube.com/watch?v=${idMatch[1]}`,
          os: "macos",
          output: { type: "audio", format: "mp3", quality: "" },
          audio: { bitrate: "128k" },
        },
      });
      const conv = typeof initRes?.data === "string" ? JSON.parse(initRes.data) : initRes?.data;
      if (!conv?.statusUrl) return null;

      let downloadUrl = null;
      let duration = null;
      if (conv.duration) {
        duration = `${String(Math.floor(conv.duration / 60)).padStart(2, "0")}:${String(conv.duration % 60).padStart(2, "0")}`;
      }
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 1400));
        try {
          const pollRes = await capHttp.get({ url: conv.statusUrl, headers: convHeaders });
          const poll = typeof pollRes?.data === "string" ? JSON.parse(pollRes.data) : pollRes?.data;
          if (poll?.status === "completed" && poll?.downloadUrl) { downloadUrl = poll.downloadUrl; break; }
          if (poll?.status === "error" || poll?.status === "failed") break;
        } catch { }
      }
      if (!downloadUrl) return null;

      return {
        status: "success",
        title: meta?.trackName || conv.title || q,
        artist: meta?.artistName || "Music",
        album: meta?.collectionName || null,
        duration,
        cover: meta?.artworkUrl100 ? String(meta.artworkUrl100).replace("100x100", "600x600") : `https://i.ytimg.com/vi/${idMatch[1]}/hqdefault.jpg`,
        mp3Url: downloadUrl,
      };
    }

    let currentItems = [];
    let currentQuery = "";

    function makeTrackEntry(data, item, q) {
      return {
        url: data.spotifyUrl || data.mp3Url,
        author: data.artist || item.artist || "Music",
        title: data.title || item.title || q,
        thumbnail: data.cover || item.cover || null,
        mediaUrl: data.mp3Url,
        filename: `${(data.title || item.title || q).replace(/[^a-z0-9_-]+/gi, "_").slice(0, 40)}.mp3`,
      };
    }

    function updateBulkBar() {
      const countEl = el.querySelector("#spSelectCount");
      const toggle = el.querySelector("#spSelectToggle");
      if (toggle) toggle.classList.toggle("is-on", selectMode);
      if (toggle) toggle.textContent = selectMode ? (en ? "Cancel" : "Batal") : (en ? "Select" : "Pilih");
      if (countEl) countEl.textContent = selectMode ? (selectedKeys.size ? `${selectedKeys.size} ${en ? "selected" : "dipilih"}` : (en ? "Tap songs to select" : "Tap lagu untuk memilih")) : (en ? "Select multiple songs" : "Pilih beberapa lagu");
      let bar = el.querySelector("#spBulkBar");
      if (selectedKeys.size < 2) { bar?.remove(); return; }
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "spBulkBar";
        bar.className = "bp-sp-bulk-bar";
        el.querySelector(".bp-sp-modal-card")?.appendChild(bar);
      }
      bar.innerHTML = `
        <strong>${selectedKeys.size} ${en ? "songs selected" : "lagu dipilih"}</strong>
        <div class="bp-sp-bulk-actions">
          <button type="button" class="btn btn-sm" data-sp-bulk="queue">${en ? "Add to queue" : "+ Antrean"}</button>
          <button type="button" class="btn btn-sm btn-success" data-sp-bulk="download">${en ? "Download all" : "Unduh Semua"}</button>
        </div>
      `;
      bar.querySelectorAll("[data-sp-bulk]").forEach((btn) => btn.addEventListener("click", () => processBulk(btn.dataset.spBulk === "download")));
    }

    async function processBulk(shouldDownload) {
      const chosen = currentItems.filter((item, i) => selectedKeys.has(String(item.id || i)));
      const bar = el.querySelector("#spBulkBar");
      if (chosen.length < 2 || !bar) return;
      stopPreview();
      const renderProgress = (index, percent, label, failed = 0) => {
        const total = Math.round(((index + percent / 100) / chosen.length) * 100);
        bar.innerHTML = `
          <strong>${shouldDownload ? (en ? "Downloading" : "Mengunduh") : (en ? "Adding songs" : "Menambah lagu")} ${Math.min(index + 1, chosen.length)}/${chosen.length}</strong>
          <span>${escapeHtml(label || "")}${failed ? ` · ${failed} ${en ? "failed" : "gagal"}` : ""}</span>
          <div class="bp-sp-progress"><i style="width:${Math.min(100, total)}%"></i></div>
          <small>${total}%</small>
        `;
      };
      let failed = 0;
      for (let i = 0; i < chosen.length; i++) {
        const item = chosen[i];
        renderProgress(i, 0, `${en ? "Preparing" : "Menyiapkan"}: ${item.title}`, failed);
        try {
          const data = await resolveFullMp3(item);
          if (!data?.mp3Url) throw new Error("MP3 tidak ditemukan");
          const trackEntry = makeTrackEntry(data, item, currentQuery);
          if (typeof saveTrack === "function") saveTrack(trackEntry);
          refreshTracks();
          if (shouldDownload && typeof downloadTrack === "function") {
            const idx = state.tracks.findIndex((t) => t.mediaUrl === trackEntry.mediaUrl);
            await downloadTrack(state.tracks[idx >= 0 ? idx : 0], (p) => renderProgress(i, Number(p?.percent) || 0, item.title, failed));
          }
          renderProgress(i + 1, 0, item.title, failed);
        } catch { failed++; renderProgress(i + 1, 0, item.title, failed); }
      }
      notify();
      selectedKeys.clear();
      selectMode = false;
      bar.innerHTML = `<strong>${en ? "Finished" : "Selesai"}</strong><span>${chosen.length - failed}/${chosen.length} ${en ? "songs completed" : "lagu selesai"}</span><div class="bp-sp-progress"><i style="width:100%"></i></div><small>100%</small>`;
      setTimeout(() => updateBulkBar(), 2200);
    }

    function renderResults(items, q) {
      currentItems = items;
      currentQuery = q;
      if (!items.length) {
        resultEl.innerHTML = `<div class="alert alert-error">${en ? "No songs found." : "Lagu tidak ditemukan."}</div>`;
        return;
      }
      resultEl.innerHTML = `
        <div class="bp-sp-list">
          ${items.map((item, i) => {
            const cover = item.cover ? `${getApiBase()}/api/media?${new URLSearchParams({ url: item.cover }).toString()}` : "";
            const dur = item.duration ? fmtTime(item.duration) : "";
            const key = String(item.id || i);
            const selected = selectedKeys.has(key);
            return `
              <div class="bp-sp-item ${selected ? "is-selected" : ""}" data-sp-idx="${i}" data-sp-key="${escapeHtml(key)}">
                ${selectMode ? `<input class="bp-sp-item-check" type="checkbox" ${selected ? "checked" : ""} aria-label="Select ${escapeHtml(item.title || "song")}" />` : ""}
                <img class="bp-sp-item-art" src="${escapeHtml(cover)}" alt="" loading="lazy" />
                <div class="bp-sp-item-meta">
                  <strong>${escapeHtml(item.title || "Untitled")}</strong>
                  <span>${escapeHtml(item.artist || "")}${dur ? ` • ${escapeHtml(dur)}` : ""}</span>
                </div>
                <div class="bp-sp-item-acts">
                  ${item.preview ? `<button type="button" class="btn btn-sm bp-sp-item-btn ${previewKey === key && previewAudio ? "is-on" : ""}" data-sp-preview="${escapeHtml(key)}" aria-label="Preview">${previewKey === key && previewAudio ? "■" : "▶"}</button>` : ""}
                  <button type="button" class="btn btn-sm btn-primary bp-sp-item-btn" data-sp-mp3="${i}">${en ? "MP3" : "MP3"}</button>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      `;

      resultEl.querySelectorAll(".bp-sp-item").forEach((row) => {
        row.addEventListener("click", (e) => {
          if (!selectMode || e.target.closest("button")) return;
          const key = row.dataset.spKey;
          if (!key) return;
          if (selectedKeys.has(key)) selectedKeys.delete(key);
          else selectedKeys.add(key);
          renderResults(currentItems, currentQuery);
          updateBulkBar();
        });
      });

      resultEl.querySelectorAll("[data-sp-preview]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.closest("[data-sp-idx]")?.dataset.spIdx);
          const item = items[idx];
          if (!item?.preview) return;
          const key = String(item.id || idx);
          if (previewKey === key && previewAudio) { stopPreview(); return; }
          stopPreview();
          try { audio.pause(); } catch { }
          previewAudio = new Audio(item.preview);
          previewKey = key;
          btn.textContent = "■";
          btn.classList.add("is-on");
          previewAudio.addEventListener("ended", stopPreview, { once: true });
          previewAudio.play().catch(() => stopPreview());
        });
      });

      resultEl.querySelectorAll("[data-sp-mp3]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const idx = Number(btn.dataset.spMp3);
          const item = items[idx];
          if (!item || btn.disabled) return;
          stopPreview();
          const orig = btn.textContent;
          btn.disabled = true;
          btn.textContent = "...";
          try {
            const data = await resolveFullMp3(item);
            if (!data?.mp3Url) throw new Error(en ? "MP3 not found" : "MP3 tidak ditemukan");
            const trackEntry = makeTrackEntry(data, item, q);
            if (typeof saveTrack === "function") saveTrack(trackEntry);
            refreshTracks();
            const playIdx = state.tracks.findIndex((t) => t.mediaUrl === trackEntry.mediaUrl);
            btn.textContent = "✓";
            close();
            await playIndex(playIdx >= 0 ? playIdx : 0);
          } catch (err) {
            btn.disabled = false;
            btn.textContent = orig;
            const row = btn.closest(".bp-sp-item");
            let errEl = row?.querySelector(".bp-sp-item-err");
            if (!errEl && row) { errEl = document.createElement("div"); errEl.className = "bp-sp-item-err"; row.appendChild(errEl); }
            if (errEl) errEl.textContent = err?.message || "Gagal";
          }
        });
      });
    }

    async function runSearch(query) {
      const q = String(query || "").trim().toLowerCase();
      if (!q) return;
      selectedKeys.clear();
      selectMode = false;
      if (currentItems.length) updateBulkBar();
      const seq = ++searchSeq;
      resultEl.innerHTML = `
        <div class="bp-sp-skeleton">
          <div class="bp-skel-box bp-skel-art"></div>
          <div class="bp-skel-lines">
            <div class="bp-skel-box bp-skel-line"></div>
            <div class="bp-skel-box bp-skel-line short"></div>
          </div>
        </div>
      `;
      const cache = readSearchCache();
      const cached = cache[q];
      if (cached?.results?.length && Date.now() - (cached.at || 0) < 30 * 60 * 1000) {
        if (seq !== searchSeq) return;
        renderResults(cached.results, q);
        return;
      }
      try {
        const res = await fetch(`${getApiBase()}/api/music/search?${new URLSearchParams({ q }).toString()}`);
        const json = await res.json().catch(() => null);
        if (seq !== searchSeq) return;
        const items = Array.isArray(json?.results) ? json.results.slice(0, 10) : [];
        if (items.length) writeSearchCache(q, items);
        renderResults(items, q);
      } catch {
        if (seq !== searchSeq) return;
        if (cached?.results?.length) { renderResults(cached.results, q); return; }
        resultEl.innerHTML = `<div class="alert alert-error">${en ? "Search failed. Check connection." : "Pencarian gagal. Cek koneksi."}</div>`;
      }
    }

    el.querySelector("#spSelectToggle")?.addEventListener("click", () => {
      selectMode = !selectMode;
      if (!selectMode) selectedKeys.clear();
      if (currentItems.length) renderResults(currentItems, currentQuery);
      updateBulkBar();
    });

    input?.addEventListener("input", () => {
      clearTimeout(searchTimer);
      const q = String(input.value || "").trim();
      if (q.length < 2) { searchSeq++; resultEl.innerHTML = ""; return; }
      searchTimer = setTimeout(() => runSearch(q), 250);
    });

    el.querySelector("#spModalForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      clearTimeout(searchTimer);
      runSearch(input?.value);
    });
    el.querySelectorAll("[data-pop-q]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const q = chip.dataset.popQ || "";
        if (input) input.value = q;
        clearTimeout(searchTimer);
        runSearch(q);
      });
    });
  }

  const thumbRecacheDone = new Set();

  async function applyLocalCover(track, img) {
    if (!track || !img || !img.isConnected) return;
    const apiBase = getApiBase();
    let src = "";
    try { src = await resolveOfflineThumbSrc(apiBase, track); } catch { }
    if (src) {
      if (img.isConnected) img.src = src;
      return;
    }
    // ponytail: re-cache once from remote so covers survive the next uninstall; skip when offline.
    const key = getTrackKey(track);
    if (!track.thumbnail || thumbRecacheDone.has(key)) return;
    thumbRecacheDone.add(key);
    const name = track.thumbFilename || (track.filename ? `thumb_${String(track.filename).replace(/\.[^.]+$/, "")}.jpg` : "");
    if (!name) return;
    try {
      await cacheOfflineThumb(apiBase, track.thumbnail, name);
      const local = await resolveOfflineThumbSrc(apiBase, track);
      if (local && img.isConnected) img.src = local;
    } catch { }
  }

  async function findMissingCovers() {
    const apiBase = getApiBase();
    const missing = [];
    for (const track of state.tracks) {
      let src = "";
      try { src = await resolveOfflineThumbSrc(apiBase, track); } catch { }
      if (!src) missing.push(track);
    }
    return missing;
  }

  async function coverForTitle(track) {
    const title = cleanSongTitle(track.title);
    const authorRaw = String(track.author || "").trim();
    const author = PLACEHOLDER_ARTIST.test(authorRaw) ? "" : authorRaw;
    const q = [title, author].filter(Boolean).join(" ").trim();
    if (!q) return "";
    try {
      const res = await fetch(`${getApiBase()}/api/spotify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.cover && titleMatchScore(title, json.title) >= 0.5) return json.cover;
    } catch { }
    const itunesUrl = `https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: "song", media: "music", limit: "5", country: "ID" }).toString()}`;
    try {
      const capHttp = window.Capacitor?.Plugins?.CapacitorHttp;
      let itJson = null;
      if (capHttp?.get) {
        const itRes = await capHttp.get({ url: itunesUrl });
        itJson = typeof itRes?.data === "string" ? JSON.parse(itRes.data) : itRes?.data;
      } else {
        const itRes = await fetch(itunesUrl);
        itJson = await itRes.json().catch(() => null);
      }
      const cover = pickBestCover(itJson?.results, title, author);
      if (cover) return cover;
    } catch { }
    return "";
  }

  async function fixMissingCovers(list, noticeEl) {
    if (!list?.length) return;
    const apiBase = getApiBase();
    const en = isEn();
    let ok = 0;
    let fail = 0;
    for (let i = 0; i < list.length; i++) {
      const track = list[i];
      if (noticeEl?.isConnected) {
        noticeEl.innerHTML = `<span>${en ? "Downloading covers" : "Mengunduh cover"} ${i + 1}/${list.length}...</span><div class="bp-sp-progress"><i style="width:${Math.round(((i + 1) / list.length) * 100)}%"></i></div>`;
      }
      try {
        const cover = await coverForTitle(track);
        if (!cover) { fail++; continue; }
        const stem = track.filename ? String(track.filename).replace(/\.[^.]+$/, "") : `cover_${i}`;
        const thumbName = `thumb_${stem}.jpg`;
        await cacheOfflineThumb(apiBase, cover, thumbName);
        if (typeof updateTrackThumb === "function") updateTrackThumb(track.galleryIdx, cover, thumbName);
        ok++;
      } catch { fail++; }
    }
    if (noticeEl?.isConnected) {
      noticeEl.innerHTML = `<span>${en ? "Done." : "Selesai."} ${ok} ${en ? "cover(s) saved" : "cover tersimpan"}${fail ? `, ${fail} ${en ? "failed" : "gagal"}` : ""}.</span>`;
    }
    refreshTracks();
    state.queueRev = (state.queueRev || 0) + 1;
    notify();
  }

  function bindMusicTabEvents(container) {
    if (!container) return;
    const allowBtn = container.querySelector("#musicAllowBgBtn");
    if (allowBtn) allowBtn.addEventListener("click", () => requestBackgroundPermission());

    const openSearchBtn = container.querySelector("#musicOpenSearchBtn");
    if (openSearchBtn) openSearchBtn.addEventListener("click", () => openSpotifySearchModal());

    const dlOfflineBtn = container.querySelector("#musicDownloadOfflineBtn");
    if (dlOfflineBtn && typeof downloadTrack === "function") {
      dlOfflineBtn.addEventListener("click", async () => {
        const cur = getCurrentTrack();
        if (!cur) return;
        const orig = dlOfflineBtn.textContent;
        dlOfflineBtn.disabled = true;
        dlOfflineBtn.textContent = "MENGUNDUH...";
        try {
          await downloadTrack(cur, (p) => {
            if (typeof p?.percent === "number") {
              dlOfflineBtn.textContent = `${p.percent}%`;
            }
          });
          dlOfflineBtn.textContent = "100% ✓";
          const noticeEl = dlOfflineBtn.closest(".bp-sp-offline-notice");
          setTimeout(() => {
            if (noticeEl) noticeEl.classList.add("is-exit");
            setTimeout(() => {
              refreshTracks();
              notify();
            }, 320);
          }, 220);
        } catch (err) {
          dlOfflineBtn.disabled = false;
          dlOfflineBtn.textContent = orig;
          state.error = err?.message || "Gagal mengunduh lagu offline.";
          notify();
        }
      });
    }

    const renameBtn = container.querySelector("#musicRenameBtn");
    if (renameBtn) {
      renameBtn.addEventListener("click", () => {
        const cur = getCurrentTrack();
        if (cur) showRenameModal(cur);
      });
    }

    const playBtn = container.querySelector("#musicPlayBtn");
    const prevBtn = container.querySelector("#musicPrevBtn");
    const nextBtn = container.querySelector("#musicNextBtn");
    const shuffleBtn = container.querySelector("#musicShuffleBtn");
    const repeatBtn = container.querySelector("#musicRepeatBtn");
    const seekInput = container.querySelector("#musicSeekInput");

    if (playBtn) playBtn.addEventListener("click", () => togglePlay());
    if (prevBtn) prevBtn.addEventListener("click", () => prev());
    if (nextBtn) nextBtn.addEventListener("click", () => next());
    if (shuffleBtn) shuffleBtn.addEventListener("click", () => toggleShuffle());
    if (repeatBtn) repeatBtn.addEventListener("click", () => cycleRepeat());
    if (seekInput) {
      seekInput.addEventListener("input", () => {
        seekRatio(Number(seekInput.value) / 1000);
      });
    }

    container.querySelectorAll("[data-queue-grip]").forEach((grip) => {
      grip.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.preventDefault();
        e.stopPropagation();
        const row = grip.closest(".bp-sp-row");
        const rows = [...container.querySelectorAll(".bp-sp-row")];
        if (!row || rows.length < 2) return;
        const fromIdx = Number(grip.dataset.queueGrip);
        const drag = { fromIdx, startY: e.clientY, row, target: fromIdx, pointerId: e.pointerId };
        grip.dataset.drag = "1";
        row.classList.add("is-dragging");
        try { grip.setPointerCapture(e.pointerId); } catch { }

        const rowH = () => row.offsetHeight + 6;
        const onMove = (ev) => {
          if (ev.pointerId !== drag.pointerId) return;
          const shift = Math.round((ev.clientY - drag.startY) / Math.max(24, rowH()));
          const next = Math.max(0, Math.min(rows.length - 1, drag.fromIdx + shift));
          if (next === drag.target) return;
          rows.forEach((r, i) => r.classList.toggle("is-drop-target", i === next && i !== drag.fromIdx));
          drag.target = next;
        };
        const finish = (ev) => {
          if (ev && ev.pointerId !== drag.pointerId) return;
          grip.removeEventListener("pointermove", onMove);
          grip.removeEventListener("pointerup", finish);
          grip.removeEventListener("pointercancel", finish);
          delete grip.dataset.drag;
          row.classList.remove("is-dragging");
          rows.forEach((r) => r.classList.remove("is-drop-target"));
          try { grip.releasePointerCapture(drag.pointerId); } catch { }
          if (drag.target !== drag.fromIdx) reorderTrack(drag.fromIdx, drag.target);
        };
        grip.addEventListener("pointermove", onMove);
        grip.addEventListener("pointerup", finish);
        grip.addEventListener("pointercancel", finish);
      });
    });

    const cur = getCurrentTrack();
    const coverImg = container.querySelector("[data-music-cover-idx]");
    applyLocalCover(cur, coverImg);

    container.querySelectorAll("img.gallery-thumb[data-thumb-idx]").forEach((img) => {
      const gIdx = Number(img.dataset.thumbIdx);
      const track = state.tracks.find((t) => t.galleryIdx === gIdx);
      applyLocalCover(track, img);
    });

    const noticeEl = container.querySelector("#musicCoverNotice");
    if (noticeEl) {
      findMissingCovers().then((missing) => {
        if (!noticeEl.isConnected || !missing.length) return;
        const online = typeof navigator === "undefined" || navigator.onLine !== false;
        noticeEl.hidden = false;
        noticeEl.innerHTML = `
          <span>${missing.length} ${isEn() ? "song(s) have no cover." : "lagu belum punya cover."} ${online ? (isEn() ? "Download now?" : "Unduh sekarang?") : (isEn() ? "Needs internet." : "Butuh internet.")}</span>
          <span class="bp-cover-notice-actions">
            <button type="button" class="btn btn-sm btn-primary" id="musicDownloadCoverBtn">${isEn() ? "DOWNLOAD COVERS" : "UNDUH COVER"}</button>
            <button type="button" class="btn btn-sm" id="musicCoverSkipBtn">${isEn() ? "Later" : "Nanti"}</button>
          </span>`;
        noticeEl.querySelector("#musicCoverSkipBtn")?.addEventListener("click", () => { noticeEl.hidden = true; });
        noticeEl.querySelector("#musicDownloadCoverBtn")?.addEventListener("click", (ev) => {
          const btn = ev.currentTarget;
          if (btn.disabled) return;
          btn.disabled = true;
          fixMissingCovers(missing, noticeEl);
        });
      });
    }
  }

  function renderMiniPlayer(miniEl) {
    if (!miniEl) return;
    const snap = getSnapshot();
    const cur = snap.track;
    if (!cur) {
      miniEl.hidden = true;
      miniEl.innerHTML = "";
      miniEl.dataset.trackKey = "";
      return;
    }
    miniEl.hidden = false;
    const pct = snap.duration > 0 ? Math.min(100, (snap.currentTime / snap.duration) * 100) : 0;
    const apiBase = getApiBase();
    const thumb = getTrackCoverSrc(cur);
    const fallbackUri = getTrackFallbackCover(cur);
    const titleText = cur.title?.trim() || cur.author?.trim() || "Blackpage Music";
    const artistText = cur.author?.trim() || "Audio";
    const trackKey = getTrackKey(cur);
    const ringC = 119.38;
    const ringOffset = (ringC * (1 - pct / 100)).toFixed(2);

    const build = () => {
      miniEl.innerHTML = `
        <div class="bp-mini-banner-view">
          <div class="bp-mini-progress" style="transform:scaleX(${(pct / 100).toFixed(3)})"></div>
          <button type="button" class="bp-mini-info" id="miniOpenMusicBtn">
            <img class="bp-mini-thumb" src="${escapeHtml(thumb)}" alt="" onerror="this.onerror=null;this.src='${escapeHtml(fallbackUri)}';" />
            <div class="bp-mini-meta">
              <strong>${escapeHtml(titleText)}</strong>
              <span>${escapeHtml(artistText)} • ${snap.isOffline ? "OFFLINE" : "STREAM"}</span>
            </div>
          </button>
          <div class="bp-mini-actions">
            <button type="button" class="btn btn-sm btn-primary bp-mini-svg-btn" id="miniPlayBtn" aria-label="Play/Pause">${snap.isPlaying ? PAUSE_ICON_SVG : PLAY_ICON_SVG}</button>
            <button type="button" class="btn btn-sm bp-mini-svg-btn" id="miniNextBtn" aria-label="Next">${NEXT_ICON_SVG}</button>
            <button type="button" class="btn btn-sm bp-mini-svg-btn" id="miniCloseBtn" title="Tutup" aria-label="Close">${CLOSE_ICON_SVG}</button>
          </div>
        </div>
        <div class="bp-mini-circle-view" aria-label="Musik sedang diputar">
          <svg class="bp-mini-ring" viewBox="0 0 44 44" aria-hidden="true">
            <circle class="bp-mini-ring-track" cx="22" cy="22" r="19"></circle>
            <circle class="bp-mini-ring-fill" cx="22" cy="22" r="19" style="stroke-dasharray:${ringC};stroke-dashoffset:${ringOffset}"></circle>
          </svg>
          <span class="bp-mini-disc">
            <img class="bp-mini-circle-img ${snap.isPlaying ? "is-spinning" : ""}" src="${escapeHtml(thumb)}" alt="" onerror="this.onerror=null;this.src='${escapeHtml(fallbackUri)}';" />
            <span class="bp-mini-spindle" aria-hidden="true"></span>
          </span>
          <span class="bp-mini-circle-dot">${snap.isPlaying ? CIRCLE_EQ_SVG : CIRCLE_PAUSE_SVG}</span>
        </div>
      `;
      miniEl.dataset.trackKey = trackKey;
      miniEl.dataset.playing = snap.isPlaying ? "1" : "0";
    };

    if (!miniEl.querySelector(".bp-mini-banner-view") || miniEl.dataset.trackKey !== trackKey) {
      build();
    } else {
      const prog = miniEl.querySelector(".bp-mini-progress");
      if (prog) prog.style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
      const title = miniEl.querySelector(".bp-mini-meta strong");
      const sub = miniEl.querySelector(".bp-mini-meta span");
      if (title) title.textContent = titleText;
      if (sub) sub.textContent = `${artistText} • ${snap.isOffline ? "OFFLINE" : "STREAM"}`;
      const playBtn = miniEl.querySelector("#miniPlayBtn");
      if (playBtn) playBtn.innerHTML = snap.isPlaying ? PAUSE_ICON_SVG : PLAY_ICON_SVG;
      const cImg = miniEl.querySelector(".bp-mini-circle-img");
      if (cImg) cImg.classList.toggle("is-spinning", snap.isPlaying);
      const dot = miniEl.querySelector(".bp-mini-circle-dot");
      if (dot) dot.innerHTML = snap.isPlaying ? CIRCLE_EQ_SVG : CIRCLE_PAUSE_SVG;
      const ring = miniEl.querySelector(".bp-mini-ring-fill");
      if (ring) ring.style.strokeDashoffset = ringOffset;
      miniEl.dataset.playing = snap.isPlaying ? "1" : "0";
    }

    resolveOfflineThumbSrc(apiBase, cur).then((localThumb) => {
      if (!localThumb || !miniEl.isConnected) return;
      const latest = getCurrentTrack();
      if (!latest || getTrackKey(latest) !== trackKey) return;
      const miniThumb = miniEl.querySelector(".bp-mini-thumb");
      const circleImg = miniEl.querySelector(".bp-mini-circle-img");
      if (miniThumb && miniThumb.getAttribute("src") !== localThumb) miniThumb.src = localThumb;
      if (circleImg && circleImg.getAttribute("src") !== localThumb) circleImg.src = localThumb;
    });
  }

  function resetLoadedTrack() {
    loadedTrackKey = "";
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    state.isPlaying = false;
    state.error = "";
    notify();
  }

  return {
    refreshTracks,
    resetLoadedTrack,
    getSnapshot,
    playIndex,
    togglePlay,
    next,
    prev,
    pause,
    stop,
    seekRatio,
    subscribe,
    hasBackgroundPermission,
    requestBackgroundPermission,
    renderMusicTabHtml,
    bindMusicTabEvents,
    renderMiniPlayer,
    fmtTime,
  };
}
