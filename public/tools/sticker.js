import { downloadMediaFile } from "./download.js";

const STICKER_DOWNLOADS_KEY = "tools_op_sticker_downloads_v1";

function loadStickerDownloads() {
  try {
    const raw = localStorage.getItem(STICKER_DOWNLOADS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveStickerDownload(entry) {
  const list = loadStickerDownloads().filter((x) => x.url !== entry.url);
  list.unshift({ ...entry, savedAt: Date.now() });
  try {
    localStorage.setItem(STICKER_DOWNLOADS_KEY, JSON.stringify(list.slice(0, 80)));
  } catch {}
}

function removeStickerDownload(url) {
  const list = loadStickerDownloads().filter((x) => x.url !== url);
  try {
    localStorage.setItem(STICKER_DOWNLOADS_KEY, JSON.stringify(list));
  } catch {}
}

export function mountStickerApp(stageEl, { API_BASE, escapeHtml, onRouteChange, onExit }) {
  let view = "sticker"; // "sticker" | "download"
  let homePacks = [];
  let homePage = 1;
  let packPage = 1;
  let searchQuery = "";
  let currentPack = null;
  const PER_PAGE = 10;

  const setView = (next) => {
    view = next;
    onRouteChange?.(view);
  };

  async function fetchStickerHome() {
    const res = await fetch(`${API_BASE}/api/sticker/home`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data?.packs)) {
      throw new Error(data?.message || "Gagal memuat katalog SigStick.");
    }
    return data.packs;
  }

  async function fetchStickerPack(rawUrl) {
    const targetUrl = String(rawUrl || "").trim();
    const res = await fetch(`${API_BASE}/api/sticker/get`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: targetUrl }),
    });
    const data = await res.json();
    if (!res.ok || !data?.result) {
      throw new Error(data?.message || "Gagal memuat pack sticker.");
    }
    return data.result;
  }

  async function shareStickerToWa(stickerUrl, title = "Blackpage Sticker") {
    const proxyUrl = `${API_BASE}/api/media?${new URLSearchParams({ url: stickerUrl }).toString()}`;
    const res = await fetch(proxyUrl);
    if (!res.ok) throw new Error("Gagal mengambil file sticker.");
    const blob = await res.blob();
    const ext = /\.webp(?:\?|$)/i.test(stickerUrl) ? "webp" : "png";
    const mime = ext === "webp" ? "image/webp" : "image/png";
    const file = new File([blob], `blackpage_sticker.${ext}`, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return "shared";
    }
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = `blackpage_sticker.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    return "downloaded";
  }

  async function saveSticker(sticker, packTitle = "Sticker") {
    const ext = sticker.format === "webp" || /\.webp(?:\?|$)/i.test(sticker.url) ? "webp" : "png";
    const filename = `sticker_${sticker.id || Date.now()}.${ext}`;
    await downloadMediaFile({
      API_BASE,
      remoteUrl: sticker.url,
      mediaType: "image",
      filename,
    });
    saveStickerDownload({
      id: sticker.id || filename,
      url: sticker.url,
      packTitle,
      filename,
      format: ext,
    });
  }

  function renderHomePacks(host) {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? homePacks.filter((p) => `${p.title} ${p.author}`.toLowerCase().includes(q))
      : homePacks;

    if (!filtered.length) {
      host.innerHTML = `<div class="alert alert-info">Tidak ada pack yang cocok dengan "${escapeHtml(searchQuery)}". Kamu juga bisa tempel link <code>sigstick.com/pack/...</code> langsung di atas.</div>`;
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
    if (homePage > totalPages) homePage = totalPages;
    if (homePage < 1) homePage = 1;
    const slice = filtered.slice((homePage - 1) * PER_PAGE, homePage * PER_PAGE);

    host.innerHTML = `
      <div class="bp-sp-queue-head" style="margin-bottom:8px;">KATALOG SIGSTICK (${filtered.length} PACK)</div>
      <div class="bp-anime-grid">
        ${slice.map((p, idx) => `
          <button type="button" class="bp-anime-card" style="--i:${Math.min(idx, 10)}" data-open-sigpack="${escapeHtml(p.id)}">
            <div class="bp-anime-poster-wrap">
              ${p.coverUrl
                ? `<img class="bp-anime-poster is-loaded" src="${escapeHtml(p.coverUrl)}" alt="${escapeHtml(p.title)}" loading="lazy" referrerpolicy="no-referrer" />`
                : `<span class="bp-anime-poster-fallback">STK</span>`}
              <span class="bp-anime-ep-badge">${p.total} Stk</span>
            </div>
            <div class="bp-anime-card-body">
              <strong class="bp-anime-title">${escapeHtml(p.title)}</strong>
              <span class="bp-anime-sub">${escapeHtml(p.author)}</span>
            </div>
          </button>
        `).join("")}
      </div>
      ${totalPages > 1
        ? `<div class="bp-quran-pager">
            <button type="button" class="btn btn-sm bp-quran-page-btn" id="stickerHomePrevBtn" ${homePage <= 1 ? "disabled" : ""}>&lt;</button>
            <span class="tag">${homePage} / ${totalPages}</span>
            <button type="button" class="btn btn-sm bp-quran-page-btn" id="stickerHomeNextBtn" ${homePage >= totalPages ? "disabled" : ""}>&gt;</button>
          </div>`
        : ""}
    `;

    host.querySelector("#stickerHomePrevBtn")?.addEventListener("click", () => {
      if (homePage > 1) {
        homePage -= 1;
        renderHomePacks(host);
      }
    });
    host.querySelector("#stickerHomeNextBtn")?.addEventListener("click", () => {
      if (homePage < totalPages) {
        homePage += 1;
        renderHomePacks(host);
      }
    });

    host.querySelectorAll("[data-open-sigpack]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pack = homePacks.find((p) => p.id === btn.dataset.openSigpack);
        if (!pack) return;
        packPage = 1;
        currentPack = {
          pack: {
            id: pack.id,
            title: pack.title,
            creator: pack.author,
            cover_url: pack.coverUrl,
            share_url: pack.packUrl,
          },
          stats: { total_stickers: pack.stickers.length },
          stickers: pack.stickers,
        };
        renderPackResult(host);
      });
    });
  }

  function renderPackResult(host) {
    if (!currentPack) {
      renderHomePacks(host);
      return;
    }
    const { pack, stats, stickers = [] } = currentPack;
    const savedSet = new Set(loadStickerDownloads().map((x) => x.url));
    const totalPages = Math.max(1, Math.ceil(stickers.length / PER_PAGE));
    if (packPage > totalPages) packPage = totalPages;
    if (packPage < 1) packPage = 1;
    const startIdx = (packPage - 1) * PER_PAGE;
    const slice = stickers.slice(startIdx, startIdx + PER_PAGE);

    host.innerHTML = `
      <div class="bp-sticker-pack-head">
        ${pack?.cover_url ? `<img class="bp-sticker-cover" src="${escapeHtml(pack.cover_url)}" alt="" referrerpolicy="no-referrer" />` : ""}
        <div class="bp-sticker-pack-meta">
          <strong>${escapeHtml(pack?.title || "Sticker Pack")}</strong>
          <span>${escapeHtml(pack?.creator || "SigStick")} • ${stats?.total_stickers || stickers.length} sticker</span>
        </div>
        <button type="button" class="btn btn-sm" id="stickerBackCatalogBtn">← Katalog</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:8px;">
        <button type="button" class="btn btn-sm btn-primary" id="stickerSaveAllBtn" style="flex:1;">SIMPAN SEMUA (${Math.min(stickers.length, 15)})</button>
      </div>
      <div id="stickerActionMsg"></div>
      <div class="bp-sticker-grid">
        ${slice.map((st, idx) => `
          <div class="bp-sticker-card">
            <img src="${escapeHtml(st.url)}" alt="Sticker ${startIdx + idx + 1}" loading="lazy" referrerpolicy="no-referrer" />
            <div class="bp-sticker-card-btns">
              <button type="button" class="btn btn-sm ${savedSet.has(st.url) ? "" : "btn-primary"}" data-st-save="${startIdx + idx}">
                ${savedSet.has(st.url) ? "✓" : "SIMPAN"}
              </button>
              <button type="button" class="btn btn-sm" data-st-wa="${startIdx + idx}">WA</button>
            </div>
          </div>
        `).join("")}
      </div>
      ${totalPages > 1
        ? `<div class="bp-quran-pager">
            <button type="button" class="btn btn-sm bp-quran-page-btn" id="stickerPackPrevBtn" ${packPage <= 1 ? "disabled" : ""}>&lt;</button>
            <span class="tag">${packPage} / ${totalPages}</span>
            <button type="button" class="btn btn-sm bp-quran-page-btn" id="stickerPackNextBtn" ${packPage >= totalPages ? "disabled" : ""}>&gt;</button>
          </div>`
        : ""}
    `;

    host.querySelector("#stickerPackPrevBtn")?.addEventListener("click", () => {
      if (packPage > 1) {
        packPage -= 1;
        renderPackResult(host);
      }
    });
    host.querySelector("#stickerPackNextBtn")?.addEventListener("click", () => {
      if (packPage < totalPages) {
        packPage += 1;
        renderPackResult(host);
      }
    });

    host.querySelector("#stickerBackCatalogBtn")?.addEventListener("click", () => {
      currentPack = null;
      renderHomePacks(host);
    });

    const msgEl = host.querySelector("#stickerActionMsg");

    host.querySelector("#stickerSaveAllBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      let done = 0;
      const limit = Math.min(stickers.length, 15);
      for (const st of stickers.slice(0, limit)) {
        try {
          await saveSticker(st, pack?.title || "Sticker");
          done++;
          btn.textContent = `${done}/${limit}`;
        } catch {}
      }
      if (msgEl) msgEl.innerHTML = `<div class="alert alert-info">✓ ${done} sticker tersimpan di tab Download.</div>`;
      btn.disabled = false;
      btn.textContent = `SIMPAN SEMUA (${limit})`;
    });

    host.querySelectorAll("[data-st-save]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const st = stickers[Number(btn.dataset.stSave)];
        if (!st) return;
        btn.disabled = true;
        btn.textContent = "...";
        try {
          await saveSticker(st, pack?.title || "Sticker");
          btn.textContent = "✓";
          btn.classList.remove("btn-primary");
        } catch (err) {
          btn.textContent = "ERR";
          if (msgEl) msgEl.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal menyimpan sticker.")}</div>`;
        } finally {
          btn.disabled = false;
        }
      });
    });

    host.querySelectorAll("[data-st-wa]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const st = stickers[Number(btn.dataset.stWa)];
        if (!st) return;
        btn.disabled = true;
        btn.textContent = "...";
        try {
          const mode = await shareStickerToWa(st.url, pack?.title || "Sticker WA");
          if (msgEl) {
            msgEl.innerHTML = `<div class="alert alert-info">${mode === "shared" ? "Pilih WhatsApp pada menu Bagikan untuk menambahkan sticker!" : "Sticker diunduh! Gunakan Sticker Maker / WA untuk mengimpor."}</div>`;
          }
        } catch (err) {
          if (msgEl) msgEl.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal mengirim sticker.")}</div>`;
        } finally {
          btn.disabled = false;
          btn.textContent = "WA";
        }
      });
    });
  }

  async function showStickerTab() {
    setView("sticker");
    stageEl.innerHTML = `
      <div class="tool-topbar">
        <button type="button" class="btn btn-sm" id="stickerExitBtn">← Halaman Tools</button>
        <span class="tag">SIGSTICK WA</span>
      </div>
      <div class="bp-sticker-apology">
        <span class="bp-sticker-apology-badge">CATATAN DEVELOPER</span>
        <strong>Maaf banget ya, koleksi stiker masih terbatas!</strong>
        <p>Stiker di server kita memang belum selengkap Sticker.ly. Kalau yang kamu cari belum muncul di katalog, tempel aja langsung link pack <b>SigStick</b> atau <b>Sticker.ly</b> di bawah — tetap bisa disave &amp; masuk ke WhatsApp kok.</p>
      </div>
      <div class="stage-head">
        <div>
          <h2 class="stage-title">STICKER WA</h2>
          <p class="stage-desc">Jelajahi katalog SigStick atau tempel link pack SigStick / Sticker.ly.</p>
        </div>
      </div>
      <form id="stickerForm" style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="stickerUrlInput" class="brutal-input" type="search" value="${escapeHtml(searchQuery)}" placeholder="Cari sticker (mis. cat, meme) atau tempel link pack..." />
        <button type="submit" class="btn btn-primary">CARI</button>
      </form>
      <div id="stickerPackHost"></div>
    `;

    stageEl.querySelector("#stickerExitBtn")?.addEventListener("click", () => onExit?.());
    const form = stageEl.querySelector("#stickerForm");
    const input = stageEl.querySelector("#stickerUrlInput");
    const host = stageEl.querySelector("#stickerPackHost");

    const loadCatalog = async () => {
      if (homePacks.length) {
        renderHomePacks(host);
        return;
      }
      host.innerHTML = `<div class="bp-sp-skeleton" style="flex-direction:column;gap:10px;"><div class="bp-skel-box bp-skel-line"></div><div class="bp-skel-box bp-skel-line short"></div></div>`;
      try {
        homePacks = await fetchStickerHome();
        renderHomePacks(host);
      } catch (err) {
        host.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal memuat katalog SigStick.")}</div>`;
      }
    };

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = input.value.trim();
      if (/^https?:\/\//i.test(val)) {
        host.innerHTML = `<div class="bp-sp-skeleton" style="flex-direction:column;gap:10px;"><div class="bp-skel-box bp-skel-line"></div><div class="bp-skel-box bp-skel-line short"></div></div>`;
        try {
          currentPack = await fetchStickerPack(val);
          renderPackResult(host);
        } catch (err) {
          host.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal memuat pack.")}</div>`;
        }
        return;
      }
      currentPack = null;
      homePage = 1;
      searchQuery = val;
      renderHomePacks(host);
    });

    input?.addEventListener("input", () => {
      const val = input.value.trim();
      if (!/^https?:\/\//i.test(val)) {
        homePage = 1;
        searchQuery = val;
        if (!currentPack && homePacks.length) renderHomePacks(host);
      }
    });

    if (currentPack) renderPackResult(host);
    else loadCatalog();
  }

  function showDownloadTab() {
    setView("download");
    const list = loadStickerDownloads();
    stageEl.innerHTML = `
      <div class="tool-topbar">
        <button type="button" class="btn btn-sm" id="stickerDlBackBtn">← Katalog Sticker</button>
        <span class="tag">${list.length} TERSIMPAN</span>
      </div>
      <div class="stage-head">
        <div>
          <h2 class="stage-title">DOWNLOAD STICKER</h2>
          <p class="stage-desc">Koleksi sticker WA yang sudah kamu simpan.</p>
        </div>
        ${list.length ? `<button type="button" class="btn btn-sm" id="stickerClearDlBtn">Bersihkan</button>` : ""}
      </div>
      <div id="stickerDlMsg"></div>
      ${!list.length
        ? `<div class="alert alert-info">Belum ada sticker tersimpan. Pilih pack di tab Sticker lalu tekan SIMPAN.</div>`
        : `<div class="bp-sticker-grid">
            ${list.map((st, idx) => `
              <div class="bp-sticker-card">
                <img src="${escapeHtml(st.url)}" alt="${escapeHtml(st.packTitle || "Sticker")}" loading="lazy" referrerpolicy="no-referrer" />
                <div class="bp-sticker-card-btns">
                  <button type="button" class="btn btn-sm btn-primary" data-dl-wa="${idx}">WA</button>
                  <button type="button" class="btn btn-sm" data-dl-del="${escapeHtml(st.url)}">✕</button>
                </div>
              </div>
            `).join("")}
          </div>`}
    `;

    stageEl.querySelector("#stickerDlBackBtn")?.addEventListener("click", () => showStickerTab());
    stageEl.querySelector("#stickerClearDlBtn")?.addEventListener("click", () => {
      localStorage.removeItem(STICKER_DOWNLOADS_KEY);
      showDownloadTab();
    });

    const msgEl = stageEl.querySelector("#stickerDlMsg");
    stageEl.querySelectorAll("[data-dl-wa]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const st = list[Number(btn.dataset.dlWa)];
        if (!st) return;
        btn.disabled = true;
        try {
          const mode = await shareStickerToWa(st.url, st.packTitle || "Sticker WA");
          if (msgEl) msgEl.innerHTML = `<div class="alert alert-info">${mode === "shared" ? "Pilih WhatsApp pada menu Bagikan!" : "Sticker diunduh!"}</div>`;
        } catch (err) {
          if (msgEl) msgEl.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal mengirim sticker.")}</div>`;
        } finally {
          btn.disabled = false;
        }
      });
    });

    stageEl.querySelectorAll("[data-dl-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        removeStickerDownload(btn.dataset.dlDel);
        showDownloadTab();
      });
    });
  }

  showStickerTab();

  return {
    getView: () => view,
    switchNav(tab) {
      if (tab === "sticker") showStickerTab();
      else if (tab === "download") showDownloadTab();
      else if (tab === "exit") onExit?.();
    },
    handleBack() {
      if (view === "download") {
        showStickerTab();
        return true;
      }
      if (currentPack) {
        currentPack = null;
        showStickerTab();
        return true;
      }
      return false;
    },
  };
}
