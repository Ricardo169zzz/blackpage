// Spotify scraper — zero-dep Node.js stdlib only
// Track: adapted from SCRAPER_COFLYN/lib/spotify/spotidown (spotidown.app)
// Playlist: adapted from SCRAPER_COFLYN/lib/spotify/spotmate (spotimate.app)
const https = require("https");
const http = require("http");
const { fetchYouTube } = require("./youtube");

const REQUEST_TIMEOUT_MS = 20000;
const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

// --- HTTP helpers (zero-dep) ---

function request(method, url, { headers = {}, body = null, redirectsLeft = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const opts = {
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method,
      timeout: REQUEST_TIMEOUT_MS,
      headers,
    };
    const req = lib.request(opts, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error("Too many redirects"));
        const next = res.headers.location.startsWith("http")
          ? res.headers.location
          : new URL(res.headers.location, url).toString();
        return resolve(request(method === "POST" ? "GET" : method, next, { headers, redirectsLeft: redirectsLeft - 1 }));
      }
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, body: data })
      );
    });
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function parseCookies(setCookieArr) {
  return (setCookieArr || []).map((c) => c.split(";")[0]).join("; ");
}

// Extract all href links from raw HTML (no cheerio)
function extractLinks(html) {
  const links = [];
  const re = /href=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) links.push(m[1]);
  return links;
}

// Extract <input name="X" value="Y"> map from a form block
function extractFormInputs(formHtml) {
  const map = {};
  const re = /<input[^>]+name=["']([^"']+)["'][^>]+value=["']([^"']*)["']/gi;
  let m;
  while ((m = re.exec(formHtml)) !== null) map[m[1]] = m[2];
  // Also catch value before name
  const re2 = /<input[^>]+value=["']([^"']*)["'][^>]+name=["']([^"']+)["']/gi;
  while ((m = re2.exec(formHtml)) !== null) if (!map[m[2]]) map[m[2]] = m[1];
  return map;
}

// --- Spotify track (via spotidown.app) ---

