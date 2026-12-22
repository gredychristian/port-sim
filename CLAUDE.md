# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Cara kerja

- Selalu baca docs/architecture.md sebelum mengerjakan tugas.
- Jawab dalam bahasa Indonesia, singkat dan ramah pemula.
- Baca juga docs/gdd.md untuk aturan game.

## Proyek

Game simulasi terminal container berbasis browser (TypeScript strict, Vite, Three.js, React, Zustand, Comlink). Di-deploy ke GitHub Pages di `https://gredychristian.github.io/port-sim/`.

`docs/architecture.md` adalah acuan teknis utama: bentuk protokol, skema data, format save, tick loop, dan daftar tugas (bagian 14). Baca bagian yang relevan sebelum membuat sebuah sistem. Aturan game ada di `docs/gdd.md`. Bila berbeda soal aturan game, GDD yang benar. Bila berbeda soal struktur kode, `architecture.md` yang benar. Dokumen proyek, README, dan pesan lint untuk pengguna ditulis dalam bahasa Indonesia.

File yang belum dikerjakan masih berupa placeholder bertanda `Placeholder: filled in Task N`. Tanda itu menunjuk ke tugas yang sesuai di `architecture.md` bagian 14.

## Perintah

```bash
npm run dev       # dev server Vite (http://localhost:5173)
npm test          # vitest run (semua test)
npx vitest run src/sim/clock.test.ts   # satu file test
npx vitest run -t "nama test"          # satu test berdasarkan nama
npm run lint      # ESLint, termasuk aturan batas import antar folder
npm run build     # tsc -b && vite build -> dist/
npm run format    # Prettier (kutip tunggal, titik koma, trailing comma, lebar 100)
```

Butuh Node 20 atau lebih baru. CI (`.github/workflows/deploy.yml`) menjalankan `npm ci`, `npm test`, dan `npm run build` saat ada push ke `main`, lalu men-deploy ke Pages. CI tidak menjalankan lint, jadi jalankan `npm run lint` di komputer sendiri.

Test: `src/**/*.test.ts` (test unit di sebelah file yang dites) dan `tests/**/*.test.ts` (test lintas sistem). Vitest memakai environment `node`, jadi kode sim harus bisa dites tanpa browser.

## Arsitektur

Dua thread:

- **Sim (Web Worker, `src/sim/`)** memegang semua state dan aturan game. Langkah tetap `SIM_DT = 1` detik game. Kecepatan 1x = 60 langkah per detik nyata (kecepatan 0/1/5/10). Loop berjalan tiap 50 ms, menjalankan langkah yang terutang (dibatasi `MAX_STEPS_PER_TICK`), lalu mengirim Snapshot.
- **Thread utama** menggambar dan meneruskan input. `render/` (Three.js) melakukan interpolasi antara dua snapshot terakhir. `ui/` (React + Zustand) menampilkan HUD dan panel, lalu mengirim Command. `audio/` mencocokkan `SimEvent` dengan slot suara.

Alur pesan, semuanya lewat Comlink melalui `src/bridge/simClient.ts`:
- `Command` (utama ke worker): discriminated union, diterapkan di awal langkah sim berikutnya.
- `Snapshot` (worker ke utama, sekitar 20 Hz): posisi objek bergerak dikemas dalam `Float32Array` yang di-transfer (6 angka per objek: id, kind, x, z, heading, extra). Container hanya dikirim sebagai perubahan (`containerChanges`). Semua container dikirim sekali lewat `getFullState()` saat mulai atau load.
- `SimEvent`: ikut di dalam snapshot, dipakai untuk notifikasi dan suara.

Urutan pemanggilan sistem di `step()` sim sudah tetap dan tercatat di `architecture.md` bagian 6. Jangan ubah urutannya, karena urutan memengaruhi hasil.

### Batas import (dipaksa oleh ESLint `no-restricted-imports` di `eslint.config.js`)

