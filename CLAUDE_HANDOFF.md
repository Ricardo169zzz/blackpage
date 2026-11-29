# Blackpage — Panduan Handoff & Cara Kerja (Untuk Agent / Model Berikutnya)

> **Versi APK:** `1.6.16` | **Versi OTA:** `1.6.18` | **Repo:** https://github.com/Ricardo169zzz/blackpage | **Web:** https://blackpage-eta.vercel.app  
> **Terakhir diperbarui:** 2026-11-30 (sesi OTA fix 1.6.18)

Dokumen ini merangkum aturan kerja, arsitektur terbaru, bug yang sudah diselesaikan, dan status repositori agar kolaborasi tetap konsisten tanpa perlu mengulang dari awal.

---

## 1. Gaya Komunikasi & Aturan Kerja

- **Bahasa**: Gunakan Bahasa Indonesia yang santai, jelas, teknis, dan langsung ke inti. User memanggil dengan "bre".
- **Prinsip Kode (Lazy Senior Dev)**:
  - **Zero-dependency** di backend (`server.js`, `lib/*.js`) dan vanilla ES Modules di frontend (`public/app.js`, `public/tools/*.js`). Jangan tambah package eksternal jika stdlib / platform native sudah cukup.
  - **UI & Layout Invariants**: Ikuti aturan di `GEMINI.md` (Bauhaus + Dark Manga, viewport terkunci di `.app-shell`, scroll hanya di `.workspace`, animasi GPU-only).
  - **Cache-Busting**: Setiap mengubah `public/styles.css`, `public/app.js`, atau modul di `public/tools/*.js`, naikkan query `?v=N` di `public/index.html`.
  - **Shell Windows (PowerShell 5.1)**: Jangan gunakan `&&` sebagai pemisah perintah. Gunakan titik koma (`;`).
  - **Git & Release**:
    - **Jangan** `git push` tanpa izin eksplisit user.
    - Untuk **OTA ringan** (tanpa APK baru): naikkan `UI_VERSION` di `public/app.js` + update `public/ota.json`, push ke `main` tanpa tag baru. User update via pop-up di dalam app.
    - Untuk **APK baru**: naikkan `APP_VERSION` di `public/app.js` + `version` di `package.json`, commit, buat tag `vX.Y.Z`, dan push tag → GitHub Actions akan build APK otomatis.
  - **Test sebelum push**: Selalu jalankan `npm test` di `e:\TOOLS OP`.

---

## 2. Arsitektur & Stack

```
e:\TOOLS OP\
├── server.js          # Dev server lokal (zero-dep Node.js)
├── api/
│   └── index.js       # Vercel serverless entry → lib/router.js
├── lib/
│   ├── router.js      # Router API utama (handle semua /api/* endpoint)
│   ├── anime.js       # Scraper Animasu + Otakudesu
│   ├── comic.js       # Scraper komik multi-server
│   ├── tts.js         # Text-to-Speech
│   ├── quran.js       # Al-Qur'an digital
│   └── ...
├── public/
│   ├── index.html     # Entry point (1 halaman, SPA vanilla)
│   ├── app.js         # Logika utama: routing, OTA, theme, back button
│   ├── styles.css     # Semua styling Bauhaus
│   └── tools/         # Satu file per tool/fitur
│       ├── amfinder.js, sticker.js, anime.js, comic.js, ...
│       ├── tiktok.js, youtube.js, spotify.js, instagram.js, ...
│       ├── bg-effects.js, intro.js, music-player.js, ...
│       └── download.js  # Shared: Capacitor Filesystem download
├── public/ota.json    # OTA manifest (versi, daftar file, changelog)
├── .github/workflows/
│   └── build-apk.yml  # GitHub Actions: inject API_BASE, build APK, MainActivity.java
├── package.json       # version = versi rilis saat ini
├── vercel.json        # CORS headers + routing Vercel
└── capacitor.config.json  # androidScheme: "http", webDir: "public"
```

### Hosting & Build:
- **Web:** Vercel, auto-deploy dari push ke `main`. URL: `https://blackpage-eta.vercel.app`
- **APK:** Capacitor 6, build via GitHub Actions saat tag `v*` di-push. Download dari GitHub Releases.
- **API_BASE di APK:** `window.TOOLS_OP_API_BASE` (inject build-apk.yml) → localStorage `tools_op_api_base_v1` → fallback `https://blackpage-eta.vercel.app` jika `Capacitor.isNativePlatform()`

---

## 3. Versioning & OTA

> **WAJIB BACA `OTA_RULES.md`** sebelum menyentuh OTA. Dokumen itu adalah
> sumber kebenaran; ringkasan di bawah hanya pengingat.

### Dua jenis update:

| Jenis | Kapan | Yang diubah | Cara deploy |
|-------|-------|-------------|-------------|
| **OTA ringan** | Bug fix UI/JS, fitur kecil | `UI_VERSION`, `public/ota.json`, `?v=N` di `index.html` | Push ke `main`, tanpa tag |
| **APK baru** | Breaking change, perubahan Capacitor/Android | `APP_VERSION`, `UI_VERSION`, `version` di `package.json`, + tag | `git push origin main vX.Y.Z` |

