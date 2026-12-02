// Cover matching helpers (pure, no DOM) — shared by music player and tests.

export const PLACEHOLDER_ARTIST = /^(lokal|local|audio|music|unknown|unknown artist|offline audio|blackpage|spotify|mp3)$/i;

export function cleanSongTitle(title) {
  return String(title || "")
    .replace(/\s*[\(\[](?:[^\)\]]*)(official|lyric|audio|video|remaster|live|hd|hq|cover)(?:[^\)\]]*)[\)\]]/gi, "")
    .replace(/\s*-\s*(official|lyric|audio|video|remaster).*$/gi, "")
    .trim();
}

export function normSongText(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function titleMatchScore(query, candidate) {
  const a = normSongText(query);
  const b = normSongText(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (b.includes(a) || a.includes(b)) return 0.85;
  const words = a.split(" ").filter((w) => w.length > 2);
  if (!words.length) return 0;
  return (words.filter((w) => b.includes(w)).length / words.length) * 0.8;
}

export function pickBestCover(results, title, author) {
  let best = null;
  let bestScore = 0;
  for (const r of results || []) {
    let score = titleMatchScore(title, r?.trackName);
    if (author && normSongText(r?.artistName).includes(normSongText(author))) score += 0.15;
    if (score > bestScore) { bestScore = score; best = r; }
  }
  if (!best?.artworkUrl100 || bestScore < 0.5) return "";
  return String(best.artworkUrl100).replace("100x100", "600x600");
}
