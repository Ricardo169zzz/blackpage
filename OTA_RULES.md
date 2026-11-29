# OTA_RULES.md — Aturan Wajib OTA Blackpage

> **WAJIB BACA** sebelum menyentuh salah satu file ini:
> `public/app.js` (bagian OTA), `public/index.html`, `public/ota.json`,
> `lib/router.js` (`/api/ota/*`), `vercel.json`, atau
> `.github/workflows/build-apk.yml` (MainActivity / watchdog).
>
> Dokumen ini adalah **sumber kebenaran** untuk OTA. Kalau ada instruksi lain
> yang bertentangan (termasuk `GEMINI.md` / `CLAUDE_HANDOFF.md` versi lama),
> ikuti dokumen ini.

**Status per 2026-11-30:**

| Item | Versi |
|---|---|
| `APP_VERSION` (APK terpasang) | `1.6.16` |
| `UI_VERSION` (OTA) | `1.6.18` |
| `package.json` | `1.6.16` |
| Tag / release terakhir | `v1.6.16` |
| OTA manifest | `1.6.18` (33 file) |

`UI_VERSION` boleh (dan memang) lebih maju dari `APP_VERSION`. About di app
menampilkan `APP_VERSION` — itu normal, bukan tanda OTA gagal.

---

## 1. Aturan Emas (jangan dilanggar)

1. **Jangan pernah menyajikan file `.js` OTA lewat Vercel Function.**
   `@vercel/node` men-transpile semua `.js` di bundle function
   (`public/**/*.js`) menjadi CommonJS (`"use strict"; require(...)`).
   File itu **tidak bisa jalan** di WebView sebagai ES module.

2. **Client OTA 1.6.18+ wajib download dari static asset:**
   `${API_BASE}/${path}?ota=${version}`.
   Jangan kembalikan ke `/api/ota/file` untuk download file.

3. **`/api/ota/file` adalah compatibility shim untuk APK lama (<= 1.6.16).**
   Di Vercel endpoint ini **harus redirect 302 ke static asset**.
   Di lokal (`node server.js`) boleh serve file langsung.
   Jangan hapus endpoint ini sampai semua user dipastikan memakai APK/OTA
   yang client-nya sudah static.

4. **`markOtaBootOk()` wajib dipanggil di dua tempat:**
   - inline `<script>` di awal `<body>` `public/index.html` (paling penting), dan
   - di akhir top-level `public/app.js`.
   Watchdog Android menghapus `ota-web/` jika tidak ada konfirmasi.
   Timeout di APK 1.6.16 adalah **8 detik** (bukan 3 detik).

5. **Jangan pasang gate yang bisa memblokir retry OTA.**
   Popup harus muncul selama `manifest.version !== UI_VERSION`.
   Jangan set `bp_ota_applied` sebelum app benar-benar berhasil boot dari OTA.
   Gate `bp_ota_applied` sudah dihapus di 1.6.18 — jangan dikembalikan.

6. **Setiap OTA ringan wajib bump:**
   - `UI_VERSION` di `public/app.js`
   - `version` + `notes` di `public/ota.json`
   - query cache-bust `?v=N` di `public/index.html` (naik 1 dari sebelumnya)
   **Jangan** ubah `APP_VERSION` dan `package.json` untuk OTA ringan.
   **Jangan** buat tag/release baru untuk OTA ringan.

7. **Setelah deploy, verifikasi isi file OTA — bukan cuma manifest.**
   File `app.js` OTA harus diawali `import ...`, bukan
   `"use strict"; ... require(...)`. File `tools/*.js` harus diawali
   `export ...`. Kalau CommonJS, OTA pasti gagal dan watchdog akan
   menghapusnya.

---

## 2. Postmortem Bug 1.6.17 (jangan terulang)

### Gejala
User menekan **Perbarui Sekarang**, progress download selesai, tapi app
tetap kuning (versi lama). Kadang sempat blank/restart sendiri, lalu balik
ke tampilan APK.