| Folder | Boleh import |
|---|---|
| `shared/` | hanya `shared/` (tanpa Three.js, React, DOM) |
| `sim/` | `shared/`, `data/` |
| `render/` | `shared/`, `bridge/`, `three` |
| `ui/` | `shared/`, `bridge/`, `react`, `zustand` |
| `bridge/` | `shared/`, `comlink`. Worker dibuat lewat `new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' })`, tidak pernah di-import |
| `audio/` | `shared/`, `bridge/` |

`platform/` membungkus simpan dan buka file (browser sekarang, Tauri nanti). Preview bangunan memakai `shared/geometry.ts` di thread utama agar terasa instan, tetapi keputusan akhir tetap di sim.

### Aturan kode

- `sim/` tidak boleh memakai `document`, `window`, Three.js, React, atau `Math.random()`. Semua angka acak lewat `sim/rng.ts` yang memakai seed. State RNG ikut di-save agar game yang di-load berjalan persis sama. ESLint memaksa aturan ini.
- Semua satuan di kode memakai SI (meter, detik, m/s, ton; uang berupa bilangan bulat). Konversi hanya di `shared/units.ts`, saat membaca JSON atau saat menampilkan angka.
- Koordinat: 1 unit Three.js = 1 m. Titik (0, 0) adalah pojok barat daya peta 15 x 15 km (`MAP_SIZE_M` di `shared/geometry.ts`). Sumbu `x` ke timur, `z` ke selatan (area bermain `z` dari -15000 sampai 0), `y` ke atas. Sim memakai `Vec2 = { x, z }`. Sudut dalam radian, 0 = timur, berlawanan jarum jam dilihat dari atas.
- `gameTime` adalah bilangan bulat detik game, bukan `Date`. Tanggal awal ada di `rules.json`.
- ID objek berasal dari satu penghitung, `world.nextId`.
- Angka game (spesifikasi, tarif, batas aturan) ditaruh di `src/data/*.json`, tidak ditulis langsung di kode. Tiap file JSON punya field `"version"`, satuan di nama field (`lengthM`, `speedKn`), dan tipe yang cocok di `shared/types.ts`.
- Tiap sistem baru di `sim/systems/` butuh minimal satu test Vitest.
- Format save: setiap perubahan bentuk save menaikkan `version` dan menambah migrasi di `sim/save/migrations.ts` (`migrations[n]` mengubah versi n menjadi n+1). Save hanya menyimpan data. Graph jalan, cache rute, dan mesh dibangun ulang saat load. Test wajib: save, load, lalu save lagi harus menghasilkan JSON yang sama.
- URL aset: `assets/` adalah `publicDir` Vite (`assets/audio/<nama>` disajikan di `audio/<nama>`). `base` di produksi adalah `/port-sim/`, jadi buat URL dengan `import.meta.env.BASE_URL`, bukan diawali `/`.
- Model 3D dibuat prosedural di `src/render/models/`, bukan file model (lihat `architecture.md` subbagian "Model 3D prosedural"): 1 unit = 1 m, sumbu Y ke atas, pivot di tengah bawah, dua LOD, warna dari `render/palette.ts`, ukuran dari `src/data/`. Container memakai `InstancedMesh` per ukuran dan LOD. Bagian yang bergerak diberi nama (`boom`, `spreader`, `body`). Galeri aset: `http://localhost:5173/?gallery` (hanya `npm run dev`).

## Alur git

- Jangan pernah commit, push, atau membuat branch. User melakukan version control sendiri lewat GitHub Desktop. Kerja harian di branch `dev`; `main` hanya untuk versi stabil yang di-deploy.
- Setelah selesai tugas: jalankan npm run lint, npm test, npm run build, lalu sarankan pesan commit (Conventional Commits).

## Lisensi

Kode berlisensi GPL-3.0. `assets/` berlisensi CC BY-NC 4.0. Atribusi pihak ketiga (OSM, GEBCO, audio) dicatat di `CREDITS.md`. Alat memakai nama merek plesetan. Model asli yang dijadikan acuan hanya ditulis di field `refModel`.
