// Instagram scraper — adapted from SCRAPER_COFLYN/lib/instagram/direct
// Strategy: scrape Instagram embed page directly (no third-party API, no dep)
const https = require("https");
const http = require("http");

const SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1";
const REQUEST_TIMEOUT_MS = 15000;

function getHtml(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.get(
      {
        hostname: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          "User-Agent": SAFARI_UA,
          Accept: "text/html,application/xhtml+xml,*/*",
          "Accept-Language": "en-US,en;q=0.9",
          ...opts.headers,
        },
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          const next = res.headers.location.startsWith("http")
            ? res.headers.location
            : new URL(res.headers.location, url).toString();
          return resolve(getHtml(next, opts));
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`Instagram HTTP ${res.statusCode}`));
          }
          resolve(body);
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
  });
}

function isValidInstagramUrl(raw) {
  try {
    const u = new URL(raw);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      /^(www\.|m\.)?(instagram\.com|instagr\.am)$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}

async function fetchInstagram(igUrl) {
  if (!isValidInstagramUrl(igUrl)) {
    const err = new Error("URL Instagram tidak valid");
    err.statusCode = 400;
    throw err;
  }

  const cleanUrl = igUrl.split("?")[0];
  const shortcodeMatch = cleanUrl.match(/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (!shortcodeMatch) {
    throw new Error("URL harus berupa post, reel, atau TV Instagram yang valid.");
  }

  const shortcode = shortcodeMatch[1];
  const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/captioned/`;

  const htmlText = await getHtml(embedUrl);

  // Parse shortcode_media JSON from embed page
  const unescaped = htmlText.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  const idx = unescaped.indexOf('"shortcode_media":');
  if (idx === -1) {
    throw new Error("Media tidak ditemukan di halaman Instagram. Mungkin akun private atau konten sudah dihapus.");
  }

  const start = idx + '"shortcode_media":'.length;
  let depth = 0;
  let end = -1;
  for (let i = start; i < unescaped.length; i++) {
    if (unescaped[i] === "{") depth++;
    else if (unescaped[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }

  if (end === -1) throw new Error("Gagal parsing data media Instagram.");

  const media = JSON.parse(unescaped.slice(start, end));
  const caption =
    media.edge_media_to_caption?.edges?.[0]?.node?.text ||
    `Instagram ${media.is_video ? "Video" : "Photo"} (${shortcode})`;

  const downloads = [];
  if (media.edge_sidecar_to_children?.edges?.length) {
    media.edge_sidecar_to_children.edges.forEach((edge, i) => {
      const n = edge.node;
      const mediaUrl = n.video_url || n.display_url;
      if (mediaUrl) downloads.push({ type: n.is_video ? "mp4" : "jpg", url: mediaUrl });
    });
  } else {
    const mediaUrl = media.video_url || media.display_url;
    if (mediaUrl) downloads.push({ type: media.is_video ? "mp4" : "jpg", url: mediaUrl });
  }

  if (!downloads.length) throw new Error("Tidak ada link media yang ditemukan.");

  return {
    status: "success",
    url: igUrl,
    items: downloads,
  };
}

module.exports = { fetchInstagram, isValidInstagramUrl };