### Akar masalah
`vercel.json` memakai `@vercel/node` untuk `api/index.js` dan
`@vercel/static` untuk `public/**`. Builder `@vercel/node` men-transpile
**semua file `.js` yang ikut masuk bundle function**, termasuk
`public/app.js` dan `public/tools/*.js`, menjadi CommonJS.

Endpoint `/api/ota/file` membaca file dari bundle function itu, jadi yang
dikirim ke HP adalah:

```js
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var _download = require("./tools/download.js");
```

Bukan ES module:

```js
import { downloadMediaFile, ... } from "./tools/download.js";
```

WebView menjalankan file CommonJS itu sebagai module → error
`require is not defined` / `exports is not defined` → halaman OTA gagal
load → watchdog 8 detik menghapus `ota-web/` → app restart ke APK lama.

### Kenapa kelihatan sukses
Client lama hanya mengecek `blob.size > 0`. File CommonJS tetap punya
size, jadi download dianggap sukses. Tidak ada validasi isi file.

### Kenapa tidak bisa retry
`bp_ota_applied` sudah di-set ke versi yang gagal sebelum reload.
Saat app kembali ke APK lama, pengecekan
`bp_ota_applied === manifest.version` membuat popup tidak muncul lagi.

### Bukti
```powershell
# Static: ES module (benar)
curl.exe -s https://blackpage-eta.vercel.app/app.js | Select-Object -First 1
# import { downloadMediaFile, ... } from "./tools/download.js";

# Function: CommonJS (rusak)
curl.exe -sL "https://blackpage-eta.vercel.app/api/ota/file?path=app.js" | Select-Object -First 1
# "use strict";
```

### Fix yang sudah diterapkan
- `lib/router.js`: `/api/ota/file` redirect 302 ke static asset di Vercel.
- `public/app.js` 1.6.18: download langsung dari static asset.
- `public/index.html`: inline `markOtaBootOk()` di awal `<body>`.
- `public/app.js`: gate `bp_ota_applied` dihapus.
- Versi OTA dinaikkan ke `1.6.18` + cache-bust `?v=197`.

Commit terkait: `1c6f022`, `313ddad`.

### Pelajaran
- Jangan percaya "download 100%" sebagai bukti OTA valid.
- Jangan pernah menganggap file `.js` dari Vercel Function sama dengan
  file static di `public/`.
- Selalu verifikasi **baris pertama** file OTA setelah deploy.

---

## 3. Alur OTA yang Benar

```
┌─────────────────────────────────────────────────────────────┐
│ 1. App buka                                                 │
│    fetch /api/ota/manifest (function, JSON — aman)          │
│    manifest.version !== UI_VERSION ? tampilkan popup        │
└──────────────────────────┬──────────────────────────────────┘
                           │ user tap "Perbarui Sekarang"
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. Client 1.6.18+                                           │
│    fetch ${API_BASE}/${path}?ota=${version}                 │
│    (static asset: app.js, styles.css, tools/*.js, gambar)   │
│                                                             │
│    Client lama (<= 1.6.16)                                  │
│    fetch /api/ota/file?path=...                             │
│      → 302 redirect → static asset (compatibility shim)     │
└──────────────────────────┬──────────────────────────────────┘
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. Tulis semua file ke ota-web/ (Capacitor Filesystem)      │
│    Validasi minimal: index.html + app.js ada & size > 0     │
└──────────────────────────┬──────────────────────────────────┘
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ 4. applyOtaPath()                                           │
│    clearCache(true) → setServerBasePath(ota-web) → reload   │
│    → watchdog 8 detik mulai                                 │
└──────────────────────────┬──────────────────────────────────┘
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ 5. index.html OTA                                           │
│    inline markOtaBootOk()  ← WAJIB, paling awal             │
│    app.js jalan → markOtaBootOk() lagi di akhir             │
│    → watchdog dibatalkan, OTA tersimpan permanen            │
└─────────────────────────────────────────────────────────────┘
```

Catatan:
- Manifest dibuat server dengan **walk `public/`** (bukan dari array
  `files` di `ota.json`). Array `files` di `ota.json` hanya informasi.
