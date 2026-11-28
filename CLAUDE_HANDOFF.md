# Blackpage — Panduan Handoff & Cara Kerja (Untuk Claude / Model Berikutnya)

Dokumen ini merangkum aturan kerja, arsitektur terbaru, bug yang sudah diselesaikan, dan status repositori agar kolaborasi tetap konsisten.

---

## 1. Gaya Komunikasi & Aturan Kerja
- **Bahasa**: Gunakan Bahasa Indonesia yang santai, jelas, teknis, dan langsung ke inti (user memanggil "bre").
- **Prinsip Kode**:
  - **Zero-dependency** di backend (`server.js`, `lib/*.js`) dan vanilla ES Modules di frontend (`public/app.js`, `public/tools/*.js`). Jangan tambah package eksternal jika stdlib / platform native sudah cukup.
  - **UI & Layout Invariants**: Ikuti aturan di `GEMINI.md` (tema Bauhaus + Dark Manga `[data-theme="dark"]`, viewport terkunci di `.app-shell`, scroll hanya di `.workspace`, animasi **GPU-only** via `transform`, `opacity`, `clip-path`).
  - **Anti-AI-Template**: Hindari kartu bento generik berlebihan, teks yang semua ditumpuk di tengah, atau copywriting kaku.
  - **Cache-Busting**: Setiap mengubah `public/styles.css`, `public/app.js`, atau modul di `public/tools/*.js`, naikkan query `?v=N` di `public/index.html` (saat ini `?v=177`).
  - **Shell Windows (PowerShell 5.1)**: Jangan gunakan `&&` sebagai pemisah perintah. Gunakan `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE };`.
  - **Git & Release**: **Jangan** `git push` tanpa izin eksplisit user. Jika diminta push + update tag:
    1. Naikkan versi di `package.json` dan `APP_VERSION` di `public/app.js`, serta `?v=N` di `public/index.html`.
    2. Jalankan `node --check` pada seluruh file JS + `npm test`.
    3. `git add -A`, `git commit`, `git tag -a vX.Y.Z -m "Release vX.Y.Z"`, dan `git push origin main vX.Y.Z`.
  - **Vercel & APK**:
    - Deploy Vercel berjalan otomatis dari push ke branch `main`.
    - APK Android dibuild otomatis oleh GitHub Actions (`.github/workflows/build-apk.yml`) saat push ke `main` atau tag `v*`.

---

## 2. Peta Fitur & Keputusan Teknis Penting

### A. Onboarding (7 Step), Izin Android, & 12 Gaya Animasi Masuk
- **File**: `public/tools/intro.js`, `public/app.js`, `public/styles.css`, `.github/workflows/build-apk.yml`.
- **Izin Penyimpanan Android**:
  - `build-apk.yml` menyuntikkan `MANAGE_EXTERNAL_STORAGE` & `READ_EXTERNAL_STORAGE` ke `AndroidManifest.xml` dan bridge `BlackpageNative.hasAllFilesPermission()` / `requestAllFilesPermission()` di `MainActivity.java`.
  - `mountStoragePermissionGate()` tampil di awal APK jika izin belum aktif, lengkap dengan catatan privasi bahwa aplikasi hanya membaca data Blackpage sebelumnya di `Download/Blackpage`.
- **Urutan 7 Step Onboarding**:
  1. Logo Bauhaus baru + stempel `public/logo.png` (`HAL. 01 / 07`).
  2. Selamat Datang.
  3. Daftar Isi Fitur (`Media & Unduhan`, `Nonton Anime`, `Baca Komik`, `Pemutar Musik`, `Al-Qur'an & Alat`).
  4. **Pembaruan Versi Ini** (motion graphic timeline `.bpo-changelog-track`).
  5. GitHub Creator Dossier (`@Ricardo169zzz`, avatar `https://github.com/Ricardo169zzz.png`).
  6. Pilih Animasi Masuk (3 kartu rasio `9:16` dengan **loop otomatis** tiap 2.2 detik + 3 tombol sejajar di bawahnya).
  7. Konfirmasi & Auto-Scan `Download/Blackpage` (`video`, `audio`, `thumb`, `image`, `.json`) + tombol SAF (`PILIH FILE` / `PILIH FOLDER`).
- **Persistensi**: Status selesai & pilihan gaya disimpan juga di kunci terpisah `tools_op_onboarded_v1` dan `tools_op_intro_style_v1` agar impor backup JSON lama tidak me-reset onboarding atau gaya animasi.
- **12 Gaya di Setting**: Di **Setting → Tampilan & Rasa**, tombol spesial `#openIntroStyleBtn` membuka modal 12 gaya (loop otomatis tiap 2.3 detik) dengan dialog **Restart Sekarang / Restart Nanti**.