async function fetchSpotifyTrackViaSpotidown(cleanUrl) {
  const baseHeaders = {
    "User-Agent": CHROME_UA,
    Accept: "application/json, text/javascript, */*; q=0.01",
    "X-Requested-With": "XMLHttpRequest",
    Referer: "https://spotidown.app/",
    Origin: "https://spotidown.app",
  };

  const r2 = await request("POST", "https://spotidown.app/action", {
    headers: { ...baseHeaders, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
    body: new URLSearchParams({ url: cleanUrl, "g-recaptcha-response": "dummy_token" }).toString(),
  });

  const cookies = parseCookies(r2.headers["set-cookie"]);
  let r2Data;
  try { r2Data = JSON.parse(r2.body); } catch { throw new Error("SpotiDown: respons tidak valid"); }
  if (!r2Data || r2Data.error) throw new Error(r2Data?.message || "SpotiDown gagal memproses URL");

  const html = r2Data.data || r2Data;
  if (typeof html !== "string" || !html.includes("<form")) throw new Error("Tidak ada track ditemukan");

  // Find all submitspurl forms
  const formBlocks = [];
  const formRe = /<form[^>]+name=["']submitspurl["'][^>]*>([\s\S]*?)<\/form>/gi;
  let fm;
  while ((fm = formRe.exec(html)) !== null) formBlocks.push(fm[0]);
  if (!formBlocks.length) throw new Error("Tidak ada track ditemukan dari SpotiDown");

  const isMultiTrack = formBlocks.length > 1;
  const tracks = formBlocks.map((fb, i) => {
    const inputs = extractFormInputs(fb);
    let meta = {};
    if (inputs.data) {
      try { meta = JSON.parse(Buffer.from(inputs.data, "base64").toString("utf-8")); } catch (_) {}
    }
    return {
      index: i + 1,
      title: meta.name || meta.title || "Spotify Track",
      artist: meta.artist || meta.singer || "",
      album: meta.album,
      thumbnail: meta.cover || "",
      track_url: meta.tid ? `https://open.spotify.com/track/${meta.tid}` : undefined,
      payload: {
        data: inputs.data || "",
        base: inputs.base || cleanUrl,
        token: inputs.token || "",
        "g-recaptcha-response": "dummy_token",
      },
    };
  });

  // Resolve download link for first track
  const first = tracks[0];
  const r3 = await request("POST", "https://spotidown.app/action/track", {
    headers: {
      ...baseHeaders,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Cookie: cookies,
    },
    body: new URLSearchParams(first.payload).toString(),
  });

  let r3Data;
  try { r3Data = JSON.parse(r3.body); } catch { r3Data = {}; }
  const dlHtml = r3Data.data || r3Data.html || "";
  const downloads = [];
  if (dlHtml) {
    for (const href of extractLinks(dlHtml)) {
      if (!href.startsWith("http") || href.includes("premium.html")) continue;
      const isCover = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(href) || href.includes("cover");
      if (!downloads.some((d) => d.url === href)) {
        downloads.push({ type: isCover ? "jpg" : "mp3", url: href });
      }
    }
  }
  if (!downloads.length) downloads.push({ type: "mp3", url: "https://spotidown.app/action/track", _fallback: true });

  return {
    status: "success",
    query: first.artist ? `${first.artist} - ${first.title}` : first.title,
    title: first.title,
    artist: first.artist || "Unknown Artist",
    album: first.album || null,
    cover: first.thumbnail || null,
    mp3Url: downloads.find((d) => d.type === "mp3")?.url || downloads[0].url,
  };
}

// --- Spotify track search (keep old nexadev endpoint as primary, spotidown as fallback) ---

function getJson(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.get(
      {
        hostname: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        timeout: REQUEST_TIMEOUT_MS,
        headers: { "User-Agent": "Blackpage/1.0", Accept: "application/json" },
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error("Too many redirects"));
          const next = res.headers.location.startsWith("http")
            ? res.headers.location
            : new URL(res.headers.location, url).toString();
          return resolve(getJson(next, redirectsLeft - 1));
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300)
            return reject(new Error(`Provider HTTP ${res.statusCode}`));
          try { resolve(JSON.parse(body)); } catch {
            reject(new Error("Respons API Spotify tidak valid"));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
  });
}

async function normalizeSpotifyUrl(raw) {
  let target = String(raw || "").trim();
  if (/^https?:\/\/(spotify\.link|spotify\.app\.link|open\.spotify\.com\/s\/)/i.test(target)) {
    try {
      const res = await request("GET", target, {
        headers: { "User-Agent": "WhatsApp/2.21.19.21 A" },
      });
      const ogMatch = res.body.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
      if (ogMatch?.[1]) target = ogMatch[1];
    } catch {}
  }
  try {
    const u = new URL(target);
    if (/^(open\.)?spotify\.com$/i.test(u.hostname)) {
      u.hostname = "open.spotify.com";
      u.pathname = u.pathname.replace(/^\/intl-[a-z-]+(?=\/)/i, "");
      u.search = "";
      return u.toString();
    }
  } catch {}
  return target.split("?")[0];
}

async function resolveSpotifyQuery(q) {
  if (!/^https?:\/\/(open\.)?spotify\.com\//i.test(q)) return q;
  try {
    const meta = await getJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(q)}`);
    if (meta && typeof meta.title === "string" && meta.title.trim()) return meta.title.trim();
  } catch {}
  return q;
}

async function findSpotifyTrackViaSearch(q) {
  try {
    const r = await request(
      "GET",
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`site:open.spotify.com/track ${q}`)}`,
      { headers: { "User-Agent": CHROME_UA, "Accept-Language": "id-ID,id;q=0.9,en;q=0.8" } }
    );
    const m = r.body.match(/open\.spotify\.com(?:%2F|\/)(?:intl-[a-z-]+\/)?track(?:%2F|\/)([A-Za-z0-9]{22})/i);
    if (m?.[1]) return `https://open.spotify.com/track/${m[1]}`;
  } catch {}
  return null;
}