### OTA Flow (di APK):
1. App startup → fetch `manifest.version` dari `/api/ota/manifest`
2. Jika `manifest.version !== UI_VERSION` → tampilkan pop-up OTA Bauhaus (ID/EN, light/dark)
3. Client 1.6.18+ download dari **static asset** `${API_BASE}/${path}?ota=${version}`. Client lama (<= 1.6.16) memakai `/api/ota/file?path=...`, yang di Vercel **redirect 302 ke static asset**. Jangan sajikan `.js` OTA langsung dari Vercel Function — `@vercel/node` men-transpile-nya jadi CommonJS dan merusak WebView.
4. Semua file ditulis ke `ota-web/` via Capacitor Filesystem; validasi minimal `index.html` + `app.js` ada & size > 0
5. `nativeBridge.applyOtaPath()` → `clearCache(true)` → `setServerBasePath("ota-web")` → reload
6. **Boot watchdog**: `markOtaBootOk()` WAJIB dipanggil **inline di awal `<body>`** `public/index.html` dan lagi di akhir `public/app.js`. Timeout di APK 1.6.16 adalah **8 detik**. Jika tidak → `deleteRecursive("ota-web")` → rollback ke bundled web.

### Cara bump versi OTA:
1. Edit `UI_VERSION` di `public/app.js` (misal `"1.6.19"`)
2. Update manual `public/ota.json` (`version`, `notes`; array `files` hanya informasi — server walk `public/`)
3. Naikkan `?v=N` di `public/index.html`
4. `node --check public/app.js`; `npm test`; commit; push ke `main` — **jangan buat tag baru**
5. Verifikasi live: manifest versi baru, `/api/ota/file?path=app.js` → 302 → static, dan baris pertama `app.js` harus `import` (bukan `"use strict"`)

### Cara bump APK baru:
1. Edit `APP_VERSION` = `UI_VERSION` = `"X.Y.Z"` di `public/app.js`
2. Edit `"version": "X.Y.Z"` di `package.json`
3. `npm test` → commit → `git tag -a vX.Y.Z -m "Release vX.Y.Z"` → `git push origin main vX.Y.Z`

---

## 4. Keamanan & CORS

### `lib/router.js` — `isAllowedCaller()`:
Whitelist origin yang boleh mengakses API:
- `blackpage-eta.vercel.app` (produksi)
- `localhost` / `127.0.0.1` (dev lokal)
- `capacitor:` protocol (APK Android — **penting!**)

> ⚠️ Jika ada tool/endpoint yang error 403 di APK tapi OK di web, cek apakah `isAllowedCaller()` terpanggil sebelum endpoint OTA. OTA endpoint (`/api/ota/*`) harus diletakkan **sebelum** `isAllowedCaller` check di router.

### Media Proxy (`/api/media`):
- Support `Range` untuk video streaming
- Block SSRF: private IP ranges (10.x, 192.168.x, 127.x, dll)
- Fallback Content-Type: `video/mp4` / `audio/mpeg` jika upstream kirim `application/octet-stream`
- Jangan proxy URL `blogger.com/video.g` → kembalikan sebagai `embedUrl` (iframe), bukan direct stream

---

## 5. CSS Variables & Design Rules

### Variabel yang ADA di `:root` (light mode):
```css
--bg: #f4f1ea;
--surface: #faf7f0;
--ink: #141416;
--muted: #6b6860;
--accent: #d93829;
--border: 2.5px solid var(--ink);
```

> ⚠️ **`--paper` TIDAK ADA** di `:root`. Jika butuh warna kertas putih, gunakan nilai hardcoded: `#faf7f0` (surface) atau `#f4f1ea` (bg). Ini penyebab bug AM Finder di mode terang yang sudah diperbaiki di v1.6.8.5.

### Dark mode: `[data-theme="dark"]`:
```css
--bg: #121214;
--surface: #1b1b1f;
--ink: #f2efe9;
--accent: #e0483e;
```

### Bauhaus design rules:
- Border: `2.5px solid var(--ink)`, `border-radius: 0`
- Shadow: `4px 4px 0 var(--ink)` (hard shadow tanpa blur)
- Warna aksen: red `#D93829`, blue `#1D569E`, yellow `#F2B705`
- Font: Outfit (bold, uppercase untuk judul), JetBrains Mono (badge/angka)
- Animasi: GPU-only via `transform`, `opacity`, `clip-path` — jangan `top/left/width/height`

---

## 6. Daftar Lengkap Tools & Fitur

### Halaman Utama:
- **AM FINDER** (banner besar paling atas) — `public/tools/amfinder.js`
  - 2 tombol: `5MB` (paste link, unduh max 5MB) & `XML` (search langsung via API)
  - Mode terang: warna tombol hardcoded `#faf7f0` (bukan `var(--paper)`)
- **STICKER WA (SIGSTICK)** (banner kedua) — `public/tools/sticker.js`
  - Route `/api/sticker/home` scrape `sigstick.com`, `/api/sticker/get` support link Sigstick + Sticker.ly
  - Paginasi 10 item/halaman