### B. 22 Latar Belakang Animasi Bergerak
- **File**: `public/tools/bg-effects.js`, `public/app.js` (`BG_EFFECT_META`), `public/styles.css`.
- **Detail**: 22 efek aktif + `none` (DPR <= 1.5, berhenti otomatis saat `none` atau tab tersembunyi). Tombolnya di Setting (`.bp-special-setting-btn`) dibuat mencolok.
- **Anti Re-Animasi Toggle**: `playPageEnter()` di `public/app.js` melewati animasi jika `prevPage === activePage` agar klik toggle (seperti Mode Gelap) tidak memicu animasi ulang halaman.

### C. Nonton Anime (`lib/anime.js`, `public/tools/anime.js`)
- **Sumber Utama**: API Animasu (`https://api.nexadev.my.id/animasu`) untuk `ongoing`, 5 kategori (`populer`, `top`, `action`, `fantasy`, `romance`), `search`, `detail`, dan `stream`. Otakudesu dipakai sebagai fallback (plus `CapacitorHttp` di APK jika IP cloud kena 403).
- **Aturan Penting Player**:
  - Jika `streamUrl` adalah `blogger.com/video.g`, **wajib** kembalikan sebagai `embedUrl` (`<iframe>`), **jangan** ekstrak/proxy `googlevideo.com` lewat `/api/media` karena URL Google Video terikat IP & cookie Blogger (403 jika diproxy).
  - Poster dari `i*.wp.com` / `animasu.*` / `cdn.myanimelist.net` dimuat langsung dengan `referrerpolicy="no-referrer"` untuk menghindari `429 Too Many Requests` di `/api/media`.
- **Navigasi**: `lastListView` melacak asal halaman (`ongoing`, `search`, `history`, `downloads`) agar tombol `← Kembali` dari detail kembali ke halaman yang benar. Unduhan anime disimpan terpisah di `tools_op_anime_downloads_v1`.

### D. Sticker WA — SigStick (`lib/router.js`, `public/tools/sticker.js`)
- Tombol terpisah `STICKER WA (SIGSTICK)` di bagian paling atas Tab Tools dengan navigasi bawah 2 tab (`Sticker` & `Download`).
- Route `/api/sticker/home` mengambil katalog dari `https://www.sigstick.com/` (`__NEXT_DATA__`), dan `/api/sticker/get` mendukung link `sigstick.com/pack/...` maupun `sticker.ly/s/...`.
- Pagination 10 item per halaman (`<` `>`), banner catatan developer di atas, dan tombol `WA` (`navigator.share` / unduh).

### E. Musik, Galeri, & Fullscreen Video
- **Crash Fix Android 12–14**: `MusicService.java` dan `MainActivity.java` di `.github/workflows/build-apk.yml` membungkus `startForegroundService` / `startForeground` dalam `try/catch` agar tidak force close.
- **Offline Media & Thumbnail**:
  - `resolveOfflineMediaSrc()` (`public/app.js`) dan `resolveOfflineThumbSrc()` (`public/tools/download.js`) meng-encode `#` (`%23`) dan `?` (`%3F`) pada URL `Capacitor.convertFileSrc`.
  - `hydrateOfflineThumbs()` mendukung fallback frame video lokal (`<video src="...#t=0.5" preload="metadata" muted>`) jika file thumbnail `.jpg` tidak tersedia.
- **Mini Player Banner**: Bisa digeser & diklik; `miniCirclePos` tersinkron dengan posisi terakhir banner.
- **Fullscreen 9:16 & Landscape**: Saat fullscreen, `.video-preview` melepas `max-height: 360px` menjadi `100dvh`, memunculkan prompt **Mode Landscape? (`Iya` / `Tidak`)**, dan menambahkan `body.bp-has-fs-video` agar `.topbar` dan `.tool-nav` tersembunyi total.

---

## 3. Status Saat Ini (Siap Push)
- Tag terakhir di GitHub: `v1.6.5` (`8065b78`).
- Perubahan lokal terbaru (belum di-commit/push, siap naik ke **`v1.6.6`**):
  - Fix force close `MusicService`, encode `#`/`?` di path lokal, fallback thumbnail frame video di Galeri.
  - 12 template animasi masuk + loop preview + modal Restart Sekarang/Nanti di Setting.
  - 20 latar animasi bergerak baru (total 22 efek) + tombol spesial di Setting.
  - Animasi halaman tidak terulang saat klik toggle; banner mini-player bisa digeser & diklik.
  - Halaman khusus Sticker WA (SigStick + Sticker.ly, 10/halaman, banner catatan developer).
  - Slide 4 Onboarding: Pembaruan Versi Ini (motion graphic timeline).
- Verifikasi terakhir: `node --check` semua file JS & `npm test` — `All checks passed!`.
