// Instagram scraper — adapted from SCRAPER_COFLYN/lib/instagram/indown
// Uses indown.net API, zero-dep Node.js stdlib only
const https = require("https");
const http = require("http");

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 20000;

function postRequest(host, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: host,
        path,
        method: "POST",
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          ...headers,
        },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode, body: data }));
      }
    );
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

// Extract href links from HTML fragment (no cheerio)
function extractDownloadLinks(html) {
  const links = [];
  const seen = new Set();
  // Match anchor tags with href
  const re = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = m[1];
    const text = m[2].replace(/<[^>]+>/g, "").trim();
    if (
      !href.startsWith("http") ||
      href.includes("indown.net") ||
      href.includes("play.google.com") ||
      seen.has(href)
    )
      continue;
    seen.add(href);
    // Detect type by text/href
    const upper = text.toUpperCase();
    const isVideo =
      upper.includes("VIDEO") ||
      upper.includes("MP4") ||
      upper.includes("REEL") ||
      /\.(mp4|mov|webm)(\?|$)/i.test(href);
    links.push({ type: isVideo ? "mp4" : "jpg", url: href });
  }
  return links;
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
  const payload = new URLSearchParams({
    q: cleanUrl,
    vt: "reel",
    t: "media",
    lang: "en",
    v: "v2",
  }).toString();

  const res = await postRequest("indown.net", "/api/ajaxSearch", payload, {
    "User-Agent": CHROME_UA,
    "X-Requested-With": "XMLHttpRequest",
    Origin: "https://indown.net",
    Referer: "https://indown.net/",
  });

  let json;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new Error("Respons API Instagram tidak valid");
  }

  if (!json || json.status !== "ok" || !json.data) {
    const rawMsg = String(json?.mess || "").replace(/<[^>]+>/g, "").trim();
    if (/private/i.test(rawMsg)) {
      throw new Error(
        "Akun Instagram ini bersifat private. Tidak dapat mengambil foto/video dari akun private."
      );
    }
    throw new Error(rawMsg || "Media Instagram tidak ditemukan");
  }

  const items = extractDownloadLinks(json.data);
  if (!items.length) {
    throw new Error("Tidak ada link media yang ditemukan");
  }

  return {
    status: "success",
    url: igUrl,
    items,
  };
}

module.exports = { fetchInstagram, isValidInstagramUrl };