### Kategori Tools:
| Kategori | Tools |
|----------|-------|
| **Downloader** | TikTok, YouTube (+ Playlist), Spotify (+ Playlist), Instagram, Facebook, CapCut, Pinterest, Douyin, Threads, Reddit, Pixiv, Bilibili, RedNote, Universal AIO |
| **Sticker** | Brat Generator, WMP Quote, IQC Quote, Nokia SMS |
| **MP3 & Audio** | Text-to-Speech (TTS, 5 bahasa) |
| **Hiburan** | Nonton Anime (Animasu + Otakudesu fallback), Baca Komik (7 server), Pemutar Musik offline |
| **Islami** | Al-Qur'an Digital (114 surah, search, terjemahan) |
| **AI & Utility** | (slot kosong, 0 aktif) |

### Latar Bergerak (`bg-effects.js`):
23 efek animasi — `none` + 22 efek aktif. Semua punya ikon unik di `BG_EFFECT_ICONS`. Berhenti otomatis jika DPR ≤ 1.5 atau tab tersembunyi.

### Intro / Animasi Masuk (`intro.js`):
12 gaya animasi masuk. Bisa dipilih di onboarding (slide 6/7) atau di Setting → Tampilan & Rasa.

---

## 7. Bug yang Sudah Diperbaiki (Jangan Diulangi)

| Bug | Root Cause | Fix (commit) |
|-----|-----------|-------------|
| `Unexpected token '<'"DOCTYPE"...is not valid JSON` semua tools di APK | `getApiBase()` return `""` → fetch relatif → Capacitor serve `index.html` | Fallback ke `https://blackpage-eta.vercel.app` jika `Capacitor.isNativePlatform()` & localStorage kosong | `5dd0ca3` |
| AM Finder button tidak terlihat di mode terang | `.bp-amfinder-hero-btn { color: var(--paper) }` — `--paper` tidak ada di `:root` | Ganti ke `color: #faf7f0` hardcoded | `5e0fc96` |
| `capacitor://localhost` di-block `isAllowedCaller()` | Hanya whitelist hostname, bukan protocol `capacitor:` | Tambah `u.protocol === "capacitor:"` | `5dd0ca3` |
| `app.js.map` gagal saat OTA | File `.map` di-include manifest padahal tidak ada di Vercel static | Filter `.map` di `ota.json` & `router.js walk()` | — |
| Layar putih setelah OTA | `ota-web` corrupt/tidak lengkap, `clearCache` tidak dipanggil | Validasi semua file kritis, `clearCache(true)`, boot watchdog 3 detik hapus seluruh `ota-web` jika `markOtaBootOk()` tidak dipanggil | `5d8d6fd` |
| Icon latar bergerak tidak ada | `BG_EFFECT_ICONS` belum punya ikon untuk 23 efek | Tambah ikon unik untuk semua efek | `5e0fc96` |
| Crash `startForeground` Android 12–14 | `MusicService.java` tidak ada try/catch | Wrap dalam try/catch | sebelumnya |

---

## 8. Cara Rollback APK Stuck Layar Putih

Jika user lapor APK stuck di layar putih setelah OTA:
1. **Cepat**: Minta user **Clear Data** aplikasi Blackpage di Settings HP (Pengaturan → Aplikasi → Blackpage → Hapus Data)
2. **Permanen**: Minta user install APK versi terbaru dari GitHub Releases (tag terbaru = `v1.6.9`)

APK `v1.6.9` ke atas sudah punya boot watchdog — layar putih tidak akan terjadi lagi pada versi ini.

---

## 9. Perintah Penting

```powershell
# Dev lokal
cd "e:\TOOLS OP"
node server.js          # Jalankan server dev di localhost:3000

# Verifikasi sebelum push
npm test                # Jalankan semua test (node --check + integrasi)
node --check public/app.js

# Git release OTA ringan
git add -A
git commit -m "fix(1.6.10): deskripsi fix"
git push origin main    # Vercel auto-deploy, APK tidak berubah

# Git release APK baru
git add -A
git commit -m "chore(release): v1.7.0 deskripsi"
git tag -a v1.7.0 -m "Release v1.7.0"
git push origin main v1.7.0   # Vercel + GitHub Actions build APK
```

---

## 10. Fitur Pending (Belum Dikerjakan)

- [ ] **Sticker WA — 2 mode tombol** (Paste link / Search langsung), serupa dengan AM Finder. Saat ini Sticker WA hanya ada 1 mode (paste link). Yang diminta: tambah tombol `CARI` untuk search langsung di SigStick catalog.

---

## 11. Info Tambahan

- **GitHub:** https://github.com/Ricardo169zzz/blackpage (user: `Ricardo169zzz`)
- **Vercel:** https://blackpage-eta.vercel.app (auto-deploy dari `main`)
- **Workspace lokal:** `e:\TOOLS OP\`
- **APK download:** https://github.com/Ricardo169zzz/blackpage/releases/latest
- **Verifikasi deploy:** `https://blackpage-eta.vercel.app/api/health` → `{"version":"1.6.9",...}`