- File `.map` dan file berawalan titik di-skip oleh `walk()`.
- `ota.json` sendiri ikut di-download; isinya JSON jadi aman.
- `index.html` dari Vercel tidak punya injeksi `window.TOOLS_OP_API_BASE`;
  `getApiBase()` fallback ke `https://blackpage-eta.vercel.app`.

---

## 4. Checklist Rilis OTA (copy-paste)

### Sebelum push
```powershell
# 1. Edit UI/JS yang diinginkan.

# 2. Bump versi:
#    - public/app.js:  const UI_VERSION = "X.Y.Z";
#    - public/ota.json: "version": "X.Y.Z" + notes
#    - public/index.html: ?v=N+1 untuk styles.css dan app.js

# 3. Validasi:
node --check public/app.js
node --check lib/router.js
npm test

# 4. Commit + push main (TANPA tag):
git add public/app.js public/index.html public/ota.json
git commit -m "ota(X.Y.Z): ..."
git push origin main
```

### Setelah Vercel deploy
```powershell
$base = "https://blackpage-eta.vercel.app"

# Manifest versi baru
(Invoke-RestMethod "$base/api/ota/manifest?t=$(Get-Random)").version

# Redirect harus ke static asset publik
curl.exe -s -D - -o NUL "$base/api/ota/file?path=app.js&ota=X.Y.Z" |
  Select-String "HTTP/|location:"

# WAJIB: file OTA harus ES module
curl.exe -sL "$base/api/ota/file?path=app.js&ota=X.Y.Z" |
  Select-Object -First 1
# harus: import { ... }

curl.exe -sL "$base/api/ota/file?path=tools/download.js&ota=X.Y.Z" |
  Select-Object -First 1
# harus: export function ...

# index.html OTA harus punya cache-bust baru + markOtaBootOk
curl.exe -sL "$base/api/ota/file?path=index.html&ota=X.Y.Z" |
  Select-String "\?v=N|markOtaBootOk"

# Versi server/APK tidak boleh ikut berubah untuk OTA ringan
(Invoke-RestMethod "$base/api/health?t=$(Get-Random)").version
(Get-Content package.json -Raw | ConvertFrom-Json).version
```

### Tes di HP
1. Force close app → buka lagi.
2. Kalau sempat blank/restart sekali, tunggu — watchdog sedang membuang
   OTA lama yang rusak.
3. Popup **PEMBARUAN RINGAN vX.Y.Z** muncul → **Perbarui Sekarang**.
4. Setelah reload, cek perubahan UI.
5. Force close → buka lagi → perubahan harus tetap ada
   (ini membuktikan OTA tersimpan, bukan cuma tampil sementara).

---

## 5. Versioning

| Jenis | Yang diubah | Tag? | Deploy |
|---|---|---|---|
| **OTA ringan** | `UI_VERSION`, `ota.json`, `?v=N` | Tidak | push `main` |
| **APK baru** | `APP_VERSION` = `UI_VERSION`, `package.json`, `?v=N` | Ya, `vX.Y.Z` | push `main` + tag |

- `APP_VERSION` = versi APK yang terpasang.
- `UI_VERSION` = versi bundle web yang sedang jalan (bisa dari APK atau OTA).
- `package.json version` = versi rilis APK/server.
- Jangan menaikkan `APP_VERSION` / `package.json` untuk OTA ringan.
- Jangan membuat tag untuk OTA ringan.

---

## 6. Do / Don't

### DO
- Download OTA dari **static asset**.
- Pertahankan redirect `/api/ota/file` → static untuk APK lama.
- Panggil `markOtaBootOk()` inline di awal `<body>`.
- Bump `UI_VERSION` + `ota.json` + `?v=N` setiap OTA.
- Verifikasi baris pertama `app.js` OTA = `import`.
- Jalankan `npm test` sebelum push.
- Tunggu Vercel deploy, lalu verifikasi live.

