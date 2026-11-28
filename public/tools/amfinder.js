function fmtCount(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

export function mountAmFinderApp(stageEl, { API_BASE, escapeHtml, onRouteChange, onExit }) {
  let view = "katalog"; // "katalog" | "detail"
  let mode = "cari"; // "cari" | "paste"
  let items = [];
  let loading = true;
  let errorMsg = "";
  let query = "";
  let pasteUrl = "";
  let typeFilter = "all"; // "all" | "5mb" | "xml"
  let page = 1;
  let previewId = "";

  let selectedItem = null;
  let detailLoading = false;
  let detailError = "";
  let detailResult = null;
  let copiedUrl = "";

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

  async function openPresetDetail(item) {
    selectedItem = item;
    detailLoading = true;
    detailError = "";
    detailResult = null;
    copiedUrl = "";
    setView("detail");
    render();
    try {
      const res = await fetch(`${API_BASE}/api/amfinder/preset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: item.url, id: item.id }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message || "Gagal mengambil link preset.");
      }
      if (data.video && selectedItem) {
        selectedItem = {
          ...selectedItem,
          id: data.video.id || selectedItem.id,
          title: selectedItem.title && selectedItem.title !== "Memuat info video TikTok..." ? selectedItem.title : data.video.title,
          author: selectedItem.author !== "@tiktok" ? selectedItem.author : data.video.author,
          thumb: selectedItem.thumb || data.video.thumb,
          playUrl: selectedItem.playUrl || data.video.playUrl,
          views: selectedItem.views || data.video.views,
        };
      }
      detailResult = data;
    } catch (err) {
      detailError = err?.message || "Gagal mengambil link preset.";
    } finally {
      detailLoading = false;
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
    if (view === "detail" && selectedItem) {
      const links = detailResult?.presetLinks || [];
      stageEl.innerHTML = `
        <div class="bp-amf-shell">
          <div class="bp-amf-head">
            <button type="button" class="btn" id="amfBackToListBtn">← Katalog</button>
            <span class="tag">${escapeHtml(selectedItem.presetType.toUpperCase())}</span>
          </div>

          <article class="bp-amf-card">
            <div class="bp-amf-card-row">
              <img class="bp-amf-thumb" src="${escapeHtml(proxyUrl(selectedItem.thumb))}" alt="${escapeHtml(selectedItem.title)}" />
              <div class="bp-amf-meta">
                <h3 class="bp-amf-title">${escapeHtml(selectedItem.title)}</h3>
                <div class="bp-amf-author">${escapeHtml(selectedItem.author)} · ${fmtCount(selectedItem.views)} views</div>
                <div class="bp-amf-badges">
                  <span class="bp-amf-type is-${escapeHtml(selectedItem.presetType)}">${escapeHtml(selectedItem.presetType.toUpperCase())}</span>
                  <span class="bp-amf-count">${selectedItem.presetCount} preset</span>
                </div>
              </div>
            </div>
            ${
              selectedItem.playUrl
                ? `<div class="bp-amf-video-box">
                     <video class="video-preview" src="${escapeHtml(proxyUrl(selectedItem.playUrl))}" controls playsinline loop preload="metadata"></video>
                   </div>`
                : ""
            }
          </article>

          <div class="bp-amf-banner">
            <div class="bp-amf-banner-title">HASIL LINK PRESET</div>
            <div class="bp-amf-banner-sub">Link diambil langsung dari caption & komentar video TikTok ke dalam aplikasi.</div>
          </div>

          ${
            detailLoading
              ? `<div class="bp-amf-empty">Mencari link Alight Motion / XML di komentar...</div>`
              : detailError
              ? `<div class="bp-amf-empty">${escapeHtml(detailError)}<br><button type="button" class="btn" id="amfRetryDetailBtn" style="margin-top:8px;">Coba Lagi</button></div>`
              : links.length === 0
              ? `<div class="bp-amf-empty">Link preset belum ditemukan di caption/komentar video ini.</div>`
              : `<div class="bp-amf-links-list">
                  ${links
                    .map(
                      (lk) => `
                        <div class="bp-amf-link-card">
                          <div class="bp-amf-badges">
                            <span class="bp-amf-type ${lk.kind === "5MB" ? "is-5mb" : ""}">${escapeHtml(lk.kind)}</span>
                            <span class="bp-amf-count">@${escapeHtml(lk.author)}</span>
                          </div>
                          <div class="bp-amf-link-url">${escapeHtml(lk.url)}</div>
                          ${lk.context ? `<div class="bp-amf-link-ctx">${escapeHtml(lk.context)}</div>` : ""}
                          <div class="bp-amf-actions">
                            <button type="button" class="btn" data-amf-copy="${escapeHtml(lk.url)}">${copiedUrl === lk.url ? "Tersalin ✓" : "Salin Link"}</button>
                            <a class="btn btn-primary" href="${escapeHtml(lk.url)}" target="_blank" rel="noopener noreferrer">Buka Preset ↗</a>
                          </div>
                        </div>
                      `
                    )
                    .join("")}
                </div>`
          }
        </div>
      `;

      stageEl.querySelector("#amfBackToListBtn")?.addEventListener("click", () => {
        setView("katalog");
        render();
      });
      stageEl.querySelector("#amfRetryDetailBtn")?.addEventListener("click", () => openPresetDetail(selectedItem));
      stageEl.querySelectorAll("[data-amf-copy]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const val = btn.dataset.amfCopy || "";
          try {
            await navigator.clipboard.writeText(val);
            copiedUrl = val;
            render();
          } catch {}
        });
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
          <div class="bp-amf-banner-sub">Pilih mode: <b>Cari Katalog</b> preset populer atau <b>Tempel Link</b> video TikTok (<code>tiktok.com</code> / <code>vt.tiktok.com</code>) untuk tarik link 5MB &amp; XML otomatis.</div>
        </div>

        <div class="bp-amf-mode-tabs">
          <button type="button" class="btn ${mode === "cari" ? "btn-primary" : ""}" data-amf-mode="cari">Cari Katalog</button>
          <button type="button" class="btn ${mode === "paste" ? "btn-primary" : ""}" data-amf-mode="paste">Tempel Link</button>
        </div>

        ${
          mode === "paste"
            ? `<form class="bp-amf-paste-box" id="amfPasteForm">
                 <div class="bp-amf-paste-label">Tempel Link Video TikTok</div>
                 <input
                   type="url"
                   id="amfPasteInput"
                   class="brutal-input"
                   placeholder="https://vt.tiktok.com/... atau tiktok.com/@.../video/..."
                   value="${escapeHtml(pasteUrl)}"
                   required
                 />
                 <button type="submit" class="btn btn-primary" style="width:100%;">Ambil Preset →</button>
               </form>`
            : `<div class="bp-amf-controls">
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
                 </div>
               </div>

               ${
                 loading
                   ? `<div class="bp-amf-empty">Memuat katalog preset dari AMFinder...</div>`
                   : errorMsg
                   ? `<div class="bp-amf-empty">${escapeHtml(errorMsg)}<br><button type="button" class="btn" id="amfRetryBtn" style="margin-top:8px;">Coba Lagi</button></div>`
                   : slice.length === 0
                   ? `<div class="bp-amf-empty">Preset tidak ditemukan di katalog.</div>`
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
                                     <button type="button" class="btn btn-primary" data-amf-grab="${escapeHtml(it.id)}">Ambil Preset →</button>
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
               }`
        }
      </div>
    `;

    stageEl.querySelector("#amfExitBtn")?.addEventListener("click", () => onExit?.());
    stageEl.querySelector("#amfRetryBtn")?.addEventListener("click", () => loadExplore());
    stageEl.querySelectorAll("[data-amf-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        mode = btn.dataset.amfMode === "paste" ? "paste" : "cari";
        render();
      });
    });

    const pasteInput = stageEl.querySelector("#amfPasteInput");
    pasteInput?.addEventListener("input", (e) => {
      pasteUrl = e.target.value;
    });
    stageEl.querySelector("#amfPasteForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = (pasteInput?.value || pasteUrl || "").trim();
      if (!raw) return;
      pasteUrl = raw;
      openPresetDetail({
        id: (raw.match(/\/video\/(\d+)/) || [])[1] || "",
        url: raw,
        title: "Memuat info video TikTok...",
        author: "@tiktok",
        thumb: "",
        playUrl: "",
        presetType: "xml",
        presetCount: 1,
        views: 0,
      });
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

    stageEl.querySelectorAll("[data-amf-grab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.amfGrab;
        const item = items.find((x) => x.id === id);
        if (item) openPresetDetail(item);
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
    switchNav() {
      setView("katalog");
      render();
    },
  };
}
