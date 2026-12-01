const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { fetchTikTok } = require("./tiktok");
const { fetchYouTube, fetchYouTubePlaylist } = require("./youtube");
const { fetchSpotify, fetchSpotifyPlaylist } = require("./spotify");
const { fetchInstagram } = require("./instagram");
const { fetchFacebook } = require("./facebook");
const { fetchCapCut } = require("./capcut");
const { fetchPinterest } = require("./pinterest");
const { fetchAio } = require("./aio");
const {
  fetchDouyin,
  fetchThreads,
  fetchReddit,
  fetchPixiv,
  fetchBilibili,
  fetchRednote,
} = require("./social");
const { synthesizeSpeech } = require("./tts");
const { fetchQuran } = require("./quran");
const { getOngoingAnime, getAnimeCategory, searchAnime, getAnimeDetail, getAnimeEpisode } = require("./anime");
const { searchComics, getComicDetail, getComicChapter } = require("./comic");

const { version: PKG_VERSION } = require("../package.json");
const MAX_BODY_BYTES = 64 * 1024;
const MEDIA_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const MD_AGENT = new https.Agent({ keepAlive: false, maxSockets: 3 });

// ponytail: Node fetch kena 403 di SigStick, https.request lolos. Upgrade path: tidak ada.
function fetchSigstickHtml(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { family: 4, timeout: 15000, headers: { "User-Agent": MEDIA_UA, Referer: "https://www.sigstick.com/" } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`SigStick HTTP ${res.statusCode}`));
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve(body));
      }
    );
    req.on("timeout", () => req.destroy(new Error("SigStick timeout")));
    req.on("error", reject);
  });
}

// ponytail: in-memory per-instance rate limiter (resets on serverless cold start; upgrade path: Vercel Firewall / Redis)
const rateBuckets = new Map();

function getClientIp(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(req, bucket, limit, windowMs = 60_000) {
  const now = Date.now();
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const key = `${bucket}:${getClientIp(req)}`;
  let entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 1, resetAt: now + windowMs };
    rateBuckets.set(key, entry);
    return { allowed: true, retryAfter: 0 };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

function isAllowedCaller(req) {
  const raw = req.headers.origin || req.headers.referer || "";
  if (!raw) return true; // Native APK / direct browser download
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    return (
      host === "blackpage-eta.vercel.app" ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      u.protocol === "capacitor:" // Capacitor APK WebView
    );
  } catch {
    return false;
  }
}

function getCorsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return "*";
  return isAllowedCaller(req) ? origin : "https://blackpage-eta.vercel.app";
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Range",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === "string") {
      return Promise.resolve(req.body ? JSON.parse(req.body) : {});
    }
    return Promise.resolve(req.body || {});
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        const err = new Error("Payload terlalu besar");
        err.statusCode = 413;
        return reject(err);
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error("JSON tidak valid");
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function isAllowedRemoteUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      host.startsWith("fe80:") ||
      host.startsWith("fc00:") ||
      host.startsWith("fd") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeFilename(name, fallback = "blackpage-media.mp4") {
  const cleaned = String(name || "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

async function searchItunesMusic(query) {
  const q = String(query || "").trim();
  if (!q || q.length > 160) {
    const err = new Error("Masukkan judul lagu atau artis.");
    err.statusCode = 400;
    throw err;
  }
  const url = `https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: "song", country: "ID", limit: "25" })}`;
  const response = await fetch(url, { headers: { "User-Agent": MEDIA_UA }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`iTunes HTTP ${response.status}`);
  const data = await response.json();
  return {
    results: (Array.isArray(data?.results) ? data.results : []).map((item) => ({
      id: String(item.trackId || item.collectionId || ""),
      title: item.trackName || "Untitled",
      artist: item.artistName || "Unknown artist",
      album: item.collectionName || "",
      cover: String(item.artworkUrl100 || "").replace("100x100", "600x600"),
      genre: item.primaryGenreName || "HITS",
      duration: Number.isFinite(item.trackTimeMillis) ? Math.round(item.trackTimeMillis / 1000) : 0,
      url: item.trackViewUrl || "",
      preview: item.previewUrl || "",
    })).filter((item) => item.title),
  };
}

function sendSvgPlaceholder(res) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400" width="300" height="400"><rect width="300" height="400" fill="#1B1B1F"/><rect x="16" y="16" width="268" height="368" fill="none" stroke="#FAF7F0" stroke-width="4"/><text x="150" y="206" text-anchor="middle" fill="#FAF7F0" font-family="sans-serif" font-weight="800" font-size="28" letter-spacing="4">KOMIK</text></svg>`;
  res.writeHead(200, {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Cache-Control": "public, max-age=300",
  });
  res.end(svg);
}

function proxyMedia(req, res, targetUrl, { download = false, filename = "", ref = "", fallback = false }, redirectsLeft = 5, retriesLeft = 2) {
  if (!isAllowedRemoteUrl(targetUrl)) {
    return sendJson(res, 400, { status: "error", message: "URL media tidak valid" });
  }

  const u = new URL(targetUrl);
  const lib = u.protocol === "https:" ? https : http;
  const host = u.hostname.toLowerCase();
  const isMd = /(?:^|\.)mangadex\.(?:org|network)$/i.test(host);
  const REFERER_MAP = [
    [/komiku\./i, "https://komiku.org/"],
    [/komikindo\./i, "https://komikindo.ch/"],
    [/bacakomik\./i, "https://bacakomik.my/"],
    [/kiryuu\./i, "https://v7.kiryuu.to/"],
    [/manhwaindo\./i, "https://www.manhwaindo.my/"],
    [/komikcast\./i, "https://komikcast.info/"],
    [/rapidsave\.com/i, "https://rapidsave.com/"],
    [/pximg\.net/i, "https://www.pixiv.net/"],
    [/bilivideo\.|bilibili\.com/i, "https://www.bilibili.com/"],
    [/xhscdn\.|xiaohongshu\.com/i, "https://www.xiaohongshu.com/"],
    [/douyinpic\.|iesdouyin\.com|snssdk\.com/i, "https://www.douyin.com/"],
  ];
  const matchedRef = REFERER_MAP.find(([re]) => re.test(host))?.[1];
  const safeCustomRef = ref && isAllowedRemoteUrl(ref) ? ref : "";
  const referer = isMd ? "https://mangadex.org/" : matchedRef || safeCustomRef || "https://ssstik.io/";
  const headers = {
    "User-Agent": isMd ? "blackpage/1.3.0" : MEDIA_UA,
  };
  if (ref !== "__none__") {
    headers.Referer = referer;
  }
  if (isMd) {
    headers.Accept = "image/avif,image/webp,image/*,*/*;q=0.8";
  }
  if (req.headers.range) headers.Range = req.headers.range;

  const upstream = lib.request(
    {
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: "GET",
      family: 4,
      ...(isMd && u.protocol === "https:" ? { agent: MD_AGENT } : {}),
      headers,
      timeout: 20000,
    },
    (upRes) => {
      // ponytail: cache Photon beda per query, dan IP server bisa kena blok. Kalau 403, device yang coba varian strip=all. Upgrade path: host gambar resmi alternatif / cache sendiri.
      if (upRes.statusCode === 403 && /^i\d+\.wp\.com$/i.test(host)) {
        upRes.resume();
        const alt = new URL(targetUrl);
        if (alt.searchParams.has("strip")) alt.searchParams.delete("strip");
        else alt.searchParams.set("strip", "all");
        res.writeHead(302, {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=3600",
          Location: alt.toString(),
        });
        return res.end();
      }
      if (upRes.statusCode === 403 && ref !== "__none__" && !isMd) {
        upRes.resume();
        return proxyMedia(req, res, targetUrl, { download, filename, ref: "__none__", fallback }, redirectsLeft);
      }
      if ([301, 302, 303, 307, 308].includes(upRes.statusCode) && upRes.headers.location) {
        upRes.resume();
        if (redirectsLeft <= 0) {
          if (fallback) return sendSvgPlaceholder(res);
          return sendJson(res, 502, { status: "error", message: "Terlalu banyak redirect" });
        }
        const nextUrl = upRes.headers.location.startsWith("http")
          ? upRes.headers.location
          : `${u.protocol}//${u.host}${upRes.headers.location}`;
        return proxyMedia(req, res, nextUrl, { download, filename, ref, fallback }, redirectsLeft - 1);
      }

      let contentType = upRes.headers["content-type"] || "application/octet-stream";
      if (fallback && ((upRes.statusCode || 200) >= 400 || /^text\/html/i.test(contentType))) {
        upRes.resume();
        return sendSvgPlaceholder(res);
      }
      if (!download && contentType === "application/octet-stream") {
        contentType = /\.mp3|\/ssstik\/m\//i.test(targetUrl) ? "audio/mpeg" : "video/mp4";
      }

      const outHeaders = {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": contentType,
      };
      if (upRes.headers["accept-ranges"]) {
        outHeaders["Accept-Ranges"] = upRes.headers["accept-ranges"];
      } else if (upRes.headers["content-length"]) {
        outHeaders["Accept-Ranges"] = "bytes";
      }
      if (upRes.headers["content-length"]) {
        outHeaders["Content-Length"] = upRes.headers["content-length"];
      }
      if (upRes.headers["content-range"]) {
        outHeaders["Content-Range"] = upRes.headers["content-range"];
      }
      if (download) {
        const safeName = sanitizeFilename(filename);
        outHeaders["Content-Disposition"] = `attachment; filename="${safeName}"`;
      }

      res.writeHead(upRes.statusCode || 200, outHeaders);
      upRes.pipe(res);
    }
  );

  upstream.on("timeout", () => {
    upstream.destroy(new Error("Media timeout"));
  });
  upstream.on("error", (err) => {
    if (!res.headersSent) {
      if (retriesLeft > 0 && !download) {
        return setTimeout(
          () => proxyMedia(req, res, targetUrl, { download, filename, ref, fallback }, redirectsLeft, retriesLeft - 1),
          250
        );
      }
      if (fallback) return sendSvgPlaceholder(res);
      sendJson(res, 502, { status: "error", message: err.message || "Gagal memuat media" });
    } else {
      res.destroy();
    }
  });
  req.on("close", () => upstream.destroy());
  upstream.end();
}

async function handleApiRequest(req, res) {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const { pathname, searchParams } = urlObj;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": getCorsOrigin(req),
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Range",
    });
    res.end();
    return true;
  }

  if (pathname === "/favicon.ico" && req.method === "GET") {
    res.writeHead(204);
    res.end();
    return true;
  }

  if (pathname === "/api/health" && req.method === "GET") {
    sendJson(res, 200, { ok: true, service: "blackpage", version: PKG_VERSION });
    return true;
  }

  if (pathname === "/api/ota/manifest" && req.method === "GET") {
    const publicDir = path.join(__dirname, "..", "public");
    let meta = { version: PKG_VERSION, notes: [] };
    try {
      const raw = fs.readFileSync(path.join(publicDir, "ota.json"), "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.version === "string") {
        meta = {
          version: parsed.version,
          notes: Array.isArray(parsed.notes) ? parsed.notes.map(String) : [],
        };
      }
    } catch {}
    const files = [];
    const walk = (dir, prefix = "") => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name.endsWith(".map")) continue;
        const full = path.join(dir, entry.name);
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(full, rel);
        else if (entry.isFile()) {
          files.push({ path: rel, size: fs.statSync(full).size });
        }
      }
    };
    try {
      walk(publicDir);
    } catch {}
    sendJson(
      res,
      200,
      { ok: true, version: meta.version, notes: meta.notes, files },
      { "Cache-Control": "no-store" }
    );
    return true;
  }

  if (pathname === "/api/ota/file" && req.method === "GET") {
    const rel = String(searchParams.get("path") || "").replace(/^\/+/, "");
    const publicDir = path.resolve(__dirname, "..", "public");
    const target = path.resolve(publicDir, rel);
    if (!rel || !target.startsWith(publicDir + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      sendJson(res, 404, { ok: false, message: "File tidak ditemukan" });
      return true;
    }
    // Vercel's @vercel/node builder transpiles JS files in the function bundle
    // (ES modules become CommonJS), which breaks the OTA bundle in the WebView.
    // Redirect to the static asset so clients receive the original files.
    if (process.env.VERCEL) {
      const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim() ||
        process.env.VERCEL_PROJECT_PRODUCTION_URL ||
        process.env.VERCEL_URL;
      if (host) {
        const encodedPath = rel.split("/").map(encodeURIComponent).join("/");
        const ota = String(searchParams.get("ota") || "");
        const query = ota ? `?ota=${encodeURIComponent(ota)}` : "";
        res.writeHead(302, {
          Location: `https://${host}/${encodedPath}${query}`,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        });
        res.end();
        return true;
      }
    }
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(target).pipe(res);
    return true;
  }

  if (pathname.startsWith("/api/") && !isAllowedCaller(req)) {
    sendJson(res, 403, { status: "error", message: "Akses ditolak." });
    return true;
  }

  if (pathname === "/api/music/search" && req.method === "GET") {
    const rl = checkRateLimit(req, "music-search", 30);
    if (!rl.allowed) {
      sendJson(res, 429, { status: "error", message: "Terlalu banyak pencarian. Tunggu sebentar." }, { "Retry-After": String(rl.retryAfter) });
      return true;
    }
    try {
      sendJson(res, 200, await searchItunesMusic(searchParams.get("q")));
    } catch (err) {
      sendJson(res, err.statusCode || 502, { status: "error", message: err.message || "Pencarian lagu gagal." });
    }
    return true;
  }

  if (pathname === "/api/media" && req.method === "GET") {
    const rl = checkRateLimit(req, "media", 120);
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { status: "error", message: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi." },
        { "Retry-After": String(rl.retryAfter) }
      );
      return true;
    }
    const targetUrl = searchParams.get("url") || "";
    const download = searchParams.get("download") === "1";
    const filename = searchParams.get("filename") || "";
    const ref = searchParams.get("ref") || "";
    const fallback = searchParams.get("fallback") === "1";
    proxyMedia(req, res, targetUrl, { download, filename, ref, fallback });
    return true;
  }

  if (pathname === "/api/tts" && req.method === "GET") {
    const rl = checkRateLimit(req, "tts", 20);
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { status: "error", message: "Terlalu banyak permintaan TTS. Tunggu sebentar." },
        { "Retry-After": String(rl.retryAfter) }
      );
      return true;
    }
    const text = searchParams.get("text") || "";
    const lang = searchParams.get("lang") || "id";
    const download = searchParams.get("download") === "1";
    const filename = sanitizeFilename(searchParams.get("filename") || "blackpage_tts.mp3");
    try {
      const audioBuf = await synthesizeSpeech(text, lang);
      const headers = {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audioBuf.length),
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      };
      if (download) {
        headers["Content-Disposition"] = `attachment; filename="${filename}"`;
      }
      res.writeHead(200, headers);
      res.end(audioBuf);
    } catch (err) {
      sendJson(res, 400, { status: "error", message: err.message || "Gagal membuat audio TTS." });
    }
    return true;
  }

  const postRoutes = {
    "/api/tiktok": async (body) => fetchTikTok(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/youtube": async (body) =>
      fetchYouTube(typeof body.url === "string" ? body.url.trim() : "", {
        type: body.type,
        quality: body.quality,
      }),
    "/api/youtube/playlist": async (body) =>
      fetchYouTubePlaylist(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/spotify": async (body) => fetchSpotify(typeof body.q === "string" ? body.q.trim() : ""),
    "/api/quran": async (body) => fetchQuran({ surah: body.surah, ayat: body.ayat }),
    "/api/anime/ongoing": async (body) => getOngoingAnime(body.page),
    "/api/anime/category": async (body) => getAnimeCategory(body.category, body.page),
    "/api/anime/search": async (body) => searchAnime(typeof body.q === "string" ? body.q : ""),
    "/api/anime/detail": async (body) => getAnimeDetail(typeof body.url === "string" ? body.url : ""),
    "/api/anime/episode": async (body) => getAnimeEpisode(typeof body.url === "string" ? body.url : ""),
    "/api/sticker/home": async () => {
      const html = await fetchSigstickHtml("https://www.sigstick.com/");
      const m = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
      if (!m) throw new Error("Gagal membaca katalog SigStick.");
      const nd = JSON.parse(m);
      const pp = nd?.props?.pageProps || {};
      const seen = new Set();
      const packs = [];
      for (const p of [...(pp.featured || []), ...(pp.initialPacks || [])]) {
        if (!p?.id || seen.has(p.id)) continue;
        seen.add(p.id);
        packs.push({
          id: p.id,
          title: p.title || "Sticker Pack",
          author: p.author || "SigStick",
          coverUrl: p.cover?.url || p.stickers?.[0]?.url || "",
          packUrl: `https://www.sigstick.com/pack/${p.id}`,
          total: Array.isArray(p.stickers) ? p.stickers.length : 0,
          stickers: (p.stickers || []).map((s, idx) => ({
            index: idx + 1,
            id: `${p.id}_${idx}`,
            url: s.url,
            format: /\.webp(?:\?|$)/i.test(s.url) ? "webp" : "png",
          })).filter((s) => s.url),
        });
      }
      return { status: true, packs };
    },
    "/api/sticker/get": async (body) => {
      const target = typeof body.url === "string" ? body.url.trim() : "";
      if (/^https?:\/\/(?:www\.)?sigstick\.com\/pack\//i.test(target)) {
        const html = await fetchSigstickHtml(target);
        const m = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
        const nd = m ? JSON.parse(m) : null;
        const p = nd?.props?.pageProps?.pack || nd?.props?.pageProps?.initialPack || null;
        if (p?.stickers?.length) {
          return {
            status: true,
            result: {
              pack: {
                id: p.id || "",
                title: p.title || "SigStick Pack",
                creator: p.author || "SigStick",
                cover_url: p.cover?.url || p.stickers[0]?.url || "",
                share_url: target,
              },
              stats: { total_stickers: p.stickers.length },
              stickers: p.stickers.map((s, idx) => ({
                index: idx + 1,
                id: `${p.id || "sig"}_${idx}`,
                url: s.url,
                format: /\.webp(?:\?|$)/i.test(s.url) ? "webp" : "png",
              })).filter((s) => s.url),
            },
          };
        }
        const imgUrls = [...new Set(html.match(/https:\/\/cdn2\.cdnstep\.com\/[^"'\s<>]+?\/\d+-\d+\.(?:png|webp)/gi) || [])];
        if (!imgUrls.length) throw new Error("Sticker tidak ditemukan di pack SigStick ini.");
        return {
          status: true,
          result: {
            pack: {
              id: "",
              title: html.match(/<title>([^<]+)<\/title>/i)?.[1]?.replace(/\s*\|.*$/, "").trim() || "SigStick Pack",
              creator: "SigStick",
              cover_url: imgUrls[0],
              share_url: target,
            },
            stats: { total_stickers: imgUrls.length },
            stickers: imgUrls.map((u, idx) => ({
              index: idx + 1,
              id: `sig_${idx}`,
              url: u,
              format: /\.webp(?:\?|$)/i.test(u) ? "webp" : "png",
            })),
          },
        };
      }
      if (!target || !/^https?:\/\/(?:www\.)?sticker\.ly\//i.test(target)) {
        const err = new Error("Masukkan URL SigStick (sigstick.com/pack/...) atau Sticker.ly");
        err.statusCode = 400;
        throw err;
      }
      const res = await fetch(`https://api.nexadev.my.id/api/stickerget?url=${encodeURIComponent(target)}`, {
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`Sticker API HTTP ${res.status}`);
      return res.json();
    },
    "/api/amfinder/explore": async () => {
      const res = await fetch("https://amfinder.web.id/api/explore?limit=60", {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`AMFinder HTTP ${res.status}`);
      const data = await res.json();
      const items = (Array.isArray(data?.items) ? data.items : []).map((it) => {
        const id = String(it.id || "");
        const rawPlay = String(it.playUrl || "");
        const playUrl = rawPlay.startsWith("/")
          ? `https://amfinder.web.id${rawPlay}`
          : rawPlay || (id ? `https://amfinder.web.id/api/video/${id}` : "");
        return {
          id,
          url: String(it.url || ""),
          title: String(it.title || "Preset Alight Motion"),
          author: String(it.author || "@creator"),
          avatar: String(it.avatar || ""),
          thumb: String(it.thumb || ""),
          playUrl,
          presetUrl: id
            ? `https://amfinder.web.id/preset/tiktok/${encodeURIComponent(id)}`
            : "https://amfinder.web.id/search",
          platform: String(it.platform || "TikTok"),
          presetType: String(it.presetType || "xml").toLowerCase(),
          presetCount: Number(it.presetCount || 1),
          views: Number(it.views || 0),
          likes: Number(it.likes || 0),
        };
      });
      return { ok: true, items };
    },
    "/api/amfinder/preset": async (body) => {
      const targetUrl = typeof body.url === "string" ? body.url.trim() : "";
      let videoId =
        (typeof body.id === "string" && body.id.trim()) ||
        (targetUrl.match(/\/video\/(\d+)/) || [])[1] ||
        "";
      if (!targetUrl || !/^https?:\/\/(?:[a-z0-9-]+\.)?tiktok\.com\//i.test(targetUrl)) {
        const err = new Error("Masukkan link video TikTok yang valid (tiktok.com / vt.tiktok.com).");
        err.statusCode = 400;
        throw err;
      }

      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const LINK_RE =
        /https?:\/\/(?:alight\.link|alightcreative\.com|drive\.google\.com|mediafire\.com|sfile\.mobi|mega\.nz|t\.me|linktr\.ee|bit\.ly)[^\s"'<>)\]]+/gi;
      const extractLinks = (entries) => {
        const seen = new Set();
        const out = [];
        for (const entry of entries) {
          const matches = entry.text.match(LINK_RE) || [];
          for (const raw of matches) {
            const clean = raw.replace(/[.,;!?]+$/, "");
            if (seen.has(clean)) continue;
            seen.add(clean);
            let kind = "LINK";
            if (/alight\.link|alightcreative\.com/i.test(clean)) kind = "5MB";
            else if (/drive\.google\.com|mediafire\.com|sfile\.mobi|mega\.nz/i.test(clean)) kind = "XML";
            else if (/t\.me/i.test(clean)) kind = "TELEGRAM";
            out.push({ url: clean, kind, author: entry.author, context: entry.text.slice(0, 220) });
          }
        }
        return out;
      };

      const texts = [];
      let videoMeta = null;
      let caption = "";

      // If videoId is missing (e.g. vt.tiktok.com short link), fetch video info first to resolve id + caption
      if (!videoId) {
        const infoRes = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(targetUrl)}`, {
          signal: AbortSignal.timeout(12000),
        })
          .then((r) => r.json())
          .catch(() => null);
        const d = infoRes?.data;
        if (d) {
          videoId = String(d.id || "");
          caption = String(d.title || "");
          videoMeta = {
            id: videoId,
            title: caption || "Video TikTok",
            author: d.author?.unique_id ? `@${d.author.unique_id}` : "@tiktok",
            thumb: String(d.cover || d.origin_cover || ""),
            playUrl: String(d.play || ""),
            views: Number(d.play_count || 0),
          };
          if (caption) texts.push({ author: d.author?.unique_id || "caption", text: caption });
        }
        await sleep(1050);
      }

      const comRes = await fetch(
        `https://www.tikwm.com/api/comment/list?url=${encodeURIComponent(targetUrl)}&count=50`,
        { signal: AbortSignal.timeout(12000) }
      )
        .then((r) => r.json())
        .catch(() => null);

      const topComments = Array.isArray(comRes?.data?.comments) ? comRes.data.comments : [];
      for (const c of topComments) {
        if (c?.text) texts.push({ author: c.user?.unique_id || "user", text: String(c.text) });
      }

      let presetLinks = extractLinks(texts);

      if (!presetLinks.length && videoId) {
        const replyCandidates = topComments
          .filter((c) => Number(c.reply_total || c.reply_count || 0) > 0 && c.id)
          .sort((a, b) => {
            const score = (x) =>
              (/preset|5mb|xml|link|salin|tautan/i.test(x.text || "") ? 2 : 0) +
              (Number(x.reply_total || 0) > 0 ? 1 : 0);
            return score(b) - score(a);
          })
          .slice(0, 3);

        for (const c of replyCandidates) {
          await sleep(1050);
          const rr = await fetch(
            `https://www.tikwm.com/api/comment/reply?video_id=${encodeURIComponent(videoId)}&comment_id=${encodeURIComponent(c.id)}&count=20`,
            { signal: AbortSignal.timeout(10000) }
          )
            .then((r) => r.json())
            .catch(() => null);
          const list = Array.isArray(rr?.data?.comments) ? rr.data.comments : [];
          for (const r of list) {
            if (r?.text) texts.push({ author: r.user?.unique_id || "user", text: String(r.text) });
          }
          presetLinks = extractLinks(texts);
          if (presetLinks.some((x) => x.kind === "5MB" || x.kind === "XML")) break;
        }
      }

      if (!presetLinks.length && !videoMeta) {
        await sleep(1050);
        const infoRes = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(targetUrl)}`, {
          signal: AbortSignal.timeout(10000),
        })
          .then((r) => r.json())
          .catch(() => null);
        const d = infoRes?.data;
        if (d) {
          caption = String(d.title || "");
          videoMeta = {
            id: String(d.id || videoId),
            title: caption || "Video TikTok",
            author: d.author?.unique_id ? `@${d.author.unique_id}` : "@tiktok",
            thumb: String(d.cover || d.origin_cover || ""),
            playUrl: String(d.play || ""),
            views: Number(d.play_count || 0),
          };
          if (caption) {
            texts.unshift({ author: d.author?.unique_id || "caption", text: caption });
            presetLinks = extractLinks(texts);
          }
        }
      }

      return {
        ok: true,
        caption,
        video: videoMeta,
        presetLinks,
      };
    },
    "/api/spotify/playlist": async (body) =>
      fetchSpotifyPlaylist(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/instagram": async (body) =>
      fetchInstagram(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/facebook": async (body) =>
      fetchFacebook(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/capcut": async (body) => fetchCapCut(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/pinterest": async (body) =>
      fetchPinterest(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/douyin": async (body) => fetchDouyin(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/threads": async (body) => fetchThreads(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/reddit": async (body) => fetchReddit(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/pixiv": async (body) => fetchPixiv(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/bilibili": async (body) => fetchBilibili(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/rednote": async (body) => fetchRednote(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/aio": async (body) => fetchAio(typeof body.url === "string" ? body.url.trim() : ""),
    "/api/comic/search": async (body) =>
      searchComics(
        typeof body.q === "string" ? body.q : "",
        typeof body.server === "string" ? body.server : "auto",
        body.page,
        typeof body.lang === "string" ? body.lang : "id"
      ),
    "/api/comic/detail": async (body) =>
      getComicDetail(
        typeof body.url === "string" ? body.url : "",
        typeof body.lang === "string" ? body.lang : "id"
      ),
    "/api/comic/read": async (body) => getComicChapter(typeof body.url === "string" ? body.url : ""),
  };

  if (postRoutes[pathname] && req.method === "POST") {
    const rl = checkRateLimit(req, "api", 30);
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { status: "error", message: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi." },
        { "Retry-After": String(rl.retryAfter) }
      );
      return true;
    }
    try {
      const body = await readJsonBody(req);
      const result = await postRoutes[pathname](body);
      sendJson(res, 200, result);
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, {
        status: "error",
        message: err.message || "Gagal memproses permintaan",
      });
    }
    return true;
  }

  if (pathname.startsWith("/api/")) {
    sendJson(res, 404, { status: "error", message: "Endpoint tidak ditemukan" });
    return true;
  }

  return false;
}

module.exports = {
  handleApiRequest,
  sendJson,
  isAllowedRemoteUrl,
  sanitizeFilename,
};
