# Blackpage — Catatan Progres Sesi Terkini

> **Catatan:** Dokumen ini bersifat historis (v1.6.0 → v1.6.9). Untuk aturan
> OTA terkini, baca **`OTA_RULES.md`**. Status terbaru: APK `1.6.16`,
> OTA `1.6.18` (2026-11-30).

> **Versi saat ini:** `v1.6.9` | **Terakhir diperbarui:** 2026-11-29

Dokumen ini mencatat progres sesi terkini (v1.6.0 → v1.6.9). Untuk histori lengkap v1.0.0 → v1.5.1, lihat CHANGELOG.md.

---

## Ringkasan Sesi Ini (28–29 Nov 2026)

### Fase 5 — OTA, APK Stability & AM Finder Fix (v1.6.x)

#### v1.6.8.4 — Fix APK Tools Error & CORS (`5dd0ca3`)
- **Root Cause:** `getApiBase()` di APK return `""` → semua fetch ke path relatif → Capacitor serve `index.html` → `Unexpected token '<'` JSON parse error
- **Fix:** Tambah fallback `https://blackpage-eta.vercel.app` jika `Capacitor.isNativePlatform()` dan localStorage kosong
- **Fix:** `isAllowedCaller()` tambah whitelist `capacitor:` protocol
- **Fix:** `vercel.json` tambah CORS headers `Access-Control-Allow-Origin: *`

#### v1.6.8.5 — AM Finder Fix & BG Icons (`5e0fc96`)
- **AM Finder mode terang**: `color: var(--paper)` → `--paper` tidak ada di `:root` → teks tidak terlihat. Fix: hardcode `color: #faf7f0`
- **BG Effect Icons**: Tambah ikon unik untuk semua 23 efek latar bergerak di `BG_EFFECT_ICONS`

#### v1.6.8.6 — OTA Watchdog Anti Layar Putih (`a46ed78`)
- Tambah `deleteRecursive()` di `MainActivity.java` (hapus seluruh `ota-web/` jika korup)
- Tambah `isOtaDirValid()`: validasi `index.html` + `app.js` size > 0
- Tambah `scheduleOtaWatchdog()`: rollback otomatis jika `markOtaBootOk()` tidak dipanggil dalam 3 detik
- Panggil `clearCache(true)` sebelum `setServerBasePath()`

#### v1.6.8.7 — Pop-up OTA Bauhaus Redesign (`f3524c8`)
- Redesign modal OTA: Light & Dark mode, bilingual ID/EN
- Animasi geometris Bauhaus (`.bp-ota-geo`, `.bp-ota-icon`)
- `bpOtaModal` masuk back-button selector

#### v1.6.9 — Rilis Tag APK Baru (`5d8d6fd`)
- Semua fix v1.6.8.x digabung, `APP_VERSION = UI_VERSION = "1.6.9"`
- `public/ota.json`: 33 file, 3 catatan changelog, filter `.map`
- `package.json version: "1.6.9"`
- **Tag `v1.6.9` di-push** → GitHub Actions build APK baru

---

## Commit Terbaru (Urutan Terbaru)

```
5d8d6fd chore(release): v1.6.9 APK dengan OTA boot watchdog anti layar putih
f3524c8 feat(1.6.8.7): pop-up OTA Bauhaus light/dark + ID/EN, perkuat OTA watchdog
a46ed78 fix(1.6.8.6): fix AM Finder light mode, tambah OTA boot watchdog anti layar putih
5e0fc96 fix(1.6.8.5): AM Finder visible di light mode, tambah ikon semua efek latar bergerak
5dd0ca3 fix(apk-1.6.8.4): fallback API_BASE ke Vercel di APK, izinkan Capacitor origin
```

---

## File yang Diedit Sesi Ini

| File | Perubahan |
|------|-----------|
| `public/app.js` | `APP_VERSION="1.6.9"`, `UI_VERSION="1.6.9"`, fallback `getApiBase()`, redesign `showOtaUpdateModal()`, `markOtaBootOk()` dipanggil saat startup |
| `public/styles.css` | Fix `bp-amfinder-hero-btn` color, full set CSS OTA Bauhaus baru |
| `public/ota.json` | Versi 1.6.9, 33 file, 3 catatan changelog |
| `lib/router.js` | `isAllowedCaller()` tambah `capacitor:` protocol whitelist |
| `vercel.json` | CORS headers `Access-Control-Allow-Origin: *` |
| `.github/workflows/build-apk.yml` | `MainActivity.java` full rewrite: OTA watchdog, `deleteRecursive`, `isOtaDirValid`, `clearCache` |
| `package.json` | `version: "1.6.9"` |

---

## Status Saat Ini

- ✅ APK `v1.6.9` sudah build via GitHub Actions (tag `v1.6.9`)
- ✅ Vercel deploy otomatis dari push `main`
- ✅ Verifikasi: `https://blackpage-eta.vercel.app/api/health` → `{"version":"1.6.9"}`
- 🔄 **Pending:** Sticker WA 2 mode tombol (Paste link / Search) — belum diimplementasikan

---

## Aturan Wajib Update & Push GitHub

1. **Jangan push sebelum diminta** user secara eksplisit.
2. **OTA ringan** (bug fix UI/JS): naikkan `UI_VERSION`, update `ota.json`, push ke `main` tanpa tag.
3. **APK baru**: naikkan `APP_VERSION` = `UI_VERSION`, update `package.json version`, commit, buat tag `vX.Y.Z`, push tag.
4. Selalu `npm test` sebelum push.
5. Verifikasi pasca-push: cek `api/health` + GitHub Actions status.