async function searchMusicViaItunesAndYouTube(q) {
  let meta = null;
  try {
    const it = await getJson(
      `https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: "song", limit: "1", country: "ID" }).toString()}`
    );
    meta = it?.results?.[0] || null;
  } catch {}

  const refinedQ = meta?.trackName && meta?.artistName ? `${meta.trackName} ${meta.artistName}` : q;

  // 1. Try finding official Spotify track URL -> spotidown (works reliably on Vercel)
  const spUrl = await findSpotifyTrackViaSearch(refinedQ);
  if (spUrl) {
    try {
      const sp = await fetchSpotifyTrackViaSpotidown(spUrl);
      if (sp?.mp3Url && !sp.mp3Url.includes("spotidown.app/action/track")) {
        return {
          ...sp,
          title: meta?.trackName || sp.title,
          artist: meta?.artistName || sp.artist,
          album: meta?.collectionName || sp.album,
          cover: meta?.artworkUrl100 ? String(meta.artworkUrl100).replace("100x100", "600x600") : sp.cover,
          spotifyUrl: spUrl,
        };
      }
    } catch {}
  }

  // 2. Fallback: YouTube InnerTube search + fetchYouTube audio
  const ytSearch = await request("POST", "https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
    headers: { "Content-Type": "application/json", "User-Agent": CHROME_UA },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: "2.20241126.01.00", hl: "id", gl: "ID" } },
      query: `${refinedQ} audio`,
    }),
  });
  const idMatch = ytSearch.body.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
  if (!idMatch) throw new Error("Lagu tidak ditemukan");

  const yt = await fetchYouTube(`https://www.youtube.com/watch?v=${idMatch[1]}`, { type: "audio" });
  if (!yt?.downloadUrl) throw new Error("Gagal mengambil audio lagu");

  return {
    status: "success",
    query: q,
    title: meta?.trackName || yt.title || q,
    artist: meta?.artistName || "Music",
    album: meta?.collectionName || null,
    duration: null,
    year: meta?.releaseDate ? String(meta.releaseDate).slice(0, 4) : null,
    cover: meta?.artworkUrl100 ? String(meta.artworkUrl100).replace("100x100", "600x600") : (yt.thumbnail || null),
    spotifyUrl: null,
    mp3Url: yt.downloadUrl,
  };
}

async function fetchSpotify(query) {
  const rawQ = typeof query === "string" ? query.trim() : "";
  if (!rawQ || rawQ.length > 300) {
    const err = new Error("Masukkan judul lagu atau link Spotify");
    err.statusCode = 400;
    throw err;
  }

  const normalized = /^https?:\/\//i.test(rawQ) ? await normalizeSpotifyUrl(rawQ) : rawQ;

  // If it's a track URL, try spotidown directly
  let spotidownErr = null;
  if (/open\.spotify\.com\/track\//i.test(normalized)) {
    try {
      return await fetchSpotifyTrackViaSpotidown(normalized);
    } catch (e) {
      spotidownErr = e;
      // Fallthrough to search fallback
    }
  }

  const q = await resolveSpotifyQuery(normalized);
  try {
    return await searchMusicViaItunesAndYouTube(q);
  } catch { }

  try {
    const raw = await getJson(`https://api.nexadev.my.id/api/spotifyplay/?${new URLSearchParams({ q }).toString()}`);
    if (raw && raw.status === true && raw.data?.mp3_url) {
      const d = raw.data;
      return {
        status: "success",
        query: q,
        title: d.title || "Spotify Track",
        artist: d.artist || "Unknown Artist",
        album: d.album || null,
        duration: d.duration || null,
        year: d.year || null,
        cover: d.cover || null,
        spotifyUrl: d.spotify_url || null,
        mp3Url: d.mp3_url,
      };
    }
  } catch {}

  if (spotidownErr) {
    throw new Error(`Gagal mengambil lagu dari Spotify (${spotidownErr.message})`);
  }
  throw new Error("Lagu tidak ditemukan. Coba kata kunci lain.");
}

// --- Spotify playlist (via spotimate.app) ---

