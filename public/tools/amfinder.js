const AMFINDER_SEARCH_URL = "https://amfinder.web.id/search";

function fmtCount(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

export function mountAmFinderApp(stageEl, { API_BASE, escapeHtml, onRouteChange, onExit }) {
  let view = "katalog"; // "katalog" | "live"
  let items = [];
  let loading = true;
  let errorMsg = "";
  let query = "";
  let typeFilter = "all"; // "all" | "5mb" | "xml"
  let page = 1;
  let previewId = "";
  let liveUrl = AMFINDER_SEARCH_URL;
  const PER_PAGE = 10;

  const setView = (next) => {
    view = next;
    onRouteChange?.(view);
  };

  async function loadExplore() {
    loading = true;
    errorMsg = "";
    render();
    try {
      const res = await fetch(`${API_BASE}/api/amfinder/explore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data?.items)) {
        throw new Error(data?.message || "Gagal memuat katalog AMFinder.");
      }
      items = data.items;
    } catch (err) {
      errorMsg = err?.message || "Gagal menghubungi server AMFinder.";
    } finally {
      loading = false;
      render();
    }
  }

  function getFiltered() {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (typeFilter !== "all" && it.presetType !== typeFilter) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.author.toLowerCase().includes(q) ||
        it.presetType.includes(q)
      );
    });
  }

  function proxyUrl(u) {
    if (!u) return "";
    return `${API_BASE}/api/media?${new URLSearchParams({ url: u }).toString()}`;
  }

  function render() {
    if (view === "live") {
      stageEl.innerHTML = `
        <div class="bp-amf-shell">
          <div class="bp-amf-topbar">
            <button type="button" class="btn" id="amfBackKatalogBtn">← Katalog</button>
            <button type="button" class="btn" id="amfResetLiveBtn">Cari Baru</button>
            <a class="btn btn-primary" href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener noreferrer">Browser ↗</a>
          </div>
          <div class="bp-amf-frame-wrap">
            <iframe
              id="amfLiveFrame"
              src="${escapeHtml(liveUrl)}"
              title="AM Preset Finder Live"
              loading="lazy"
              allow="clipboard-read; clipboard-write; autoplay; fullscreen"
            ></iframe>
          </div>
        </div>
      `;
      stageEl.querySelector("#amfBackKatalogBtn")?.addEventListener("click", () => {
        setView("katalog");
        render();
      });
      stageEl.querySelector("#amfResetLiveBtn")?.addEventListener("click", () => {
        liveUrl = AMFINDER_SEARCH_URL;
        render();
      });
      return;
    }

    const filtered = getFiltered();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
    if (page > totalPages) page = totalPages;
    const slice = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

    stageEl.innerHTML = `
      <div class="bp-amf-shell">
        <div class="bp-amf-head">
          <button type="button" class="btn" id="amfExitBtn">← Tools</button>
          <span class="tag">${items.length} PRESET</span>
        </div>

        <div class="bp-amf-banner">
          <div class="bp-amf-banner-title">AM PRESET FINDER</div>
          <div class="bp-amf-banner-sub">Katalog preset populer (5MB & XML). Klik <b>Cari Live</b> di bawah atau <b>Ambil Preset</b> untuk cari preset apapun & salin link Alight Motion-nya.</div>
        </div>

        <div class="bp-amf-controls">
          <input
            type="search"
            id="amfSearchInput"
            class="brutal-input"
            placeholder="Filter katalog (judul, @author, 5mb, xml)..."
            value="${escapeHtml(query)}"
          />
          <div class="bp-amf-pills">
            <button type="button" class="cat-pill ${typeFilter === "all" ? "active" : ""}" data-amf-type="all">SEMUA</button>
            <button type="button" class="cat-pill ${typeFilter === "5mb" ? "active" : ""}" data-amf-type="5mb">5MB</button>
            <button type="button" class="cat-pill ${typeFilter === "xml" ? "active" : ""}" data-amf-type="xml">XML</button>
            <button type="button" class="btn btn-primary" id="amfOpenLiveBtn" style="margin-left:auto;">Cari Live →</button>
          </div>
        </div>

        ${
          loading
            ? `<div class="bp-amf-empty">Memuat katalog preset dari AMFinder...</div>`
            : errorMsg
            ? `<div class="bp-amf-empty">${escapeHtml(errorMsg)}<br><button type="button" class="btn" id="amfRetryBtn" style="margin-top:8px;">Coba Lagi</button></div>`
            : slice.length === 0
            ? `<div class="bp-amf-empty">Preset tidak ditemukan di katalog. Coba tab <b>Cari Live</b> untuk pencarian penuh.</div>`
            : `<div class="bp-amf-list">
                ${slice
                  .map((it) => {
                    const isPreview = previewId === it.id;
                    return `
                      <article class="bp-amf-card">
                        <div class="bp-amf-card-row">
                          <img class="bp-amf-thumb" src="${escapeHtml(proxyUrl(it.thumb))}" alt="${escapeHtml(it.title)}" loading="lazy" />
                          <div class="bp-amf-meta">
                            <div class="bp-amf-badges">
                              <span class="bp-amf-type is-${escapeHtml(it.presetType)}">${escapeHtml(it.presetType.toUpperCase())}</span>
                              <span class="bp-amf-count">${it.presetCount} preset</span>
                            </div>
                            <h3 class="bp-amf-title">${escapeHtml(it.title)}</h3>
                            <div class="bp-amf-author">${escapeHtml(it.author)} · ${fmtCount(it.views)} views · ${fmtCount(it.likes)} ♥</div>
                            <div class="bp-amf-actions">
                              <button type="button" class="btn" data-amf-preview="${escapeHtml(it.id)}">${isPreview ? "Tutup Video" : "Preview"}</button>
                              <button type="button" class="btn btn-primary" data-amf-open="${escapeHtml(it.presetUrl)}">Ambil Preset →</button>
                            </div>
                          </div>
                        </div>
                        ${
                          isPreview && it.playUrl
                            ? `<div class="bp-amf-video-box">
                                 <video class="video-preview" src="${escapeHtml(proxyUrl(it.playUrl))}" controls playsinline autoplay loop preload="metadata"></video>
                               </div>`
                            : ""
                        }
                      </article>
                    `;
                  })
                  .join("")}
              </div>`
        }

        ${
          !loading && !errorMsg && totalPages > 1
            ? `<div class="bp-amf-pager">
                <button type="button" class="btn" id="amfPrevPage" ${page <= 1 ? "disabled" : ""}>&lt;</button>
                <span class="bp-amf-page-info">HAL ${page} / ${totalPages}</span>
                <button type="button" class="btn" id="amfNextPage" ${page >= totalPages ? "disabled" : ""}>&gt;</button>
              </div>`
            : ""
        }
      </div>
    `;

    stageEl.querySelector("#amfExitBtn")?.addEventListener("click", () => onExit?.());
    stageEl.querySelector("#amfRetryBtn")?.addEventListener("click", () => loadExplore());
    stageEl.querySelector("#amfOpenLiveBtn")?.addEventListener("click", () => {
      liveUrl = AMFINDER_SEARCH_URL;
      setView("live");
      render();
    });

    const searchInput = stageEl.querySelector("#amfSearchInput");
    searchInput?.addEventListener("input", (e) => {
      query = e.target.value;
      page = 1;
      render();
      const el = stageEl.querySelector("#amfSearchInput");
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });

    stageEl.querySelectorAll("[data-amf-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        typeFilter = btn.dataset.amfType;
        page = 1;
        render();
      });
    });

    stageEl.querySelectorAll("[data-amf-preview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.amfPreview;
        previewId = previewId === id ? "" : id;
        render();
      });
    });

    stageEl.querySelectorAll("[data-amf-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        liveUrl = btn.dataset.amfOpen || AMFINDER_SEARCH_URL;
        setView("live");
        render();
      });
    });

    stageEl.querySelector("#amfPrevPage")?.addEventListener("click", () => {
      if (page > 1) {
        page -= 1;
        render();
      }
    });
    stageEl.querySelector("#amfNextPage")?.addEventListener("click", () => {
      if (page < totalPages) {
        page += 1;
        render();
      }
    });
  }

  loadExplore();

  return {
    switchNav(next) {
      if (next === "live") {
        setView("live");
      } else {
        setView("katalog");
      }
      render();
    },
  };
}