### DON'T
- Jangan sajikan `.js` OTA dari Vercel Function.
- Jangan mengandalkan `blob.size > 0` sebagai validasi.
- Jangan set gate `bp_ota_applied` yang memblokir retry.
- Jangan panggil `markOtaBootOk()` hanya di akhir `app.js`.
- Jangan lupa cache-bust `?v=N`.
- Jangan bump `APP_VERSION` / `package.json` untuk OTA.
- Jangan tag/release untuk OTA.
- Jangan asumsikan watchdog 3 detik — di APK 1.6.16 timeout-nya 8 detik.

---

## 7. Emergency Recovery

### Dari sisi user
1. Force close app, buka lagi.
2. Pastikan toggle **Cek Update Otomatis** di Settings → UMUM sedang ON.
3. Tap badge **ONLINE** di header untuk memicu cek ulang.
4. Kalau masih tidak muncul: clear app data (pilihan terakhir — setting
   dan gallery lokal ikut hilang), lalu buka lagi.
5. Kalau OTA baru sudah terpasang tapi UI lama: force close → buka lagi.
   Kalau tetap lama, berarti OTA gagal dan watchdog sudah rollback.

### Dari sisi developer
1. Cek manifest: versi harus baru.
2. Cek `/api/ota/file?path=app.js` → harus 302 ke static.
3. Cek isi file: baris pertama harus `import`, bukan `"use strict"`.
4. Kalau CommonJS: redirect/static client rusak — perbaiki dulu, jangan
   minta user retry.
5. Kalau perlu memaksa popup muncul lagi: naikkan `UI_VERSION` + `ota.json`
   ke versi baru. Jangan mengandalkan clear data user.

---

## 8. File & Titik Kode Penting

| File | Bagian penting |
|---|---|
| `public/app.js` | `UI_VERSION`, `showOtaUpdateModal()`, loop download, `checkOtaUpdate()`, `markOtaBootOk()` di akhir |
| `public/index.html` | inline `markOtaBootOk()` di awal `<body>`, `?v=N` |
| `public/ota.json` | `version`, `notes`, array `files` (informasi) |
| `lib/router.js` | `/api/ota/manifest`, `/api/ota/file` (validasi path + redirect Vercel) |
| `vercel.json` | `@vercel/node` vs `@vercel/static`, route CORS + `no-store` |
| `.github/workflows/build-apk.yml` | `isOtaDirValid()`, `scheduleOtaWatchdog()` (8000 ms), `applyOtaPath()` |
| `server.js` | static lokal + `Cache-Control: no-store` untuk `.html/.css/.js` |

---

## 9. Jebakan Lain yang Sudah Diketahui

- **Signing key APK berubah tiap build CI.** APK `v1.6.14` dan `v1.6.16`
  memakai debug key berbeda, sehingga update APK in-place ditolak Android.
  Untuk rilis APK berikutnya, gunakan keystore tetap (simpan di GitHub
  Secrets) sebelum mengumumkan update APK.
- **About menampilkan `APP_VERSION`, bukan `UI_VERSION`.** Jangan panik
  kalau About masih `1.6.16` padahal OTA sudah `1.6.18`.
- **Watchdog masih 8 detik di APK 1.6.16.** Inline `markOtaBootOk()` adalah
  pengaman utamanya. Kalau nanti bikin APK baru, pertimbangkan menaikkan
  timeout atau menghapus watchdog.
- **Validasi OTA masih minimal** (`index.html` + `app.js` size > 0).
  Idealnya tambah cek ukuran/hash per file dari manifest, dan tolak file
  `.js` yang diawali `"use strict"`.
- **`isOtaDirValid()` hanya cek 3 file.** File lain bisa corrupt tanpa
  terdeteksi. Ke depannya validasi seluruh manifest.

---

## 10. Changelog Dokumen

- **2026-11-30** — Dokumen dibuat setelah bug OTA 1.6.17 (CommonJS
  transpile Vercel). Mencakup aturan emas, postmortem, checklist rilis,
  dan recovery. Versi saat itu: APK `1.6.16`, OTA `1.6.18`.
