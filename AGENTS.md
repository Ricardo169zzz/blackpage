# AGENTS.md — Instruksi Proyek Blackpage

> File ini dibaca otomatis oleh agent. Aturan global user tetap berlaku
> (bertanya dulu jika ambigu, ringkas rencana sebelum eksekusi, jangan push
> tanpa izin).

## Wajib baca sebelum menyentuh OTA

Baca **`OTA_RULES.md`** sampai selesai sebelum mengubah:

- `public/app.js` (bagian OTA)
- `public/index.html`
- `public/ota.json`
- `lib/router.js` (`/api/ota/*`)
- `vercel.json`
- `.github/workflows/build-apk.yml` (MainActivity / watchdog)

`OTA_RULES.md` adalah sumber kebenaran OTA. Jika `GEMINI.md` atau
`CLAUDE_HANDOFF.md` bertentangan, ikuti `OTA_RULES.md`.

## Aturan OTA paling kritis

1. **Jangan pernah menyajikan `.js` OTA dari Vercel Function.**
   `@vercel/node` men-transpile `public/**/*.js` jadi CommonJS dan merusak
   WebView. File OTA harus diambil dari **static asset**
   (`${API_BASE}/${path}?ota=${version}`).
2. `/api/ota/file` hanya compatibility shim untuk APK lama: di Vercel
   **redirect 302 ke static asset**. Jangan dihapus.
3. `markOtaBootOk()` wajib dipanggil **inline di awal `<body>`**
   `public/index.html` dan di akhir `public/app.js`. Watchdog APK 1.6.16
   adalah **8 detik**.
4. Jangan pasang gate `bp_ota_applied` yang memblokir retry OTA.
5. OTA ringan: bump `UI_VERSION` + `public/ota.json` + `?v=N` di
   `public/index.html`. **Jangan** ubah `APP_VERSION` / `package.json`,
   **jangan** buat tag.
6. Setelah deploy, verifikasi isi file OTA: baris pertama `app.js` harus
   `import`, bukan `"use strict"`. Manifest saja tidak cukup.
7. Selalu `node --check public/app.js` dan `npm test` sebelum push.

## Konvensi proyek

- Bahasa komunikasi: Indonesia santai, panggil user "bre".
- Backend zero-dependency (`server.js`, `lib/*.js`); frontend vanilla ES
  modules (`public/app.js`, `public/tools/*.js`). Jangan tambah dependency
  baru tanpa alasan kuat.
- Setiap mengubah `public/styles.css`, `public/app.js`, atau
  `public/tools/*.js`, naikkan query `?v=N` di `public/index.html`.
- Jangan `git push` tanpa izin eksplisit user.
- Jangan hapus/ubah pekerjaan user yang belum jelas; investigasi dulu.
- Windows/PowerShell: gunakan `;`, bukan `&&`.

## Versi saat ini (2026-11-30)

- `APP_VERSION` (APK): `1.6.16`
- `UI_VERSION` (OTA): `1.6.18`
- `package.json`: `1.6.16`
- Tag/release terakhir: `v1.6.16`
- About menampilkan `APP_VERSION`; OTA boleh lebih maju.
