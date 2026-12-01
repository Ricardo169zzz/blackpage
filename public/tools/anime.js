import { downloadMediaFile, cacheOfflineThumb, resolveOfflineThumbSrc, renderProgressHtml } from "./download.js";

const ANIME_HISTORY_KEY = "tools_op_anime_history_v1";
const ANIME_DOWNLOADS_KEY = "tools_op_anime_downloads_v1";

function loadHistory() {
  try {
    const raw = localStorage.getItem(ANIME_HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveHistory(entry) {
  const list = loadHistory().filter((x) => x.url !== entry.url);
  list.unshift({ ...entry, watchedAt: Date.now() });
  try {
    localStorage.setItem(ANIME_HISTORY_KEY, JSON.stringify(list.slice(0, 24)));
  } catch {}
}

function loadAnimeDownloads() {
  try {
    const raw = localStorage.getItem(ANIME_DOWNLOADS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveAnimeDownload(entry) {
  const list = loadAnimeDownloads().filter((x) => x.episodeUrl !== entry.episodeUrl);
  list.unshift({ ...entry, downloadedAt: Date.now() });
  try {
    localStorage.setItem(ANIME_DOWNLOADS_KEY, JSON.stringify(list.slice(0, 60)));
  } catch {}
}

function removeAnimeDownload(episodeUrl) {
  const list = loadAnimeDownloads().filter((x) => x.episodeUrl !== episodeUrl);
  try {
    localStorage.setItem(ANIME_DOWNLOADS_KEY, JSON.stringify(list));
  } catch {}
}

function parseOtakudesuHtml(kind, html, extra = {}) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  const text = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();

  if (kind === "ongoing" || kind === "top") {
    const items = [...doc.querySelectorAll(".detpost")].map((b) => ({
      title: text(b.querySelector("h2.jdlflm")),
      url: b.querySelector("a[href*='/anime/']")?.getAttribute("href") || "",
      thumbnail: b.querySelector("img")?.getAttribute("src") || "",
      episode: text(b.querySelector(".epz")),
      day: text(b.querySelector(".epztipe")),
    })).filter((x) => x.url && x.title);
    return { status: "success", items };
  }

  if (kind === "genre") {
    const items = [...doc.querySelectorAll(".col-anime")].map((b) => {
      const rating = text(b.querySelector(".col-anime-rating"));
      return {
        title: text(b.querySelector(".col-anime-title a")),
        url: b.querySelector(".col-anime-title a")?.getAttribute("href") || "",
        thumbnail: b.querySelector(".col-anime-cover img")?.getAttribute("src") || "",
        episode: text(b.querySelector(".col-anime-eps")),
        day: rating ? `★ ${rating}` : "",
      };
    }).filter((x) => x.url && x.title);
    return { status: "success", items };
  }

  if (kind === "search") {
    const items = [...doc.querySelectorAll("ul.chivsrc > li")].map((li) => {
      const a = li.querySelector("h2 a");
      const rawHtml = li.innerHTML || "";
      const status = rawHtml.match(/<b>Status<\/b>\s*:\s*([^<]+)/i)?.[1]?.trim() || "";
      const rating = rawHtml.match(/<b>Rating<\/b>\s*:\s*([^<]+)/i)?.[1]?.trim() || "";
      return {
        title: text(a),
        url: a?.getAttribute("href") || "",
        thumbnail: li.querySelector("img")?.getAttribute("src") || "",
        episode: status,
        day: rating ? `★ ${rating}` : "",
      };
    }).filter((x) => x.url && x.title);
    return { status: "success", query: extra.q || "", items };
  }

  if (kind === "detail") {
    const title = text(doc.querySelector(".jdlrx h1") || doc.querySelector("h1")).replace(/\s*Subtitle Indonesia$/i, "") || "Anime";
    const thumbnail = doc.querySelector(".fotoanime img")?.getAttribute("src") ||
      doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";
    const synopsis = text(doc.querySelector(".sinopc"));
    const info = [...doc.querySelectorAll(".infozingle p")].map(text).filter(Boolean).slice(0, 8);
    const seen = new Set();
    const episodes = [];
    for (const a of doc.querySelectorAll("a[href*='/episode/']")) {
      const epUrl = a.getAttribute("href") || "";
      const epTitle = text(a);
      if (epUrl && epTitle && !seen.has(epUrl)) {
        seen.add(epUrl);
        episodes.push({ title: epTitle, url: epUrl });
      }
    }
    return { status: "success", url: extra.url, title, thumbnail, synopsis, info, episodes };
  }

  if (kind === "episode") {
    const title = text(doc.querySelector("h1.posttl") || doc.querySelector("h1")) || "Episode";
    const embedUrl = doc.querySelector(".responsive-embed-stream iframe")?.getAttribute("src") ||
      doc.querySelector("iframe")?.getAttribute("src") || "";
    let prevUrl = null;
    let nextUrl = null;
    for (const a of doc.querySelectorAll("a[href*='/episode/']")) {
      const t = text(a);
      if (/Previous|Prev|Sebelumnya/i.test(t)) prevUrl = a.getAttribute("href");
      if (/Next|Selanjutnya/i.test(t)) nextUrl = a.getAttribute("href");
    }
    const downloads = [];
    for (const li of doc.querySelectorAll(".download li")) {
      const quality = text(li.querySelector("strong"));
      const a = li.querySelector("a[href^='http']");
      if (quality && a) {
        downloads.push({ quality, host: text(a), url: a.getAttribute("href") });
      }
    }
    return { status: "success", url: extra.url, title, streamUrl: null, embedUrl: embedUrl || null, prevUrl, nextUrl, downloads: downloads.slice(0, 6) };
  }

  return { status: "success", items: [] };
}

async function fetchOtakudesuDirectNative(endpoint, body = {}) {
  const capHttp = window.Capacitor?.Plugins?.CapacitorHttp;
  if (!capHttp?.get) return null;

  let targetUrl = "";
  let parseKind = endpoint;
  const p = Math.max(1, Number(body.page) || 1);

  if (endpoint === "ongoing") {
    targetUrl = p === 1 ? "https://otakudesu.blog/ongoing-anime/" : `https://otakudesu.blog/ongoing-anime/page/${p}/`;
  } else if (endpoint === "category") {
    const cat = String(body.category || "populer").toLowerCase();
    if (cat === "populer") {
      targetUrl = p === 1 ? "https://otakudesu.blog/ongoing-anime/" : `https://otakudesu.blog/ongoing-anime/page/${p}/`;
      parseKind = "ongoing";
    } else if (cat === "top") {
      targetUrl = p === 1 ? "https://otakudesu.blog/complete-anime/" : `https://otakudesu.blog/complete-anime/page/${p}/`;
      parseKind = "top";
    } else {
      targetUrl = p === 1 ? `https://otakudesu.blog/genres/${cat}/` : `https://otakudesu.blog/genres/${cat}/page/${p}/`;
      parseKind = "genre";
    }
  } else if (endpoint === "search") {
    targetUrl = `https://otakudesu.blog/?s=${encodeURIComponent(body.q || "")}&post_type=anime`;
  } else if (endpoint === "detail" || endpoint === "episode") {
    targetUrl = body.url;
  }

  if (!targetUrl) return null;
  const resp = await capHttp.get({
    url: targetUrl,
    headers: {
      "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
      Referer: "https://otakudesu.blog/",
      "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
    },
  });
  if (resp.status < 200 || resp.status >= 300 || typeof resp.data !== "string") {
    throw new Error(`Otakudesu HTTP ${resp.status}`);
  }
  const parsed = parseOtakudesuHtml(parseKind, resp.data, body);
  if (parseKind === "episode" && parsed.embedUrl && !/google|ads/i.test(parsed.embedUrl)) {
    try {
      const pResp = await capHttp.get({
        url: parsed.embedUrl,
        headers: {
          "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
          Referer: "https://otakudesu.blog/",
        },
      });
      if (pResp.status >= 200 && pResp.status < 300 && typeof pResp.data === "string") {
        const pHtml = pResp.data;
        const src =
          pHtml.match(/<video[^>]*>[\s\S]*?<source[^>]+src=["']([^"']+)["']/i)?.[1] ||
          pHtml.match(/<video[^>]+src=["']([^"']+)["']/i)?.[1] ||
          pHtml.match(/<source[^>]+src=["']([^"']+)["']/i)?.[1] ||
          pHtml.match(/(?:file|src)\s*:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i)?.[1] ||
          pHtml.match(/https?:\/\/[^"'\s<>]+\.mp4(?:\?[^"'\s<>]*)?/i)?.[0] ||
          pHtml.match(/https?:\/\/[^"'\s<>]*(?:googlevideo\.com\/videoplayback|cdn\.odcloud\.net\/[^"'\s<>]+)/i)?.[0];
        if (src) parsed.streamUrl = src.replace(/&amp;/g, "&");
      }
    } catch {}
  }
  return parsed;
}

export function mountAnimeApp(stageEl, { API_BASE, escapeHtml, upgradeVideoPlayer, onRouteChange, onExit }) {
  let view = "ongoing"; // "ongoing" | "search" | "history" | "downloads" | "detail" | "watch"
  let lastListView = "ongoing";
  let ongoingPage = 1;
  let lastQuery = "";
  let currentAnime = null;
  let epPage = 1;
  let slideTimer = null;
  let slideScrollTimer = null;
  let slideIndex = 0;

  stageEl.classList.add("bp-anime-stage");

  function stopSlides() {
    if (slideTimer) clearInterval(slideTimer);
    if (slideScrollTimer) clearTimeout(slideScrollTimer);
    slideTimer = null;
    slideScrollTimer = null;
  }

  function scrollWorkspaceTop() {
    const ws = stageEl.closest(".workspace");
    if (!ws || ws.scrollTop <= 0) return;
    const reduce = document.documentElement.dataset.motion === "reduced" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    ws.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  }

  const setView = (nextView) => {
    if (nextView !== "ongoing") stopSlides();
    if (["ongoing", "search", "history", "downloads"].includes(nextView)) {
      lastListView = nextView;
    }
    view = nextView;
    onRouteChange?.(view);
  };

  const returnToLastList = () => {
    if (lastListView === "search") return showSearch(lastQuery);
    if (lastListView === "history") return showHistory();
    if (lastListView === "downloads") return showDownloads();
    return showOngoing(ongoingPage);
  };

  function getPosterUrl(rawUrl) {
    if (!rawUrl) return "";
    if (window.Capacitor?.isNativePlatform?.()) return rawUrl;
    if (/^https?:\/\/(?:i\d+\.wp\.com|[^/]*animasu\.|cdn\.myanimelist\.net)/i.test(rawUrl)) {
      return rawUrl;
    }
    return `${API_BASE}/api/media?${new URLSearchParams({ url: rawUrl }).toString()}`;
  }

  async function requestAnimeApi(endpoint, body = {}) {
    try {
      const res = await fetch(`${API_BASE}/api/anime/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) return data;
      if (res.status === 403 || /403/.test(data?.message || "")) {
        const direct = await fetchOtakudesuDirectNative(endpoint, body);
        if (direct) return direct;
      }
      throw new Error(data?.message || "Gagal memuat data anime.");
    } catch (err) {
      const direct = await fetchOtakudesuDirectNative(endpoint, body).catch(() => null);
      if (direct) return direct;
      throw err;
    }
  }

  function hydratePosters(container) {
    if (!container) return;
    // ponytail: semua cover dimuat di posisi final bareng; pump bertahap bikin grid kerasa "manjang". Upgrade path: tidak ada.
    for (const img of container.querySelectorAll("img.bp-anime-poster[data-src]")) {
      const src = img.dataset.src;
      img.removeAttribute("data-src");
      if (!src) continue;
      const onLoad = () => img.classList.add("is-loaded");
      img.addEventListener("load", onLoad, { once: true });
      img.src = src;
      if (img.complete && img.naturalWidth > 0) onLoad();
    }
  }

  function animeSkeletonCardHtml(i) {
    return `
      <div class="comic-skeleton-card" style="--i:${Math.min(i, 12)}">
        <div class="comic-skeleton-cover"></div>
        <div class="comic-skeleton-body">
          <div class="comic-skeleton-line"></div>
          <div class="comic-skeleton-line"></div>
          <div class="comic-skeleton-line short"></div>
        </div>
      </div>
    `;
  }

  function renderAnimeSkeletonHtml(count = 10, compact = false) {
    return `<div class="bp-anime-grid${compact ? " bp-anime-grid--compact" : ""}" aria-hidden="true">${Array.from({ length: count }, (_, i) => animeSkeletonCardHtml(i)).join("")}</div>`;
  }

  function renderAnimeRailSkeletonHtml(count = 5) {
    return Array.from({ length: count }, () => `
      <div class="bp-anime-hcard comic-skeleton-card" aria-hidden="true">
        <div class="comic-skeleton-cover"></div>
        <div class="comic-skeleton-body">
          <div class="comic-skeleton-line"></div>
          <div class="comic-skeleton-line"></div>
          <div class="comic-skeleton-line short"></div>
        </div>
      </div>
    `).join("");
  }

  function renderAnimeFeatureSkeletonHtml() {
    return `
      <div class="bp-anime-feature-skel" aria-hidden="true">
        <div class="comic-skeleton-cover"></div>
        <div class="bp-anime-feature-skel-body">
          <div class="comic-skeleton-line short"></div>
          <div class="comic-skeleton-line"></div>
          <div class="comic-skeleton-line short"></div>
        </div>
      </div>
    `;
  }

  function renderAnimeDetailSkeletonHtml() {
    return `
      <div class="bp-anime-detail-head" aria-hidden="true">
        <div class="comic-skeleton-cover" style="width:92px;height:126px;aspect-ratio:auto;flex:0 0 auto;"></div>
        <div class="bp-anime-detail-meta" style="display:flex;flex-direction:column;gap:8px;justify-content:center;">
          <div class="comic-skeleton-line"></div>
          <div class="comic-skeleton-line short"></div>
          <div class="comic-skeleton-line"></div>
        </div>
      </div>
      <div class="bp-sp-skeleton" style="flex-direction:column;gap:8px;" aria-hidden="true">
        <div class="bp-skel-box bp-skel-line"></div>
        <div class="bp-skel-box bp-skel-line short"></div>
      </div>
    `;
  }

  function renderAnimeWatchSkeletonHtml() {
    return `
      <div class="bp-sp-skeleton" style="flex-direction:column;gap:10px;" aria-hidden="true">
        <div class="bp-skel-box" style="width:100%;aspect-ratio:16/9;border:1.5px solid var(--ink);"></div>
        <div class="bp-skel-box bp-skel-line"></div>
        <div class="bp-skel-box bp-skel-line short"></div>
        <div class="bp-skel-box" style="width:100%;height:34px;"></div>
      </div>
    `;
  }

  function renderFeatureHtml(it) {
    return `
      <button type="button" class="bp-anime-feature" data-anime-url="${escapeHtml(it.url)}" data-anime-title="${escapeHtml(it.title)}" data-anime-thumb="${escapeHtml(it.thumbnail || "")}">
        <div class="bp-anime-poster-wrap bp-anime-feature-cover">
          ${it.thumbnail
            ? `<img class="bp-anime-poster" data-src="${escapeHtml(getPosterUrl(it.thumbnail))}" alt="${escapeHtml(it.title)}" referrerpolicy="no-referrer" decoding="async" />`
            : `<span class="bp-anime-poster-fallback">ANIME</span>`}
          ${it.episode ? `<span class="bp-anime-ep-badge">${escapeHtml(it.episode)}</span>` : ""}
        </div>
        <div class="bp-anime-feature-body">
          <span class="bp-anime-feature-kicker">SOROTAN UPDATE</span>
          <strong class="bp-anime-feature-title">${escapeHtml(it.title)}</strong>
          <span class="bp-anime-feature-foot">
            <span class="bp-anime-feature-ep">${escapeHtml(it.episode || "EPISODE BARU")}</span>
            <span class="bp-anime-feature-cta">TONTON &rarr;</span>
          </span>
        </div>
      </button>
    `;
  }

  function renderSlidesHtml(items) {
    return `
      <div class="bp-anime-slides">
        <div class="bp-anime-slides-track" id="animeSlideTrack">
          ${items.map((it) => `<div class="bp-anime-slide">${renderFeatureHtml(it)}</div>`).join("")}
        </div>
        <button type="button" class="bp-anime-slide-btn bp-anime-slide-prev" id="animeSlidePrev" aria-label="Anime sebelumnya">&lsaquo;</button>
        <button type="button" class="bp-anime-slide-btn bp-anime-slide-next" id="animeSlideNext" aria-label="Anime berikutnya">&rsaquo;</button>
      </div>
    `;
  }

  function startSlides(total) {
    stopSlides();
    slideIndex = 0;
    const track = stageEl.querySelector("#animeSlideTrack");
    if (!track || total < 2) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const behavior = reduceMotion ? "auto" : "smooth";
    const go = (next) => {
      slideIndex = (next + total) % total;
      track.scrollTo({ left: slideIndex * track.clientWidth, behavior });
    };
    const restart = () => {
      stopSlides();
      if (!reduceMotion) {
        slideTimer = setInterval(() => {
          if (document.visibilityState === "visible") go(slideIndex + 1);
        }, 4000);
      }
    };
    stageEl.querySelector("#animeSlidePrev")?.addEventListener("click", (e) => {
      e.stopPropagation();
      go(slideIndex - 1);
      restart();
    });
    stageEl.querySelector("#animeSlideNext")?.addEventListener("click", (e) => {
      e.stopPropagation();
      go(slideIndex + 1);
      restart();
    });
    track.addEventListener("scroll", () => {
      if (slideScrollTimer) clearTimeout(slideScrollTimer);
      slideScrollTimer = setTimeout(() => {
        const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
        if (i !== slideIndex && i >= 0 && i < total) slideIndex = i;
      }, 140);
    }, { passive: true });
    restart();
  }

  function renderCardsHtml(items, emptyText, compact = false) {
    if (!items.length) {
      return `<div class="alert alert-info">${escapeHtml(emptyText)}</div>`;
    }
    return `
      <div class="bp-anime-grid${compact ? " bp-anime-grid--compact" : ""}">
        ${items
          .map(
            (it, idx) => `
            <button type="button" class="bp-anime-card" style="--i:${Math.min(idx, 12)}" data-anime-url="${escapeHtml(it.url)}" data-anime-title="${escapeHtml(it.title)}" data-anime-thumb="${escapeHtml(it.thumbnail || "")}">
              <div class="bp-anime-poster-wrap">
                ${it.thumbnail
                  ? `<img class="bp-anime-poster" data-src="${escapeHtml(getPosterUrl(it.thumbnail))}" alt="${escapeHtml(it.title)}" referrerpolicy="no-referrer" decoding="async" />`
                  : `<span class="bp-anime-poster-fallback">ANIME</span>`}
                ${it.episode ? `<span class="bp-anime-ep-badge">${escapeHtml(it.episode)}</span>` : ""}
              </div>
              <div class="bp-anime-card-body">
                <strong class="bp-anime-title">${escapeHtml(it.title)}</strong>
                ${it.day ? `<span class="bp-anime-sub">${escapeHtml(it.day)}</span>` : ""}
              </div>
            </button>
          `
          )
          .join("")}
      </div>
    `;
  }

  async function showOngoing(page = 1, scrollToTop = false) {
    setView("ongoing");
    stopSlides();
    ongoingPage = Math.max(1, page);
    stageEl.innerHTML = `
      <div class="stage-head">
        <div>
          <h2 class="stage-title">ANIME ONGOING</h2>
          <p class="stage-desc">Streaming anime sub Indo terbaru.</p>
        </div>
        <span class="tag">HAL ${ongoingPage}</span>
      </div>
      <div class="bp-sp-queue-head">ANIME LAGI UPDATE</div>
      <div id="animeFeatureHost">${renderAnimeFeatureSkeletonHtml()}</div>
      <div class="bp-sp-queue-head" id="animeMoreHead" style="margin-top:14px;">UPDATE LAINNYA</div>
      <div id="animeGridHost">${renderAnimeSkeletonHtml(9, true)}</div>
      <div id="animePagerHost">
        <div class="bp-sp-skeleton" style="justify-content:center;width:140px;margin:12px auto 0;padding:6px;" aria-hidden="true">
          <div class="bp-skel-box" style="width:100%;height:26px;"></div>
        </div>
      </div>
    `;

    const featureHost = stageEl.querySelector("#animeFeatureHost");
    const host = stageEl.querySelector("#animeGridHost");
    const pagerHost = stageEl.querySelector("#animePagerHost");
    const moreHead = stageEl.querySelector("#animeMoreHead");
    try {
      const data = await requestAnimeApi("ongoing", { page: ongoingPage });
      if (!Array.isArray(data.items)) {
        throw new Error(data?.message || "Gagal memuat anime ongoing.");
      }
      const [feature, ...rest] = data.items;
      featureHost.innerHTML = feature
        ? renderSlidesHtml(data.items)
        : `<div class="alert alert-info">Belum ada anime ongoing.</div>`;
      if (moreHead) moreHead.hidden = !rest.length;
      host.innerHTML = rest.length ? renderCardsHtml(rest, "", true) : "";
      pagerHost.innerHTML = `
        <div class="bp-quran-pager">
          <button type="button" class="btn btn-sm bp-quran-page-btn" id="animePrevPageBtn" ${ongoingPage <= 1 ? "disabled" : ""}>&lt;</button>
          <span class="tag">${ongoingPage}</span>
          <button type="button" class="btn btn-sm bp-quran-page-btn" id="animeNextPageBtn" ${data.items.length < 10 ? "disabled" : ""}>&gt;</button>
        </div>
      `;
      hydratePosters(stageEl);
      startSlides(data.items.length);
      if (scrollToTop) scrollWorkspaceTop();
      pagerHost.querySelector("#animePrevPageBtn")?.addEventListener("click", () => showOngoing(ongoingPage - 1, true));
      pagerHost.querySelector("#animeNextPageBtn")?.addEventListener("click", () => showOngoing(ongoingPage + 1, true));
    } catch (err) {
      featureHost.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal terhubung ke server anime.")}</div>`;
      host.innerHTML = "";
      pagerHost.innerHTML = "";
      if (scrollToTop) scrollWorkspaceTop();
    }
  }

  const ANIME_CATEGORIES = [
    { id: "populer", label: "Populer" },
    { id: "top", label: "Terbaik Sepanjang Masa" },
    { id: "action", label: "Action" },
    { id: "fantasy", label: "Fantasy" },
    { id: "romance", label: "Romance" },
  ];

  async function showCategoryFull(catId, page = 1) {
    setView("search");
    const cat = ANIME_CATEGORIES.find((c) => c.id === catId) || ANIME_CATEGORIES[0];
    stageEl.innerHTML = `
      <div class="tool-topbar">
        <button type="button" class="btn btn-sm" id="animeCatBackBtn">← Kembali ke Cari</button>
        <span class="tag">${escapeHtml(cat.label.toUpperCase())}</span>
      </div>
      <div class="stage-head">
        <div>
          <h2 class="stage-title">${escapeHtml(cat.label)}</h2>
          <p class="stage-desc">Halaman ${page}</p>
        </div>
      </div>
      <div id="animeCatFullHost">${renderAnimeSkeletonHtml(10)}</div>
    `;
    stageEl.querySelector("#animeCatBackBtn")?.addEventListener("click", () => showSearch(""));

    const host = stageEl.querySelector("#animeCatFullHost");
    try {
      const data = await requestAnimeApi("category", { category: cat.id, page });
      host.innerHTML = `
        ${renderCardsHtml(data.items || [], "Tidak ada anime di kategori ini.")}
        <div class="bp-quran-pager">
          <button type="button" class="btn btn-sm bp-quran-page-btn" id="catPrevBtn" ${page <= 1 ? "disabled" : ""}>&lt;</button>
          <span class="tag">${page}</span>
          <button type="button" class="btn btn-sm bp-quran-page-btn" id="catNextBtn" ${(data.items || []).length < 10 ? "disabled" : ""}>&gt;</button>
        </div>
      `;
      hydratePosters(host);
      host.querySelector("#catPrevBtn")?.addEventListener("click", () => showCategoryFull(cat.id, page - 1));
      host.querySelector("#catNextBtn")?.addEventListener("click", () => showCategoryFull(cat.id, page + 1));
    } catch (err) {
      host.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal memuat kategori.")}</div>`;
    }
  }

  function showSearch(prefill = lastQuery) {
    setView("search");
    stageEl.innerHTML = `
      <div class="stage-head">
        <div>
          <h2 class="stage-title">CARI ANIME</h2>
          <p class="stage-desc">Cari judul atau jelajahi kategori anime.</p>
        </div>
      </div>
      <form class="bp-sp-search-row" id="animeSearchForm" style="margin-bottom:12px;">
        <input type="search" class="brutal-input" id="animeSearchInput" value="${escapeHtml(prefill)}" placeholder="Ketik judul anime (misal: Frieren, One Piece)..." />
        <button type="submit" class="btn btn-primary">CARI</button>
      </form>
      <div id="animeSearchResults"></div>
      <div id="animeCatsHost">
        ${ANIME_CATEGORIES.map(
          (cat, catIdx) => `
          <div class="bp-anime-cat-sec" style="--cat-i:${catIdx}" data-cat-sec="${cat.id}">
            <div class="bp-anime-cat-head">
              <strong>${escapeHtml(cat.label)}</strong>
              <button type="button" class="btn btn-sm bp-anime-cat-more" data-cat-more="${cat.id}" aria-label="Lihat semua ${escapeHtml(cat.label)}">&gt;</button>
            </div>
            <div class="bp-anime-hscroll" data-cat-row="${cat.id}">${renderAnimeRailSkeletonHtml(5)}</div>
          </div>
        `
        ).join("")}
      </div>
    `;

    const form = stageEl.querySelector("#animeSearchForm");
    const input = stageEl.querySelector("#animeSearchInput");
    const resEl = stageEl.querySelector("#animeSearchResults");
    const catsHost = stageEl.querySelector("#animeCatsHost");

    const loadCategories = async () => {
      for (const cat of ANIME_CATEGORIES) {
        const rowEl = stageEl.querySelector(`[data-cat-row="${cat.id}"]`);
        if (!rowEl || !rowEl.isConnected) return;
        try {
          const data = await requestAnimeApi("category", { category: cat.id, page: 1 });
          const list = (data.items || []).slice(0, 10);
          if (!rowEl.isConnected) return;
          rowEl.innerHTML = list
            .map(
              (it, idx) => `
              <button type="button" class="bp-anime-card bp-anime-hcard" style="--i:${Math.min(idx, 8)}" data-anime-url="${escapeHtml(it.url)}" data-anime-title="${escapeHtml(it.title)}" data-anime-thumb="${escapeHtml(it.thumbnail || "")}">
                <div class="bp-anime-poster-wrap">
                  ${it.thumbnail
                    ? `<img class="bp-anime-poster" data-src="${escapeHtml(getPosterUrl(it.thumbnail))}" alt="${escapeHtml(it.title)}" referrerpolicy="no-referrer" decoding="async" />`
                    : `<span class="bp-anime-poster-fallback">ANIME</span>`}
                  ${it.episode ? `<span class="bp-anime-ep-badge">${escapeHtml(it.episode)}</span>` : ""}
                </div>
                <div class="bp-anime-card-body">
                  <strong class="bp-anime-title">${escapeHtml(it.title)}</strong>
                  ${it.day ? `<span class="bp-anime-sub">${escapeHtml(it.day)}</span>` : ""}
                </div>
              </button>
            `
            )
            .join("");
          hydratePosters(rowEl);
        } catch {
          if (rowEl.isConnected) {
            rowEl.innerHTML = `<div class="alert alert-error" style="width:100%;">Gagal memuat ${escapeHtml(cat.label)}.</div>`;
          }
        }
      }
    };

    catsHost?.addEventListener("click", (e) => {
      const more = e.target.closest("[data-cat-more]");
      if (more) showCategoryFull(more.dataset.catMore, 1);
    });

    const run = async (q) => {
      const clean = String(q || "").trim();
      if (!clean) {
        if (catsHost) catsHost.hidden = false;
        resEl.innerHTML = "";
        return;
      }
      if (catsHost) catsHost.hidden = true;
      lastQuery = clean;
      resEl.innerHTML = renderAnimeSkeletonHtml(6);
      try {
        const data = await requestAnimeApi("search", { q: clean });
        resEl.innerHTML = renderCardsHtml(data.items || [], `Anime "${clean}" tidak ditemukan.`);
        hydratePosters(resEl);
      } catch (err) {
        resEl.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal mencari anime.")}</div>`;
      }
    };

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      run(input.value);
    });
    input?.addEventListener("input", () => {
      if (!input.value.trim()) {
        if (catsHost) catsHost.hidden = false;
        resEl.innerHTML = "";
      }
    });
    if (prefill) run(prefill);
    else loadCategories();
  }

  function showHistory() {
    setView("history");
    const list = loadHistory();
    stageEl.innerHTML = `
      <div class="stage-head">
        <div>
          <h2 class="stage-title">RIWAYAT ANIME</h2>
          <p class="stage-desc">Anime yang baru saja kamu tonton.</p>
        </div>
        ${list.length ? `<button type="button" class="btn btn-sm" id="animeClearHistBtn">Bersihkan</button>` : ""}
      </div>
      ${renderCardsHtml(list, "Belum ada riwayat tontonan anime.")}
    `;
    hydratePosters(stageEl);
    stageEl.querySelector("#animeClearHistBtn")?.addEventListener("click", () => {
      localStorage.removeItem(ANIME_HISTORY_KEY);
      showHistory();
    });
  }

  async function showDetail(url, fallbackMeta = {}) {
    setView("detail");
    epPage = 1;
    stageEl.innerHTML = `
      <div class="tool-topbar">
        <button type="button" class="btn btn-sm" id="animeBackListBtn">← Kembali</button>
        <span class="tag">DETAIL ANIME</span>
      </div>
      <div id="animeDetailBody">${renderAnimeDetailSkeletonHtml()}</div>
    `;
    stageEl.querySelector("#animeBackListBtn")?.addEventListener("click", () => returnToLastList());

    const body = stageEl.querySelector("#animeDetailBody");
    try {
      const data = await requestAnimeApi("detail", { url });
      currentAnime = data;
      saveHistory({
        url,
        title: data.title || fallbackMeta.title || "Anime",
        thumbnail: data.thumbnail || fallbackMeta.thumbnail || "",
        episode: `${(data.episodes || []).length} Eps`,
      });

      const renderDetailEpisodes = () => {
        const eps = data.episodes || [];
        const perPage = 20;
        const totalPages = Math.max(1, Math.ceil(eps.length / perPage));
        const slice = eps.slice((epPage - 1) * perPage, epPage * perPage);
        const thumbSrc = getPosterUrl(data.thumbnail);

        body.innerHTML = `
          <div class="bp-anime-detail-head">
            ${thumbSrc ? `<img class="bp-anime-detail-poster" src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(data.title)}" referrerpolicy="no-referrer" />` : ""}
            <div class="bp-anime-detail-meta">
              <h3 style="margin:0 0 6px;font-size:0.98rem;">${escapeHtml(data.title)}</h3>
              ${(data.info || []).slice(0, 4).map((line) => `<div class="bp-anime-info-line">${escapeHtml(line)}</div>`).join("")}
            </div>
          </div>
          ${data.synopsis ? `<p class="bp-anime-synopsis">${escapeHtml(data.synopsis)}</p>` : ""}
          <div class="bp-sp-queue-head" style="margin-top:12px;">DAFTAR EPISODE (${eps.length})</div>
          <div class="bp-anime-ep-list">
            ${slice
              .map(
                (ep, idx) => `
                <button type="button" class="bp-quran-surah-row" style="--ep-i:${Math.min(idx, 14)}" data-watch-ep="${escapeHtml(ep.url)}">
                  <div class="bp-quran-surah-meta"><strong>${escapeHtml(ep.title)}</strong></div>
                  <span class="tag">TONTON</span>
                </button>
              `
              )
              .join("")}
          </div>
          ${totalPages > 1
            ? `<div class="bp-quran-pager">
                <button type="button" class="btn btn-sm bp-quran-page-btn" id="epPrevBtn" ${epPage <= 1 ? "disabled" : ""}>&lt;</button>
                <span class="tag">${epPage} / ${totalPages}</span>
                <button type="button" class="btn btn-sm bp-quran-page-btn" id="epNextBtn" ${epPage >= totalPages ? "disabled" : ""}>&gt;</button>
              </div>`
            : ""}
        `;

        body.querySelector("#epPrevBtn")?.addEventListener("click", () => {
          epPage--;
          renderDetailEpisodes();
        });
        body.querySelector("#epNextBtn")?.addEventListener("click", () => {
          epPage++;
          renderDetailEpisodes();
        });
      };

      renderDetailEpisodes();
    } catch (err) {
      body.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal memuat detail anime.")}</div>`;
    }
  }

  async function showWatch(epUrl) {
    setView("watch");
    stageEl.innerHTML = `
      <div class="tool-topbar">
        <button type="button" class="btn btn-sm" id="animeBackDetailBtn">← Daftar Episode</button>
        <span class="tag">STREAMING</span>
      </div>
      <div id="animeWatchBody">${renderAnimeWatchSkeletonHtml()}</div>
    `;
    stageEl.querySelector("#animeBackDetailBtn")?.addEventListener("click", () => {
      if (currentAnime?.url) showDetail(currentAnime.url);
      else showOngoing(ongoingPage);
    });

    const body = stageEl.querySelector("#animeWatchBody");
    try {
      const data = await requestAnimeApi("episode", { url: epUrl });

      const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
      const useDirectNative = isNative && data.streamUrl && !/googlevideo\.com/i.test(data.streamUrl);
      const videoSrc = data.streamUrl
        ? (useDirectNative ? data.streamUrl : `${API_BASE}/api/media?${new URLSearchParams({ url: data.streamUrl }).toString()}`)
        : "";

      const playerHtml = videoSrc
        ? `<video class="video-preview" id="animeStreamVideo" src="${escapeHtml(videoSrc)}" controls autoplay playsinline preload="auto"></video>`
        : data.embedUrl
          ? (isNative && /desustream\./i.test(data.embedUrl)
            ? `<div class="alert alert-info" style="display:flex;flex-direction:column;gap:10px;">
                <span>Player tidak mendukung embed di dalam aplikasi (diblokir CSP).</span>
                <a class="btn btn-primary btn-sm" href="${escapeHtml(data.embedUrl)}" target="_blank" rel="noopener noreferrer">Buka Player di Browser ↗</a>
              </div>`
            : `<div class="bp-anime-iframe-wrap"><iframe src="${escapeHtml(data.embedUrl)}" allowfullscreen frameborder="0"></iframe></div>`)
          : `<div class="alert alert-error">Stream tidak tersedia untuk episode ini.</div>`;

      const isDownloaded = loadAnimeDownloads().some((d) => d.episodeUrl === epUrl);

      body.innerHTML = `
        <h3 style="margin:0 0 10px;font-size:0.92rem;">${escapeHtml(data.title || "Streaming Anime")}</h3>
        ${playerHtml}
        <div class="bp-anime-ep-nav">
          <button type="button" class="btn btn-sm" id="watchPrevEpBtn" ${data.prevUrl ? "" : "disabled"}>← Episode Sebelumnya</button>
          <button type="button" class="btn btn-sm btn-primary" id="watchNextEpBtn" ${data.nextUrl ? "" : "disabled"}>Episode Berikutnya →</button>
        </div>
        ${data.streamUrl
          ? `<div style="margin-top:8px;">
               <button type="button" class="btn btn-sm btn-primary" id="animeDownloadEpBtn" style="width:100%;">
                 ${isDownloaded ? "✓ TERSIMPAN DI DOWNLOAD ANIME" : "↓ DOWNLOAD EPISODE"}
               </button>
               <div id="animeDownloadProg" style="margin-top:6px;"></div>
             </div>`
          : ""}
        ${(data.downloads || []).length
          ? `<div class="bp-sp-queue-head" style="margin-top:12px;">LINK UNDUH EKSTERNAL</div>
             <div class="dl-list">${data.downloads.map((d) => `<a class="btn btn-sm" href="${escapeHtml(d.url)}" target="_blank" rel="noopener">${escapeHtml(d.quality)} (${escapeHtml(d.host)})</a>`).join("")}</div>`
          : ""}
      `;

      const vid = body.querySelector("#animeStreamVideo");
      if (vid) {
        vid.addEventListener("error", () => {
          if (data.embedUrl && !isNative && vid.isConnected) {
            const wrap = vid.closest(".bp-video-player") || vid;
            wrap.outerHTML = `<div class="bp-anime-iframe-wrap"><iframe src="${escapeHtml(data.embedUrl)}" allowfullscreen frameborder="0"></iframe></div>`;
          }
        }, { once: true });
        upgradeVideoPlayer?.(vid);
        vid.play?.().catch(() => {});
      }

      body.querySelector("#watchPrevEpBtn")?.addEventListener("click", () => data.prevUrl && showWatch(data.prevUrl));
      body.querySelector("#watchNextEpBtn")?.addEventListener("click", () => data.nextUrl && showWatch(data.nextUrl));

      const dlBtn = body.querySelector("#animeDownloadEpBtn");
      const dlProg = body.querySelector("#animeDownloadProg");
      dlBtn?.addEventListener("click", async () => {
        if (!data.streamUrl) return;
        dlBtn.disabled = true;
        dlBtn.textContent = "MENGUNDUH...";
        const safeName = `${(data.title || "anime-episode").replace(/[^a-z0-9_-]+/gi, "-").slice(0, 64)}.mp4`;
        const thumbFilename = currentAnime?.thumbnail ? `anime-${Date.now()}.jpg` : "";
        try {
          const result = await downloadMediaFile({
            API_BASE,
            remoteUrl: data.streamUrl,
            mediaType: "video",
            filename: safeName,
            onProgress: (p) => {
              if (dlProg) dlProg.innerHTML = renderProgressHtml({ label: "Mengunduh Episode...", ...p });
            },
          });
          if (currentAnime?.thumbnail && thumbFilename) {
            cacheOfflineThumb(API_BASE, currentAnime.thumbnail, thumbFilename).catch(() => {});
          }
          saveAnimeDownload({
            episodeUrl: epUrl,
            animeUrl: currentAnime?.url || "",
            animeTitle: currentAnime?.title || data.title || "Anime",
            episodeTitle: data.title || "Episode",
            thumbnail: currentAnime?.thumbnail || "",
            thumbFilename,
            filename: safeName,
            streamUrl: data.streamUrl,
            nativePath: result?.nativePath || "",
            nativeUri: result?.nativeUri || "",
          });
          dlBtn.textContent = "✓ TERSIMPAN DI DOWNLOAD ANIME";
          if (dlProg) dlProg.innerHTML = `<div class="alert alert-info">Episode disimpan di tab Download Anime (terpisah dari Galeri).</div>`;
        } catch (dlErr) {
          dlBtn.disabled = false;
          dlBtn.textContent = "↓ DOWNLOAD EPISODE";
          if (dlProg) dlProg.innerHTML = `<div class="alert alert-error">${escapeHtml(dlErr?.message || "Gagal mengunduh episode.")}</div>`;
        }
      });
    } catch (err) {
      body.innerHTML = `<div class="alert alert-error">${escapeHtml(err?.message || "Gagal memuat episode.")}</div>`;
    }
  }

  stageEl.addEventListener("click", (e) => {
    const card = e.target.closest("[data-anime-url]");
    if (card) {
      showDetail(card.dataset.animeUrl, {
        title: card.dataset.animeTitle,
        thumbnail: card.dataset.animeThumb,
      });
      return;
    }
    const epBtn = e.target.closest("[data-watch-ep]");
    if (epBtn) {
      showWatch(epBtn.dataset.watchEp);
    }
  });

  showOngoing(1);

  async function showDownloads() {
    setView("downloads");
    const list = loadAnimeDownloads();
    stageEl.innerHTML = `
      <div class="stage-head">
        <div>
          <h2 class="stage-title">DOWNLOAD ANIME</h2>
          <p class="stage-desc">Anime yang sudah diunduh, terpisah dari Galeri utama.</p>
        </div>
        ${list.length ? `<button type="button" class="btn btn-sm" id="animeClearDlBtn">Bersihkan</button>` : ""}
      </div>
      <div id="animeDlHost">
        ${!list.length
          ? `<div class="alert alert-info">Belum ada anime yang diunduh. Buka episode lalu tekan "Download Episode".</div>`
          : `<div class="bp-anime-ep-list">
              ${list
                .map(
                  (d, idx) => `
                  <div class="bp-anime-dl-row" style="--ep-i:${Math.min(idx, 12)}" data-dl-ep="${escapeHtml(d.episodeUrl)}">
                    <img class="bp-anime-dl-thumb" data-dl-thumb="${escapeHtml(d.episodeUrl)}" alt="${escapeHtml(d.animeTitle || d.episodeTitle)}" />
                    <div class="bp-anime-dl-meta">
                      <strong>${escapeHtml(d.episodeTitle || d.animeTitle)}</strong>
                      <small>${escapeHtml(d.animeTitle || "")}</small>
                    </div>
                    <div class="bp-anime-dl-actions">
                      <button type="button" class="btn btn-sm btn-primary" data-play-dl="${escapeHtml(d.episodeUrl)}">TONTON</button>
                      <button type="button" class="btn btn-sm" data-del-dl="${escapeHtml(d.episodeUrl)}">HAPUS</button>
                    </div>
                  </div>
                `
                )
                .join("")}
            </div>`}
      </div>
      <div id="animeDlPlayerHost" style="margin-top:12px;"></div>
    `;

    // Resolve thumbnails offline-first, fallback to proxy
    for (const d of list) {
      const img = stageEl.querySelector(`[data-dl-thumb="${CSS.escape(d.episodeUrl)}"]`);
      if (!img) continue;
      resolveOfflineThumbSrc(API_BASE, d).then((src) => {
        if (!img.isConnected) return;
        const finalSrc = src || (d.thumbnail ? `${API_BASE}/api/media?${new URLSearchParams({ url: d.thumbnail }).toString()}` : "");
        if (finalSrc) img.src = finalSrc;
      });
    }

    stageEl.querySelector("#animeClearDlBtn")?.addEventListener("click", () => {
      localStorage.removeItem(ANIME_DOWNLOADS_KEY);
      showDownloads();
    });

    stageEl.querySelectorAll("[data-del-dl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        removeAnimeDownload(btn.dataset.delDl);
        showDownloads();
      });
    });

    stageEl.querySelectorAll("[data-play-dl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = loadAnimeDownloads().find((x) => x.episodeUrl === btn.dataset.playDl);
        const playerHost = stageEl.querySelector("#animeDlPlayerHost");
        if (!entry || !playerHost) return;
        const cap = window.Capacitor;
        const offlineSrc = entry.nativeUri && typeof cap?.convertFileSrc === "function"
          ? cap.convertFileSrc(entry.nativeUri)
          : entry.nativeUri || "";
        const src = offlineSrc || (entry.streamUrl ? `${API_BASE}/api/media?${new URLSearchParams({ url: entry.streamUrl }).toString()}` : "");
        if (!src) {
          playerHost.innerHTML = `<div class="alert alert-error">Sumber video tidak tersedia.</div>`;
          return;
        }
        playerHost.innerHTML = `
          <div class="bp-sp-queue-head">MEMUTAR: ${escapeHtml(entry.episodeTitle)}</div>
          <video class="video-preview" id="animeOfflineVideo" src="${escapeHtml(src)}" autoplay playsinline preload="auto"></video>
        `;
        const vid = playerHost.querySelector("#animeOfflineVideo");
        if (vid) {
          upgradeVideoPlayer?.(vid);
          vid.play?.().catch(() => {});
          playerHost.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
    });
  }

  return {
    getView: () => view,
    switchNav(tab) {
      if (tab === "ongoing") showOngoing(1);
      else if (tab === "search") showSearch("");
      else if (tab === "downloads") showDownloads();
      else if (tab === "history") showHistory();
      else if (tab === "exit") onExit?.();
    },
    handleBack() {
      if (view === "watch" && currentAnime?.url) {
        showDetail(currentAnime.url);
        return true;
      }
      if (view === "detail") {
        returnToLastList();
        return true;
      }
      if (view === "search" || view === "category" || view === "downloads" || view === "history") {
        showOngoing(ongoingPage);
        return true;
      }
      return false;
    },
  };
}