function isValidSpotifyPlaylistUrl(raw) {
  try {
    const u = new URL(raw);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      /^(open\.)?spotify\.com$/i.test(u.hostname) &&
      /\/playlist\//i.test(u.pathname)
    );
  } catch {
    return false;
  }
}

async function fetchSpotifyPlaylist(playlistUrl) {
  if (!isValidSpotifyPlaylistUrl(playlistUrl)) {
    const err = new Error("URL Playlist Spotify tidak valid");
    err.statusCode = 400;
    throw err;
  }

  const cleanUrl = playlistUrl.split("?")[0];
  const BASE = "https://spotimate.app";
  const ua = CHROME_UA;

  // Step 1: Get session cookies
  const r1 = await request("GET", `${BASE}/en1`, {
    headers: { "User-Agent": ua, Accept: "*/*" },
  });
  let cookies = parseCookies(r1.headers["set-cookie"]);

  // Step 2: Get token
  let token = "";
  try {
    const vRes = await request("POST", `${BASE}/api/userverify`, {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "User-Agent": ua,
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${BASE}/en1`,
        Origin: BASE,
        Cookie: cookies,
      },
      body: `url=${encodeURIComponent(cleanUrl)}`,
    });
    try { const vData = JSON.parse(vRes.body); if (vData?.token) token = vData.token; } catch {}
    const vCookies = parseCookies(vRes.headers["set-cookie"]);
    if (vCookies) cookies = cookies ? `${cookies}; ${vCookies}` : vCookies;
  } catch {}

  // Step 3: Fetch playlist data (multipart)
  const boundary = "----WebKitFormBoundary" + Math.random().toString(36).slice(2);
  const makeBody = (fields) => {
    let b = "";
    for (const [k, v] of Object.entries(fields)) {
      if (v != null) b += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
    }
    return b + `--${boundary}--\r\n`;
  };

  const actRes = await request("POST", `${BASE}/action`, {
    headers: {
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
      "User-Agent": ua,
      Referer: `${BASE}/en1`,
      Origin: BASE,
      Cookie: cookies,
    },
    body: makeBody({ url: cleanUrl, cftoken: token }),
  });

  let actData;
  try { actData = JSON.parse(actRes.body); } catch { throw new Error("Spotimate: respons tidak valid"); }
  if (!actData || actData.success === false) throw new Error(actData?.message || "Spotimate gagal memproses playlist");

  const html = actData.html || "";

  // Parse tracks from forms in HTML
  const formBlocks = [];
  const formRe = /<form[\s\S]*?<\/form>/gi;
  let fm;
  while ((fm = formRe.exec(html)) !== null) {
    const inputs = extractFormInputs(fm[0]);
    if (!inputs.data && !inputs.token) continue;
    let meta = {};
    if (inputs.data) {
      try { meta = JSON.parse(Buffer.from(inputs.data, "base64").toString()); } catch {}
    }
    formBlocks.push({
      title: meta.name || meta.title || "Spotify Track",
      artist: meta.artist || meta.singer || "",
      thumbnail: meta.cover || "",
      track_url: meta.tid ? `https://open.spotify.com/track/${meta.tid}` : undefined,
    });
  }

  if (!formBlocks.length) throw new Error("Tidak ada track ditemukan di playlist ini");

  // Extract playlist title/cover from HTML
  const titleMatch = html.match(/<h2[^>]*>([^<]+)<\/h2>/) || html.match(/<h3[^>]*>([^<]+)<\/h3>/);
  const coverMatch = html.match(/<img[^>]+src=["']([^"']+scdn\.co[^"']+)["']/i);

  return {
    status: "success",
    url: playlistUrl,
    title: titleMatch?.[1]?.trim() || "Spotify Playlist",
    cover: coverMatch?.[1] || null,
    tracks: formBlocks.map((t, i) => ({
      title: t.title,
      artists: t.artist,
      album: "",
      duration: "",
      cover: t.thumbnail || null,
      url: t.track_url || "",
    })),
  };
}

module.exports = { fetchSpotify, fetchSpotifyPlaylist, isValidSpotifyPlaylistUrl };
