# Arsitektur Teknis

Dokumen ini menjelaskan cara kode game disusun: teknologi yang dipakai, isi tiap folder, cara bagian-bagian game saling bicara, dan urutan kerja minggu pertama.

Acuan desain game ada di GDD (Game Design Document). Bila dokumen ini dan GDD berbeda soal **aturan game**, GDD yang benar. Bila berbeda soal **cara kode ditulis**, dokumen ini yang benar.

Dokumen ini sengaja hanya merinci kebutuhan MVP. Fitur setelah MVP (pesaing AI, kontrak berjangka, cloud save, dan lainnya) cukup disebut, tidak dirancang di sini.

---

## Daftar isi

1. [Gambaran besar](#1-gambaran-besar)
2. [Tech stack](#2-tech-stack)
3. [Struktur folder](#3-struktur-folder)
4. [Batas sim, render, dan UI](#4-batas-sim-render-dan-ui)
5. [Alur pesan antara worker dan thread utama](#5-alur-pesan-antara-worker-dan-thread-utama)
6. [Tick loop dan skala waktu](#6-tick-loop-dan-skala-waktu)
7. [Koordinat, satuan, dan peta](#7-koordinat-satuan-dan-peta)
8. [Pathfinding dan lalu lintas](#8-pathfinding-dan-lalu-lintas)
9. [Skema data JSON](#9-skema-data-json)
10. [Format save](#10-format-save)
11. [Audio bus (stub)](#11-audio-bus-stub)
12. [Aset, lisensi, dan atribusi](#12-aset-lisensi-dan-atribusi)
13. [Aturan kode dan alur git](#13-aturan-kode-dan-alur-git)
14. [Daftar tugas (siap dipakai sebagai prompt)](#14-daftar-tugas-siap-dipakai-sebagai-prompt)

---

## 1. Gambaran besar

Game ini berjalan di browser dan dibagi menjadi dua "pekerja" yang berjalan bersamaan:

| Bagian | Berjalan di | Tugasnya |
|---|---|---|
| **Simulasi (sim)** | Web Worker | Menghitung semua aturan game: kapal, crane, truk, container, uang, reputasi, cuaca. |
| **Tampilan (render + UI)** | Thread utama browser | Menggambar dunia 3D dengan Three.js, menampilkan HUD dan panel dengan React, membunyikan suara, dan menerima klik pemain. |

### Apa itu Web Worker?

Browser biasanya menjalankan semua JavaScript di **satu jalur kerja** (disebut *main thread*). Jalur ini juga dipakai untuk menggambar layar. Bila simulasi yang berat (misalnya menghitung rute 200 truk) dijalankan di jalur yang sama, gambar di layar akan tersendat.

**Web Worker** adalah jalur kerja kedua yang berjalan paralel. Worker tidak bisa menyentuh layar (tidak ada `document`, tidak ada `window`, tidak ada Three.js), tetapi bisa berhitung tanpa mengganggu gambar.

Analogi sederhana: thread utama adalah **pelayan restoran** yang melayani tamu (pemain) dan menyajikan makanan (gambar). Worker adalah **dapur** di belakang. Pelayan mencatat pesanan dan mengirimnya ke dapur. Dapur memasak lalu mengirim hasilnya kembali. Pelayan tidak pernah memasak, dan dapur tidak pernah bertemu tamu.

### Apa itu Comlink?

Secara bawaan, worker dan thread utama hanya bisa bertukar pesan lewat `postMessage`, yang merepotkan karena harus menulis sendiri kode pengirim dan penerima. **Comlink** adalah library kecil yang membuat worker terasa seperti objek biasa. Kita cukup menulis:

```ts
const sim = Comlink.wrap<SimApi>(worker);
await sim.setSpeed(5);          // terasa seperti memanggil fungsi biasa
```

Di balik layar Comlink tetap memakai `postMessage`. Karena itu setiap panggilan ke worker selalu **async** (mengembalikan `Promise`, jadi perlu `await`).

### Satu kalimat inti

> **Worker memegang kebenaran. Thread utama hanya menggambar apa yang dikirim worker dan meneruskan perintah pemain ke worker.**

Aturan ini membuat game mudah dites (sim bisa dijalankan tanpa browser), mudah di-save (semua data ada di satu tempat), dan siap dibungkus ke desktop nanti.

---

## 2. Tech stack

| Kebutuhan | Pilihan | Catatan |
|---|---|---|
| Bahasa | TypeScript (mode `strict`) | Satu bahasa untuk sim, render, UI, dan tool. |
| Build tool | Vite | Dev server cepat, dukungan worker bawaan (`new Worker(new URL(...), { type: 'module' })`). |
| Render 3D | Three.js | `InstancedMesh` untuk ribuan container dan kendaraan. |
| Kamera | `MapControls` dari `three/examples` | Dasar kamera gaya Google Earth, lalu diatur ulang. |
| Model 3D | Prosedural di kode Three.js (`src/render/models/`) | Gabungan bentuk dasar yang di-merge, dua LOD, tanpa file model dari luar. Lihat "Model 3D prosedural" di bagian 4. |
| UI | React di atas canvas | Hanya untuk HUD dan panel, bukan untuk dunia 3D. |
| State UI | Zustand | Store kecil yang menghubungkan data dari worker ke React. |
| Worker | Web Worker + Comlink | Sejak hari pertama. |
| Test | Vitest | Fokus ke logika sim (sim tidak butuh browser, jadi mudah dites). |
| Lint/format | ESLint + Prettier | Termasuk aturan larangan import lintas batas (lihat bagian 4). |
| Hosting | GitHub Pages lewat GitHub Actions | Tiap push ke `main` otomatis di-deploy. |
| Desktop (nanti) | Tauri (cadangan: Electron) | Tidak dikerjakan di MVP. Kode yang menyentuh file disiapkan lewat satu lapisan `platform/` agar mudah diganti. |

Yang **tidak** dipakai: game engine lengkap (Babylon, PlayCanvas), physics engine, backend/server, sistem mod (tidak akan pernah ada).

---

## 3. Struktur folder

```
port-sim/
├─ docs/
│  └─ architecture.md        ← dokumen ini
├─ assets/                    ← aset game (CC BY-NC), disajikan apa adanya oleh Vite
│  ├─ models/                 ← kosong: model 3D dibuat prosedural di src/render/models/
│  ├─ audio/                  ← kosong di MVP, diisi nanti
│  ├─ video/                  ← intro.mp4: video pembuka sebelum menu utama (disajikan di video/intro.mp4)
│  └─ LICENSE                 ← teks CC BY-NC 4.0
├─ tools/                     ← skrip Node yang dijalankan manual, bukan bagian game
│  └─ geo/                    ← npm run geo:build: peta kasar Indonesia (Natural Earth + NOAA ETOPO),
│                                preset dengan garis pantai OSM
│                                dan preset heightmap Surabaya/Batam (bukan bagian npm run build)
├─ src/
│  ├─ main.tsx                ← titik masuk: memuat game.tsx, atau gallery.ts bila ?gallery (hanya dev)
│  ├─ game.tsx                ← game: buat worker, renderer, dan React
│  ├─ gallery.ts              ← galeri aset (?gallery): baca data model dari data/, panggil render/gallery.ts
│  ├─ shared/                 ← dipakai sim DAN thread utama (tanpa Three.js/React/DOM)
│  │  ├─ types.ts             ← tipe data: Container, Ship, Equipment, ...
│  │  ├─ protocol.ts          ← SimApi, Command, Snapshot, SimEvent
│  │  ├─ units.ts             ← konversi knot↔m/s, km/jam↔m/s, TEU, format angka dan Rupiah
│  │  ├─ prices.ts            ← akses harga (equipmentPrice), tanpa angka; datanya di data/prices.json
│  │  ├─ time.ts              ← konstanta waktu (SIM_DT, TICK_MS), format tanggal game
│  │  ├─ easing.ts            ← gerak lembut antar key pose (hanya render)
│  │  ├─ levels.ts            ← tinggi permukaan struktur (dermaga, CY, jalan), dipakai sim dan render
│  │  ├─ roadGraph.ts         ← graph jalan dan cek path (dipakai sim dan preview UI)
│  │  ├─ truckPool.ts         ← slot parkir pool truk (dipakai sim dan render)
│  │  ├─ map.ts               ← peta game dari preset, cek darat untuk aturan bangun
│  │  ├─ terrain/             ← heightmap: sampleHeight, isLand, flatten, encode; pemotong peta;
│  │  │                         noise, distance transform (dipakai sim, render, dan tools/geo)
│  │  ├─ shipStowage.ts       ← slot container di kapal (bay, row, tier), tinggi tier, ukuran tutup palka
│  │  ├─ chassis.ts           ← tempat container di chassis truk (1 x 40 ft, 2 x 20 ft), letak twistlock
│  │  │                         (dipakai sim untuk rencana susun dan render untuk menggambar)
│  │  └─ geometry.ts          ← cek poligon, tumpang tindih (dipakai sim untuk validasi
│  │                             dan render untuk preview bangunan)
│  ├─ data/                   ← data game dalam JSON (lihat bagian 9)
│  │  ├─ ships.json
│  │  ├─ equipment.json
│  │  ├─ shipping-lines.json
│  │  ├─ containers.json      ← ukuran ISO container dan ukuran detail modelnya
│  │  ├─ rules.json           ← angka aturan: jarak aman dermaga, batas angin, dst.
│  │  ├─ prices.json          ← SEMUA harga dan tarif (Rupiah): modal awal, bangun, alat, tarif, upgrade
│  │  ├─ upgrades.json        ← definisi upgrade alat dan terminal (Tugas 25)
│  │  ├─ structure-models.json ← ukuran detail model dermaga, trestle, yard, jalan, gate (Tugas 38)
│  │  ├─ maps/                ← preset peta: heightmap, seed, titik tengah, jalan akses
│  │  │  ├─ surabaya.json
│  │  │  └─ batam.json
│  │  └─ geo/                 ← peta kasar Indonesia (sumber tools/geo, TIDAK dimuat game)
│  ├─ sim/                    ← SEMUA logika game. Berjalan di worker.
│  │  ├─ worker.ts            ← pintu masuk worker: Comlink.expose(api)
│  │  ├─ api.ts               ← implementasi SimApi
│  │  ├─ world.ts             ← objek World: seluruh state game
│  │  ├─ clock.ts             ← jam game, kecepatan, loop langkah
│  │  ├─ attention.ts         ← kembali ke kecepatan bawaan saat ada event penting
│  │  ├─ rng.ts               ← random dengan seed (agar bisa diulang dan di-save)
│  │  ├─ commands.ts          ← terapkan perintah pemain ke World
│  │  ├─ snapshot.ts          ← susun Snapshot dari World
│  │  ├─ debugTrucks.ts       ← alat dev: truk bolak-balik gate ↔ blok yard
│  │  ├─ cargo.ts             ← container impor di kapal, booking ekspor, rencana susun di kapal, job bongkar
│  │  ├─ hatches.ts           ← tutup palka per bay: kapan dibuka dan ditutup, HMC yang memindahkannya
│  │  ├─ kpi.ts               ← KPI kunjungan kapal: moves, berth time, waiting time
│  │  ├─ rail.ts              ← crane dan alat yard bergeser lurus, jarak antar alat, waktu angkat
│  │  ├─ equipment.ts         ← katalog equipment.json untuk sim
│  │  ├─ quays.ts             ← bingkai dermaga: titik sandar dan titik depan dermaga
│  │  ├─ sea.ts               ← laut peta: grid laut, anchorage, pintu masuk, pangkalan tugboat, peringatan dermaga
│  │  ├─ testing/terminal.ts  ← peta dan terminal kecil untuk test (bukan bagian game)
│  │  ├─ systems/             ← satu file per sistem, dipanggil tiap langkah
│  │  │  ├─ ships.ts          ← kedatangan, anchorage, batas tunggu 24 jam
│  │  │  ├─ tugs.ts           ← pengiriman tugboat, berth otomatis
│  │  │  ├─ cranes.ts         ← siklus HMC (bongkar dan muat)
│  │  │  ├─ vehicles.ts       ← gerak kendaraan di jaringan jalan
│  │  │  ├─ units.ts          ← alat darat milik pemain: penugasan, jalan ke pos, parkir
│  │  │  ├─ jobs.ts           ← antrean tugas pindah container
│  │  │  ├─ yard.ts           ← slot blok, tumpukan sampai tier
│  │  │  ├─ gate.ts           ← truk eksternal, pengiriman alat dari dealer
│  │  │  ├─ deliveries.ts     ← alat yang dibeli: lewat gate atau lewat laut
│  │  │  ├─ contracts.ts      ← tawaran dan SLA kontrak sekali sandar
│  │  │  ├─ economy.ts        ← pemasukan dan biaya
│  │  │  ├─ maintenance.ts    ← kondisi alat, servis, breakdown
│  │  │  ├─ reputation.ts     ← skor 0-100 dan peringatan
│  │  │  └─ weather.ts        ← cuaca musiman
│  │  ├─ nav/
│  │  │  ├─ roadGraph.ts      ← jalan yang digambar → graph
│  │  │  ├─ seaGrid.ts        ← grid laut, A* kapal, pelurusan dan penghalusan jalur
│  │  │  ├─ astar.ts
│  │  │  └─ reservations.ts   ← reservasi persimpangan
│  │  └─ save/
│  │     ├─ serialize.ts
│  │     └─ migrations.ts
│  ├─ bridge/
│  │  ├─ simClient.ts         ← buat worker, Comlink.wrap, terima snapshot
│  │  ├─ selection.ts, design.ts ← pilihan objek dan mode desain (render ↔ ui)
│  │  └─ modelViewer.ts       ← model 3D alat untuk layar Alat (render menyediakan, ui memakai)
│  ├─ render/                 ← Three.js. Hanya menggambar.
│  │  ├─ renderer.ts          ← scene, kamera, lampu, loop requestAnimationFrame
│  │  ├─ renderClock.ts       ← jam gambar: satu waktu game halus untuk semua yang bergerak (bagian 6)
│  │  ├─ frameHistory.ts      ← beberapa frame snapshot terakhir menurut gameTime (movers, kapal)
│  │  ├─ waterCut.ts          ← stencil: laut bolong di dalam lambung kapal
│  │  ├─ camera.ts            ← kontrol mouse/keyboard
│  │  ├─ assets.ts            ← placeholder kosong, belum dipakai (model dibuat di models/)
│  │  ├─ edgeFog.ts           ← kabut di tepi peta: peta memudar ke warna langit (shader fog diganti)
│  │  ├─ weather.ts           ← langit lebih gelap dan hujan sederhana saat cuaca buruk
│  │  ├─ palette.ts           ← semua warna netral (terrain, laut, jalan, objek, tanda, lampu, galeri)
│  │  ├─ lod.ts               ← pilih LOD0 atau LOD1 menurut jarak kamera
│  │  ├─ gallery.ts           ← halaman galeri aset: grid 1 m, kamera orbit, tombol LOD, label
│  │  ├─ equipmentViewer.ts   ← layar Alat: gambar diam tiap alat dan model 3D yang bisa diputar
│  │  ├─ surface.ts           ← tinggi permukaan di bawah alat yang bergerak (struktur atau tanah)
│  │  ├─ models/              ← model low-poly prosedural (lihat "Model 3D prosedural")
│  │  │  ├─ build.ts          ← pembantu: Surface (kotak, quad), silinder, bevelBox, merge, triangleCount
│  │  │  ├─ container.ts      ← container 20 ft dan 40 ft, LOD0 dan LOD1
│  │  │  ├─ feederShip.ts     ← kapal feeder: lambung, rumah geladak, palka, tutup palka, bidang garis air
│  │  │  ├─ truckPool.ts      ← pool truk: aspal, kerb, garis lajur, garis henti, panah keluar
│  │  │  ├─ hmc.ts            ← HMC: undercarriage, outrigger, tower, boom, spreader
│  │  │  ├─ truck.ts          ← tractor dan chassis 40 ft (internal dan eksternal), roda terpisah
│  │  │  ├─ tugboat.ts        ← tugboat
│  │  │  ├─ rtg.ts            ← RTG selebar bloknya, trolley dan spreader
│  │  │  ├─ reachStacker.ts   ← reach stacker: boom teleskopik dan spreader
│  │  │  ├─ spreader.ts       ← spreader teleskopik 20/40 ft (dipakai RTG dan reach stacker)
│  │  │  ├─ quay.ts           ← dermaga dan trestle
│  │  │  ├─ yardBlock.ts, road.ts, gate.ts
│  │  │  ├─ structureDetails.ts ← fender, bollard, tiang lampu, tiang pancang (instancing)
│  │  │  ├─ structureLevels.ts  ← ketinggian permukaan struktur (dari shared/levels.ts)
│  │  │  └─ index.ts          ← daftar model untuk galeri
│  │  └─ layers/              ← satu file per jenis objek yang digambar
│  │     ├─ terrain.ts        ← mesh terrain dari heightmap, laut, jalan akses, kontur mode desain
│  │     ├─ containers.ts     ← InstancedMesh container: sel yard per LOD, container yang dibawa alat
│  │     ├─ movers.ts         ← kendaraan, crane, tugboat
│  │     ├─ trucks.ts         ← truk detail: instancing, roda berputar, tractor menekuk saat belok
│  │     ├─ ships.ts
│  │     ├─ structures.ts     ← dermaga, trestle, blok yard, jalan, gate
│  │     ├─ pathMarks.ts      ← tanda peringatan (tanpa jalan, dermaga tak terjangkau), titik snap
│  │     └─ buildPreview.ts   ← bayangan objek saat pemain menggambar
│  ├─ ui/                     ← React. HUD dan panel.
│  │  ├─ store.ts             ← Zustand store
│  │  ├─ App.tsx
│  │  ├─ hud/                 ← bar atas, notifikasi, peringatan reputasi dan cuaca, langkah awal, menu bangun, panel dev
│  │  ├─ panels/              ← inspector, kontrak, alat, perawatan, keuangan, intro dan menu utama, game baru, kalah
│  │  └─ theme.css            ← warna, font Roboto, jarak (light mode)
│  ├─ audio/
│  │  ├─ bus.ts               ← AudioBus: channel, volume, play()
│  │  ├─ slots.ts             ← daftar slot suara (file boleh kosong)
│  │  └─ routes.ts            ← SimEvent → slot suara
│  └─ platform/
│     └─ files.ts             ← simpan/buka file (browser sekarang, Tauri nanti)
├─ tests/                     ← test yang melibatkan banyak sistem sekaligus
├─ CREDITS.md                 ← atribusi OSM, Natural Earth, NOAA ETOPO, audio pihak ketiga
├─ LICENSE                    ← GPL-3.0 (kode)
├─ index.html
├─ package.json
├─ tsconfig.json
└─ vite.config.ts
```

Test unit diletakkan di sebelah file yang dites, contoh `src/sim/clock.test.ts`.

Supaya file di `assets/` bisa diakses game, `vite.config.ts` memakai `publicDir: 'assets'`. Hasilnya file `assets/audio/<nama>` disajikan di `audio/<nama>` (buat URL dengan `import.meta.env.BASE_URL`, karena `base` di produksi adalah `/port-sim/`). Model 3D tidak memakai folder ini: semuanya dibuat prosedural di `src/render/models/`.

---

## 4. Batas sim, render, dan UI

Aturan import antar folder. Panah berarti "boleh meng-import".

```
             ┌──────────┐
             │  shared  │  ← tipe, protokol, satuan, geometri
             └────▲─────┘
      ┌───────────┼─────────────┬──────────┬─────────┐
   ┌──┴──┐   ┌────┴───┐   ┌─────┴──┐   ┌───┴──┐  ┌───┴───┐
   │ sim │   │ bridge │◄──│ render │   │  ui  │  │ audio │
   └─────┘   └───▲────┘   └────────┘   └──┬───┘  └───────┘
                 └────────────────────────┘
```

| Folder | Boleh import | Tidak boleh import |
|---|---|---|
| `shared/` | tidak ada (kecuali sesama `shared/`) | apa pun yang lain |
| `sim/` | `shared/`, `data/` | `three`, `react`, `render/`, `ui/`, `audio/`, `document`, `window` |
| `render/` | `shared/`, `bridge/`, `three` | `sim/`, `react` |
| `ui/` | `shared/`, `bridge/`, `react` | `sim/`, `three` |
| `bridge/` | `shared/`, `comlink` (worker dibuat lewat URL, bukan import) | `render/`, `ui/`, `audio/`, isi `sim/` |
| `audio/` | `shared/`, `bridge/` | `sim/` |

Aturan ini dipaksa oleh ESLint (`no-restricted-imports`), jadi kesalahan langsung ketahuan.

Pembagian tugas:

- **sim** memutuskan segalanya. Contoh: apakah dermaga boleh dibangun di sini, truk mana yang mengambil container ini, berapa uang yang masuk.
- **render** menggambar snapshot terakhir. Render boleh menghitung hal visual saja (interpolasi posisi, animasi lampu), tidak pernah aturan game.
- **ui** menampilkan angka dan tombol, lalu mengirim perintah. UI tidak pernah mengubah state game secara langsung.
  Tiap bagian HUD di `App.tsx` dibungkus `ui/ErrorBoundary.tsx`. Bila satu panel error saat digambar, hanya bagian itu yang diganti pesan singkat (detailnya di console), dan menu lain tetap ada. Bagian itu mencoba lagi saat game baru dimulai atau di-load (`gameId` di store), atau, untuk panel detail, saat pilihan berganti.
- **Preview bangunan** (bayangan saat menggambar dermaga) dihitung di thread utama memakai fungsi dari `shared/geometry.ts`, agar terasa instan. Keputusan akhir tetap di sim: bila sim menolak, preview berubah merah dan muncul alasannya.

### Kontrol kamera dan input (sementara, dievaluasi saat playtest)

| Input | Aksi |
|---|---|
| Klik kiri lalu seret | Geser peta (pan). |
| Klik kiri tanpa bergerak (kurang dari 5 px) | Pilih objek di bawah kursor (raycast). Klik di tempat kosong membatalkan pilihan. |
| Klik tengah (klik scroll) lalu seret | Putar dan miringkan kamera. |
| Scroll | Zoom ke arah kursor. |
| Klik kanan | Batalkan pilihan. Menu konteks browser dimatikan di canvas. |
| W A S D / Q E | Geser / putar kamera. |

Letak kodenya:

- `render/camera.ts` memasang `MapControls` dan semua event mouse dan keyboard.
- `render/clickDrag.ts` membedakan klik dan seret. File ini tanpa Three.js dan DOM, jadi bisa dites dengan Vitest.
- `render/wheelZoom.ts` menghaluskan zoom scroll, baik dari roda mouse maupun touchpad (termasuk pinch). Tiap event wheel hanya menambah zoom yang tertunda, lalu tiap frame menjalankan sebagiannya. File ini juga tanpa Three.js dan DOM.
- `render/renderer.ts` melakukan raycast. Yang bisa dipilih: kapal, alat, container, lalu struktur di bawahnya (container yard, dermaga, trestle, jalan, gate). Container terpilih diberi warna sorotan, struktur terpilih garis tepi oranye.
- Pilihan disimpan di `bridge/selection.ts` (`setSelectedId`, `onSelection`), karena `render/` dan `ui/` tidak boleh saling import. Store Zustand menyalinnya ke `selectedId`.

### Mode desain (masterplan 2D)

Semua pembangunan lewat mode desain (GDD 4.5).

1. **Rencana ada di thread utama.** Objek yang digambar pemain disimpan sebagai `Plan` di store UI (`src/ui/`). Sim belum tahu apa-apa sampai pemain menekan Setujui.
2. **Preview instan.** Validasi (tumpang tindih, area bangun) dan hitung biaya ada di `src/shared/` sebagai fungsi murni, dipakai UI untuk preview dan dipakai sim untuk keputusan akhir.
3. **Setujui = satu Command.** UI mengirim `{ type: 'applyPlan', plan }`. Sim memvalidasi ulang semuanya, lalu menerapkan seluruh rencana sekaligus atau menolak seluruhnya (atomik). Bila diterima: uang dipotong, struktur dibuat, graph jalan dibangun ulang. Bila ditolak: hasilnya daftar kesalahan per objek, dan rencana tetap ada di UI untuk diperbaiki.
4. **Tampilan 2D** memakai renderer Three.js yang sama dengan kamera ortografis dari atas dan material datar. Tidak ada canvas kedua.
5. Durasi pembangunan (setelah MVP) cukup ditambah di sim: struktur dibuat dengan status `underConstruction` sampai waktunya habis. Alur rencana dan Setujui tidak berubah.

Letak kodenya:

- `shared/plan.ts`: tipe `Plan` (objek bangun, bongkar, ubah peruntukan, dan ubah ukuran), `checkPlan` (validasi dan biaya), `shapePolygon` (garis luar; untuk jalan lengkung tidak cembung), `shapePieces` (potongan cembung untuk cek tumpang tindih: satu persegi panjang, atau satu per potongan jalan lengkung). Bentuk struktur (`StructureShape`, `Structure`) ada di `shared/types.ts`. Harga bangun dan modal awal ada di `prices.json` (`buildCost` per m², `startingMoney`: Rp 1 triliun untuk sementara, Tugas 20). Sim menggabungkan `buildCost` dengan aturan bangun dari `rules.json` menjadi `BUILD_RULES` (`sim/build.ts`), yang juga dikirim ke UI lewat `FullState.buildRules`.
- `sim/build.ts`: `applyPlan`, dipanggil langsung oleh command `applyPlan` (bukan lewat antrean), agar bisa menjawab daftar kesalahan dan tetap jalan saat pause.
- `bridge/design.ts`: perantara `render/` dan `ui/`: mode desain nyala atau mati, preview rencana (ui ke render), dan klik di peta 2D (render ke ui).
- `ui/design.ts` dan `ui/panels/DesignPanel.tsx`: aksi rencana dan panel rencana. Tombol B pindah mode, Escape atau klik kanan kembali ke alat Pilih, Delete = Hapus objek.
- `render/designView.ts`: kamera ortografis (utara di atas), geser dan zoom, grid 10 m, 100 m, 1 km, dan skala. `render/layers/buildPreview.ts` menggambar rencana, `render/layers/structures.ts` menggambar struktur yang sudah jadi.
- Menggambar persegi panjang (dermaga, trestle, blok yard): 3 klik di `ui/drawRect.ts` (titik awal A, titik akhir B, lalu lebar). Titik, panjang, dan lebar selalu dibulatkan ke meter. Arah sisi A–B bisa snap per 15° atau dikunci ke sudut yang diketik pemain (pilihan di panel). Sisi A–B selalu menjadi sisi kanan persegi panjang (dilihat searah `rotation`); bila kursor di kanan A–B, `rotation` diputar 180°.
- Dermaga dan trestle (Tugas 11): Aturannya di `checkPlan`: trestle berpangkal di darat dan menjorok ke laut, paling panjang `rules.build.trestleMaxLengthM`; dermaga menempel darat atau tumpang tindih dengan trestle (hanya pasangan dermaga dan trestle yang boleh tumpang tindih). `shared/berth.ts` mencari sisi depan dermaga (sisi panjang yang lebih banyak airnya di depannya), membaca ada tidaknya air tiap 5 m di depannya (`water`, dari heightmap), dan memilih kapal terbesar dari `ships.json` menurut panjang (GDD 3.4.7, `rules.berth`). Kedalaman laut tidak dipakai (GDD 4.1). Dermaga yang tidak bisa dicapai kapal dari laut lepas diberi peringatan oleh grid laut (bagian 7), juga di panel desain. Test yang memakai data asli ada di `tests/berth.test.ts` dan `tests/quayRules.test.ts`, dengan peta uji `shared/testing/coastMap.ts`.
- Blok yard (Tugas 12): struktur `yardBlock` (`YardBlockShape`: persegi panjang plus `use`, impor atau ekspor). `shared/yard.ts` membagi blok menjadi grid slot (GDD 4.3). Sejak save versi 31 ukurannya per kotak: panjang = slot × `YARD_SLOT_LENGTH_M`, lebar = row × `YARD_ROW_WIDTH_M` + `rules.yard.nearEdgeM` + `rules.yard.farEdgeM` (`yardShapeSize`), row `rules.yard.minRows` sampai `maxRows`, tanpa sisa lahan. Penampang dan aturan lengkapnya di subbagian "Container yard per kotak" (bagian 14). CY lama (`YardBlockShape.legacyLane`) tetap memakai jalur alat selebar `rules.yard.equipmentLaneM` di sepanjang sisi A–B, lalu row dan lajur slot utuh sebanyak yang muat, di tengah sisa lahan. Kapasitas TEU yang ditampilkan = slot × 2 TEU × `rules.yard.capacityTiers`. Blok harus seluruhnya di daratan. Di layar, blok yard disebut **container yard**. Blok baru berperuntukan impor (`NEW_YARD_USE` di `ui/design.ts`). Peruntukan diubah di tampilan 3D: klik kiri blok (`structures.pick`), lalu tombol Impor atau Ekspor di `ui/panels/YardPanel.tsx` mengirim Command `setYardUse` (gratis). Di sim, command itu dijalankan sebagai rencana satu objek `{ action: 'setYardUse', structureId, use }` lewat `applyPlan`, jadi pengecekannya sama. Di sim, tiap struktur `yardBlock` punya `YardBlock` di `world.yardBlocks` dengan id yang sama (`yardBlockOf`): dibuat, diubah, dan dihapus oleh `applyPlan`, dan dibangun ulang dari struktur saat load (tidak disimpan). Ukuran lajur slot blok baru mengikuti `containerMix.teuShare40ft`, tanpa angka acak. Render: lantai blok dan marka (GDD 7.1.10: tanda plus di sudut slot, jalur roda RTG, panah jalur truk, tulisan IMP atau EXP). Test: `shared/yard.test.ts` (hitung slot), `tests/yardRules.test.ts` (aturan rencana).
- Jalan dan gate (Tugas 13): struktur `road` (`RoadShape`: persegi panjang dengan garis tengah dari ujung A ke B searah `rotation`, plus `oneWay`; jalan satu arah hanya boleh dilalui dari A ke B) dan `gate` (`GateShape`, ukuran tetap `rules.gate`, truk lewat searah panjangnya). Jalan harus seluruhnya di daratan, lebar `rules.road.minWidthM` sampai `maxWidthM`, panjang garis tengah paling sedikit `rules.road.minLengthM` (10 m; hanya jalan baru, jalan lama yang lebih pendek tetap dimuat dan dilewati). Jalan boleh tumpang tindih dengan jalan, gate, dan trestle (tempat menyambung). Gambar jalan: `ui/drawRoad.ts`, klik A lalu klik B, dan jalan berikutnya langsung mulai dari B (klik kanan berhenti). Tiap ujung menempel (urutan prioritas) ke ujung jalan atau gate terdekat, ke tepi blok yard atau dermaga, atau ke garis tengah trestle atau jalan kota, dalam jangkauan 14 px di layar (`DesignPointer` membawa `mpp`, meter per pixel). Ujung B yang menempel ke tepi blok yard, dermaga, trestle, atau jalan kota tetap memakai arah yang sudah di-snap dari A (`rayToSnap`: titik potong garis lurus dengan tepi atau garis tengahnya), kecuali mode sudut bebas. Mode sudut: per 15° (bawaan), tetap (sudut diketik), atau bebas (`AngleSnap` di `ui/drawRect.ts`). Jalan yang dimulai di ujung jalan atau gate juga snap ke arah lurus melanjutkannya (`prefer`). Ujung yang menempel di tepi blok yard atau dermaga ditarik mundur sepanjang jalan (`fitRoadEnds`) sampai sudut jalan tepat di luar tepi itu: jalan menyentuh (tersambung) tanpa tumpang tindih. Ujung yang tidak menempel dibulatkan ke meter, dan arahnya ikut snap sudut. Gate ditaruh dengan satu klik, diputar dengan R (15°) atau sudut yang diketik. Di dekat ujung jalan (kursor di atas tempat gate yang menempel, atau dekat ujung jalan), gate menyambung jalan itu. Setelah Setujui, pemain tetap di mode desain. Peringatan path (bagian 8) tidak menghalangi Setujui. Panel menampilkannya sebagai daftar, dan peta menampilkan tanda segitiga. Di mode desain, peringatan dihitung untuk keadaan setelah rencana. Di 3D, yang tampil adalah peringatan dari sim. Jalan hanya boleh menyambung ke gate di ujung gate yang terbuka, segaris dengan gate (`roadJoinsGateSideways` di `shared/plan.ts`, kesalahan rencana). Render: jalan aspal dengan garis putus-putus di tengah (dua arah) atau panah (satu arah). Gate berupa atap dengan dinding rendah di kedua sisi panjang, pulau pembatas lajur dengan pos jaga searah jalan truk, dan kedua ujung terbuka. Di mode desain, gate menampilkan garis lajur putih dan panah di kedua ujungnya. Test: `shared/roadGraph.test.ts` (graph dan BFS), `sim/nav/roadGraph.test.ts` (world, event, dan load), `tests/roadRules.test.ts` (aturan rencana), `ui/drawRoad.test.ts` (snapping).
- Jalan lengkung dan cabang di tengah jalan: `RoadShape.bend` (opsional) adalah titik sudut tikungan. Jalan lengkung = kurva Bezier kuadrat dari A ke B yang ditarik ke `bend`. Field persegi panjangnya tetap tali busur A–B, jadi `centerLine` tetap memberi kedua ujung. Geometrinya di `shared/road.ts`: `roadPath` (kurva dipotong per 5° belokan, 4 sampai 36 potongan, selalu sama untuk bentuk yang sama), `roadLengthM` (panjang sepanjang kurva, dipakai untuk harga), `pathOutline`, `pathPieces`, `minCurveRadiusM`, `endDirections` (arah keluar ujung = garis singgung). Aturan rencana: jari-jari terkecil minimal max(`rules.road.minCurveRadiusM`, setengah lebar + 1 m). Gambar: tombol Lurus atau Lengkung di panel (tombol C). Lengkung = tiga klik: titik awal, titik sudut, titik akhir. Titik sudut ikut snap sudut dari titik awal (dan lurus melanjutkan ujung jalan), titik akhir ikut snap sudut dari titik sudut. Titik sudut yang hampir segaris dengan A–B (kurang dari `STRAIGHT_BEND_M`) membuat jalan lurus. Ujung jalan juga menempel ke **badan** jalan lain (`roadPathsOf`, jenis snap `road`): bila kursor di atas jalan, sebelum tepi container yard atau dermaga; bila hanya dekat, sesudahnya. Jalan tidak dipotong menjadi dua struktur: graph jalan yang membuat node di titik itu (pertigaan atau perempatan), lihat bagian 8. Marka: `junctionsOf` (`shared/roadGraph.ts`) mencari node dengan tiga tetangga atau lebih, dan `roadMarkings` tidak menggambar marka dalam jari-jari persimpangan itu (setengah lebar jalan terlebar + 1 m), jadi bidang persimpangan polos. Untuk sementara semua marka dua arah berupa garis putus-putus. Render 3D jalan lengkung: pita aspal (`ribbonGeometry`) mengikuti `pathOutline`. Test: `shared/road.test.ts`, `tests/curvedRoads.test.ts`.
- Ubah ukuran dermaga dan container yard: item rencana `{ action: 'resize', structureId, rect }` (`RESIZABLE`: `quay` dan `yardBlock`). Bentuk baru dicek seperti objek baru di tempatnya (tidak boleh memutar). Biaya (`resizeCost`): luas yang bertambah dibayar penuh, luas yang berkurang dikembalikan `prices.json buildCost.resizeRefundShare` (0,5) dari harganya, jadi total rencana bisa negatif (panel menulis "Total pengembalian"). Sim (`sim/build.ts`) menolak bila dermaga dipegang kapal, ada alat yang ditugaskan di sana, atau container yard masih berisi container (alasan yang sama dengan bongkar). Bila diterima: struktur diganti objek baru dengan id yang sama, `YardBlock`-nya dibuat ulang untuk grid slot baru, dan graph jalan dibangun ulang (titik layanannya pindah). UI (`ui/design.ts`): dengan alat Pilih, dermaga atau container yard terpilih (sudah dibangun atau masih rencana) punya kotak putih di tengah tiap sisi (`sideHandles`, digambar `pathMarks.ts`). Klik kotak, gerakkan kursor, klik lagi: sisi itu pindah (meter bulat), sisi seberangnya tetap. Klik kanan membatalkan. Yang sudah dibangun mendapat (atau mengganti) item `resize`, dan item itu hilang lagi bila ukurannya kembali seperti semula. Yang masih rencana langsung berubah bentuk. Struktur yang diubah ukurannya disembunyikan di tampilan desain (`resizedIds`), dan preview menggambar bentuk barunya.
- Snap tepi dan garis bantu (`ui/edgeSnap.ts`): saat sisi dipindah (ubah ukuran), dan saat menggambar persegi panjang baru (panjang sisi pertama dan lebarnya), sisi yang bergerak menempel ke garis sisi lain yang sejajar dalam jangkauan snap (tepi container yard, dermaga, jalan, gate, trestle), paling jauh 400 m di sepanjang arah sisi. Garis itu tampil putus-putus (`PlanPreview.guides`, panjang putus `dashM` mengikuti zoom). Sebelum klik pertama persegi panjang baru, titik di bawah kursor juga menempel ke perpanjangan sisi terdekat dalam jangkauan snap, atau ke perpotongan dua garis sisi bila keduanya dekat (`snapPointToEdges`). Garis bantu dan cincin snap langsung tampil saat hover, dan klik pertama memakai titik itu. Test: `tests/resize.test.ts`, `ui/edgeSnap.test.ts`.

### Model 3D prosedural

GDD 7.1 dan 8.1.

1. **Tempat.** Semua model di `src/render/models/`, satu file per jenis objek (`container.ts`, `feederShip.ts`, `hmc.ts`, `truck.ts`, `tugboat.ts`, `reachStacker.ts`, `rtg.ts`, `quay.ts` untuk dermaga dan trestle, `yardBlock.ts`, `road.ts`, `gate.ts`, dan `structureDetails.ts` untuk detail kecil struktur). Tiap file mengekspor fungsi pembuat yang mengembalikan `ModelLods`: `{ lod0: BufferGeometry, lod1: BufferGeometry, parts?: Record<string, Object3D> }` (`models/build.ts`). Model baru juga didaftarkan di `models/index.ts` agar muncul di galeri.
2. **Bentuk.** Gabungan bentuk dasar (kotak dan quad dari `Surface`, silinder Three.js, extrude) yang di-merge dengan `mergeGeometries` (`merge` di `models/build.ts`). Semua bagian non-indexed dengan normal datar, hanya atribut `position`, `normal`, dan `color` (tanpa uv, tanpa tekstur). Vertex color adalah faktor terang dari `src/render/palette.ts`; warna instance (misalnya warna lini) dikalikan dengannya. Material: `modelMaterial()` (Lambert putih, `vertexColors`). Muka yang tidak pernah terlihat (bagian bawah, ujung yang tertutup) tidak dibuat.
3. **Dimensi.** Semua ukuran dalam meter dari `src/data/` (container, kapal, alat). Tidak ada angka ukuran yang ditulis langsung di file model. Karena `render/` tidak boleh meng-import `data/`, datanya datang dari sim lewat `FullState` (contoh `containerSpec` dari `containers.json`, `shipClasses` dari `ships.json`). Galeri membacanya langsung di `src/gallery.ts` (di luar folder yang dibatasi). Sumbu model: panjang searah +x (depan), y ke atas, pivot di tengah bawah, 1 unit = 1 m.
4. **LOD.** `render/lod.ts`: LOD0 bila jarak ke kamera di bawah `LOD0_MAX_DISTANCE_M` (450 m), kembali ke LOD1 setelah 15 m lebih jauh (agar tidak berkedip). Di tampilan desain selalu LOD1. Contoh anggaran: container LOD0 530 segitiga (20 ft) dan 794 (40 ft), LOD1 44 segitiga.
5. **Instancing container** (`render/layers/containers.ts`). Container di yard disimpan per sel peta 64 x 64 m, satu pool per sel dan ukuran. Satu pool berisi dua `InstancedMesh` (LOD0 dan LOD1) yang memakai buffer matrix dan warna instance yang sama, jadi ganti LOD hanya mengganti mesh yang tampil, tanpa upload ulang. Sel di luar layar dilewati oleh frustum culling (bounding sphere instance-nya). Container high cube memakai geometri yang sama, diskalakan di sumbu y. Pick memakai mesh LOD1. Container di truk (`unit`, `gateTruck`) dan di tangan crane (`unit`) diisi ulang tiap frame ke mesh kecil per ukuran dan LOD, di titik yang diberikan `movers.carryMatrix(id, out, tinggiContainer, alongM)` (dek chassis truk di tempat dari `shared/chassis.ts`, di bawah spreader HMC, RTG, dan reach stacker; titik tetap di depan atau di bawah bentuk pengganti bila alat itu tidak punya model di data). Container di kapal (Tugas 34) punya pool sendiri per kapal di dalam grup kapalnya, jadi ikut bergerak bersama kapal. Posisinya dari slot (`shared/shipStowage.ts`: `slotXZ`, `stowBaseY`, tinggi tumpukan dihitung dari bawah agar high cube tidak menembus container di atasnya). Pool kapal diisi ulang hanya bila container di kapal berubah atau status tutup palka berubah (`hatchKey`). LOD-nya mengikuti LOD kapal. Kendaraan dan alat yang jumlahnya banyak juga memakai instancing. Objek dengan bagian bergerak (boom HMC, spreader, gantry RTG) memakai `parts` yang di-update per frame dari snapshot sim.
6. **Container sebagai satu sumber kebenaran.** Posisi setiap container di snapshot sim selalu satu dari: slot kapal (bay, row, tier), spreader alat, chassis truk, atau slot yard. Render hanya menggambar posisi itu, sehingga container tidak pernah muncul atau hilang tiba-tiba. Container di palka hanya digambar bila tutup palka bay itu sudah tidak di atasnya (status `onQuay`); selama tertutup tidak terlihat dari luar, jadi dilewati.
7. **Palka kapal.** Sim menyimpan status tutup palka per bay (`closed`, `lifted`, `onQuay`) dan posisi tutup yang sedang diangkat. Urutan kerja per bay: bongkar container geladak di atas tutup palka, angkat tutup palka ke dermaga, kerjakan palka, pasang kembali tutup palka, lalu muat container geladak. Kapal tidak bisa berangkat sebelum semua tutup palka berstatus `closed`. Tutup palka digambar sebagai `parts` kapal (`hatch0` ... `hatch7`, satu per bay 40 ft, di posisi tertutup). Saat `onQuay` tutup dipindah ke baris tutup di dermaga, di posisi dan arah dari sim, di atas tutup lain di tumpukannya (`HatchView.level` kali tebal tutup). Saat `lifted` tutup menggantung di bawah spreader HMC yang memegangnya (`HatchView.craneId`, `movers.spreaderMatrix`). Logika sim ada di Tugas 34 dan 35 di bawah.
8. **Galeri.** `?gallery` (hanya mode dev, `npm run dev` lalu `http://localhost:5173/?gallery`) membuka halaman galeri tanpa sim: semua model dari `models/index.ts` berjajar di atas grid 1 m (garis tebal tiap 10 m), dengan tombol LOD0/LOD1 dan wireframe, label nama, dimensi, dan jumlah segitiga per model, serta kamera orbit (seret kiri putar, seret kanan geser, scroll zoom). `main.tsx` memuat `gallery.ts` hanya bila `import.meta.env.DEV`, jadi galeri tidak ikut di build produksi. Parameter untuk screenshot: `&only=<teks>` hanya menampilkan model yang namanya memuat teks itu (dan kamera menyesuaikan ke model itu), `&from=x,y,z` menaruh kamera di titik itu.
9. **Test.** `tests/containerModel.test.ts` (bounding box 20 ft dan 40 ft sesuai ukuran ISO dengan toleransi 1 cm, data sama dengan `shared/geometry.ts`, warna lini kusam), `tests/containerLayer.test.ts` (posisi yard tetap di slot sim, LOD menurut jarak, container ikut truk), `tests/hmcModel.test.ts` (ukuran HMC, parts, LOD, pose spreader, jam crane di 10x), `tests/truckModel.test.ts` (truk, chassis, container di chassis), `tests/tugModel.test.ts` (ukuran tugboat sama dengan footprint, lunas di y = 0, warna dari palet, LOD, garis air di permukaan laut, galeri), `tests/rtgModel.test.ts` dan `tests/reachStackerModel.test.ts` (ukuran, parts, LOD, pose spreader, spreader tepat di container saat latch, jam crane di 10x), `tests/structureModels.test.ts` (struktur sebesar yang digambar, letak fender, bollard, tiang pancang, grid slot, lampu, marka jalan, lajur gate, instancing, LOD, tampilan desain tetap), `src/render/lod.test.ts`.
10. **Tugboat** (`models/tugboat.ts`, Tugas 37). Ukuran dari `equipment.json` (`footprint` dan `tugModel`). Footprint adalah kapal beserta fendernya, jadi lambung berada di dalamnya sejauh `fender.thicknessM`. Lambung pendek dan lebar: buritan transom dengan sudut terpotong, sisi lurus, haluan bulat, warna antifouling di bawah garis air. Forecastle yang lebih tinggi membawa deckhouse dan wheelhouse tinggi dengan jendela di semua sisi, tiang, radar, dan dua cerobong. Dek belakang punya winch towing dan tiang towing (H-bitt). Fender karet tebal di haluan dan buritan, pita gesek dan ban gantung di sisi. LOD1: lambung, satu pita fender gelap, dek, bangunan atas sebagai kotak. Tanpa bagian bergerak. Lunas di y = 0; `layers/tugs.ts` menggambarnya dengan instancing (satu `InstancedMesh` per LOD) dan menurunkannya sejauh `draftM`, jadi garis air tepat di permukaan laut.
11. **RTG** (`models/rtg.ts`, Tugas 37). Ukuran dari `equipment.json` (`footprint.lengthM` dan `rtgModel`). Lebarnya (`spanM`, kaki ke kaki) mengikuti blok tempat ia bekerja: di atas truk dan semua row (`shared/yardMachines.ts rtgSpanM`), jadi model dibuat per span. Gantry: dua sill memanjang di atas ban karet (dua per sudut), empat kaki, balok atas di tiap sisi dengan penguat K, dua girder melintang dengan rel trolley, tangga, dan rumah mesin di sill sisi jauh. Tinggi girder dari `liftHeightM` (1 over 5) ditambah spreader. `parts`: `trolley` (berjalan melintang di girder, kabin menggantung di samping girder), `hoist` (tali, `scale.y` = panjangnya), `spreader` (`models/spreader.ts`, teleskopik 20/40 ft). Gantry bergerak sebagai satu objek (posisi model). `poseRtg` memasang trolley, tinggi kait, yaw, dan ukuran. LOD0 di bawah 5.000 segitiga, LOD1 berupa kotak.
12. **Reach stacker** (`models/reachStacker.ts`, Tugas 37). Ukuran dari `reachStackerModel`. Dibuat supaya terbaca sebagai reach stacker, bukan mobile crane: rangka berat yang rendah di dua gandar (gandar penggerak dengan ban kembar di depan, spatbor), pelat depan, walkway, kabin di atas dudukan di kiri boom (jendela lebar, pegangan tangan), rumah mesin, counterweight selebar mesin dengan sudut terpotong di belakang, pelat dan pipa kaki boom, kaki silinder, lampu putar, dan lampu kerja. Boom luar berupa kotak meruncing (lebih tinggi di kaki) dengan lug; head pendek (yoke) dengan rotator lebar (`head.dropM` 0,9 sejak `equipment.json` version 11, hanya untuk render). `parts`: `boom` (luff di kaki belakang, berisi `boomInner`: bagian teleskopik, `position.x` = seberapa jauh keluar), `cylinder` (dua silinder angkat dari rangka ke bawah boom), `head` (menggantung tegak dari ujung boom), `spreader` (melintang mesin saat bekerja). `poseReachStacker` menghitung luff dan panjang boom dari jangkauan dan tinggi spreader (`reachStackerBoom`); boom boleh keluar melebihi `maxExtensionM` bila row-nya dalam.
13. **Struktur** (Tugas 38). Sebesar yang digambar pemain; ukuran detail dari `structure-models.json`, ketinggian dari `models/structureLevels.ts` (dipakai juga oleh bentuk polos, jadi container dan kendaraan tetap berdiri di tempat yang sama). Dibangun di bingkai struktur (x memanjang, z melintang; "kiri" game = -z), lalu diputar dan dipindah oleh layer; jalan dibangun langsung di koordinat dunia. Dermaga (`quay.ts`): dek beton, coping di tepi depan dengan garis kuning pudar di belakangnya, sambungan beton, dinding depan dengan pita basah di atas laut; sisi depan dari `quayFront`. Trestle: dek, kerb dan garis kuning di kedua sisi, balok kepala per baris tiang. Blok yard (`yardBlock.ts`, `yardMarkings.ts`): paving dan marka GDD 7.1.10, di LOD0 dan LOD1: tanda plus putih di tiap sudut slot dari `shared/yard.ts yardLayout` (sama dengan grid sim), jalur roda RTG oranye berarsir di kedua sisi, panah jalur truk tiap `yard.arrowSpacingM` searah truk, dan tulisan IMP atau EXP dari balok sederhana di jalur truk, berselang dengan panah. CY lama: jalur alat 15 m lebih gelap dengan garis kuning, plus tanda plus dan tulisan. Tidak ada pita warna peruntukan lagi. Jalan (`road.ts`): aspal, garis tengah putus-putus (dua arah), panah (satu arah), atau garis ganda utuh di tengah dan garis putus-putus di antara lajur tiap arah (4 lajur, `structure-models.json road.middle`), garis tepi; marka berhenti di persimpangan. Pool truk (`truckPool.ts`): aspal dan kerb rendah; LOD0 menambah garis antar lajur, garis henti di depan tiap slot, dan panah keluar di depan tiap lajur, dari `shared/truckPool.ts` (slot yang sama dengan sim). Gate (`gate.ts`, `structure-models.json` version 2): minimalis, slab dengan kerb rendah, satu atap sayap tipis (`canopy`: tebal di tengah `middleM`, menipis ke tepi `edgeM`, naik `riseM` ke tepi, menjorok `overhangM`) dengan tulang tengah, bertumpu pada satu tiang meruncing (`pillar`) di pulau tengah; pulau lain membawa pos jaga kaca; palang terangkat per lajur, garis henti dan panah; lajur sebanyak lebar gate dibagi `gate.laneM` (sama dengan garis lajur tampilan desain), separuh tiap arah, lajur kiri. Detail kecil (`structureDetails.ts`: fender, bollard, tiang lampu, tiang pancang) digambar dengan instancing oleh `layers/structureDetails.ts`: satu `InstancedMesh` per jenis, sel peta 256 m, dan LOD (dua LOD satu sel berbagi buffer matrix), LOD dipilih per sel. LOD struktur dipilih per struktur menurut jaraknya ke kamera (`structures.update`). Tampilan desain tetap memakai bentuk polos lama; di tampilan 3D bentuk polos disembunyikan tetapi tetap dipakai untuk pick. Tanpa data model, bentuk polos dipakai di 3D juga.

### Penamaan objek

GDD 7.3.6. Kodenya di `shared/naming.ts` (label, `checkName`) dan `sim/naming.ts` (nama default, rename).

1. Setiap entitas sim punya `name: string` dan `kind` (`EntityKind`): unit (`Unit.kind` = `kind` item alatnya), struktur (`Structure.kind` = `type`), dan kapal (`Ship.kind` = `'ship'`). Nama default dibuat sim saat entitas dibuat: label jenis (`NAME_LABEL`) + nomor urut per jenis: `HMC 1`, `RTG 1`, `Reach Stacker 1`, `Truk 3`, `Tugboat 2`, `Dermaga 1`, `Trestle 1`, `Blok Yard 2`, `Jalan 4`, `Gate 1`. Kapal dihitung per kelas dengan nama kelasnya dari `ships.json`: `Feeder 4`, `Kapal angkut berat 1`. Gedung belum ada; saat ditambah, jenisnya cukup diberi label di `NAME_LABEL` dan `KIND_LABEL`.
2. Penghitung nomor ada di `world.nameCounters` (kunci: jenis, atau `ship:<classId>`) dan hanya naik, jadi nomor tidak dipakai ulang setelah objek dihapus. Kapal kontrak mendapat namanya saat kontrak diterima (`Contract.shipName`), bersama id-nya, jadi layar kontrak sudah menampilkannya sebelum kapal datang. Tawaran belum punya nama kapal (hanya kelasnya), jadi tawaran yang ditolak tidak memakai nomor.
3. Merek disimpan terpisah di data alat dan tidak pernah dipakai sebagai nama.
4. Command `{ type: 'renameEntity'; id: number; name: string }` (langsung diterapkan, juga saat pause): sim memotong spasi, menolak nama kosong atau lebih dari `MAX_NAME_LENGTH` (32) karakter (dihitung per code point Unicode) dan id yang sudah tidak ada. Rename kapal juga mengganti `shipName` kontrak aktifnya. Nama baru ikut snapshot berikutnya (unit lewat `fleet`, struktur lewat `structures`, kapal selalu ada). Nama dan penghitung tersimpan di save (versi 19).
5. **UI.** Panel info (inspector) memakai `ui/panels/EntityHeader.tsx`: judulnya nama objek; klik nama atau ikon pensil untuk mengedit, Enter simpan, Esc (atau klik di luar) batal, alasan penolakan sim tampil di bawahnya. Di bawahnya berurutan **Jenis** (`KIND_LABEL`), **Merek** (alat saja), lalu info lain. Panelnya: `UnitPanel`, `ShipPanel`, `YardPanel` (container yard), dan `StructurePanel` (dermaga, trestle, gate, jalan). Semua struktur bisa dipilih di tampilan 3D (`structures.pick`, yang terdekat dengan kamera). Nama juga dipakai di notifikasi, daftar armada (layar alat), layar perawatan, kontrak (kapal), tugas alat (`postText`), dan label mode desain.
6. **Test.** `sim/naming.test.ts` (nomor per jenis dan per kelas kapal, nomor tidak dipakai ulang, nama kapal kontrak, rename valid dan tidak valid), `sim/save/serialize.test.ts` (save versi 19, nama tetap setelah save dan load, migrasi dari versi 18), `ui/notify.test.ts`.

---

## 5. Alur pesan antara worker dan thread utama

Ada tiga jenis pesan:

| Pesan | Arah | Isi | Frekuensi |
|---|---|---|---|
| **Command** | utama → worker | Perintah pemain: bangun dermaga, beli alat, tugaskan alat, terima kontrak, ganti kecepatan. | Saat pemain klik |
| **Snapshot** | worker → utama | Keadaan dunia untuk digambar: jam, uang, posisi kendaraan dan kapal, perubahan container. | Sekitar 20 kali per detik nyata |
| **SimEvent** | worker → utama (ikut di snapshot) | Kejadian: kapal tiba, alat rusak, reputasi turun, kontrak baru. Dipakai untuk notifikasi dan suara. | Saat terjadi |

### Diagram alur

```
 Pemain klik "Terima" di layar Kontrak
          │
          ▼
   ui/ (React)  ──── sim.command({ type: 'acceptContract', offerId: 12 }) ┐
                                                                          ▼
                                                            sim/ (Web Worker)
                                                            1. command masuk antrean
                                                            2. diterapkan di awal langkah berikutnya
                                                            3. sistem berjalan (tugs, ships, ...)
                                                            4. tiap ~50 ms susun Snapshot
          ┌───────────────── onSnapshot(snapshot) ◄───────────────────────┘
          ▼
   bridge/simClient.ts
     │   (render, ui, dan audio masing-masing berlangganan ke bridge)
     ├─► render/  simpan snapshot, gambar di frame berikutnya (interpolasi)
     ├─► ui/store ambil angka ringkas (uang, jam, reputasi), update React maksimal 4x/detik
     └─► audio/   cocokkan event dengan slot suara
```

### Protokol (isi `src/shared/protocol.ts`)

Ringkasan tipe utama. Tipe pendukung (`ShipView`, `CraneView`, `YardMachineView`, `UnitView`, `TerminalUpgradeView`, `ContractsView`, `FleetView`, `FinanceView`, `WeatherView`, `FullState`, dan lainnya) ada di file yang sama.

```ts
export type Speed = 0 | 1 | 5 | 10;   // 0 = pause

// Perintah dari pemain. Satu tipe per aksi (discriminated union).
export type Command =
  | { type: 'setSpeed'; speed: Speed }
  // Mode desain (GDD 4.5): bangun dan bongkar seluruh rencana sekaligus, atau tidak sama sekali.
  | { type: 'applyPlan'; plan: Plan }
  // Panel container yard di 3D: impor atau ekspor, gratis (dijalankan sebagai rencana satu objek).
  | { type: 'setYardUse'; blockId: number; use: 'import' | 'export' }
  // Bentuk objek rencana dari sebelum mode desain. Dari UI hanya applyPlan dan setYardUse yang dikirim.
  | { type: 'buildQuay'; polygon: Vec2[]; trestle?: Vec2[] }
  | { type: 'buildYardBlock'; polygon: Vec2[]; use: 'import' | 'export' }
  | { type: 'buildRoad'; from: Vec2; to: Vec2; width: number; oneWay: boolean }
  | { type: 'buildGate'; position: Vec2; rotation: number }
  | { type: 'demolish'; objectId: number }
  // Alat (GDD 3.5): beli (dikirim setelah waktu tunggu), lalu tugaskan unit yang sudah datang.
  | { type: 'buyEquipment'; equipmentId: string; count: number }
  | { type: 'assignUnit'; unitId: number; post: UnitPost }   // HMC ke dermaga, RTG/reach stacker ke yard, truk ke pool
  // Kontrak (GDD 5.3)
  | { type: 'acceptContract'; offerId: number }
  | { type: 'rejectContract'; offerId: number }
  // Perawatan (GDD 3.5): servis saat alat bebas, atau langsung diperbaiki bila rusak.
  | { type: 'scheduleService'; unitId: number }
  // Upgrade (Tugas 25): tingkat berikutnya untuk satu unit, atau untuk upgrade terminal.
  | { type: 'upgradeUnit'; unitId: number }
  | { type: 'upgradeTerminal'; upgradeId: string }
  // Nama (GDD 7.3.6): unit, kapal, atau struktur mendapat nama yang diketik pemain.
  | { type: 'renameEntity'; id: number; name: string }
  // Alat dev. devSpawnTrucks ditolak di build produksi.
  | { type: 'devShuffleContainers'; enabled: boolean }   // uji performa (?perf=1)
  | { type: 'devSpawnTrucks'; count: number }           // 1..100 truk debug
  | { type: 'devClearTrucks' }
  | { type: 'devOfferContract' }                        // 1 tawaran kontrak, kapalnya datang sebentar lagi
  | { type: 'devAddTug' }                               // 1 tugboat gratis di pangkalan
  | { type: 'devWearUnits' }                            // kondisi semua alat turun separuhnya (Tugas 22)
  | { type: 'devStormSoon' };                           // badai mulai 1 jam game lagi, selama 4 jam (Tugas 24)

// applyPlan yang ditolak juga mengisi issues: kesalahan per objek rencana (key) atau untuk seluruh rencana (key null).
export type CommandResult =
  | { ok: true; id?: number }
  | { ok: false; reason: string; issues?: PlanIssue[] };

export interface SimInitOptions {
  mapId: string;
  mode: GameMode;             // 'sandbox' | 'career'
  seed: number;
  perf?: boolean;             // uji performa: 20.000 container dan 200 truk
}

export interface SimApi {
  init(opts: SimInitOptions): Promise<void>;
  subscribe(onSnapshot: (s: Snapshot) => void): void;   // dibungkus Comlink.proxy
  command(cmd: Command): Promise<CommandResult>;
  getFullState(): Promise<FullState>;                   // sekali saat mulai/load
  inspect(objectId: number): Promise<InspectInfo>;      // BELUM DIBUAT, lihat catatan di bawah
  save(): Promise<string>;                              // JSON save (bagian 10)
  load(json: string): Promise<void>;
}

export interface Snapshot {
  step: number;               // nomor langkah sim terakhir
  gameTime: number;           // detik game sejak mulai
  clockTime: number;          // gameTime + sisa pecahan langkah di Clock (debt × SIM_DT): waktu game saat snapshot dibuat. Hanya untuk jam gambar render: tidak di-save, tidak dibaca sistem sim
  speed: Speed;
  money: number;              // di Sandbox tidak pernah berubah (uang tak terbatas)
  reputation: number;         // 0..100
  licenseRevokeAt: number | null;       // Career: gameTime izin dicabut bila reputasi tetap rendah
  gameOver: GameOverReason | null;      // Career: kalah, sim tetap pause
  weather: WeatherView;       // cuaca sekarang, apa yang berhenti, dan prakiraan (kecil, selalu dikirim)
  terminalUpgrades: TerminalUpgradeView[];  // sedikit, selalu dikirim
  // Objek bergerak dalam satu Float32Array agar cepat dikirim (transferable).
  // Per objek MOVER_STRIDE = 6 angka: [id, kind, x, z, heading, extra]
  movers: Float32Array;
  cranes: CraneView[];                  // gerakan kait tiap HMC (≤ 40), selalu dikirim
  yardMachines: YardMachineView[];      // gerakan spreader tiap RTG dan reach stacker yang ditugaskan, selalu dikirim
  ships: ShipView[];                    // sedikit (≤ 20), cukup objek biasa
  containerChanges: ContainerChange[];  // hanya container yang berubah sejak snapshot lalu
  structures: Structure[] | null;       // semua struktur, hanya bila berubah; null = tidak berubah
  yardBlocks: YardBlock[] | null;       // grid slot blok yard, dikirim bersama structures
  pathWarnings: PathWarning[] | null;   // tempat tanpa jalan ({ targetId, at, reason }), hanya bila berubah
  seaWarnings: SeaWarning[] | null;     // dermaga yang tidak bisa dicapai kapal ({ quayId, at, narrow? }), hanya bila berubah
  terrain: Heightmap | null;            // heightmap setelah diratakan, hanya bila berubah
  fleet: FleetView | null;              // alat milik pemain, pesanan alat, dan insiden, hanya bila berubah
  finance: FinanceView | null;          // buku besar diringkas (layar keuangan), hanya bila berubah
  contracts: ContractsView | null;      // tawaran, kontrak aktif, dan riwayat (layar kontrak), hanya bila berubah
  events: SimEvent[];
}

export type SimEvent =
  | { type: 'shipArrivedAnchorage'; shipId: number }
  | { type: 'shipLeftAngry'; shipId: number }
  | { type: 'shipBerthed'; shipId: number }
  | { type: 'equipmentDelivered'; unitId: number }
  | { type: 'breakdown'; unitId: number }
  | { type: 'accident'; unitId: number }
  | { type: 'contractOffer'; offerId: number }
  | { type: 'reputationWarning'; value: number; monthsLow: number }  // 0 = baru turun, n = pengingat bulan ke-n
  | { type: 'weatherChanged'; state: WeatherState }
  | { type: 'weatherWarning'; state: WeatherState; windMs: number; at: number }  // warnAheadH sebelum cuaca yang menghentikan crane
  | { type: 'pathInvalid'; targetId: number; at: Vec2 }
  | { type: 'craneMove'; unitId: number }      // untuk suara
  | { type: 'terrainChanged'; area: Rect }    // tanah di bawah bangunan baru diratakan (tanpa notifikasi)
  | { type: 'berthUnreachable'; quayId: number }  // dermaga baru yang tidak bisa dicapai kapal
  | { type: 'gameOver'; reason: GameOverReason };
```

`inspect()` belum dibuat: `sim/api.ts` masih melempar error "inspect() belum dibuat.". Panel info di kanan (`ShipPanel`, `UnitPanel`, `YardPanel`, `StructurePanel`) membaca data dari snapshot dan `FullState` di store UI.

### Kenapa container dikirim sebagai "perubahan" saja?

Yard bisa berisi 20.000 container, tetapi dalam satu snapshot hanya beberapa yang berpindah. Mengirim 20.000 posisi 20 kali per detik itu boros. Jadi:

1. Saat game dimulai atau di-load, thread utama memanggil `getFullState()` sekali dan membangun `InstancedMesh` untuk semua container.
2. Setelah itu tiap snapshot hanya membawa `containerChanges` (container baru, pindah, atau hilang).

Kendaraan dan crane selalu bergerak, jadi posisinya dikirim lengkap tiap snapshot dalam `Float32Array`. Array ini dikirim dengan `Comlink.transfer(snapshot, [snapshot.movers.buffer])`, artinya memorinya **dipindahkan**, bukan disalin, sehingga sangat cepat.

---

## 6. Tick loop dan skala waktu

### Dua jenis "tick"

| Istilah | Arti | Nilai |
|---|---|---|
| **Langkah sim (step)** | Satu kali semua sistem dihitung. Selalu mewakili waktu game yang sama. | `SIM_DT = 1` detik game |
| **Snapshot** | Kiriman keadaan ke thread utama. Mengikuti waktu nyata. | Setiap 50 ms nyata (20 Hz) |
| **Frame render** | Satu gambar di layar. | Mengikuti monitor (`requestAnimationFrame`), target ≥ 30 FPS |

Langkah sim dibuat **tetap** (selalu 1 detik game) supaya hasil game sama di komputer cepat maupun lambat, dan supaya test bisa diulang.

### Skala waktu

Sesuai GDD 3.2: angka kecepatan adalah kelipatan waktu nyata (`Speed` di `shared/protocol.ts` = detik game per detik nyata). Bawaan `DEFAULT_SPEED` = 60x.

| Kecepatan | 1 detik nyata = | Langkah sim per detik nyata |
|---|---|---|
| Pause | 0 | 0 |
| 1x (waktu nyata) | 1 detik game | 1 |
| 60x (default) | 60 detik game | 60 |
| 300x | 300 detik game | 300 |
| 1200x | 1200 detik game | 1200 (60 per tick, di bawah `MAX_STEPS_PER_TICK`) |

Kecepatan alat tetap angka nyata dalam satuan game. Contoh: truk 8 m/s waktu game bergerak 8 meter per langkah sim. Di 60x, truk itu tampak menempuh 480 meter per detik nyata. Ini memang konsekuensi jam game yang dipadatkan. Di 1x pemain melihat gerak alat dan kapal dengan kecepatan aslinya.

**Kembali ke kecepatan bawaan** (`sim/attention.ts`, GDD 3.2.6). Di akhir `stepWorld`, `slowDownForEvents` memeriksa event yang muncul di langkah itu. Bila ada event di `ATTENTION_EVENTS` (kapal tiba di anchorage, peringatan kapal menunggu, kapal pergi, tawaran kontrak, alat tiba, rusak, kecelakaan, peringatan reputasi, peringatan cuaca, dermaga tak terjangkau), kecepatan selain pause dan selain bawaan menjadi `DEFAULT_SPEED`. `SimLoop.tick` berhenti menjalankan sisa langkah tick itu begitu kecepatan berubah. Ini bukan sistem game: kecepatan tidak mengubah hasil, hanya lajunya.

### Loop di worker

```ts
// src/sim/clock.ts (sketsa)
const SIM_DT = 1;                 // detik game per langkah
const MAX_STEPS_PER_TICK = 200;   // rem darurat bila komputer lambat
const TICK_MS = 50;               // jeda loop worker = jeda snapshot (di shared/time.ts: render juga memakainya)

let last = performance.now();
let debt = 0;                     // langkah yang "terutang"

function tick() {
  const now = performance.now();
  const realSec = (now - last) / 1000;
  last = now;

  debt += realSec * world.speed;               // speed = detik game per detik nyata
  let steps = Math.min(Math.floor(debt), MAX_STEPS_PER_TICK);
  debt -= steps;
  if (debt > MAX_STEPS_PER_TICK) debt = 0;     // komputer tertinggal jauh: lepaskan, jangan menumpuk

  while (steps-- > 0) step(world, SIM_DT);

  sendSnapshot(world);
  setTimeout(tick, TICK_MS);
}

function step(w: World, dt: number) {
  applyQueuedCommands(w);
  weather(w, dt);
  ships(w, dt);
  tugs(w, dt);
  units(w);        // alat darat: beri tujuan, parkir yang sudah tiba (di tempat jobs)
  jobs(w, dt);
  cranes(w, dt);
  vehicles(w, dt);
  yard(w, dt);
  gate(w, dt);
  deliveries(w, dt);
  contracts(w);
  maintenance(w, dt);
  economy(w, dt);
  reputation(w, dt);
  slowDownForEvents(w, eventsBefore); // bukan sistem: kembali ke kecepatan bawaan (attention.ts)
  w.gameTime += dt;
  w.step++;
}
```

Urutan sistem di `step()` tetap dan tercatat di sini. Jangan diubah tanpa alasan, karena urutan memengaruhi hasil.

Alat dev (`perfStep` untuk `?perf=1` dan `debugTrucksStep` untuk truk debug) bukan sistem game. Keduanya berjalan sebelum `vehicles`, di tempat `jobs` nanti: memberi tujuan ke kendaraan. `units` (Tugas 17) juga berjalan di sana, sebelum alat dev. Perintah pemain diterapkan di antara dua langkah (`commands.ts`). Urutan yang sudah ada di kode: `weather`, `ships`, `tugs`, `units`, `jobs`, `cranes`, (alat dev), `vehicles`, `yard`, `gate`, `deliveries`, `contracts`, `maintenance`, `economy`, `reputation`.

### Kehalusan gerak di layar

Snapshot datang 20 kali per detik, sementara layar menggambar 60 kali per detik. Langkah sim tidak sejalan dengan snapshot: di 1x hanya ada 1 langkah per detik nyata, jadi sekitar 19 dari 20 snapshot membawa `gameTime` dan posisi yang sama. Di 60x jumlah langkah per snapshot berganti-ganti (3 atau 4). Karena itu render tidak menggambar menurut waktu kedatangan snapshot, tetapi menurut **jam gambar** (`render/renderClock.ts`, murni tanpa Three.js), satu untuk semua layer, dibuat sekali di `renderer.ts`:

1. Tiap snapshot membawa `clockTime` = `gameTime` + sisa pecahan `Clock` (`debt` × `SIM_DT`, paling banyak 1 langkah), yaitu waktu game yang sebenarnya saat snapshot dibuat. Hanya untuk gambar: tidak di-save dan tidak dibaca sistem sim.
2. Tiap frame jam maju `dt × speed`, lalu dikoreksi pelan ke target = `clockTime` terakhir + waktu nyata sejak snapshot itu datang × `speed` (perkiraan ke depan paling jauh `MAX_AHEAD_S` = 0,25 detik nyata). Koreksinya `selisih × min(1, dt × 5)`.
3. Jam tidak pernah mundur, dan berhenti saat pause (target tidak bergerak). Bila jam sedikit di depan sim (kecepatan baru turun atau pause setelah jam menebak dengan kecepatan lama, paling banyak satu tick), jam tetap maju setengah kecepatan sampai sim menyusul, jadi gambar tidak membeku. Jam mulai ulang di target saat `FullState` baru (game baru, load; satu-satunya jalan mundur) dan saat jam tertinggal terlalu jauh (lebih dari `max(2, speed)` detik game, misalnya tab lama di latar belakang).
4. **Waktu crane** = jam − `SIM_DT`: HMC, RTG, dan reach stacker menggambar gerak kait atau spreader (key pose yang sudah dikirim utuh) pada waktu ini. **Waktu objek bergerak** mengikuti target jam − `SIM_DT` − jeda tick dengan cara halus yang sama (maju `dt × speed`, dikoreksi pelan, tidak pernah mundur), dengan jeda tick = `TICK_MS/1000 × 1,25 × speed` (1,25: jeda tick nyata sering sedikit lebih dari 50 ms). Jeda ini membuat frame berikutnya sudah ada saat dibutuhkan. Targetnya dihitung dari target sim, bukan dari jam, jadi saat kecepatan berganti waktu objek bergerak pindah ke jeda barunya tanpa mundur dan tanpa melewati frame terbaru. Di 1x gambar tertinggal sekitar 1 detik dari sim, dan itu wajar.
5. `movers.ts` dan `ships.ts` menyimpan beberapa frame terakhir (`render/frameHistory.ts`, 8 frame) beserta `gameTime`-nya. Snapshot dengan `gameTime` yang sama mengganti isi frame terakhir dan tidak menambah frame; `gameTime` yang lebih kecil (dunia lain) mengosongkan riwayat. Posisi diinterpolasi linear menurut waktu game di antara dua frame yang mengapit waktu objek bergerak. Objek yang belum ada di frame lama digambar di pose pertamanya; objek yang hilang dari snapshot terbaru tidak digambar lagi.
6. Muatan tidak lepas atau mendarat sebelum snapshot yang memindahkannya datang: waktu crane berhenti di `latchAt` yang belum dilakukan sim (`latchAt` ≥ `gameTime` snapshot terakhir). Alat yang `waiting` diam di posenya. Badan alat (posisi HMC, posisi dan arah RTG atau reach stacker) mengikuti waktu objek bergerak, supaya tidak melompat saat berganti dari jalan ke gerak dan sebaliknya; kait atau spreader mengikuti waktu crane.
7. **Gerak lembut.** Di antara dua key pose, render memakai `easeSegment` (`shared/easing.ts`): percepatan di 15% awal segmen, kecepatan tetap di tengah, perlambatan di 15% akhir. Hanya render yang memakainya (`poseAt(m, t, easeSegment)`, `yardPoseAt(m, t, easeSegment)`); sim tetap memakai `poseAt` dan `yardPoseAt` linear. Waktu dan pose di tiap key sama persis dengan versi linear.
8. `positionOf` (kamera menuju objek) memakai posisi yang sedang digambar bila ada.

### Jam dan kalender

- `gameTime` disimpan sebagai **bilangan bulat detik** sejak mulai permainan. Bukan objek `Date`.
- Tanggal awal game diatur di `rules.json` (contoh 1 Januari 2027, 06:00). Fungsi di `shared/time.ts` mengubah `gameTime` menjadi tanggal dan jam untuk HUD.
- Musim hujan (untuk event cuaca) diambil dari bulan game: November sampai April.

### Random yang bisa diulang

Semua angka acak di sim memakai `sim/rng.ts` dengan seed (contoh algoritma: mulberry32). **Dilarang** memakai `Math.random()` di `sim/`. State RNG ikut di-save, sehingga game yang di-load berjalan persis sama, dan bug bisa direproduksi.

Cuaca memakai aliran angka acaknya sendiri (`world.weatherRng`, seed = `weatherSeed(seed)`, state-nya di-save di `weather.rngState`). Akibatnya seed yang sama selalu memberi cuaca yang sama apa pun yang dilakukan pemain, dan cuaca tidak menggeser angka acak sistem lain.

---

## 7. Koordinat, satuan, dan peta

### Satuan di kode

Di dalam kode semua angka memakai satuan SI agar tidak tertukar:

| Besaran | Satuan di kode | Ditampilkan ke pemain sebagai |
|---|---|---|
| Jarak | meter | m / km |
| Kecepatan | m/s | knot (kapal), km/jam (darat) |
| Waktu | detik game | jam:menit, hari |
| Berat | ton | ton |
| Uang | angka bulat Rupiah | `Rp 1.500.000` (`formatMoney`), di bar atas disingkat `Rp 1,25 T` (`formatMoneyShort`) |

Konversi hanya di `shared/units.ts` (contoh `knotsToMs(14)`), dan hanya dipakai saat membaca data JSON atau saat menampilkan angka.

### Sistem koordinat dunia

- 1 unit Three.js = 1 meter.
- Titik (0, 0) = pojok barat daya area bermain 15 x 15 km (`MAP_SIZE_M` di `shared/geometry.ts`, GDD 4.1).
- Sumbu `x` ke timur, sumbu `z` ke selatan (aturan Three.js), sumbu `y` ke atas. Jadi area bermain ada di `x` 0..15000 dan `z` −15000..0.
- Di sim, posisi memakai `Vec2 = { x: number; z: number }`. Bangunan dan alat selalu berdiri di tanah yang sudah diratakan setinggi `GROUND_M` (2 m), jadi sim tidak perlu ketinggian. Heightmap dipakai sim hanya untuk cek darat/laut dan grid laut. Ketinggian lain hanya dipakai render (tumpukan container, tinggi crane, bukit).
- Sudut (rotation, heading) dalam radian, 0 = menghadap timur, berputar berlawanan jarum jam dilihat dari atas.

### Terrain (heightmap buatan sendiri)

GDD 4.1. Data geo tidak diimpor saat runtime.

1. **Model data.** `Heightmap` di `src/shared/terrain/heightmap.ts`: `size = 256`, `extentM = 15000`, `cellM = extentM / (size - 1)` (sekitar 58,8 m), `heights: Float32Array` dalam meter (laut < 0, darat >= 0). Koordinatnya sama dengan dunia: titik (kolom, baris) ada di `x = kolom * cellM`, `z = -extentM + baris * cellM`, jadi baris 0 adalah tepi utara dan (0, 0) pojok barat daya. Fungsi murni: `sampleHeight(x, z)` (bilinear), `isLand(x, z)` (tinggi >= 0), `flattenRect(rect, elevation)`, `flattenPolygon(poly, elevation, { raise, marginM })`, `encodeHeights`/`decodeHeights`. Laut di luar pantai selalu `SEA_FLOOR_M` (−15 m). Kedalaman laut tidak dipakai di logika mana pun.
2. **Sumber offline.** `npm run geo:build` (`tools/geo/build-geo.ts`) dijalankan manual, bukan bagian dari `npm run build`. Skrip mengunduh Natural Earth 10m Land dan NOAA ETOPO 2022 60″ (hanya jendela Indonesia, lewat HTTP range) ke `tools/geo/cache/` (di-ignore git), lalu menulis peta kasar 94–142° BT, 12° LS–7° LU ke `src/data/geo/`: `indonesia-coarse-land.geojson` (garis pantai disederhanakan), `indonesia-coarse-elev.bin` (Int16, 1/30°), dan `indonesia-coarse.json` (meta). Totalnya sekitar 2,1 MB. Lalu skrip memotong preset dari `tools/geo/presets.json` (`shared/terrain/cut.ts cutHeightmap`). Garis pantai preset diambil dari OSM (Overpass, `tools/geo/osm.ts`), karena Natural Earth meleset beberapa kilometer di skala satu peta. Pier dan tonjolan yang lebih sempit dari 150 m dihapus (opening morfologis, `openM`). Lalu jarak bertanda ke pantai dihitung di grid halus 15 m, pantai digeser noise fraktal dengan seed tetap (paling jauh `COAST_WARP_M` = 40 m), darat = elevasi kasar + noise kecil (paling rendah 1,5 m), pantai landai 5% di kedua sisi. `tools/geo/preset.ts` menambah satu jalan akses dari titik darat terdekat ke tengah peta (minimal 400 m dari laut) ke tepi peta terdekat, dan meratakan tanah di bawahnya. `node tools/geo/preview.ts` menampilkan preset sebagai teks untuk dicek.
3. **Preset.** `src/data/maps/<id>.json` (`MapPreset`, version 2): `id`, `name`, `sizeM`, `center { lat, lon }`, `seed`, `terrain { size, heightsDm }` (Int16 desimeter, base64), `accessRoad { points, widthM }`, `attribution`. `shared/map.ts gameMapOf` mengubahnya menjadi `GameMap` (`terrain: Heightmap`, `roads`: jalan akses sebagai jalan kota). Tiap game punya salinan heightmap sendiri.
4. **Runtime dan save.** Sim menyimpan peta aktif di `world.map` dan heightmap-nya di file save (`terrain { size, heightsDm }`, save versi 18). Save lama tanpa heightmap dibuat ulang dari preset site-nya lewat migrasi 17 → 18, dengan tanah di bawah strukturnya diratakan.
5. **Perataan area bangun.** Setelah `applyPlan` diterima, sim memanggil `flattenFootprints` (`sim/build.ts`) untuk tiap struktur yang dibangun atau diubah ukurannya: di dalam footprint dan satu sel di sekitarnya, tanah yang lebih tinggi dari `GROUND_M` diturunkan. Bangunan darat (blok yard, jalan, gate) juga menaikkan tanah yang lebih rendah di dalam footprint. Dermaga dan trestle tidak pernah menaikkan dasar laut, jadi garis pantai tidak berubah. Heightmap baru adalah objek baru (cache di `shared/berth.ts` dan `sim/sea.ts` memakai objek sebagai kunci). Snapshot berikutnya membawa `terrain`, dan sim mengirim SimEvent `terrainChanged` dengan kotak area yang berubah.
6. **Render.** `render/layers/terrain.ts`: satu mesh dari heightmap (satu vertex per titik, vertex color dari `render/palette.ts`: hijau zaitun di dataran rendah, cokelat kusam di bukit dan lereng curam, abu-abu beton di tanah yang sudah diratakan) dan satu plane laut di y = 0 (biru keabuan, lebih terang di perairan dangkal dekat pantai). Jalan akses digambar sebagai pita di atas tanah. Mode desain memakai mesh yang sama dengan warna datar, ditekan hampir rata di bawah grid desain (agar bukit tidak menutupi rencana), plus garis kontur tiap 10 m dan garis pantai (kontur 0 m).
7. **Siap diubah.** Reklamasi dan pengerukan (setelah MVP) cukup memakai API yang sama: ubah `heights`, kirim `terrainChanged`, lalu grid laut dan mesh dibangun ulang.

Aturan area bangun (GDD 4.1 dan 4.3) dicek di sim memakai data ini:

- Bangunan darat harus seluruhnya di darat (`isPolygonOnLand`: tepi dan bagian dalam footprint, tinggi >= 0).
- Dermaga harus menempel garis pantai, atau tersambung ke darat lewat trestle. Sisi depannya harus menghadap air.
- Kedalaman tidak dicek. Dermaga cukup menghadap air dan bisa dicapai kapal dari laut lepas (grid laut).
- Objek tidak boleh tumpang tindih.

### Jalur kapal (grid laut)

GDD 3.6 butir kapal.

1. **Grid.** `src/sim/nav/seaGrid.ts buildSeaGrid` membangun grid laut dua kali lebih halus dari heightmap (511 x 511 titik, sekitar 29,4 m). Titik terhalang bila darat, atau berada di atas dermaga atau trestle (dalam setengah diagonal sel). Distance transform (Felzenszwalb) memberi jarak ke titik terhalang terdekat. `clearM` = jarak itu dikurangi batas galat grid (1,5 diagonal sel), jadi tidak pernah lebih besar dari jarak sebenarnya ke darat. Kapal dengan lebar B boleh lewat titik dengan `clearM >= B / 2 + rules.sea.marginM` (20 m).
2. **Jalur.** `seaPath`: titik awal dan akhir disambung ke titik grid terdekat yang terjangkau (paling jauh `rules.sea.linkMaxM`, lewat air yang cukup lebar untuk lambung), lalu A* 8 arah (tanpa memotong sudut, biaya tambahan di dekat pantai, seri dipecah tetap agar deterministik), lalu string pulling dan satu kali penghalusan (Chaikin). Setiap segmen akhir dicek ulang (lambung tengah dan kedua sisi tidak di darat). Bila hasil halus gagal cek, dipakai hasil yang belum dihalus.
3. **Keterjangkauan.** Flood fill dari titik tepi peta, per kebutuhan clearance (di-cache di grid). `sim/sea.ts updateSeaWarnings` mengecek tiap dermaga di tengah sisi depannya untuk kelas kapal kontrak. Dermaga yang tidak terjangkau masuk `world.seaWarnings` (dikirim di `Snapshot.seaWarnings` dan `FullState.seaWarnings`, ditandai di 2D dan 3D seperti peringatan jalan) dan mendapat SimEvent `berthUnreachable` sekali. `chooseBerth` melewati bentang dermaga yang tidak bisa dicapai kapal itu.
4. **Tempat di laut** (`sim/sea.ts seaOf`, dihitung saat dibutuhkan): anchorage = titik terjangkau terdekat ke tengah peta yang punya ruang untuk lingkaran `rules.sea.anchorageRadiusM`; pintu masuk = titik tepi peta dengan air terlebar (paling dihitung 1,5 km), lalu yang terdekat ke anchorage; pangkalan tugboat = `anchorageRadiusM + tugBaseOffsetM` dari pusat anchorage ke arah tengah peta.
5. **Dihitung ulang** saat heightmap berganti objek (`terrainChanged`) atau saat dermaga atau trestle dibangun, diubah, atau dibongkar (kunci cache dari daftar dermaga dan trestle). Grid, anchorage, dan rute tidak disimpan di save.

---

## 8. Pathfinding dan lalu lintas

Bagian ini menjelaskan bentuk kode, bukan aturan game (aturannya di GDD 3.6).

1. **Jalan → graph.** Setiap jalan yang digambar pemain dipecah menjadi segmen. Ujung segmen dan persimpangan menjadi *node*. Tiap segmen punya satu jalur (satu arah) atau dua jalur (dua arah). Graph dibangun ulang hanya saat ada jalan yang dibangun atau dihancurkan. Fungsi murninya ada di `shared/roadGraph.ts`, supaya UI bisa memakai cek yang sama untuk preview rencana. `sim/nav/roadGraph.ts` menyimpan graph di `world.roadGraph` (tidak di-save, dibangun ulang saat load). Ruas jalan (*link*) adalah garis tengah jalan, gate, dan trestle (jembatan ke dermaga). Link berupa polyline (`RoadLink.path`): dua titik bila lurus, atau kurva jalan lengkung yang sudah dipotong (`shared/road.ts`). Titik pada link dinamai dengan `t`, bagian panjangnya dari ujung a. Dua link tersambung bila garis tengahnya berpotongan, atau bila ujung satu link berada di atas link lain (dalam setengah lebarnya + `rules.road.joinToleranceM`). Jadi jalan yang berakhir di tengah jalan lain otomatis membelah jalan itu di graph menjadi pertigaan. Edge di sepanjang kurva menyimpan titik-titik kurva di antara kedua node-nya (`RoadEdge.path` dan `cum`), dan `lengthM`-nya adalah panjang sepanjang kurva. Link yang menyentuh jalan kota dari preset peta mendapat node *entry*: tempat truk luar masuk dari kota.
2. **Titik layanan.** Dermaga (di bawah crane), slot blok yard, gate, dan bengkel punya titik sambung ke jalan. MVP saat ini: untuk tiap dermaga, blok yard, dan gate, setiap link yang menyentuhnya mendapat node *titik layanan* di titik link yang paling dekat ke pusat tempat itu. `targetNode` memilih titik layanan terdekat. Pool truk juga tempat tujuan (`isPathTarget`). Container yard dilayani lewat sirkulasi satu arah (GDD 4.3.3): `serviceNodes(graph, shape, tol)` memberi `arrive` (tempat kendaraan datang) dan `leave` (tempat kendaraan berangkat). Untuk blok yard, hanya link satu arah yang menyentuhnya dihitung; jalan dua arah tidak melayaninya. CY baru (save versi 31): titik layanan tiap link ada di titik link yang terdekat ke **tiap ujung** blok (tengah sisi pendeknya), bukan ke pusat. CY dengan zona buffer (save versi 32, tanpa `noEndBuffer`) hanya dilayani link satu arah yang menyentuh **sisi lebar** (ujung) blok: `yardEndStrip` (strip tipis di dalam sisi pendek, dipotong `END_CORNER_M` dari tiap sudut), jadi jalan di sisi panjang tidak dihitung, juga yang ujungnya lewat di sudut. Bila kedua ujung sama dekat dan arah jalan tidak memutuskan, ujung masuk adalah ujung awal panjang blok (`e = -1`, tempat klik pertama). `yardLane(graph, shape, tol)` memberi `arrive` (node dengan edge masuk yang paling dekat ke salah satu ujung; bila sama dekat, yang arah jalannya searah dengan arah jalur truk), `dir` (1: truk berjalan searah `rotation`, -1: berlawanan; ujung masuk = ujung terdekat ke `arrive`), dan `leave` (node dengan edge keluar yang paling dekat ke ujung keluar). CY lama memakai pusat blok seperti sebelumnya (`dir` 1). Untuk tempat lain keduanya `targetNode`. `jobs.ts` (`nodeOf`) dan `units.ts` (tujuan dan `assignUnit`) memakai `arrive`, `startNode` memakai `leave`, truk debug juga. Truk di CY baru berjalan di jalur truk satu arah (`sim/yardTraffic.ts`, lihat subbagian "Container yard per kotak").
3. **A\*.** Kendaraan meminta rute dari `nav/astar.ts` (`findRoute`). Biaya edge = panjang / kecepatan + `rules.traffic.congestionPenaltyS` x jumlah kendaraan di edge itu. Heuristik = jarak lurus / kecepatan tertinggi, jadi rute tetap terpendek. Bila biaya sama, node dengan indeks kecil menang, jadi hasilnya selalu sama (deterministik). `RouteCache` menyimpan rute per pasangan asal dan tujuan selama `routeCacheS`, dan dikosongkan saat graph berubah. Kendaraan yang menunggu lebih dari `rerouteAfterS` (dan tidak memegang persimpangan) mencari rute baru tanpa cache, dengan kepadatan terkini.
4. **Gerak.** Edge berarah. Jalan dua arah punya satu edge per lajur, dan kendaraan berjalan `lebar / 4` di kanan garis tengah. Jalan 4 lajur (`RoadShape.lanes = 2`, `RoadLink.lanes`) punya dua edge kembar per arah di antara dua node yang sama (`RoadEdge.lane`: 0 = dekat garis tengah, 1 = luar; `twin` = edge lajur lainnya), dengan jarak `lebar / 8` dan `3 × lebar / 8` dari garis tengah. Kendaraan memilih lajur (`pickLane`: lebih sedikit kendaraan di lajur itu atau yang akan masuk; seri: ruang lebih panjang di awal edge, lalu lajur luar) saat masuk jalan (`beginEntry`) dan saat memesan node sebelum edge itu bila datang dari jalan lain; dari jalan 4 lajur ke jalan 4 lajur ia tetap di lajurnya (tidak pindah lajur di dalam kotak). Rute dari cache tidak diubah: perubahan lajur ditulis ke salinan `v.route`. Di node tempat hanya jalan 4 lajur bertemu, lajur luar tetap terpisah (`TrafficState.outerM`); di node lain lajur luar bergeser ke lajur tersempit seperti biasa (di kurva: di kanan potongan tempat ia berada, `lanePoint` mengikuti `edge.path`). Tiap langkah, kendaraan maju sesuai kecepatannya di sepanjang rute. Kendaraan berhenti bila ada bagian belakang kendaraan lain di depannya dalam jarak aman (`safeGapM`). Antrean muncul dengan sendirinya. Kendaraan dengan panjang L menutupi L meter di belakang titik depannya, juga mundur ke edge sebelumnya (*trail*). Posisi dan arah yang dikirim ke render = titik tengah dan arah garis dari titik belakang ke titik depan, jadi badan truk yang berbelok tetap di jalan. Jarak lajur dari garis tengah di sebuah node = lajur tersempit di node itu (`TrafficState.laneM`), lalu bergeser ke lajur edge itu sendiri dalam `LANE_RAMP_M` (15 m, paling jauh setengah edge), jadi kendaraan tidak melompat ke samping di sambungan jalan sempit dengan jalan lebar atau gate. Titik tengah kendaraan tidak pernah berpindah lebih jauh dari kecepatan tertinggi x `dt` dalam satu langkah: bila pergeseran lajur atau belokan membuatnya lebih jauh, `drive` mencari langkah terpanjang yang masih muat (pencarian biner). Bila langkah sekecil apa pun tetap terlalu jauh (sudut tajam), kendaraan mengambil langkah penuh daripada berhenti.
5. **Persimpangan.** Tiap node punya *kotak* berjari-jari max(`minJunctionM`, setengah lebar edge terlebar). Di persimpangan (bukan sambungan lurus dua jalan) dan di titik layanan (`RoadNode.service`: kendaraan berbelok keluar dan masuk jalan di situ) kotak ditambah `junctionClearM` agar truk panjang yang berbelok tidak menyerempet lajur lain. Kendaraan berhenti di *garis berhenti* (panjang edge dikurangi kotak node tujuan). Sebelum melewatinya, kendaraan memesan gerakan (node, dari, ke) di `nav/reservations.ts`. Aturan pesan:
   - Persimpangan dipakai satu kendaraan saja. Putar balik juga selalu eksklusif, begitu pula masuk jalan dari luar dan berhenti di dalam node tujuan.
   - Di sambungan (node dengan tepat dua tetangga), dua gerakan lurus berlawanan arah boleh bersamaan. Searah juga boleh bila keduanya lurus di lajur yang berbeda dari jalan 4 lajur ke jalan 4 lajur (`Movement.lane`), karena kedua lajur tetap terpisah di node itu.
   - Kendaraan memesan rantai node sekaligus (semua atau tidak sama sekali), sampai edge pertama yang masih muat untuk badannya plus jarak aman. Edge pendek (sependek apa pun) dipesan berantai bersama edge sesudahnya dan harus kosong.
   - Pesanan dilepas setelah ekor kendaraan keluar dari kotak.

   **Tujuan.** Kendaraan menyusuri semua edge rutenya. Bila edge terakhir muat untuk badannya di antara dua kotak, kendaraan berhenti di garis berhenti node tujuan. Bila tidak (`Vehicle.endInNode`), node tujuan ikut dipesan di rantai (edge terakhir harus kosong), dan kendaraan berhenti dengan depannya di node itu. Pesanan itu dipegang (`releaseAt = Infinity`) sampai kendaraan keluar dari jalan, atau sampai kendaraan berangkat lagi: saat itu `clearAhead` memeriksa jalan keluarnya seperti pesanan baru. Kendaraan yang lewat tujuannya (`through`: truk pemilik barang di gate) berhenti di ujung edge terakhir yang masih muat, sebelum edge pendek di akhir, tanpa memegang apa pun, lalu menyusuri sisanya dengan rute berikutnya.

   Akibatnya tidak ada deadlock: kendaraan yang memegang pesanan selalu bisa keluar ke tempat kosong, dan kendaraan yang menunggu tidak memegang apa pun.
6. **Masuk dan keluar jalan.** Kendaraan yang berangkat dari tempat ia berdiri (`spawnVehicle` dengan `from`) punya *lead*: garis di luar jalan dari titik tengahnya ke lajurnya di node awal. Dari samping jalan, lead berbelok di tepi jalan sejajar lajurnya (seperti keluar dari halaman), lalu tegak lurus masuk lajur. Bila alat sudah hampir di lajurnya, lead dimulai dari bagian belakangnya menurut arah hadapnya. Selama `s < 0` depan kendaraan ada di lead. Kendaraan menunggu di tepi jalan (`leadStopM`, paling dekat kotak node), tanpa memegang apa pun, sampai bisa memesan node awal dan rantai sesudahnya. Bila beberapa kendaraan menunggu masuk di node yang sama, yang paling lama menunggu (`enterWaitS`, seri: id kecil) yang boleh mencoba lebih dulu. Kendaraan tanpa `from` (truk pemilik barang dari kota, truk debug) muncul dengan depannya di node awal hanya bila node itu bisa dipesan saat itu. Alat dari dealer (`systems/gate.ts`) datang dengan `SpawnOptions.approach`: lead-nya adalah jalan kota (`cityApproach(map, posisi entry, rules.deliveries.roadApproachM)`: sampai 1.500 m jalan kota dari sisi yang lebih panjang, berakhir di titik jalan kota terdekat ke entry, digeser seperempat lebar jalan ke kanan), dipotong di titik terdekat ke lajurnya di node awal, jadi pemain melihatnya datang. Bagian belakangnya mulai di ujung jauh. Kendaraan di approach yang sama (`Vehicle.approach`, node awal sama) menjaga jarak aman di belakang yang di depannya, dan alat baru hanya muncul bila ada ruang di awal approach. Giliran masuk (`enterTurns`) hanya untuk kendaraan yang mencapai garis tunggunya di langkah itu, jadi kendaraan yang antre di belakang tidak merebut giliran dari yang di depan. Keluar jalan: alat darat dan truk pemilik barang berjalan lurus dari tempat kendaraannya berhenti ke titik layanannya dengan kecepatannya sendiri (`sim/offRoad.ts`, tempatnya disimpan di `Unit.parkAt` atau `Job.truckTo`). Truk debug masih diparkir langsung (`parkVehicle`), dan `unparkVehicle` memberinya lead dari tempat parkirnya.
7. **Graph berubah.** Kendaraan dipetakan ulang ke edge terdekat yang masih ada. Kendaraan yang jalannya dibongkar, atau yang belum masuk jalan (masih di lead), dihapus; alatnya berangkat lagi dari tempat ia berdiri. Kendaraan belum di-save (baru dipakai truk debug). Bentuk save untuk kendaraan menyusul bersama alat yang dibeli pemain.
8. **Alat dev.** Di mode dev, panel kanan atas punya tombol untuk memunculkan truk debug (`devSpawnTrucks`) dan menghapusnya (`devClearTrucks`). Truk muncul di gate yang baik, menuju blok yard yang baik secara acak (lewat `w.rng`), parkir 45 detik tepat di dalam tepi blok, di titik terdekat dari tempatnya berhenti (`parkSpotIn`), lalu kembali ke gate, dan seterusnya.
9. **Path tidak valid.** Setiap struktur berubah, sim mengecek apakah semua titik layanan tersambung ke gate (pencarian BFS sederhana). Karena ada jalan satu arah, BFS dijalankan dua arah, maju dan mundur. Gate dianggap baik bila truk bisa masuk dari entry jalan kota dan keluar lagi. Dermaga dan blok yard dianggap baik bila truk bisa datang dari gate yang baik dan kembali ke sana. Alasan masalah: `noRoad` (tidak ada jalan yang menyentuh), `noCity` (gate belum tersambung ke jalan kota), `noGate`, `noYardIn` (container yard tanpa jalan satu arah yang masuk), dan `noYardOut` (tanpa jalan satu arah yang keluar). Untuk container yard, BFS dicek dari gate ke `arrive` dan dari `leave` ke gate. Untuk tiap tempat yang baru bermasalah, sim mengirim `SimEvent` `pathInvalid`. Daftar lengkapnya dikirim di `Snapshot.pathWarnings` dan `FullState.pathWarnings`, lalu render menandai lokasinya di 2D dan 3D.
10. **Kapal** tidak memakai graph jalan. Kapal dan tugboat berlayar di grid laut (bagian 7, "Jalur kapal").
11. **Test jalan pendek.** `tests/shortRoads.test.ts`: RTG, reach stacker, dan truk terminal sampai dari dermaga ke container yard lewat ruas 10, 20, 28, 32, 37,5, dan 45 m dengan pertigaan di tiap sambungan; persimpangan tiap 25 m tanpa perpindahan per langkah di atas kecepatan tertinggi (RTG, truk terminal, truk pemilik barang); 10 truk dua arah di jaringan ruas pendek tanpa deadlock selama 12 jam game; jalan 9 m ditolak dan 10 m diterima; alat yang sedang berjalan ke `parkAt` melanjutkannya setelah load; `travelHeld` untuk `traffic` dan `noRoute`. Juga `sim/systems/vehicles.test.ts`, `tests/debugTrucks.test.ts`, dan `sim/save/serialize.test.ts` (save versi 24).

### Kapal dan anchorage (Tugas 15)

Aturannya di GDD 3.4. Kodenya di `sim/systems/ships.ts`, dipanggil paling awal di `stepWorld` (urutan bagian 6).

1. **Datang.** `spawnShip` menaruh kapal di pintu masuk laut di tepi peta (`seaOf(w).entry`) dengan state `approaching`, dengan rute grid laut ke titik labuhnya. Kapal berlayar lurus dari titik ke titik dengan `serviceSpeedKn` kelasnya (`ships.json`). Peta tanpa laut terbuka yang tersambung ke tepi peta menolak kapal.
2. **Titik labuh.** Anchorage (dipilih otomatis, bagian 7) dibagi menjadi grid segitiga berjarak `rules.ships.anchorSpacingM`, cukup untuk kapal berputar di jangkarnya. Titik yang dipakai hanya yang lingkaran putarnya muat di dalam anchorage dan yang ada di laut terbuka. Kapal baru mendapat titik bebas pertama, mulai dari yang terdekat ke pusat. Bila semua penuh, kapal memakai titik yang paling sedikit dipakai. Titik dipegang sejak kapal datang sampai kapal pergi.
3. **Menunggu.** Kapal yang tiba menjadi `anchored`, mencatat `anchoredSince`, dan mengirim `shipArrivedAnchorage`. Kapal menunggu tugboat (Tugas 16).
4. **Pergi.** Bila menunggu lebih dari `rules.ships.maxAnchorWaitH` (24 jam game, tepat 24 jam masih boleh) dan belum ada tugboat yang dikirim, kapal menjadi `departing` dengan `leftAngry`, mengirim `shipLeftAngry`, lalu berlayar ke pintu masuk lewat grid laut (`routeOut`). Di tepi peta kapal dihapus dari `world.ships`. Lama menunggunya disimpan di `waitedS`. Kontraknya batal dengan denda (Tugas 21), dan reputasi menyusul di Tugas 23.
5. **Tampilan.** `Snapshot.ships` dan `FullState.ships` membawa semua kapal (`ShipView`: nama, state, posisi, `anchoredSince`, `leaveAt`, `leftAngry`). `render/layers/ships.ts` menggambar model sementara seukuran kelasnya (lambung, tumpukan container berwarna shipping line, anjungan putih), dengan interpolasi seperti `movers`. Sejak Tugas 34 kelas yang punya `model` di `ships.json` (feeder) memakai model detail dari `render/models/feederShip.ts`. Klik kapal memilihnya, dan `ui/panels/ShipPanel.tsx` di kolom kanan menampilkan nama, shipping line, kelas, status, lama menunggu, dan sisa waktu sebelum pergi.
6. **Datang dari kontrak.** Sejak Tugas 21 kapal hanya datang dari kontrak yang diterima (`systems/contracts.ts`), paling banyak `MAX_SHIPS` (20) kapal sekaligus. Spawner debug `devSpawnShip` sudah dihapus. Penggantinya, tombol "+1 tawaran kontrak" di panel dev, mengirim `devOfferContract`.

### Tugboat dan berth (Tugas 16)

Aturannya di GDD 3.4.3 sampai 3.4.7. Kodenya di `sim/systems/tugs.ts`, dipanggil tepat setelah `ships` di `stepWorld`. Tugboat adalah `Unit` di `world.units` (alat milik pemain, ikut disimpan).

1. **Pangkalan.** Tugboat menganggur menunggu di pangkalan di luar anchorage (`tugBase(w)`, bagian 7), berjajar sejauh `rules.tugs.baseSpacingM`. Tiap tugboat punya tempat sendiri menurut urutan id (`tugHome`).
2. **Berangkat sendiri** (`fetchWaiting`, GDD 3.4.3). Tiap langkah, setelah kapal yang selesai meminta tugboat untuk keluar, kapal `anchored` yang belum punya tugboat (bukan kapal angkut alat) dijemput selama ada tugboat bebas, yang paling lama menunggu (`anchoredSince`) lebih dulu, seri: id lebih kecil. Penjemputan satu kapal lewat `dispatchTug(w, shipId)` (bukan Command lagi): tugboat bebas terdekat, yaitu tanpa `tugTask` dan state `idle` atau `traveling` (sedang pulang). Kapal yang belum dapat dermaga dilewati, dan kapal berikutnya boleh mencoba. Selama angin di atas `tugMaxWindMs` tidak ada tugboat yang berangkat menjemput. Jumlah tugboat membatasi penjemputan bersamaan: satu tugboat untuk satu kapal. `fetchHeld` memberi alasan kapal belum dijemput untuk `ShipView.workHeld`: belum punya tugboat, semua rusak atau diservis, semua sedang bekerja, alasan `chooseBerth`, atau angin.
3. **Pilih dermaga** (`chooseBerth`). Dermaga dipilih saat tugboat dikirim. Untuk tiap dermaga, `berthStartM` (`shared/berth.ts`) mencari awal terendah bentang depan sepanjang `lengthM` kapal + `berth.safetyLengthM` yang seluruhnya boleh dipakai (`berthPieces`: ada air di depannya), bisa dicapai kapal dari tepi peta (grid laut), dan tidak bertumpuk dengan bentang kapal lain di dermaga itu. Satu dermaga panjang bisa dipakai beberapa kapal. Semua bentang yang kosong sekarang sama-sama "paling cepat kosong", jadi yang dipilih adalah yang paling dekat ke kapal (seri: dermaga yang lebih tua). Tidak ada yang cocok berarti ditolak dengan alasan (belum ada dermaga, tidak ada yang cukup panjang, yang cocok tidak bisa dicapai dari laut lepas, atau semua yang cocok sedang dipakai). Kapal memegang bentangnya (`berthId`, `berthAtM` = posisi tengah kapal dari awal sisi depan) sejak tugboat berangkat sampai dilepas di luar. Dermaga yang sedang dipegang kapal tidak bisa dibongkar (`applyPlan` menolak).
4. **Jemput** (`tugTask.kind = 'fetch'`). Tugboat berlayar lewat grid laut ke depan haluan kapal dengan `specs.speedKn`. Setelah sampai, kapal menjadi `towing`. Waktu tunggunya disimpan di `waitedS` (dihitung ke SLA kontrak), lalu titik labuhnya dilepas. Rute tarik (`towInRoute`): lewat grid laut ke depan dermaga sejauh `ships.approachOffsetM` dan bergeser satu panjang kapal ke sisi yang lebih dekat, lalu sejajar dermaga, lalu didorong menyamping sampai berjarak `ships.berthGapM` dari sisi depan. Kapal berlayar dengan `approachSpeedKn`, paling jauh satu titik rute per langkah agar arah hadapnya tidak salah di tengah langkah. Tugboat ikut di depan haluan (jarak `tugs.towGapM`), atau di sisi laut saat mendorong. Sampai di dermaga, kapal menjadi `berthed`, mencatat `berthedSince`, mengirim `shipBerthed`, dan tugboat pulang.
5. **Antar keluar** (`'escort'`). Setelah semua container impornya turun dari kapal (tidak ada lagi di kapal atau di tangan crane, Tugas 18) dan semua container ekspornya sudah naik (Tugas 19), kapal meminta tugboat bebas terdekat sendiri. Bila tidak ada tugboat bebas, kapal tetap sandar dan menunggu. Tugboat menarik kapal menyamping menjauh dari dermaga (lalu `tugTask.pulledOff` diisi), lalu membawanya lewat grid laut ke pangkalan. Di sana kapal dilepas: `berthId` dihapus, state `departing`, lalu kapal berlayar keluar sendiri ke pintu masuk (`ships.ts routeOut`). Kapal `departing` yang masih punya `tugId` tidak digerakkan oleh `ships.ts`.
6. **Batas 24 jam.** Kapal yang sudah dijemput tugboat (tugboat sedang menuju) tidak pergi, walaupun tugboat-nya baru tiba setelah batas. `ShipView.leaveAt` bernilai `null` untuk kapal ini.
7. **Tampilan.** Tugboat ikut di `Snapshot.movers` dengan `MoverKind.tug` (`extra` = 1 saat bekerja). `render/layers/movers.ts` sekarang punya tampilan per jenis: truk di darat, tugboat di permukaan laut. Sejak Tugas 37 tugboat memakai model detail (`models/tugboat.ts`, digambar oleh `layers/tugs.ts`); tanpa `tugModel` di data, kotak pengganti yang digambar. Karena sim menaruh tugboat di depan haluan saat menarik dan menempel di sisi laut kapal saat mendorong, tugboat terlihat mendampingi kapal sampai sandar. `ShipView` bertambah `tugComing`, `waitedS`, dan `berthId` (`imports` dan `workHeld` sejak Tugas 18). Panel kapal menampilkan alasan kapal belum dijemput (`workHeld`), waktu tunggu, dan dermaga. Tidak ada tombol untuk mengirim tugboat.
8. **Alat dev.** Tombol "+1 tugboat (gratis)" mengirim `devAddTug` (ditolak di build produksi): satu `tug-asd-28` langsung di pangkalan, paling banyak 10. Tugboat yang dibeli berlayar datang sendiri dari tepi peta (Tugas 17).
9. **Grid laut** (Tugas 31). Kapal dan tugboat tidak pernah memotong daratan. Bila dermaga terputus dari laut setelah kapal dijemput, kapal ditarik lurus (`seaRouteOrStraight`) agar tidak macet.

### Beli alat dan pengiriman (Tugas 17)

Aturannya di GDD 3.5.4. Kodenya di `sim/systems/deliveries.ts` (pesanan, kapal angkut), `sim/systems/gate.ts` (alat lewat jalan), `sim/systems/units.ts` (penugasan dan gerak alat darat), dan `sim/systems/tugs.ts` (tugboat yang datang sendiri).

1. **Beli.** Command `buyEquipment { equipmentId, count }` (1 sampai `rules.deliveries.maxPerOrder`) langsung membayar `price × count` dan membuat `EquipmentOrder` di `world.orders` (ikut di-save). Pesanan dikirim per batch sebanyak `delivery.batch`: batch ke-k (mulai 0) jatuh tempo pada `orderedAt + leadDays + k × rules.deliveries.batchGapH`. `order.sent` mencatat unit yang sudah berangkat. Pesanan hilang setelah semua unitnya berangkat.
2. **Lewat jalan** (`delivery.by: "road"`, truk dan reach stacker). `gate.ts` memunculkan paling banyak satu unit per langkah, bila ada ruang di jalan. Unit muncul di node *entry* jalan kota yang paling dekat ke gate yang baik (tanpa peringatan path, `goodGates`), lalu menyetir ke gate itu sebagai `Vehicle` dengan id yang sama dengan unitnya (state `delivering`). Di peta tanpa jalan kota, unit muncul langsung di gate. Bila tidak ada gate yang baik, unit menunggu di dealer, dan `OrderView.held` memberi alasannya.
3. **Lewat laut** (`"sea"`, HMC dan RTG). Satu kapal angkut (`ships.json carrier`, bukan kelas kapal pelanggan) membawa satu batch (`Ship.cargo`). Kapal angkut muncul di tepi peta dan berlayar ke anchorage seperti kapal biasa. Kapal ini tidak punya batas tunggu 24 jam dan tidak memakai tugboat (`dispatchTug` menolak). Tiap langkah kapal angkut mencoba `chooseBerth`. Begitu ada bentang dermaga yang kosong, kapal memegangnya, berlayar sendiri lewat rute sandar yang sama (`towInRoute`, state `towing`, kecepatan `approachSpeedKn`), lalu sandar. Satu kapal membawa paling banyak `delivery.batch` unit (RTG 6, HMC 4); pesanan yang lebih besar dibagi ke beberapa kapal, yang lebih kecil tetap dikirim. Setiap `rules.deliveries.unloadPerUnitH` (1 jam) satu unit diturunkan ke tempat parkir di dermaga (state `idle`, belum ditugaskan) dan dikirim `equipmentDelivered`. Waktu turun berikutnya disimpan di `Ship.cargo.nextAt`. Bila dermaga tidak punya tempat, unit menunggu di kapal (`cargoHeld` memberi alasannya) dan dicoba lagi tiap `rules.jobs.retryS`. Setelah kosong, kapal menjauh menyamping sejauh `ships.approachOffsetM`, lalu `ships.ts` membawanya keluar lewat lane. Kapal `departing` yang masih punya `berthId` tidak digerakkan oleh `ships.ts`.
4. **Berlayar sendiri** (`"self"`, tugboat). `sendTug` menaruh tugboat di titik pertama lane dengan state `delivering` dan rute ke tempatnya di pangkalan (`tugHome`). Sampai di sana tugboat menjadi `idle` (bisa dikirim ke kapal) dan dikirim `equipmentDelivered`.
5. **Menugaskan.** Command `assignUnit { unitId, post }`: HMC hanya ke dermaga (`{ at: 'quay', quayId }`), RTG dan reach stacker hanya ke container yard (`{ at: 'yard', blockId }`), truk terminal ke pool (`{ at: 'pool' }`, tidak berpindah, dipakai jobs di Tugas 18). Tugboat tidak ditugaskan. Ditolak bila alat masih `delivering`, tempatnya salah jenis atau tidak ada, atau tidak ada jalan dari tempat alat ke tujuan (BFS). Alat yang sudah berdiri di tempat itu langsung `idle`. Selain itu state menjadi `traveling` dan `units.ts` menjalankannya sebagai `Vehicle` di jaringan jalan (kecepatan `specs.maxSpeedKmh`, panjang `footprint.lengthM`). Dermaga atau container yard yang masih punya alat yang ditugaskan ke sana tidak bisa dibongkar.
6. **Parkir.** Alat yang tiba keluar dari jalan (kendaraannya dihapus), berjalan lurus ke tempatnya di area tujuan dengan kecepatannya (`Unit.parkAt`, dipilih sekali saat keluar jalan), lalu berdiri menghadap searah area. Alat berangkat ke jalan dengan cara yang sama, lewat lead kendaraannya. `freeSpot` memilih titik grid terdekat (selangkah panjang alat ke arah panjang area, selangkah lebar alat ke arah lebar) yang tidak bertumpuk dengan alat yang sudah ada (alat yang sedang menuju `parkAt` dihitung di sana). Bila area penuh, alat berjajar di samping area. Alat yang turun dari kapal angkut memakai `sim/quayParking.ts` (lihat subbagian "Kapal pengirim membawa banyak alat"). Gate hanya muat beberapa truk, jadi truk berikutnya berjajar di samping gate.
7. **Save.** Kendaraan tidak di-save, unitnya yang di-save. Setelah load, alat yang sedang di jalan berangkat lagi dari posisinya lewat lead ke node jalan terdekat. Alat yang sedang berjalan ke `parkAt` melanjutkannya persis. **Tertahan.** Alat `traveling` yang tidak bergerak selama `rules.traffic.stuckAfterS` (30 menit game, dihitung dari `Unit.movedAt`) mendapat `UnitView.travelHeld`: `noRoute` (tidak ada kendaraan atau rutenya tidak ada) atau `traffic` (menunggu lalu lintas). Panel alat menampilkan sebabnya di baris Status (oranye).
8. **Tampilan.** `Snapshot.movers` membawa alat darat dengan `MoverKind` per jenis (`truck`, `reachStacker`, `hmc`, `rtg`), baik yang di jalan (`vehicleMovers`) maupun yang diam (`unitMovers`). `render/layers/movers.ts` menggambar bentuk sederhana per jenis, dan `pick()` memilih alat yang diklik. `Snapshot.fleet` (hanya bila berubah) dan `FullState.fleet` membawa `UnitView` (id, alat, state, pos tugas) dan `OrderView` (jumlah, terkirim, `nextDueAt`, `held`). `FullState.equipment` membawa katalog, dan `FullState.carrierClass` membawa ukuran kapal angkut untuk render. Tombol **Alat** di bar atas membuka `ui/panels/EquipmentPanel.tsx`: katalog dengan tombol Beli, daftar pesanan, dan daftar armada. Klik baris armada atau klik alat di 3D memilih alat, lalu `ui/panels/UnitPanel.tsx` di kolom kanan menampilkan model, status, tugas, dan tombol tugaskan. Panel kapal menampilkan muatan kapal angkut (`ShipView.cargo`: sisa dari total, waktu turun berikutnya, alasan tertahan), dan kapal angkut menggambar unit di geladaknya dengan model aslinya.
9. **Test.** `sim/systems/deliveries.test.ts` (lead time, batch, kapal angkut, tugboat), `sim/systems/gate.test.ts` (truk dari dealer lewat gate), `sim/systems/units.test.ts` (penugasan, parkir, penolakan), dengan terminal uji `sim/testing/terminal.ts`.

### Bongkar impor (Tugas 18)

Aturannya di GDD 3.3, 3.6.3, dan 4.3. Kodenya di `sim/systems/jobs.ts` (antrean tugas dan truk), `sim/systems/cranes.ts` (HMC), `sim/systems/yard.ts` (RTG dan reach stacker, aturan tumpukan), `sim/systems/gate.ts` (truk pemilik barang masuk), `sim/cargo.ts` (container di kapal), dan `sim/rail.ts` (gerak alat di dermaga dan blok). Urutan di `stepWorld`: `units`, `jobs`, `cranes`, `vehicles`, `yard`, `gate`.

1. **Container di kapal.** Kapal membawa `importTeu` TEU container impor dari kontraknya (`loadImports`, saat kapal masuk peta, Tugas 21). Ukuran acak lewat `w.rng` mengikuti `containerMix.teuShare40ft`, begitu pula berat (`weight20T`, `weight40T`) dan high cube (`highCubeShare`). Kapal punya grid `stowage` di `ships.json` (Tugas 34): `bays40` bay 40 ft, palka (`hold`: `rows` x `tiers`) dan geladak di atas tutup palka (`deck`: `rows` x `tiers`). Bay dihitung per 20 ft dari haluan, container 40 ft di dua bay mulai bay genap. Tier 1 sampai `hold.tiers` ada di palka, di atasnya geladak; row dihitung terpisah untuk palka dan geladak. Satu tumpukan (bay, row, palka atau geladak) berisi satu ukuran. `stowAll` menaruh bagian `deckShare` TEU di geladak dan sisanya di palka, tier demi tier menyebar sepanjang kapal. **Pemilik container** (GDD 3.3.7, `pickOwners`): per kapal, porsi milik maskapai kapal diacak di `rules.cargoOwners` `ownShareMin..ownShareMax` dari jumlah container (dibulatkan), sisanya dibagi ke 1 sampai `otherLinesMax` maskapai lain dari `shipping-lines.json` (tiap maskapai terpilih paling sedikit satu container), lalu disebar acak di antara semua container. Impor (`loadImports`) dan ekspor (`bookExports`) diacak sendiri-sendiri, semuanya lewat `w.rng`. `Container.lineId` dan awalan kode (`kodePrefix`) mengikuti pemilik, jadi warna di kapal, yard, dan truk ikut; `contractId`, tarif, SLA, ukuran, dan penempatan tetap.
2. **Job.** Satu container = satu `Job` di `world.jobs` (di-save). Saat kapal sandar (`tugs.ts`), tiap container di kapal menjadi job `discharge` dengan stage `quay` (`queueDischarge`). Stage berikutnya: `toYard`, `yard`. Setelah container ditumpuk, dibuat job `pickup`: `waiting`, `toBlock`, `yard`, `out`.
3. **Mulai bongkar** (`startDischarges`, tiap `DISPATCH_EVERY_S` = 5 detik game). HMC bebas yang ditugaskan di dermaga itu mengambil container paling atas di tumpukannya, bay terdekat dulu, lalu tier tertinggi. Job baru dimulai bila sekaligus ada truk terminal bebas di pool (yang terdekat ke dermaga) dan tumpukan kosong di blok impor (`chooseStack`: blok impor terdekat yang tersambung jalan dan punya alat yard).
4. **HMC** (`cranes.ts`) bergeser lurus di dermaga sampai sejajar bay (`specs.maxSpeedKmh`), mengangkat container dari kapal (setengah siklus `liftS`, lihat Tugas 35), menahannya sampai truk berdiri di sampingnya, lalu menaruhnya di truk (setengah siklus lagi). Crane di satu dermaga menjaga jarak `rules.jobs.unitGapM` dan tidak saling melewati (`rail.ts`). Crane yang benar-benar menganggur (`craneIdle`: tanpa job, kait kosong, tanpa muatan atau tutup palka) tidak menghalangi: `canClaim` boleh mendorongnya, dan `makeWay` menggesernya ke `railTargets` sambil ikut mendorong crane menganggur berikutnya. `canClaim` selalu memeriksa rantai crane menganggur di kedua sisi sampai crane sibuk berikutnya (dirapatkan ke arah crane yang mengambil kerja), juga bila kerja itu tepat di tempat crane berdiri. Tanpa itu, crane menganggur bisa terjepit di antara dua crane sibuk dan tidak ada yang bisa bergerak lagi (ditemukan 23 Des 2026 di test 4 HMC). Crane yang rusak atau diservis tetap menghalangi; `railLimits` mencegah crane bergerak lebih dekat dari jarak itu. **Zona crane** (`jobs.ts`, `planQuay`): tiap dispatch, bay 40 ft kapal yang sandar dibagi rata ke crane siap di dermaga itu (urut sepanjang dermaga) menjadi zona berurutan. Selama zonanya masih ada pekerjaan, crane hanya membongkar dan memindah tutup palka di zonanya, dan muat mendahulukan zonanya. Crane yang zonanya habis membantu zona lain bila jalannya aman; saat membantu, crane menganggur yang zonanya masih ada pekerjaan tidak didorong.
5. **Truk.** Truk terminal berjalan lewat A* sebagai `Vehicle` dengan id unitnya, dan keluar dari jalan di titik layanan: di dermaga di samping crane (`truckSpotAt`), di blok di jalur alat sejajar tumpukan (`laneSpot`, berjalan lurus ke sana dengan kecepatannya lewat `Unit.parkAt`). Truk yang meninggalkan dermaga dengan tugas berhenti dengan depannya di node jalan dermaga lalu masuk jalan lewat lead; truk bebas keluar sampai node itu dan menunggu di sana. Di loop dermaga, perpindahan per langkah juga dibatasi kecepatan truk saat pindah lajur. Setelah container diangkat alat yard, truk bebas dan menunggu di tempat itu untuk job berikutnya. Alat yang sedang bekerja (state `working`) tidak bisa dipindah tugas.
6. **Alat yard** (`yard.ts`): alat bebas terdekat di blok itu (yang jalannya tidak terhalang alat lain) bergeser sejajar tumpukan, mengangkat container dari truk, lalu menaruhnya di atas tumpukan. Aturan 4.3: hanya di lajur slot seukuran container, 40 ft di bay genap, tier = tinggi tumpukan + 1 (tidak melayang), paling tinggi `topTier` = min(`yard.capacityTiers`, `specs.stackTiers` alat di blok). Tumpukan diisi tier demi tier: tumpukan terendah dulu (container yang sedang menuju ke sana ikut dihitung), lalu bay terkecil, lalu row terdekat ke jalur alat. Blok yard yang masih berisi container tidak bisa dibongkar. Aturan rel sama seperti HMC: alat yard menganggur minggir (`makeWay`), dan jarak dijaga untuk semua gerak (ke tumpukan, ke tumpukan rehandle, ke container kedua dari satu truk, dan setelah container terangkat; `startHalf` menunggu sampai jalannya bebas). Bila rehandle tidak punya tempat karena blok penuh, alat melepas job itu (`letGo`) dan mengerjakan job lain dulu; job yang tertimbun tanpa tempat gali tidak diambil (`digBlocked`). **Gali buntu** (GDD 4.3, `digStuck` dan `giveBackLoad`): di container yard baru, job `load` stage `yard` yang truknya sudah parkir, belum dipegang alat, dan container-nya tertimbun, dikembalikan ke stage `waiting` bila semua alat di blok itu bisa bekerja dan menganggur (tidak ada yang sibuk, rusak, atau sedang servis) dan tidak satu pun menemukan tumpukan rehandle yang boleh ia tuju (`stackIn` dengan `bayAllowed` per alat). `craneId`, `toShip`, dan tempat di truk dilepas (`releaseTruck`); truk jalan dengan muatan lain yang sudah naik, atau kosong lalu keluar dari lajur (`freeTrucksOffYards`), jadi truk di belakangnya tidak ikut terkunci. `startLoads` boleh mengirim truk lagi untuk container itu nanti. Container yard lama tidak memakai aturan ini (truknya tidak mengantre di satu lajur). Tidak ada state baru di save.
7. **Diambil pemilik.** Job `pickup` jatuh tempo setelah `rules.imports.dwellH` (acak). `gate.ts` memunculkan truk pemilik barang (`EXTERNAL_TRUCK_ID`, ukuran dan kecepatan di `rules.gateTrucks`, bukan unit) di entry jalan kota, paling banyak satu per langkah. Truk lewat gate, ke blok, parkir di jalur alat. Bila container tertimbun, alat yard memindahkan container di atasnya ke tumpukan lain di blok yang sama dulu (rehandle, satu siklus penuh per container). Lalu container diangkat ke truk, truk keluar lewat gate ke entry jalan kota, dan container dihapus (`ContainerChange` `remove`). Posisi truk pemilik disimpan di job (`truckPos`), jadi setelah load truk mencari jalan lagi dari situ.
8. **Kapal selesai.** Kapal minta tugboat keluar bila tidak ada lagi job `discharge` di stage `quay` untuk kapal itu (`shipsAtWork`), dan sejak Tugas 19 juga tidak ada lagi container ekspor yang belum dimuat.
9. **Tampilan.** `Snapshot.movers`: `extra` untuk truk (terminal dan pemilik barang) = ukuran container yang dibawa (`TruckLoad`: 0, 20, 40). Truk pemilik barang memakai `MoverKind.externalTruck` (kabin biru). `render/layers/movers.ts` menggambar kotak container di atas truk. `Snapshot.yardBlocks` dikirim bersama `structures` saat berubah, agar layer container tahu blok baru. `ShipView.imports` = sisa container di kapal, `ShipView.workHeld` = alasan bongkar tertahan (belum ada HMC, truk, blok impor dengan alat yard, atau yard penuh). Container di kapal digambar satu per satu sejak Tugas 34.
10. **Test.** `sim/cargo.test.ts` (campuran ukuran, susunan di kapal), `sim/systems/yard.test.ts` (aturan tumpukan, rehandle, waktu angkat, bongkar blok), `sim/systems/cranes.test.ts` (siklus HMC, dua crane di satu dermaga), `sim/systems/jobs.test.ts` (truk terdekat, container teratas dulu, alasan tertahan), `tests/importFlow.test.ts` (satu container dari kapal sampai keluar gate, satu kapal penuh, save dan load di tengah kerja). Aturan rel dan zona: `sim/rail.test.ts` (alat menganggur didorong, alat sibuk dan rusak menghalangi, ujung rel, alat terlalu dekat hanya menjauh), `sim/systems/yard.test.ts` (dua alat yard berjarak 3 m dengan tumpukan di antaranya; gali buntu: dua reach stacker di kedua ujung blok penuh, truk muat yang tidak bisa dilayani melepas job-nya sehingga truk di belakangnya lewat), dan `tests/terminalFlow.test.ts` (4 HMC di satu kapal, empat kapal berurutan tanpa jam diam, container yard ekspor kecil dengan tiga kontrak).

### Muat ekspor dan KPI (Tugas 19)

Aturannya di GDD 3.3, 3.7, 4.3, dan 5.4. Arah kebalikan Tugas 18, memakai sistem yang sama: `sim/cargo.ts` (booking dan rencana susun), `sim/systems/gate.ts` (truk pemilik barang ekspor masuk), `sim/systems/yard.ts` (tumpuk dan ambil), `sim/systems/jobs.ts` (mulai muat, truk), `sim/systems/cranes.ts` (HMC menaruh di kapal), dan `sim/kpi.ts`. Urutan di `stepWorld` tidak berubah.

1. **Booking.** `bookExports(w, ship, teu, fromS, untilS)` membuat container ekspor untuk satu kapal (ukuran, berat, high cube, dan kode diacak lewat `w.rng`, sama seperti impor). Container masih di pemilik barang (`loc: { at: 'outside' }`) dan punya job `receive` stage `waiting` dengan `startAt` acak di jendela waktu itu. Kontrak memesan `exportTeu` TEU saat diterima, sebelum kapalnya ada (Tugas 21). Karena itu `bookExports` hanya butuh id, shipping line, dan kontrak kapal (`BookedShip`), dan id kapal sudah dipesan oleh kontrak.
2. **Truk masuk** (`receive`). Saat jatuh tempo, `gate.ts` memunculkan truk pemilik barang di entry jalan kota (paling banyak satu truk luar per langkah, bergantian dengan `pickup` menurut urutan id). Truk hanya muncul bila ada tumpukan kosong di blok **ekspor** (`chooseStack(..., 'export')`: blok ekspor terdekat ke gate yang tersambung jalan dan punya alat yard). Tumpukan itu langsung dipesan (`job.to`). Pencariannya mahal, jadi dicoba tiap `RECEIVE_EVERY_S` (5 detik game). Stage: `toBlock` (lewat gate ke blok), `yard` (parkir di jalur alat; alat yard mengangkat container dan menumpuknya per tier dengan aturan 4.3 yang sama), lalu `out` (truk kosong keluar lewat gate dan hilang di entry kota). Setelah ditumpuk, container menunggu kapalnya sebagai job `load` stage `waiting`. **Urutan slot ekspor** (`exportAllowed`): kapal diurutkan (yang sandar dulu menurut `berthedSince`, lalu menurut `arriveAt` kontraknya, lalu id). Truk untuk kapal S dengan ukuran z hanya dipanggil bila `roomIn` semua blok ekspor yang bekerja untuk ukuran z, dikurangi job `receive` `waiting` ukuran z milik kapal sebelum S, masih minimal 1. Selama kapal sebelumnya masih punya container ukuran z yang akan masuk atau dimuat, disisakan juga `topTier - 1` slot untuk menggali.
3. **Mulai muat** (`startLoads`, tiap `DISPATCH_EVERY_S`). Muat untuk satu kapal baru dimulai setelah kapal itu sandar dan tidak ada lagi job `discharge` di stage `quay` (bongkar dulu, baru muat). Tiap HMC di dermaga itu dilayani paling banyak `rules.jobs.loadsPerCrane` truk muat sekaligus (dihitung per truk, bukan per container: jumlah `truckId` berbeda di antara job muat crane itu, `cranes.ts loadTrucksOf`; container yang sudah diangkat crane dari truknya tidak dihitung lagi), masing-masing truk terminal bebas sendiri (yang terdekat ke blok). Dua 20 ft yang digabung di satu truk (Tugas 39) dihitung satu muatan. Container dipilih: yang tidak tertimbun dulu, lalu blok terdekat ke dermaga, lalu id terkecil. Hanya blok yang tersambung jalan dan punya alat yard (`blockWorks`).
4. **Rencana susun** (`stowSpots`, otomatis dan sederhana). Tempat di kapal (`job.toShip`: bay dan row) dipilih saat job dimulai: tumpukan terendah yang menerima ukuran itu (satu ukuran per tumpukan, container 40 ft di bay genap, container 20 ft di kolom yang lebih rendah), lalu yang terdekat ke crane. Container di kapal dan yang sedang menuju ke sana ikut dihitung, jadi tidak ada yang melayang dan tidak melewati tier teratas palka atau geladak. Sejak Tugas 34 rencana susun juga mengikuti tutup palka (lihat Tugas 34). Bay tujuan harus bisa dicapai tanpa mendekati crane lain (`craneStretch` memasukkan bay semua job muat crane itu).
5. **Truk dan alat yard.** Truk ke blok (`toBlock`), parkir di jalur alat (`yard`). Alat yard memindahkan container di atasnya dulu bila tertimbun (rehandle, sama seperti `pickup`), lalu menaruhnya di truk. Truk ke dermaga (`quay`) dan parkir di samping titik crane untuk bay tujuan (`loadTruckSpot`).
6. **HMC** (`cranes.ts`). Crane bebas mengambil job muatnya yang truknya sudah parkir (id terkecil). Bila belum ada truk yang parkir, crane bergeser ke bay job pertamanya dan menunggu. Crane mengangkat container dari truk (setengah siklus; truk bebas lagi), lalu menaruhnya di kapal di atas tumpukannya (setengah siklus). Crane yang masih punya job muat dianggap bekerja (`assignUnit` menolak memindahkannya).
7. **Kapal berangkat.** `shipsAtWork` juga memuat kapal yang masih punya job `load`, atau job `receive` yang belum di stage `out`. Bila container ekspor belum masuk, kapal menunggu di dermaga, dan `ShipView.workHeld` memberi alasannya: belum ada HMC atau truk, container yard ekspor belum ada, penuh, atau tidak tersambung, gate belum tersambung, atau "Menunggu N container ekspor dari truk pemilik barang".
8. **Kapal pergi marah.** Kapal yang pergi dari anchorage karena terlalu lama menunggu (atau sudah hilang dari peta) tidak membawa ekspornya (`dropExports`): job `receive` yang masih `waiting` dihapus beserta containernya, dan job `load` yang masih `waiting` menjadi `pickup` yang langsung jatuh tempo (diambil lagi oleh pemiliknya lewat gate).
9. **KPI** (`sim/kpi.ts`, GDD 5.4). Saat kapal sandar, `Ship.tally` dimulai. Tiap container yang diturunkan atau dinaikkan crane menambah `discharged` atau `loaded`, serta `moves` crane itu. Tiap langkah crane yang punya job untuk kapal itu menambah `workS`. Saat tugboat mulai menarik kapal keluar, `closeVisit` mencatat satu `ShipVisit` di `world.visits` (paling banyak `MAX_VISITS` = 500, yang tertua dibuang): waiting time (`waitedS`), berth time (`berthS`: dari sandar sampai ditarik keluar), jumlah bongkar dan muat, serta moves dan jam kerja per crane. Moves per jam per crane = moves / (workS / 3600).
10. **Tampilan.** `ShipView.exports` = container ekspor yang belum dimuat. `ShipView.kpi` (sejak sandar): berth time, bongkar, muat, dan `craneRate` (semua moves / semua jam kerja crane). Panel kapal menampilkan "Container muat", berth time, moves, dan moves per jam per crane. Truk pemilik barang ekspor memakai `MoverKind.externalTruck` dengan container di atasnya sampai container diangkat. Daftar kunjungan yang selesai belum ditampilkan (panel statistik di Tugas 26).
11. **Test.** `sim/cargo.test.ts` (booking ekspor, rencana susun), `sim/systems/jobs.test.ts` (batas `loadsPerCrane` per truk, truk dan tempat sendiri per job, kecuali pasangan 20 ft), `tests/shipVisit.test.ts` (satu kunjungan lengkap: ekspor masuk sebelum kapal, bongkar, muat, berangkat, KPI; kapal menunggu ekspor dengan alasan; kapal pergi marah; save dan load di tengah muat).

### Ekonomi (Tugas 20)

Aturannya di GDD 5.1 dan 5.2. Mata uang Rupiah: uang di kode berupa bilangan bulat Rupiah.

1. **Satu file harga.** Semua harga dan tarif ada di `src/data/prices.json` (tipe `PricesData` di `shared/types.ts`): `startingMoney` (Rp 1 triliun), `buildCost` (per m²: dermaga Rp 10 juta, jadi sekitar Rp 300 juta per meter dermaga selebar 30 m; plus `resizeRefundShare`: bagian harga yang dikembalikan untuk luas yang hilang saat dermaga atau container yard diperkecil), `equipment` (harga beli dan biaya operasional per jam per id alat di `equipment.json`, contoh HMC Rp 80 miliar, tugboat Rp 50 miliar, truk Rp 1,5 miliar), dan `tariffs` (bongkar muat per box 20 ft dan 40 ft, penumpukan per TEU per hari dengan `storageFreeDays` hari gratis, jasa dermaga per meter panjang kapal per jam). Sim memuatnya di `sim/prices.ts` (`PRICES`), sama seperti `sim/equipment.ts` memuat katalog alat. UI menerimanya lewat `FullState.prices` (dan `buildCost` lewat `FullState.buildRules`), karena `shared/` dan `ui/` tidak boleh import `data/`. `shared/prices.ts` hanya berisi akses tanpa angka: `equipmentPrice(prices, id)`. Semua angka sementara, dibalans setelah playtest.
2. **Buku besar.** Semua uang lewat `post(w, kind, amount)` di `sim/systems/economy.ts`: `world.money` berubah, dan jumlahnya ditambahkan ke baris hari itu untuk jenis itu (`LedgerEntry`: `day`, `kind`, `amount`; positif = pemasukan, negatif = biaya). Hanya `LEDGER_DAYS` (30) hari terakhir yang disimpan. Jenis: `stevedoring`, `storage`, `berth` (pemasukan), `build`, `equipment`, `operations` (biaya).
3. **Pemasukan.** Bongkar muat dibayar saat crane selesai menurunkan container ke truk atau menaruhnya di kapal (`cranes.ts`, di samping `countMove`). Penumpukan dibayar saat container diangkat dari tumpukannya untuk keluar (ke truk pemilik barang atau ke kapal, `yard.ts`), dihitung dari `arrivedAt`: hari dimulai dibulatkan ke atas, dikurangi hari gratis, kali TEU. Jasa dermaga dibayar saat tugboat menarik kapal dari dermaga (`tugs.ts`, setelah `closeVisit`): panjang kapal × jam sandar (dibulatkan ke atas). Kapal angkut alat tidak membayar.
4. **Biaya.** Bangun (`build.ts`, total rencana) dan beli alat (`deliveries.ts`, harga × jumlah) dibayar langsung lewat `pay`. Operasional: sistem `economy` (setelah `deliveries` di `stepWorld`) menambah `opCostPerHour × dt` untuk tiap alat yang `working` atau `traveling` ke `world.opCostDue` (bilangan bulat dalam 1/3600 Rupiah, jadi tidak ada pembulatan), lalu menagihnya tiap jam game penuh. Gaji tidak masuk MVP (GDD 10.3). Perawatan dan biaya tetap bulanan menyusul (Tugas 22 dan setelahnya). Mode Sandbox: lihat bagian Reputasi dan mode (Tugas 23).
5. **Tampilan.** `Snapshot.finance` (`FinanceView`: tiap jenis, hari ini dan 30 hari terakhir) dikirim hanya bila buku besar berubah atau hari berganti, dan sekali lewat `FullState.finance`. Store menyimpannya sampai update UI berikutnya. Bar atas menampilkan uang disingkat (`formatMoneyShort`: jt, M, T, dibulatkan ke bawah, angka lengkap di tooltip). Layar Keuangan (`ui/panels/FinancePanel.tsx`, tombol Keuangan di bar atas) menampilkan pemasukan, biaya, dan laba bersih. Layar alat menampilkan harga dan biaya operasional per jam.
6. **Test.** `sim/systems/economy.test.ts` (tiap jenis pemasukan, biaya operasional, beli dan bangun, buku besar, harga lengkap), `shared/units.test.ts` (format Rupiah), `tests/shipVisit.test.ts` (bongkar muat dan jasa dermaga satu kunjungan), `sim/save/serialize.test.ts` (save versi 10 dan migrasi dari versi 9).

### Kontrak (Tugas 21)

Aturannya di GDD 3.4 dan 5.3. Di MVP satu kontrak = satu kali kunjungan kapal (single call). Kodenya di `sim/systems/contracts.ts`, dipanggil setelah `deliveries` dan sebelum `economy` di `stepWorld`. Semua angka acak lewat `w.rng`.

1. **Tawaran.** Shipping line acak dari `shipping-lines.json` menawarkan satu kunjungan (`ContractOffer`):
   - kelas kapal `rules.contracts.shipClassId` (MVP: feeder);
   - waktu datang `arriveAt`, `arriveAfterH` jam setelah tawaran;
   - `importTeu` dan `exportTeu` dari rentang shipping line itu;
   - tarif bongkar muat sendiri: `prices.json tariffs.stevedoringPerBox` × faktor acak `prices.contracts.rateFactor`, dibulatkan ke ribuan;
   - SLA: `maxWaitS` (acak `slaWaitH`) dan `maxBerthS` = `slaBerthBaseH` + `slaBerthPerTeuH` × TEU, dibulatkan ke atas ke jam;
   - denda `latePenaltyPerHour` dan `missPenalty` = TEU × `missPenaltyPerTeu`.
   Tawaran pertama datang `firstOfferH` setelah game baru (`FIRST_OFFER_AT`). Jarak antar tawaran (`offerGapS`) bergaris lurus dari `offerGapH.max` di reputasi 0 sampai `offerGapH.min` di reputasi 100, lalu diacak ±`offerGapJitter`. Tidak ada tawaran baru selama `maxOpenOffers` tawaran masih menunggu, atau di peta tanpa jalur kapal. Tawaran yang tidak dijawab sampai `expiresAt` (paling lama `offerValidH`, tidak lewat `arriveAt`) hilang tanpa denda. Setiap tawaran baru mengirim `contractOffer`.
2. **Terima dan tolak.** Command `acceptContract { offerId }` mengubah tawaran menjadi `Contract` dengan id yang sama dan langsung memesan id kapal (`shipId`) dan namanya (`shipName`, nama default kelasnya, lihat "Penamaan objek"). Container ekspor langsung di-booking ke id itu: truknya datang `exportsBeforeH` sebelum kapal, tidak sebelum sekarang. `dropExports` (`jobs.ts`) tidak membuang ekspor milik kapal kontrak yang belum datang. `rejectContract { offerId }` membuang tawaran. Keduanya ditolak dengan alasan bila tawaran sudah tidak ada.
3. **Kapal datang.** Saat `gameTime >= arriveAt`, kapal muncul di tepi peta dengan id, nama, dan `contractId` dari kontrak, membawa `importTeu` TEU impor (`spawnShip` dengan `id`, lalu `loadImports`), dan `arrived` menjadi `true`. Bila sudah ada `MAX_SHIPS` kapal, kapal menunggu langkah berikutnya. Setelah itu aturan Tugas 15 sampai 19 berlaku: kapal menunggu tugboat di anchorage, dan pergi setelah 24 jam.
4. **Tutup.** Kontrak ditutup di langkah ketika kapalnya menjadi `departing`:
   - **Dilayani.** Tugboat menarik kapal dari dermaga, dan kunjungannya sudah dicatat di `visits`. `latePenalty` menghitung kelebihan `waitedS` di atas `maxWaitS` dan `berthS` di atas `maxBerthS`. Dendanya `latePenaltyPerHour` per jam yang dimulai, untuk tiap batas. Hasilnya `met` (tanpa denda) atau `late`.
   - **Kapal pergi** (`leftAngry`). Hasilnya `missed` dengan denda `missPenalty`.
   Denda masuk buku besar sebagai `penalty`. Catatannya (`ContractRecord`: hasil, `waitedS`, `berthS`, `waitOverS`, `berthOverS`, denda, `closedAt`) disimpan di `contracts.history`, paling banyak `MAX_HISTORY` (100). Ini data SLA untuk reputasi di Tugas 23: catatan dengan `closedAt` = `gameTime` baru ditutup di langkah itu. Di Sandbox denda tetap tercatat tanpa mengurangi uang (Tugas 23).
5. **Pembayaran.** Container kontrak dibayar dengan tarif kontraknya saat crane selesai memindahkannya (`economy.ts earnStevedoring` mencari kontrak aktif lewat `container.contractId`). Penumpukan dan jasa dermaga memakai tarif biasa.
6. **Tampilan.** `Snapshot.contracts` (`ContractsView`: tawaran, kontrak berjalan, dan `HISTORY_SHOWN` catatan terakhir, terbaru dulu) dikirim hanya bila berubah, dan sekali lewat `FullState.contracts`. Tombol **Kontrak** di bar atas, dengan angka jumlah tawaran, membuka `ui/panels/ContractPanel.tsx`. Isinya tawaran (jadwal, TEU, tarif, SLA, denda, tombol Terima dan Tolak), kontrak berjalan (status kapal dan sisa SLA tunggu; klik untuk memilih kapal), dan riwayat. `ShipView` bertambah `contractId` dan `sla`, dan panel kapal menampilkan batas SLA tunggu dan sandar. Layar Keuangan punya baris Denda.
7. **Test.** `sim/systems/contracts.test.ts` (jarak tawaran per reputasi, isi tawaran, batas tawaran terbuka, kedaluwarsa, terima dan tolak, booking ekspor, kapal datang, tarif kontrak, denda SLA, `met`, `late`, `missed`), `tests/contractVisit.test.ts` (satu kontrak dari tawaran sampai kapal ditarik keluar, dengan save dan load di tengah), `sim/save/serialize.test.ts` (save versi 11 dan migrasi dari versi 10).

### Perawatan (Tugas 22)

Aturannya di GDD 1.3.2.2, 3.5, 5.2.4, dan 5.5. Kodenya di `sim/systems/maintenance.ts`, dipanggil setelah `contracts` dan sebelum `economy` di `stepWorld`, jadi alat yang selesai bekerja di langkah itu sudah dicek sebelum dispatch berikutnya. Angka aturan di `rules.json maintenance`, harga di `prices.json` (`equipment[id].servicePrice` dan `repairPrice`, `maintenance`). Semua angka acak lewat `w.rng`.

1. **Kondisi.** `Unit.condition` (0..1) turun `wearPerHour` per jam alat jalan (`working` atau `traveling`), dikali (1 + `ageWearFactor` × umur), dan turun `agingPerDay` per hari game untuk semua alat di terminal. Umur = hari game utuh sejak dibeli (`boughtAt`) / (`lifeYears` × 365) (`ageRatio`). `hoursUsed` bertambah saat alat jalan. Alat yang masih dipesan atau dikirim, rusak, atau diservis tidak berubah.
2. **Risiko dan undian.** Detik alat jalan dikumpulkan di `Unit.riskS`. Peluang per jam = (`new` + `worn` × (1 − kondisi)²) × (1 + `ageRiskFactor` × umur), untuk `breakdownPerHour` dan `accidentPerHour`. Peluang selama `riskS` = 1 − (1 − p)^(jam). Undian (satu `w.rng.next()`) baru dilakukan saat alat bebas (`isFree`): `idle`, tanpa `jobId` dan `truckJobs`, tanpa `tugTask`, dan (crane) tanpa job muat yang menuju ke sana. Jadi kerusakan tidak pernah meninggalkan container di udara atau di atas truk. Alat yang tidak jalan sejak undian terakhir tidak mengundi.
3. **Rusak dan kecelakaan** (`fail`). Alat menjadi `broken` dengan `fault` (`breakdown` atau `accident`) dan berhenti di tempatnya sampai diperbaiki. Kecelakaan kerja juga kena denda pemerintah `prices.json maintenance.accidentFine` (buku besar `penalty`). SimEvent `breakdown` atau `accident`. Catatan `Incident` (jenis, unit, alat, `at`, kondisi, denda) disimpan di `world.incidents`, paling banyak `MAX_INCIDENTS` (100). Ini data untuk reputasi di Tugas 23: catatan dengan `at` = `gameTime` baru terjadi di langkah itu.
4. **Servis dan perbaikan.** Command `scheduleService { unitId }`:
   - alat `broken`: perbaikan langsung mulai (`repairH`, atau `accidentRepairH` setelah kecelakaan), dibayar `repairPrice` (buku besar `repair`);
   - alat lain: bila bebas, servis langsung mulai; bila sibuk, `serviceAsked` dipasang. Alat itu tidak menerima tugas baru (`takesWork`: dispatcher bongkar, muat, truk, alat yard, dan tugboat melewatinya), dan servis mulai saat alat bebas (`serviceH`, dibayar `servicePrice`, buku besar `maintenance`).
   Biaya = harga × (1 + `costAgeFactor` × umur), dibulatkan ke ribuan (`serviceCost`). Selama itu alat `inService` sampai `serviceUntil` (selesai di langkah yang berakhir di sana). Setelahnya alat `idle` lagi dengan kondisi paling rendah 1 − `serviceAgeLoss` × umur (`serviceCondition`: alat tua tidak kembali seperti baru), `fault` dihapus, dan `riskS` dimulai dari nol. Ditolak dengan alasan bila alat tidak ada, masih dikirim, sedang diservis atau diperbaiki, servis sudah dijadwalkan, atau uang tidak cukup.
5. **Alat yang tidak bekerja.** Alat `broken` atau `inService` (`isDown`) tidak membayar biaya operasional, tidak dipilih dispatcher (yang hanya memilih alat `idle`), dan tidak bisa ditugaskan ulang (`assignUnit` menolak). Crane dan alat yard itu tetap berdiri di dermaga atau blok (`cranesOn` dan `machinesIn` memasukkannya), jadi alat lain tidak bisa melewatinya. `blockWorks` hanya benar bila ada alat yard yang tidak `isDown`. `workHeld` memberi alasan "Semua HMC di dermaga ini sedang rusak atau diservis." dan "Semua truk terminal sedang rusak atau diservis.", dan `fetchHeld` "Semua tugboat sedang rusak atau diservis.".
6. **Tampilan.** `UnitView` bertambah `conditionPct` (persen utuh), `hoursUsed` (jam utuh), `ageDays`, `lifeDays`, `serviceAsked`, `serviceUntil`, `fault`, dan `serviceCost` (biaya tombol servis sekarang: perbaikan bila rusak). Angka dibulatkan supaya `Snapshot.fleet` tetap jarang dikirim. `FleetView.incidents` membawa `INCIDENTS_SHOWN` (10) insiden terakhir, terbaru dulu. Tombol **Perawatan** di bar atas, dengan angka jumlah alat rusak, membuka `ui/panels/MaintenancePanel.tsx`: daftar alat (rusak dulu, lalu kondisi terendah) dengan status, bar kondisi, umur, jam pakai, dan tombol Servis atau Perbaiki beserta biayanya, plus riwayat kerusakan dan kecelakaan. Panel alat (`UnitPanel.tsx`) menampilkan kondisi, umur, jam pakai, dan tombol yang sama. Layar Keuangan punya baris Perawatan dan Perbaikan, dan Denda kini juga mencakup kecelakaan kerja. Tombol dev "Alat aus −50%" mengirim `devWearUnits`.
7. **Test.** `sim/systems/maintenance.test.ts` (aus per jam dan umur, peluang per kondisi dan umur, peluang rusak dengan seed tetap: alat aus jauh lebih sering rusak, alat yang tidak pernah diservis jauh lebih sering rusak daripada yang diservis tiap 3 hari, undian hanya saat bebas, kecelakaan dan denda, batas catatan, servis, perbaikan, biaya dan pemulihan menurut umur, penolakan, tampilan armada), `tests/maintenanceFlow.test.ts` (HMC rusak menahan bongkar sampai diperbaiki, alat rusak tidak bisa ditugaskan, servis untuk crane yang sedang bekerja menunggu container turun, save dan load di tengah perbaikan), `sim/save/serialize.test.ts` (save versi 12 dan migrasi dari versi 11).

### Reputasi dan mode (Tugas 23)

Aturannya di GDD 2.3, 2.4, dan 5.5.4. Kodenya di `sim/systems/reputation.ts`, dipanggil paling akhir di `stepWorld` (setelah `economy`). Angka di `rules.json reputation`. Tidak ada angka acak.

1. **Nilai.** `world.reputation` 0 sampai 100, mulai di `start` (50). Berubah oleh catatan yang terjadi di langkah itu: `contracts.history` dengan `closedAt` = `gameTime` (`met` +`contractMet`, `late` `contractLate`, `missed` = kapal pergi setelah menunggu 24 jam, `contractMissed`) dan `incidents` dengan `at` = `gameTime` (`breakdown`, `accident`). Denda SLA dan denda kecelakaan ikut di catatan yang sama, jadi tidak dihitung lagi. Nilai dijepit ke 0..100. Reputasi bergerak sama di kedua mode, dan tetap memengaruhi jarak antar tawaran kontrak.
2. **Peringatan (Career).** Langkah pertama dengan reputasi di bawah `warnBelow` (20) mengisi `reputationLowSince` dan mengirim `reputationWarning` (`monthsLow` 0). Tiap bulan kalender game setelahnya (`addGameMonths` di `shared/time.ts`) ada pengingat (`monthsLow` 1, 2, ...), dihitung di `reputationWarnedMonths`. Reputasi yang naik lagi ke `warnBelow` atau lebih mengakhiri rentetan itu.
3. **Kalah (Career).** Setelah `loseAfterMonths` (3) bulan berturut-turut di bawah `warnBelow`, izin dicabut: `gameOver = 'reputation'`. Uang di bawah 0 berarti bangkrut: `gameOver = 'bankrupt'` (tanpa pinjaman, GDD 5.2.7). `loseGame` mengirim event `gameOver` dan membuat kecepatan 0. Setelah itu `applyCommand` menolak semua perintah ("Permainan sudah berakhir."). `licenseRevokeAt` (tanggal izin dicabut bila tetap rendah) dan `gameOver` ikut di Snapshot dan FullState.
4. **Sandbox.** Tidak bisa kalah dan tanpa peringatan. Uang tak terbatas: `post` tetap menulis setiap jumlah ke buku besar (denda juga), tetapi `world.money` tidak berubah. `spendable(w)` bernilai `Infinity`, jadi bangun, beli alat, dan servis tidak pernah ditolak karena uang. UI memakai `Infinity` yang sama untuk cek rencana di mode desain.
5. **Tampilan.** Layar **Game baru** (`ui/panels/NewGameScreen.tsx`) muncul saat halaman dibuka: pilih lokasi (Surabaya; Batam menunggu petanya di Tugas 28) dan mode, lalu `startSim`. `?perf=1` langsung mulai di Sandbox. Bar atas menampilkan reputasi (merah bila rendah di Career, tooltip berisi tanggal izin dicabut) dan uang "Tak terbatas" di Sandbox. `ui/hud/ReputationAlert.tsx` menampilkan peringatan dan pengingat sampai ditutup. `ui/panels/GameOverScreen.tsx` menampilkan alasan kalah dan tombol Game baru. `FullState.reputationRules` membawa `warnBelow` dan `loseAfterMonths` untuk teks UI.
6. **Test.** `sim/systems/reputation.test.ts` (poin tiap jenis kejadian, tiap catatan dihitung sekali, batas 0..100, peringatan, pengingat bulanan, kalah setelah 3 bulan, rentetan putus saat reputasi naik, perintah ditolak setelah kalah, bangkrut, Sandbox tanpa kalah, uang Sandbox tidak berubah tetapi tercatat, beli tanpa uang di Sandbox), `shared/time.test.ts` (`addGameMonths`), `sim/systems/contracts.test.ts` (kapal yang pergi menurunkan reputasi), `sim/save/serialize.test.ts` (save versi 13 dan migrasi dari versi 12). Dunia test `seaWorld` di `sim/testing/terminal.ts` memakai Career supaya uang bergerak.

### Cuaca (Tugas 24)

Aturannya di GDD 5.5 dan 6.2. Kodenya di `sim/systems/weather.ts`, dipanggil paling awal di `stepWorld`, jadi angin langkah itu sudah berlaku untuk tugboat dan crane. Angka di `rules.json weather`. Angka acak lewat `world.weatherRng` (bagian 6).

1. **Keadaan.** Cuaca datang per periode: `calm` (cerah), `rain` (hujan), `windy` (angin kencang), `storm` (badai). Tiap periode punya angin (`windMs`, bilangan bulat m/s, diacak dalam rentang `windMs` keadaannya) dan lama (`durationH` musim itu, dibulatkan ke menit). `WeatherNow` (`world.weather`): `state`, `windMs`, `since`, `until`, `next` (`WeatherSpell`), `warned`.
2. **Periode berikutnya.** `rollSpell` diundi begitu periode dimulai, memakai musim pada waktu mulainya: musim hujan bila bulan game ada di `wetMonths` (November sampai April), selain itu kemarau. Bobot `next` per musim menentukan keadaan berikutnya. Keadaan yang tidak ada di daftar tidak pernah menyusul: badai tidak datang langsung dari cerah (hanya setelah hujan atau angin kencang), dan setelah badai tidak langsung cerah. Selama `calmStartH` jam game pertama tidak ada angin kencang atau badai. Game baru mulai cerah (`newWeather`). Dengan angka sekarang, badai di musim hujan datang sekitar tiap 4 hari game (crane berhenti sekitar 6% waktu), dan di kemarau sekitar tiap 6 minggu.
3. **Peringatan.** Karena periode berikutnya sudah diketahui, `weatherWarning` dikirim sekali, `warnAheadH` jam sebelum periode yang anginnya menghentikan crane (tidak dikirim bila crane sudah berhenti). `weatherChanged` dikirim saat keadaan berganti.
4. **Efek.**
   - Angin di atas `craneMaxWindMs`: HMC menyelesaikan gerak angkat yang sedang berjalan dan menurunkan container yang sedang dipegangnya, lalu tidak memulai apa pun dan tidak bergeser sampai angin reda (`cranes.ts`). Waktu itu tidak dihitung sebagai jam kerja crane (KPI). `jobs.ts` tidak memulai job bongkar atau muat baru, jadi truk tidak dikirim menunggu di bawah crane yang diam. `workHeld` memberi alasannya.
   - Angin di atas `tugSlowWindMs`: tugboat dan kapal yang ditariknya berlayar dengan `tugSlowFactor` kecepatan biasa.
   - Angin di atas `tugMaxWindMs`: tarikan tidak dimulai (jemput atau antar keluar). Tugboat yang sudah sampai menunggu di samping kapal, dan tarikan yang sedang berjalan diteruskan pelan-pelan. Kapal angkut alat tidak mulai sandar (`deliveries.ts`). Tugboat juga tidak berangkat menjemput kapal di anchorage (`fetchWaiting`).
5. **SLA dan reputasi.** `Ship.weatherS` menjumlahkan waktu kapal tertahan cuaca: di anchorage saat tarikan tidak boleh dimulai, atau sandar saat crane berhenti (bila masih ada pekerjaan) atau tarikan tidak boleh dimulai (bila sudah selesai). Kapal angkut alat tidak dihitung. Waktu ini tetap masuk `waitedS` dan berth time seperti biasa, jadi badai bisa membuat kontrak `late` dan reputasi turun (Tugas 23). `ContractRecord.weatherS` mencatatnya agar pemain tahu penyebabnya.
6. **Tampilan.** `Snapshot.weather` dan `FullState.weather` (`WeatherView`): keadaan, angin, `until`, `cranesStopped`, `towsStopped`, `tugsSlowed`, dan `forecast` (hanya dalam jendela peringatan). `FullState.weatherRules` membawa batas angin untuk teks. Bar atas menampilkan cuaca dan angin (oranye saat ada yang berhenti, tooltip berisi prakiraan dan batas). `ui/hud/WeatherAlert.tsx` menampilkan peringatan sebelum dan selama cuaca yang menghentikan kerja, sampai ditutup. Panel kapal menampilkan "Tertahan cuaca" dan pesan saat tugboat menunggu angin reda. Riwayat kontrak menampilkan waktu tertahan cuaca. `render/weather.ts` menggelapkan langit dan kabut tepi peta serta meredupkan matahari, lalu menambahkan garis hujan sederhana di depan kamera (mati di mode desain). `weatherWarning` memakai slot suara `ui_warning` (Tugas 26). Tombol dev "Badai 1 jam lagi" mengirim `devStormSoon`.
7. **Test.** `sim/systems/weather.test.ts` (musim, peluang per musim dengan seed tetap, tidak ada badai langsung dari cerah, rentang angin dan lama, awal game tenang, seed sama memberi cuaca sama tanpa menyentuh RNG utama, peringatan dan perubahan, waktu tertahan), `tests/weatherFlow.test.ts` (crane berhenti setelah menurunkan container lalu lanjut, tugboat melambat dan menunggu badai reda, kontrak terlambat karena badai dengan `weatherS` dan reputasi turun, save dan load di tengah badai), `render/weather.test.ts`, `sim/save/serialize.test.ts` (save versi 14 dan migrasi dari versi 13). Test lain aman dari badai karena `calmStartH`. Untuk mengatur cuaca di test, pakai `setWeather` di `sim/testing/terminal.ts`.

### Upgrade (Tugas 25)

Aturannya di GDD 1.3.2.1 dan 10.2.11 (upgrade alat dan kapasitas terminal). Definisi di `src/data/upgrades.json` (version 2, tipe `UpgradesData`), harga di `prices.json upgrades`. Kodenya di `sim/upgrades.ts`. Semua pembelian lewat `pay(w, 'upgrade', harga)` (jenis buku besar `upgrade`, baris Upgrade di layar Keuangan). Tiap tingkat langsung berlaku dan permanen. Tidak ada angka acak.

1. **Upgrade alat** (`upgrades.json unit`, "Penggerak lebih cepat"): per unit, 3 tingkat (`speedFactor` 1,1, 1,2, 1,3), untuk semua jenis di `kinds`. Command `upgradeUnit { unitId }` membeli tingkat berikutnya. Harga tingkat n = harga alat itu × `unitSpeedPriceShare[n − 1]`, dibulatkan ke juta (`unitUpgradeCost`). Ditolak bila alat tidak ada, tidak cocok, masih dipesan atau dikirim, sudah di tingkat tertinggi, atau uang tidak cukup. Tingkatnya disimpan di `Unit.speedLevel`. Efek (`unitSpeedFactor`):
   - HMC, RTG, reach stacker: `rail.ts speedMs` (gerak di dermaga atau blok) dikali faktor, dan `liftS` (waktu angkat) dibagi faktor;
   - alat darat di jalan: `spawnVehicle` memberi `topSpeedMs` dikali faktor, dan kendaraan yang sedang jalan langsung ikut dipercepat saat dibeli;
   - tugboat: kecepatan berlayar (`tugSpeedMs`), di atas pengaruh cuaca.
2. **Upgrade terminal** (`upgrades.json terminal`): `yardTier` "Perkuatan lantai yard", 2 tingkat (+1 dan +2 tier, `extraYardTiers`), harga per tingkat di `prices.json upgrades.terminal.yardTier`. Command `upgradeTerminal { upgradeId }`. Tingkatnya disimpan di `world.upgrades` (id → tingkat). `yard.ts topTier` menambah `extraYardTiers(w)` di atas batas biasa, untuk semua blok yard.
3. **Tampilan.** `UnitView` bertambah `speedLevel` dan `upgradeCost` (harga tingkat berikutnya, `null` bila habis). `FullState.unitUpgrade` membawa nama dan tingkat. `Snapshot.terminalUpgrades` dan `FullState.terminalUpgrades` (`TerminalUpgradeView`: tingkat, tingkat maksimal, harga berikutnya, tier tambahan). Panel alat (`UnitPanel.tsx`) menampilkan tingkat dan tombol upgrade tingkat berikutnya beserta harganya. Panel container yard menampilkan tingkat perkuatan lantai, tombolnya, dan kapasitas dengan tier tambahan (`ui/panels/UpgradeButton.tsx`).
4. **Test.** `sim/upgrades.test.ts` (harga per tingkat dan buku besar, penolakan, angkat HMC lebih cepat per tingkat, alat yard lebih cepat hanya untuk unit itu, alat di jalan lebih cepat termasuk yang sedang jalan, tugboat lebih cepat, tier yard per tingkat), `sim/save/serialize.test.ts` (save versi 16 dan migrasi dari versi 15).

### HUD, notifikasi, dan audio (Tugas 26)

Aturannya di GDD 7.3 dan 7.4. Semua di thread utama (`ui/`, `audio/`, `main.tsx`); sim dan format save tidak berubah.

1. **Gaya.** `ui/theme.css` memegang semua warna, radius, bayangan, dan ukuran huruf sebagai variabel CSS (`--fg`, `--fg-muted`, `--accent`, `--warning`, `--danger`, dan lainnya). Light mode, huruf Roboto (paket `@fontsource-variable/roboto`, di-import di `game.tsx`, ikut di build sehingga tidak meminta ke server font), kontras rendah, satu aksen biru, permukaan kaca (`--glass`) dengan sudut membulat. Pilihan kecil (kecepatan) memakai `.segmented`: lintasan abu-abu dengan pilihan aktif terangkat putih. Bagian bersama: `.card` (inspector, panel desain), `.screen` (layar penuh), tombol `#root button` (biasa, `aria-pressed` = aksen lembut, `.primary` / `.action-button` = aksen penuh, `.close-button`), `.data-table`, `.muted`, `.num`, `.text-danger`, `.text-warning`, `.text-ok`. Panel tidak menulis warna sendiri. Ikon garis di `ui/icons.tsx` (SVG kecil, `currentColor`), termasuk ikon cuaca (`WEATHER_ICON_NAME`).
2. **Tata letak** (`ui/App.tsx`): bar atas penuh selebar layar; peringatan besar (reputasi, cuaca) di bawahnya; mode desain: panel rencana di kiri dan bilah alat di bawah (`ui/panels/DesignToolbar.tsx`, kategori Umum, Laut, Darat, Jalan, Uji); layar penuh di tengah; inspector (kapal, alat, yard) di kanan; notifikasi di pojok kanan bawah.
3. **Bar atas** (`ui/hud/TopBar.tsx`), tiga kelompok: tanggal, jam, dan kecepatan (Spasi, 1, 2, 3); uang (`formatMoneyShort`), reputasi, cuaca, antrean kapal di anchorage, dan peringatan "tanpa jalan"; menu layar penuh (dengan badge tawaran dan alat rusak) dan tombol mode desain. Antrean dihitung `ui/anchorage.ts` (`anchorageQueue`: kapal `anchored`, yang paling cepat pergi lebih dulu; `queueUrgent`: oranye bila ada yang pergi kurang dari `WARN_LEFT_S` = 4 jam tanpa tugboat). Tooltip-nya berisi tiap kapal, lama menunggu, dan sisa waktu. Klik memilih kapal paling mendesak.
4. **Layar penuh.** Kontrak, Alat, Perawatan, dan Keuangan memakai `ui/panels/ScreenFrame.tsx`: latar redup (klik menutup), kartu besar, judul, pengantar singkat, ×, dan Escape. Store memakai satu field `screen` (`'contracts' | 'equipment' | 'maintenance' | 'finance' | null`) dan `toggleScreen`, jadi hanya satu layar terbuka. Layar tidak tampil di mode desain. Inspector tetap di atas latar redup, jadi baris alat yang diklik langsung terlihat detailnya.
5. **Notifikasi** (`ui/notify.ts`, `ui/hud/Notifications.tsx`). `noticeOf(event, lookup)` membuat teks pendek untuk setiap `SimEvent` dengan nada `info`, `warning`, atau `danger`, dan aksi klik (pilih kapal, alat, atau bangunan, atau buka layar Kontrak). Pengecualian (`SILENT_NOTICE`): `craneMove` (tiap angkatan crane, hanya suara) dan `gameOver` (punya layar sendiri). Store membaca event dari setiap snapshot, juga yang dilewati React, lalu `addNotices` menyimpan paling banyak `MAX_NOTICES` = 4. Notifikasi yang sama saat masih tampil dihitung (×2) dan tidak menambah baris. Notifikasi hilang sendiri setelah 6, 9, atau 12 detik nyata (info, warning, danger), atau dengan ×.
6. **Audio.** `ROUTES` sekarang `Record` penuh, jadi setiap `SimEvent` wajib punya slot (lihat bagian 11). Slot baru: `weather_change`, `ui_warning`, `game_over`. Semua slot masih `file: null` (diam).
7. **Test.** `ui/notify.test.ts` (setiap event punya notifikasi kecuali yang diam, nama kapal dan alat, cadangan id, aksi klik, `addNotices` menghitung ulang dan membatasi jumlah), `ui/anchorage.test.ts` (urutan antrean dan mendesak), `audio/audio.test.ts` (setiap event punya slot yang ada).

### Uji ke teman (Tugas 29)

Penutup MVP sebelum diuji teman lewat GitHub Pages (GDD 10.5). Sim dan format save tidak berubah.

1. **Layar pertama.** `ui/panels/NewGameScreen.tsx` punya kotak "Cara bermain" di samping pilihan (di bawahnya pada layar sempit): membangun (B), membeli dan menugaskan alat, kontrak dan tugboat, serta kecepatan.
2. **Langkah awal.** `ui/guide.ts` (`guideSteps`, `currentStep`) membaca store dan mencentang sendiri tujuh langkah: dermaga dan dua container yard (impor dan ekspor), jalan dan gate tanpa peringatan path, beli HMC, alat yard, truk, dan tugboat (pesanan juga dihitung), tugaskan alat, terima kontrak, kirim tugboat, dan kapal pertama selesai dilayani (kontrak ditutup selain `missed`). Tidak ada state tambahan di sim atau di save. `ui/hud/GuidePanel.tsx` menampilkannya sebagai kartu di kiri (hanya tampilan 3D, karena di mode desain tempat itu dipakai panel rencana). Petunjuk hanya tampil untuk langkah yang sedang berjalan. Tombol ⓘ di bar atas membuka dan menutupnya (`guideOpen` di store). Saat game baru atau load, kartu terbuka lagi, kecuali semua langkah sudah selesai.
3. **FPS di build produksi.** `?fps=1` di URL menampilkan penghitung FPS (`render/fps.ts`) juga di luar mode dev. `FpsSession` menghitung rata-rata dan FPS terendah per setengah detik sejak 10 detik pertama (`WARMUP_MS`), tanpa jeda tab tersembunyi (`MAX_WINDOW_MS`). Cara mengukur sesi 30 menit ada di `docs/perf-notes.md`.
4. **GitHub Pages.** `index.html` memakai favicon SVG inline, jadi browser tidak meminta `/favicon.ico` di luar `/port-sim/` (404 di console).
5. **Test.** `tests/mvpPlaythrough.test.ts` memainkan satu putaran penuh di peta asli Surabaya dan Batam (Career, modal asli), hanya lewat `applyCommand` seperti UI: satu rencana (dermaga, container yard impor dan ekspor, jalan, gate, dan jalan ke jalan kota), beli alat, tunggu kiriman, tugaskan, terima tawaran, kirim tugboat, lalu di tengah kunjungan save dan lanjut hanya dari teks save sampai kontrak ditutup. Snapshot disusun tiap 30 langkah seperti worker. Lalu `ui/guide.test.ts` dan `render/fps.test.ts`.

---

## 9. Skema data JSON

Data game (spesifikasi kapal, alat, shipping line) ditulis di JSON, bukan di kode. Keuntungannya: angka bisa diubah tanpa mengubah logika, dan mudah dibaca.

Aturan untuk semua file data:

- Satuan ditulis di nama field (`lengthM`, `speedKn`, `pricePerHour`). Sim mengubahnya ke SI saat dimuat.
- Setiap file punya field `"version"`.
- Tiap file punya tipe TypeScript yang cocok di `shared/types.ts`, dan dicek dengan test sederhana saat `npm test`.
- Uang memakai bilangan bulat. Mata uang game belum ditetapkan.

### 9.1 `src/data/ships.json`

Kelas kapal. MVP hanya satu kelas: feeder.

```jsonc
{
  "version": 8,
  "classes": [
    {
      "id": "feeder-1000",
      "name": "Feeder",
      "refModel": "Feeder gearless 1.142 TEU ... (sumber dan hitungan kapasitas)",
      "lengthM": 147,
      "beamM": 23,
      "draftM": 8.5,
      "capacityTeu": 1000,
      "serviceSpeedKn": 15,       // di laut lepas
      "approachSpeedKn": 6,       // saat ditarik tugboat
      "stowage": {
        "bays40": 8,              // bay 40 ft (= 16 bay 20 ft)
        "firstBayFromBowM": 19,   // dari haluan ke ujung depan bay pertama
        "bayGapM": 0.8,           // celah antar bay 40 ft (sekat dan cell guide)
        "rowGapM": 0.06,
        "hold": { "rows": 7, "tiers": 4 },   // di dalam palka
        "deck": { "rows": 9, "tiers": 4 },   // di atas tutup palka
        "deckShare": 0.6,         // bagian TEU muatan yang ditaruh di geladak
        "hatchMarginM": 0.35      // lubang palka lebih lebar dari row-nya
      },
      "model": {                  // ukuran model prosedural (render/models/feederShip.ts)
        "depthM": 11.4, "bowLengthM": 22, "sternLengthM": 16, "hatchCoamingM": 1.8,
        "house": { "aftM": 11, "lengthM": 12, "decks": 6, "bridgeWidthM": 22.6 },
        "funnel": { "heightM": 19 }
        // ... selengkapnya di file
      }
    }
  ]
}
```

Kapal yang sedang ada di game (state runtime, ikut di save):

```ts
interface Ship {
  id: number;
  classId: string;
  lineId: string;              // shipping line
  contractId: number;
  kind: 'ship';
  name: string;                // nama default kelasnya, contoh "Feeder 4"; bisa diganti pemain
  state: 'approaching' | 'anchored' | 'towing' | 'berthed' | 'departing' | 'left';
  pos: Vec2;
  heading: number;
  route: Vec2[];               // titik yang masih dituju, berurutan; kosong = tidak berlayar
  anchorSpot?: Vec2;           // titik labuh, dipegang sejak datang sampai pergi
  anchoredSince?: number;      // gameTime; dipakai untuk batas 24 jam
  leftAngry?: boolean;         // menunggu terlalu lama, pergi ke pelabuhan lain
  berthId?: number;
  tugId?: number;
  hatches?: Hatch[];           // tutup palka per bay 40 ft (Tugas 34): state 'closed' | 'lifted' | 'onQuay',
                               // craneId + move 'open' | 'close' selama HMC memindahkannya, pos/heading/level di dermaga (Tugas 35)
}
```

`ships.json` (version 8) juga punya `carrier`: kapal angkut berat yang membawa alat besar (Tugas 17). Kapal ini bukan bagian dari `classes`, jadi tidak ikut dihitung sebagai "kapal terbesar" di dermaga. Isi `ships.json` saat ini: empat kelas (feeder, Panamax, Neo-Panamax, ULCV) dengan `lengthM`, `beamM`, `draftM`, `capacityTeu`, dan `serviceSpeedKn`. `name` kelas dipakai sebagai label nama default kapal (`Feeder 4`); daftar nama kapal fiktif (`names`) dihapus di version 7. MVP hanya memunculkan feeder. Kelas lain dipakai untuk "kapal terbesar" di dermaga. `approachSpeedKn` (Tugas 16) sudah ada. Version 8 (Tugas 34) mengganti grid lama `bays`, `rows`, `tiersBelow`, `tiersAbove` dengan `stowage` (semuanya 0 untuk `carrier`), mengganti feeder `feeder-1700` (150 x 25 m) menjadi `feeder-1000` (147 x 23 m, draft 8,5 m, 1.024 slot TEU) mengikuti kapal asli di `refModel`, dan menambah `model` untuk feeder. Kapasitas slot semua kelas berada dalam 10 persen dari `capacityTeu` (`tests/shipStowage.test.ts`). `contractId: 0` berarti kapal tanpa kontrak (kapal debug). State `left` tidak pernah tersimpan, karena kapal yang sampai di tepi peta langsung dihapus.

### 9.2 `src/data/equipment.json`

Katalog alat yang bisa dibeli. Merek memakai nama plesetan. Field `refModel` mencatat model asli yang dijadikan acuan bentuk dan spesifikasi (hanya untuk tim, tidak tampil di game).

```jsonc
// Disamakan dengan src/data/equipment.json (version 9). Blok ukuran model 3D yang panjang
// (modelSpec, rtgModel, reachStackerModel, truckModel, tugModel) diringkas jadi { ... }.
{
  "version": 9,
  "items": [
    {
      "id": "hmc-lhm-420",
      "kind": "hmc",                     // hmc | rtg | reachStacker | terminalTruck | tug
      "brand": "Liebhurr",
      "model": "LHM 420",                // nama model yang tampil di game, bukan file
      "refModel": "Liebherr LHM 420",
      "lifeYears": 25,
      "delivery": { "by": "sea", "leadDays": 2, "batch": 1 },
      "specs": { "movesPerHour": 25, "outreachM": 48, "maxLiftT": 124, "maxSpeedKmh": 5 },
      "footprint": { "lengthM": 18, "widthM": 14 },
      "cycle": { "slew": 0.4, "lower": 0.25, "latch": 0.1, "hoist": 0.25 },
      "modelSpec": { ... }               // HmcModelSpec
    },
    {
      "id": "rtg-6-1",
      "kind": "rtg",
      "brand": "Konekrane",
      "model": "RTG 6+1",
      "refModel": "Konecranes RTG (6+1 rows, 1-over-5)",
      "lifeYears": 20,
      "delivery": { "by": "sea", "leadDays": 2, "batch": 2 },
      "specs": { "movesPerHour": 22, "maxLiftT": 40, "stackTiers": 5, "spanRows": 6, "maxSpeedKmh": 7.8 },
      "footprint": { "lengthM": 12, "widthM": 26 },
      "cycle": { "slew": 0.4, "lower": 0.25, "latch": 0.1, "hoist": 0.25 },
      "rtgModel": { ... }                // RtgModelSpec
    },
    {
      "id": "reach-stacker-45",
      "kind": "reachStacker",
      "brand": "Kalmor",
      "model": "DRG 450",
      "refModel": "Kalmar DRG450-65S5",
      "lifeYears": 12,
      "delivery": { "by": "road", "leadDays": 1, "batch": 2 },
      "specs": { "movesPerHour": 20, "maxLiftT": 45, "stackTiers": 5, "maxSpeedKmh": 25 },
      "footprint": { "lengthM": 11, "widthM": 4.2 },
      "cycle": { "slew": 0.4, "lower": 0.25, "latch": 0.1, "hoist": 0.25 },
      "reachStackerModel": { ... }       // ReachStackerModelSpec
    },
    {
      "id": "terminal-truck",
      "kind": "terminalTruck",
      "brand": "Terbereh",
      "model": "TT-1",
      "refModel": "Terberg YT223",
      "lifeYears": 10,
      "delivery": { "by": "road", "leadDays": 0.5, "batch": 4 },
      "specs": { "teuCapacity": 2, "maxSpeedKmh": 30, "deckHeightM": 1.5 },
      "footprint": { "lengthM": 18, "widthM": 2.6 },
      "truckModel": { ... }              // TruckModelSpec
    },
    {
      "id": "tug-asd-28",
      "kind": "tug",
      "brand": "Damsun",
      "model": "ASD 2810",
      "refModel": "Damen ASD Tug 2810",
      "lifeYears": 30,
      "delivery": { "by": "self", "leadDays": 1, "batch": 1 },
      "specs": { "bollardPullT": 60, "speedKn": 13 },
      "footprint": { "lengthM": 28, "widthM": 10 },
      "tugModel": { ... }                // TugModelSpec
    }
  ]
}
```

Isi file saat ini (version 9, Tugas 37): `hmc-lhm-420` (Liebhurr LHM 420), `rtg-6-1` (Konekrane RTG 6+1), `reach-stacker-45` (Kalmor DRG 450), `terminal-truck` (Terbereh TT-1), dan `tug-asd-28` (Damsun ASD 2810). Field `model` berisi nama model asli yang tampil di game (contoh "LHM 420"), bukan file. Version 6 menambah untuk HMC `cycle` (bagian waktu satu setengah siklus: `slew`, `lower`, `latch`, `hoist`) dan `modelSpec` (ukuran model 3D: `undercarriage`, `outrigger`, `superstructure`, `tower`, `cabin`, `boom`, `spreader`; tipe `HmcModelSpec`), serta `specs.deckHeightM` untuk truk internal (tinggi dek chassis, tempat container berdiri). Version 7 menambah `truckModel` untuk truk internal (ukuran tractor dan chassis, tipe `TruckModelSpec`, lihat Tugas 36). Version 8 menambah `tugModel` untuk tugboat (ukuran lambung, fender, forecastle, deckhouse, wheelhouse, tiang, cerobong, tiang towing, dan winch; tipe `TugModelSpec`, lihat "Model 3D prosedural" butir 10). Version 9 menambah `cycle` untuk RTG dan reach stacker, `rtgModel` (tinggi angkat, jarak kaki ke truk dan row, kaki, sill, roda, girder, trolley, kabin, rumah mesin, spreader; tipe `RtgModelSpec`), dan `reachStackerModel` (jarak depan ke truk, rangka, roda, kabin, counterweight, boom, silinder, head, spreader; tipe `ReachStackerModelSpec`), lihat butir 11 dan 12. Semua alat kini punya model detail; tanpa model di data, render memakai bentuk sederhana. Harga beli dan biaya operasional per jam tidak ada di file ini lagi: sejak Tugas 20 keduanya ada di `prices.json` (`equipment`, dicari dengan `equipmentPrice(prices, id)`), dan test memastikan tiap item punya harga. Semua alat darat memakai `specs.maxSpeedKmh` (bukan `travelSpeedKmh`) untuk kecepatan di jalan, dan panjang badan dari `footprint.lengthM`. Kecepatan tugboat dibaca dari `specs.speedKn`. `leadDays` sengaja pendek agar bisa dimainkan (0,5 sampai 2 hari game), dan boleh pecahan. Angka ini dibalans ulang saat playtest.

`delivery.by`: `"road"` = datang lewat gate dari dealer dalam batch, `"sea"` = datang dengan kapal pengangkut dan butuh dermaga kosong, `"self"` = berlayar sendiri (tugboat).

Unit alat yang dimiliki pemain (state runtime):

```ts
interface Unit {
  id: number;
  equipmentId: string;        // menunjuk ke equipment.json
  state: 'onOrder' | 'delivering' | 'idle' | 'working' | 'traveling' | 'inService' | 'broken';
  pos: Vec2;
  heading: number;
  condition: number;          // 0..1, turun karena pemakaian
  hoursUsed: number;
  boughtAt: number;           // gameTime
  jobId?: number;             // job container crane atau alat yard (bukan truk terminal)
  truckJobs?: number[];       // truk terminal: muatannya, paling banyak 2 job (Tugas 39)
}
```

### 9.3 Container

Container tidak punya file data tetap. Semua dibuat saat game berjalan (dari kontrak), lalu disimpan di save.

```ts
interface Container {
  id: number;                 // ID internal, cepat untuk dicari
  code: string;               // kode tampilan gaya ISO 6346, contoh "LMBU 123456 7"
  size: 20 | 40;
  highCube: boolean;          // tinggi 2,90 m bila true, 2,59 m bila false
  weightT: number;
  flow: 'import' | 'export';
  lineId: string;
  contractId: number;
  loc: ContainerLoc;
  arrivedAt?: number;         // gameTime masuk yard, untuk tarif storage dan dwell time
}

type ContainerLoc =
  | { at: 'ship'; shipId: number; bay: number; row: number; tier: number }
  | { at: 'yard'; blockId: number; bay: number; row: number; tier: number }
  | { at: 'unit'; unitId: number; slot?: 'fore' | 'aft' }  // diangkat crane atau dibawa truk; slot = separuh chassis untuk dua 20 ft (Tugas 39)
  | { at: 'gateTruck'; truckId: number }      // truk eksternal pemilik barang
  | { at: 'outside' }                         // ekspor yang masih di pemilik barang, truknya belum datang
  | { at: 'gone' };                           // sudah keluar terminal (dihapus saat dibersihkan)
```

Aturan tumpukan:

- `bay` dihitung dalam satuan 20 ft. Container 40 ft memakai dua bay berurutan, dan `bay` menunjuk bay pertama.
- `tier` 1 = paling bawah.
- Container hanya boleh berada di atas container lain dengan ukuran yang sama (tidak melayang).
- Blok yard dibagi menjadi grid slot tetap. Satu slot = dua bay berurutan mulai dari bay genap (0–1, 2–3, dan seterusnya). Jumlah slot dan row dihitung otomatis dari luas blok setelah dikurangi jalur alat. Istilah: **row** adalah garis memanjang blok, searah panjang container. **Lajur slot** adalah satu garis melintang blok, yaitu slot di posisi memanjang yang sama di semua row. Setiap lajur slot hanya berisi satu ukuran: lajur 20 ft atau lajur 40 ft. Ukuran tidak boleh dicampur dalam satu lajur, jadi bila satu slot di lajur itu berisi 20 ft, slot lain di lajur yang sama juga 20 ft, di semua row dan semua tier. Lajur yang bersebelahan boleh beda ukuran. Grid slot tetap dan sama untuk semua lajur: panjang slot = 2 x 20 ft + celah 40 cm, jarak antar slot 40 cm (pitch sekitar 12,92 m memanjang), jarak antar row 2,84 m. Slot di lajur 20 ft berisi dua container 20 ft; slot di lajur 40 ft berisi satu container 40 ft yang diletakkan di tengah slot. Posisi tumpukan tidak pernah bergeser karena beda panjang container. Di data, ukuran tiap lajur slot disimpan di `YardBlock.slotSizes` (indeks = nomor slot = `bay / 2` dibulatkan ke bawah). Container 40 ft memakai bay genap, sedangkan container 20 ft memakai bay genap atau ganjil di slotnya (GDD 4.3).

### 9.4 Lainnya (singkat)

- `containers.json` (version 1): ukuran luar ISO (`lengthM` per ukuran, `widthM`, `heightM`, `highCubeHeightM`, harus sama dengan konstanta di `shared/geometry.ts`) dan ukuran detail model container (`detail`: corner casting, rail, corrugation dinding samping dan depan, pintu dan batang kunci; `lod1.bevelM`). Dikirim ke render lewat `FullState.containerSpec`.
- `shipping-lines.json` (version 2): `id`, `name` (fiktif), `color` (untuk warna container, kusam: merah bata, biru tua keabuan, krem, hijau tua, cokelat, abu-abu), `kodePrefix` (3 huruf untuk `code`), `importTeu` dan `exportTeu` (rentang TEU bongkar dan muat per kunjungan di tawarannya, Tugas 21).
- `prices.json` (version 6; version 5, Tugas 20 sampai 25): semua harga dan tarif dalam Rupiah: `startingMoney`, `buildCost` (per m²; `truckPoolPerM2` sejak version 6), `equipment` (per id alat: `price`, `opCostPerHour`, `servicePrice`, `repairPrice`), `tariffs` (`stevedoringPerBox` per ukuran, `storagePerTeuDay`, `storageFreeDays`, `berthPerMeterHour`), `contracts` (`rateFactor`: rentang pengali tarif bongkar muat per tawaran, `latePenaltyPerHour`: denda per jam lewat SLA, `missPenaltyPerTeu`: denda per TEU bila kapal pergi), `maintenance` (`costAgeFactor`: servis dan perbaikan makin mahal seiring umur, `accidentFine`: denda pemerintah per kecelakaan kerja), `upgrades` (version 4, Tugas 25: `unitSpeedPriceShare`: harga tiap tingkat upgrade alat sebagai bagian dari harga alat, `terminal`: harga per tingkat upgrade terminal). Lihat bagian 8, Ekonomi, Kontrak, Perawatan, dan Upgrade.
- `structure-models.json` (version 3 sejak 23 Des 2026: `yard` berisi ukuran marka CY baru: `plus`, `wheelTrack`, `arrow`, `letter`; `useBandM` dihapus; version 2 sejak 22 Des 2026: gate minimalis dengan `canopy`, `pillar`, `curb`, dan `road.middle` untuk garis ganda jalan 4 lajur; version 1, Tugas 38, tipe `StructureModelsData`): ukuran detail struktur di tampilan 3D: `quay` (coping, garis tepi, pita basah, `fender` dan `bollard` dengan jarak antar), `trestle` (jarak baris tiang, diameter dan jarak tiang, balok kepala, kerb, garis tepi), `yard` (lebar garis grid dan garis jalur, pita peruntukan, tiang `lamp`), `road` (lebar marka, putus-putus, garis tepi, panah), `gate` (lebar lajur, kanopi, dinding, pulau, pos jaga, palang, garis henti). Ukuran struktur sendiri tetap yang digambar pemain. Dikirim ke render lewat `FullState.structureModels`.
- `upgrades.json` (version 2, Tugas 25): `unit` (upgrade alat: `kinds`, `levels` dengan `speedFactor`) dan `terminal` (upgrade terminal: `levels` dengan `extraYardTiers`). Tanpa harga. Lihat bagian 8, Upgrade.
- `rules.json`: angka aturan seperti jarak aman dermaga, batas angin crane, batas tunggu kapal (`maxAnchorWaitH: 24`), batas reputasi kalah, tanggal awal game, dan campuran ukuran container (`containerMix.teuShare40ft`: bagian TEU dari container 40 ft, sekitar 2/3, GDD 3.3). Untuk mode desain: `build.trestleMaxLengthM`, `berth` (aturan sandar: `safetyLengthM`, `waterSampleOffsetM`: jarak titik cek air di depan dermaga), `sea` (grid laut: `marginM`: jarak aman lambung ke darat, `linkMaxM`: paling jauh keluar dari grid di ujung jalur, `anchorageRadiusM`, `tugBaseOffsetM`), `yard` (`endBufferM`: panjang zona buffer kosong di kedua ujung CY, 12,192 m = satu container 40 ft, version 35; `equipmentLaneM`: lebar jalur alat CY lama, `capacityTiers`: tinggi tumpukan untuk kapasitas yang ditampilkan, `truckLineM` dan `truckSideM`: tengah dan sisi luar truk yang dilayani dari tepi row pertama, version 26, Tugas 37; version 33: `minRows` dan `maxRows` (6 dan 10), `truckLaneM` (4,0), `wheelTrackM` (1,6), `nearEdgeM` (6,0) dan `farEdgeM` (2,4): penampang CY baru, `reachStackerApronM` (10): strip kosong untuk reach stacker), `road` (`minWidthM`, `maxWidthM`, `joinToleranceM`, `minCurveRadiusM`: jari-jari terkecil jalan lengkung, `minLengthM`: jalan baru paling pendek, version 27; `fourLaneMinWidthM`: jalan 4 lajur paling sempit, version 31), `gate` (`lengthM`, `widthM`: ukuran tetap gate), `truckPool` (`laneM`: lebar lajur parkir, `gapM`: jarak antar truk dalam satu lajur, `edgeM`: jarak bebas di tepi pool, version 31), `traffic` (`safeGapM`: jarak aman antar kendaraan, `minJunctionM` dan `junctionClearM`: ukuran kotak persimpangan, `congestionPenaltyS`: penalti A\* per kendaraan di edge, `rerouteAfterS`, `routeCacheS`, `stuckAfterS`: alat dalam perjalanan yang diam selama ini menyebut sebabnya di panelnya), `ships` (`maxAnchorWaitH`: batas tunggu di anchorage, `waitWarnH`: peringatan sebelum batas tunggu SLA dan batas pergi, version 31, `anchorSpacingM`: jarak antar titik labuh, `berthGapM`: celah air antara kapal sandar dan dermaga, `approachOffsetM`: jarak titik belok di depan dermaga), `quay` (Tugas 35: lajur dermaga dari sisi air, `frontGapM`, `laneGapM`, `coverRowM`: lebar baris tutup palka, `coverGapM`: jarak antar tumpukan tutup, `coverStackMax`: tinggi tumpukan tutup, `returnLaneM`: jalan balik truk, `minWidthM`: lebar dermaga paling sempit, `turnRadiusM`: jari-jari putar balik truk, `turnMarginM`: jarak tikungan dari ujung dermaga; `parkGapM`: jarak bebas di sekitar alat yang parkir di dermaga, version 29), `tugs` (`baseSpacingM`: jarak antar tugboat di pangkalan, `towGapM`: celah air antara tugboat dan kapal), dan `deliveries` (`maxPerOrder`: unit paling banyak per pesanan, `batchGapH`: jeda antar batch satu pesanan, `unloadPerUnitH`: lama bongkar satu unit dari kapal angkut, 1 jam sejak version 29, `roadApproachM`: panjang jalan kota yang disusuri alat dari dealer, version 31), `imports` (`highCubeShare`, `weight20T` dan `weight40T`: rentang berat, `dwellH`: rentang lama container impor di yard sebelum diambil), `cargoOwners` (`ownShareMin` dan `ownShareMax`: rentang porsi container milik maskapai kapal, 0,75 dan 0,9, `otherLinesMax`: maskapai lain paling banyak di satu muatan, 3, version 34, GDD 3.3.7), `contracts` (Tugas 21: `shipClassId`, `firstOfferH`, `offerGapH`, `offerGapJitter`, `maxOpenOffers`, `offerValidH`, `arriveAfterH`, `devArriveAfterH`, `exportsBeforeH`, `slaWaitH`, `slaBerthBaseH`, `slaBerthPerTeuH`, lihat bagian 8, Kontrak), `jobs` (`unitGapM`: jarak antar crane atau alat yard di satu tempat, `retryS`: jeda mencari rute lagi, `loadsPerCrane`: truk muat paling banyak per crane sekaligus (dua 20 ft di satu truk dihitung satu), `hookClearanceM`: jarak bebas di bawah muatan HMC, RTG, dan reach stacker saat berpindah, `pairAlongM`: jarak memanjang terjauh antara dua 20 ft yang digabung di satu truk, version 25, Tugas 39; `stalledAfterS`: kapal sandar yang masih punya pekerjaan tetapi tidak ada container naik atau turun selama ini tampil di kartu alur, version 28; `handlingSpeedFactor`: pengali kecepatan bongkar muat semua alat angkat, 1,2, dipakai hanya di `rail.ts liftS`, version 32), `gateTrucks` (`lengthM`, `maxSpeedKmh`: truk pemilik barang; `deckHeightM` dan `truckModel`: tinggi dek dan ukuran model 3D-nya, version 24, Tugas 36), `maintenance` (Tugas 22: `wearPerHour`, `agingPerDay`, `ageWearFactor`, `serviceAgeLoss`, `serviceH`, `repairH`, `accidentRepairH`, `breakdownPerHour` dan `accidentPerHour` (`new`, `worn`), `ageRiskFactor`, lihat bagian 8, Perawatan), `reputation` (Tugas 23: `start`, `contractMet`, `contractLate`, `contractMissed`, `breakdown`, `accident`, `warnBelow`, `loseAfterMonths`, lihat bagian 8, Reputasi dan mode), dan `weather` (Tugas 24: `wetMonths`, `calmStartH`, `windMs` per keadaan, `wet` dan `dry` masing-masing berisi `durationH` per keadaan dan bobot `next`, `warnAheadH`, `craneMaxWindMs`, `tugSlowWindMs`, `tugSlowFactor`, `tugMaxWindMs`, lihat bagian 8, Cuaca). Detail diisi saat sistemnya dibuat.

---

## 10. Format save

MVP: save ke file lokal dan load dari file lokal.

### Cara kerja

1. Pemain klik **Save** di bar atas. `ui/saveLoad.ts saveToFile` memanggil `saveGame()` (`sim.save()` lewat `bridge/simClient.ts`).
2. Worker mengubah `World` menjadi JSON (string) dan mengembalikannya (`sim/save/serialize.ts saveWorld`).
3. `platform/files.ts downloadTextFile` memberi file itu ke pemain sebagai unduhan. Namanya lokasi dan tanggal game (`ui/saveName.ts saveFileName`), contoh `surabaya-2027-03-14.portsave`. Hasilnya tampil sebagai notifikasi pojok. (Di Tauri nanti, hanya `platform/files.ts` yang diganti dengan dialog simpan desktop.)
4. Untuk **Load** (bar atas, atau "Lanjutkan dari file save" di layar Game baru), `platform/files.ts openTextFile` membuka pemilih file (`.portsave` atau `.json`, paling besar `MAX_SAVE_BYTES` = 100 MB) dan membaca isinya sebagai teks. Teks dikirim ke `sim.load(json)`. Worker memakai `loadPlayableWorld`: memeriksa versi, menjalankan migrasi bila perlu, memeriksa setiap field, menolak peta yang tidak ada di versi game ini, lalu membangun `World` baru. Thread utama memanggil `getFullState()` dan menggambar ulang semuanya. Mode desain ditutup, pilihan objek dan layar penuh dibersihkan.
5. File yang salah tidak mengubah apa pun: game yang berjalan tetap jalan. Alasannya ditampilkan dengan kata yang jelas (notifikasi merah di bar atas, atau teks di layar Game baru), contoh: bukan JSON, bukan file save port-sim, dari versi game yang lebih baru, field tertentu rusak (namanya disebut), peta tidak dikenal, file kosong, atau terlalu besar.
6. `bridge/simClient.ts` berlangganan snapshot sekali, sebelum game baru pertama atau load pertama, jadi load langsung dari layar Game baru juga berjalan.
7. Truk di jalan (`vehicles`) tidak disimpan. Unit darat yang sedang di jalan dan truk pemilik barang muncul lagi di jalan saat load (`systems/units.ts`, `systems/jobs.ts`), jadi waktu kerja setelah load bisa sedikit berbeda, tetapi pekerjaan dan uangnya sama. `tests/saveLoad.test.ts` memeriksanya di tengah permainan penuh (kapal kontrak sedang dikerjakan, truk di jalan, tawaran, cuaca).

### Isi file

```jsonc
{
  "format": "port-sim-save",
  "version": 1,                       // naik setiap bentuk save berubah
  "gameVersion": "0.1.0",             // dari package.json, untuk info saja
  "savedAtReal": "2026-12-20T10:00:00Z",
  "mapId": "surabaya",
  "terrain": { "size": 256, "heightsDm": "..." },  // heightmap aktif (versi 18)
  "mode": "career",
  "seed": 12345,
  "rngState": 987654321,
  "gameTime": 1234567,
  "step": 1234567,
  "speed": 1,
  "nextId": 50213,                    // penghitung ID berikutnya
  "nameCounters": { "hmc": 2, "quay": 1, "ship:feeder-1000": 4 },  // nomor nama default terakhir per jenis (versi 19)
  "economy": {                        // uang dalam Rupiah (bilangan bulat)
    "money": 1000000000000,
    "ledger": [ { "day": 0, "kind": "build", "amount": -90000000000 } ],
    "opCostDue": 0                    // biaya operasional yang belum ditagih, dalam 1/3600 Rupiah
  },
  "reputation": { "value": 63, "lowSince": null, "warnedMonths": 0 },
  "gameOver": null,                   // Career: "bankrupt" atau "reputation" bila sudah kalah
  "structures": [ /* dermaga, trestle, blok yard, jalan, gate, gedung */ ],
  "units": [ /* Unit[] */ ],
  "orders": [ /* alat yang sedang dikirim */ ],
  "ships": [ /* Ship[] */ ],
  "containers": [ /* Container[] */ ],
  "contracts": { "offers": [], "active": [], "history": [], "nextOfferAt": 3600 },
  "jobs": [ /* antrean tugas pindah container */ ],
  "visits": [ /* KPI kunjungan kapal yang sudah selesai */ ],
  "incidents": [ /* kerusakan dan kecelakaan kerja alat (Tugas 22) */ ],
  "weather": {                        // cuaca sekarang, periode berikutnya, state RNG cuaca (Tugas 24)
    "state": "rain", "windMs": 9, "since": 1200000, "until": 1240000,
    "next": { "state": "storm", "windMs": 27, "durationS": 14400 },
    "warned": false, "rngState": 123456789
  }
}
```

Aturan:

- Save menyimpan **data**, bukan hal yang bisa dihitung ulang. Graph jalan, cache rute, dan isi `InstancedMesh` dibangun ulang saat load.
- Setiap perubahan bentuk save menaikkan `version` dan menambah satu fungsi di `sim/save/migrations.ts`:

```ts
// migrations[n] mengubah save versi n menjadi versi n+1
export const migrations: Record<number, (s: any) => any> = {
  // 1: (s) => ({ ...s, version: 2, weather: s.weather ?? { state: 'calm', until: 0 } }),
};
```

- Test wajib: `save → load → save` harus menghasilkan JSON yang sama.
- Riwayat versi: 1 = jam, seed, uang (Tugas 8); 2 = `structures` (Tugas 10); 3 = struktur boleh berupa `yardBlock` dengan `use` (Tugas 12); 4 = struktur boleh berupa `road` (dengan `oneWay`) dan `gate` (Tugas 13); 5 = `ships` (Tugas 15); 6 = `units` (tugboat, dengan `route` dan `tugTask`) dan kapal boleh punya `waitedS`, `berthAtM`, `berthedSince` (Tugas 16); 7 = `orders` (pesanan alat), unit boleh punya `post`, dan kapal boleh punya `cargo` (kapal angkut alat, Tugas 17); 8 = `containers` dan `jobs` (Tugas 18); 9 = container boleh di `outside`, job `receive` dan `load` (dengan `toShip`), kapal boleh punya `tally`, dan `visits` (Tugas 19); 10 = `economy.ledger` (buku besar harian per jenis) dan `economy.opCostDue` (Tugas 20); 11 = `contracts` (`offers`, `active`, `history`, `nextOfferAt`; save lama mendapat tawaran pertama satu jam game setelah load) dan jenis buku besar `penalty` (Tugas 21); 12 = `incidents` (kerusakan dan kecelakaan), unit boleh punya `serviceAsked`, `serviceUntil`, `fault`, `riskS`, dan jenis buku besar `maintenance` dan `repair` (Tugas 22); 13 = `reputation.lowSince` dan `reputation.warnedMonths` (rentetan reputasi rendah di Career) dan `gameOver` (Tugas 23; save lama mendapat reputasi 50, karena sebelumnya nilainya hanya placeholder 0); 14 = `weather` (dengan `next`, `warned`, dan `rngState` cuaca), kapal boleh punya `weatherS`, dan catatan kontrak punya `weatherS` (Tugas 24; save lama mendapat cuaca cerah 6 jam game lalu hujan, RNG cuaca dari seed, dan `weatherS` 0 di riwayat); 15 = `upgrades` (id upgrade yang sudah dibeli, Tugas 25 versi minimal; save lama tanpa upgrade); 16 = `upgrades` menjadi id → tingkat dan unit boleh punya `speedLevel` (Tugas 25; upgrade HMC lama menjadi tingkat 2 di tiap HMC, upgrade yard lama menjadi `yardTier` tingkat 1); 17 = struktur `road` boleh punya `bend` (jalan lengkung; save lama hanya berisi jalan lurus, jadi datanya tetap). Tugas 27 (tombol Save dan Load) tidak mengubah bentuk save, jadi versi tetap 17. 18 = `terrain` (`{ size, heightsDm }`: heightmap aktif, Int16 desimeter base64, `null` untuk game tanpa peta) dan `tugTask.pulledOff` (Tugas 30 dan 31; save lama mendapat heightmap dari preset site-nya dengan tanah di bawah strukturnya diratakan, dan tugas antar keluar yang kapalnya sudah lepas dari dermaga ditandai `pulledOff`). 19 = `nameCounters`, unit dan struktur punya `kind` dan `name`, kapal punya `kind`, dan `shipName` hanya ada di kontrak yang sudah diterima (penamaan objek; save lama mendapat nama default menurut urutan id per jenis, kapal dihitung per kelas bersama kapal kontrak yang belum datang, kontrak aktif memakai nama kapalnya, dan nama di riwayat kontrak serta `visits` tetap). 20 = kapal punya `hatches` (status tutup palka per bay 40 ft: `state`, `craneId` saat dipegang HMC, `pos` dan `heading` saat di dermaga), container di kapal memakai slot baru (tier 1 sampai tier palka di palka, di atasnya geladak), dan `job.toShip` punya `deck` (Tugas 34; save lama: kelas `feeder-1700` menjadi `feeder-1000` di kapal, kontrak, dan `nameCounters`, semua tutup tertutup, container di kapal disusun ulang dengan `StowGrid`, ekspor dan tier lama di atas 4 ke geladak). Load menolak container di kapal yang slotnya tidak ada di kelasnya atau bertumpuk. 21 = HMC punya `motion` (gerak kait yang sedang berjalan: `CraneMotion`), tutup palka punya `move` dan `level`, dan `liftUntil` dihapus dari job dan tutup (Tugas 35; save lama: angkatan yang sedang berjalan dimulai lagi dari tempat muatannya, tutup di spreader kembali ke dermaga bila punya posisi, selain itu ke palkanya, dan HMC yang `working` tanpa job container menjadi `idle`). 22 = truk terminal punya `truckJobs` (muatan, paling banyak 2 job) dan tidak lagi memakai `jobId`, job boleh punya `truckSlot`, dan container di unit boleh punya `slot` (`fore` atau `aft`) (Tugas 39; save lama: `jobId` truk terminal menjadi `truckJobs: [jobId]`, tanpa slot, jadi container tetap di tengah chassis). 23 = RTG dan reach stacker punya `yardMotion` (gerak spreader yang sedang berjalan: `YardMotion`), dan `liftUntil` dihapus dari job (Tugas 37; save lama: angkatan yard yang sedang berjalan dimulai lagi dari tempat containernya, di truk, di tumpukan, atau di alat). 24 = unit boleh punya `parkAt` (tempat yang dituju saat berjalan keluar dari jalan) dan `movedAt` (kapan terakhir bergerak dalam perjalanan), dan job boleh punya `truckTo` (tempat truk pemilik barang di jalur alat blok) (jalan pendek; save lama tidak punya field ini, jadi datanya tetap). 25 = `tally.movedAt` opsional dan 20 ft high cube menjadi standar (hambatan dan tinggi container). 26 = `Ship.cargo.nextAt` (kapan unit berikutnya turun dari kapal angkut; save lama: kapal angkut yang sandar mendapat `berthedSince + (unloaded + 1) × 2 jam`, jadwal lama). 27 = struktur boleh berupa `truckPool`, dan struktur `road` boleh punya `lanes: 2` (jalan 4 lajur, hanya dua arah) (save lama tidak punya keduanya, jadi datanya tetap). Truk yang sedang menuju slot pool menyimpan slotnya di `Unit.parkAt` yang sudah ada. Field kapal dan unit ditulis lewat pemeriksa load yang sama, jadi urutan key selalu urutan tipe. 31 = struktur `yardBlock` boleh punya `legacyLane: true` (CY lama dengan jalur alat 15 m; migrasi 30 ke 31 menandai semua CY yang sudah ada, jadi tata letak dan posisi container-nya tidak berubah); 32 = struktur `yardBlock` boleh punya `noEndBuffer: true` (CY per kotak tanpa zona buffer di ujungnya; migrasi 31 ke 32 menandai semua CY yang bukan `legacyLane`, jadi ukuran, tata letak, dan posisi container-nya tidak berubah).
- Kompresi (gzip) dan autosave ke IndexedDB menyusul setelah MVP.

---

## 11. Audio bus (stub)

MVP belum punya file suara, tetapi kodenya sudah siap. Saat file ditambahkan nanti, cukup isi path di daftar slot tanpa mengubah kode game.

Prinsip: **sim tidak pernah membunyikan suara.** Sim hanya mengirim `SimEvent`. Thread utama mencocokkan event dengan slot suara.

```ts
// src/audio/slots.ts
export type Channel = 'music' | 'ambient' | 'sfx' | 'ui';

export const SLOTS = {
  music_main:     { channel: 'music',   file: null, loop: true },
  ambient_port:   { channel: 'ambient', file: null, loop: true },
  ship_horn:      { channel: 'sfx',     file: null },
  crane_motor:    { channel: 'sfx',     file: null },
  truck_engine:   { channel: 'sfx',     file: null }, // belum dibunyikan: untuk suara di tempat (nanti)
  alarm:          { channel: 'sfx',     file: null },
  weather_change: { channel: 'ambient', file: null },
  ui_click:       { channel: 'ui',      file: null },
  ui_notify:      { channel: 'ui',      file: null },
  ui_warning:     { channel: 'ui',      file: null },
  game_over:      { channel: 'ui',      file: null },
} as const satisfies Record<string, { channel: Channel; file: string | null; loop?: boolean }>;
// Nanti: file: 'audio/ship-horn.ogg'  (path di dalam assets/)

export type SlotId = keyof typeof SLOTS;
```

```ts
// src/audio/routes.ts : kejadian game → slot suara
// Record penuh (bukan Partial): setiap SimEvent wajib punya slot, TypeScript menolak bila ada yang lupa.
export const ROUTES: Record<SimEvent['type'], SlotId> = {
  shipArrivedAnchorage: 'ship_horn',
  shipLeftAngry: 'ship_horn',
  shipBerthed: 'ship_horn',
  equipmentDelivered: 'ui_notify',
  breakdown: 'alarm',
  accident: 'alarm',
  contractOffer: 'ui_notify',
  reputationWarning: 'ui_warning',
  weatherChanged: 'weather_change',
  weatherWarning: 'ui_warning',
  pathInvalid: 'ui_warning',
  craneMove: 'crane_motor',
  gameOver: 'game_over',
};
export const LOOP_SLOTS: readonly SlotId[] = ['music_main', 'ambient_port'];
```

Selain event, `main.tsx` membunyikan `ui_click` untuk setiap klik tombol HUD dan memulai `LOOP_SLOTS` (musik dan suara pelabuhan) setelah klik atau tombol pertama.

```ts
// src/audio/bus.ts (garis besar)
class AudioBus {
  setVolume(channel: Channel, v: number): void;   // 0..1, disimpan di pengaturan
  play(slot: SlotId, opts?: { at?: Vec2 }): void; // slot tanpa file = diam, tidak error
  stop(slot: SlotId): void;
}
```

Implementasi memakai Web Audio API (`AudioContext`, satu `GainNode` per channel). Browser baru mengizinkan suara setelah pemain klik sekali, jadi `AudioContext` dibuat saat klik pertama. Parameter `at` disiapkan untuk suara yang makin pelan bila jauh dari kamera, tetapi di MVP boleh diabaikan.

Sumber setiap file audio (nanti) dicatat di `CREDITS.md`.

---

## 12. Aset, lisensi, dan atribusi

| Jenis | Lisensi | Lokasi |
|---|---|---|
| Kode | GPL-3.0 | seluruh repo kecuali `assets/` (`LICENSE` di root) |
| Model 3D dan audio buatan proyek | CC BY-NC 4.0 | `assets/` (`assets/LICENSE`) |
| Data peta | ODbL (garis pantai OSM di `src/data/maps/`), domain publik (Natural Earth, NOAA ETOPO 2022) | atribusi di `CREDITS.md` dan di layar game |
| Audio pihak ketiga | CC0 | atribusi tetap dicatat di `CREDITS.md` |

Aturan model 3D:

- Model dibuat prosedural di kode, di `src/render/models/` (lihat "Model 3D prosedural" di bagian 4), bukan file model. 1 unit = 1 meter, sumbu Y ke atas, titik pivot di tengah bawah (menyentuh tanah). Dua LOD per model.
- Low-poly, tanpa tekstur. Warna dari `render/palette.ts` (vertex color, material polos).
- Bagian yang bisa bergerak diberi nama di `parts` (contoh `boom`, `spreader`, `body`), agar render bisa menggerakkannya.
- Container juga model prosedural (`models/container.ts`: corrugation, pintu, corner casting; dua LOD), digambar dengan `InstancedMesh` per ukuran dan LOD. Warnanya dari shipping line.
- Ukuran dari `src/data/` (GDD 3.1), tidak ditulis langsung di file model.

---

## 13. Aturan kode dan alur git

### Aturan kode

1. `sim/` tidak boleh menyentuh DOM, Three.js, React, atau `Math.random()`.
2. Semua satuan di kode SI (meter, detik, m/s). Konversi hanya di `shared/units.ts`.
3. ID objek di sim berupa angka dari satu penghitung `world.nextId`.
4. Setiap sistem baru di `sim/systems/` punya minimal satu test Vitest.
5. Data game (angka spesifikasi, tarif) ditaruh di `src/data/*.json`, bukan ditulis langsung di kode.

### Alur git (sesuai kebiasaan proyek)

1. Claude Code tidak pernah commit, push, atau membuat branch.
2. Gredy commit sendiri lewat GitHub Desktop. Kerja harian di branch `dev`; `main` hanya untuk versi stabil yang di-deploy ke GitHub Pages.
3. Setelah tiap tugas, jalankan `npm run lint`, `npm test`, dan `npm run build`, lalu sarankan pesan commit (Conventional Commits, contoh `feat(sim): add game clock with speeds`).
4. Issue, label, nama branch issue (`fix/`, `feat/`, `perf/`, `docs/`, `hotfix/`), dan pull request mengikuti `CONTRIBUTING.md`. Template issue (`.github/ISSUE_TEMPLATE/`, issue kosong dimatikan) dan template PR (`.github/pull_request_template.md`) memakai format yang sama.

---

## 14. Daftar tugas (siap dipakai sebagai prompt)

Target minggu 1 menurut GDD (15 sampai 21 Desember): setup repo, Web Worker dan Comlink, peta Surabaya, kamera, uji performa 20.000 container.

Kerjakan **berurutan**. Kerja harian di branch `dev`; `main` hanya untuk versi stabil yang di-deploy. Teks di blok kutipan bisa langsung disalin sebagai prompt ke Claude Code di VS Code. Bagian "Selesai bila" dipakai untuk mengecek hasilnya.

### Tugas 1: Scaffold proyek

Branch: `chore/scaffold`

> Baca `docs/architecture.md` bagian 2, 3, dan 4. Buat proyek Vite + React + TypeScript (strict) di root repo ini tanpa menghapus `LICENSE`, `README.md`, dan `docs/`. Pasang `three`, `@types/three`, `comlink`, `zustand`, `vitest`, ESLint, dan Prettier. Buat struktur folder `src/` sesuai bagian 3 dengan file kosong atau placeholder seperlunya. Atur `vite.config.ts` dengan `publicDir: 'assets'`, dan buat folder `assets/models`, `assets/audio`, serta `assets/LICENSE` berisi CC BY-NC 4.0. Tambahkan aturan ESLint `no-restricted-imports` sesuai tabel batas import di bagian 4. Tambahkan script npm: `dev`, `build`, `preview`, `test`, `lint`. Buat `CREDITS.md` kosong dengan judul saja. Jelaskan tiap langkah karena saya masih belajar.

Selesai bila: `npm run dev` membuka halaman kosong tanpa error, `npm test` dan `npm run lint` lolos.

### Tugas 2: Deploy otomatis ke GitHub Pages

Branch: `chore/pages-deploy`

> Buat workflow GitHub Actions yang menjalankan `npm ci`, `npm run lint`, `npm test`, dan `npm run build` di setiap Pull Request, lalu men-deploy hasil build ke GitHub Pages saat ada push ke `main`. Atur `base` di `vite.config.ts` agar cocok dengan alamat `https://gredychristian.github.io/port-sim/`. Tuliskan langkah yang harus saya lakukan sendiri di pengaturan repo GitHub.

Selesai bila: setelah merge, halaman bisa dibuka di alamat GitHub Pages.

### Tugas 3: Tipe bersama dan protokol

Branch: `feat/shared-protocol`

> Isi `src/shared/` sesuai `docs/architecture.md` bagian 5, 6, dan 7: `protocol.ts` (Speed, Command, CommandResult, SimApi, Snapshot, SimEvent), `types.ts` (Vec2, Container, ContainerLoc, Ship, Unit sesuai bagian 9), `units.ts` (konversi knot, km/jam, m/s), dan `time.ts` (konstanta SIM_DT, skala 60x, fungsi ubah gameTime ke tanggal dan jam). Untuk tipe yang belum dipakai cukup buat bentuk dasarnya. Tulis test Vitest untuk `units.ts` dan `time.ts`.

Selesai bila: `npm test` lolos, dan tidak ada file di `shared/` yang meng-import Three.js atau React.

### Tugas 4: Worker, Comlink, dan jam game

Branch: `feat/sim-clock`

> Buat worker simulasi sesuai `docs/architecture.md` bagian 5 dan 6. `src/sim/worker.ts` memakai `Comlink.expose`. `src/sim/clock.ts` menjalankan loop dengan langkah tetap 1 detik game, skala 60x, kecepatan 0/1/5/10, batas `MAX_STEPS_PER_TICK`, dan mengirim snapshot tiap 50 ms. `src/sim/rng.ts` berisi random dengan seed (mulberry32). `src/bridge/simClient.ts` membuat worker dengan `new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' })`, membungkusnya dengan Comlink, dan menyediakan fungsi `onSnapshot(callback)` untuk pihak lain. Store Zustand di `src/ui/store.ts` berlangganan ke `onSnapshot` itu. Buat HUD sederhana di React: tanggal dan jam game, serta tombol pause, 1x, 5x, 10x. Keyboard: Spasi untuk pause, angka 1, 2, 3 untuk kecepatan. Tulis test Vitest untuk clock (contoh: di 5x, 1 detik nyata menghasilkan 300 langkah) tanpa menjalankan worker sungguhan. Jelaskan cara kerja Web Worker dan Comlink di kode ini dengan komentar singkat.

Selesai bila: jam game di HUD berjalan 1 menit game per detik nyata di 1x, lebih cepat di 5x dan 10x, berhenti saat pause, dan test lolos.

### Tugas 5: Scene 3D dan kamera

Branch: `feat/render-camera`

> Buat renderer Three.js sesuai `docs/architecture.md` bagian 3, 4, dan 7. Canvas penuh layar di bawah HUD React. Lampu matahari dan ambient, langit polos terang, bidang laut biru tua seluas 10 x 10 km, dan satu bidang daratan abu-abu sementara. 1 unit = 1 meter. Kamera gaya Google Earth memakai `MapControls`: scroll untuk zoom dari ketinggian sekitar 8 km sampai sekitar 20 m, klik kanan atau tengah untuk geser dan putar, WASD untuk geser, Q dan E untuk putar. Batasi kamera agar tidak keluar area peta dan tidak masuk ke bawah tanah. Tambahkan penghitung FPS kecil di pojok yang hanya tampil di mode dev.

Selesai bila: kamera bisa zoom dari skala kota ke skala satu container dengan halus, dan FPS terlihat.

### Tugas 6: Uji performa 20.000 container

Branch: `perf/container-instancing`

> Sesuai GDD 8.2 dan `docs/architecture.md` bagian 5, buat uji performa. (1) Worker membuat 20.000 container 20 ft dan 40 ft di beberapa blok yard dengan tumpukan sampai tier 5, dan mengirimnya sekali lewat `getFullState()`. Render menggambarnya dengan satu `InstancedMesh` per ukuran, warna dari 6 shipping line fiktif. (2) Worker menggerakkan 200 kotak (pengganti truk) di jalur melingkar dan mengirim posisinya tiap snapshot dalam `Float32Array` dengan `Comlink.transfer`. Render melakukan interpolasi antar dua snapshot terakhir. (3) Tambahkan tombol dev untuk memindahkan 50 container acak per detik lewat `containerChanges`. Buat mode ini bisa dibuka lewat `?perf=1` di URL. Catat hasil FPS di `docs/perf-notes.md`.

Selesai bila: diuji di laptop dengan grafis terintegrasi (target minimal 30 FPS). Bila di bawah 30 FPS, catat angkanya agar batas jumlah objek di GDD diturunkan.

### Tugas 7: Preset peta Surabaya

Branch: `feat/map-surabaya`

> Buat skrip Node di `tools/build-map/` sesuai `docs/architecture.md` bagian 7. Input: file GeoJSON garis pantai dan jalan dari OpenStreetMap (diunduh manual atau lewat Overpass API) dan file GeoTIFF/NetCDF kedalaman laut dari GEBCO (diunduh manual), plus titik pojok barat daya dan ukuran 10 km. Output: `src/data/maps/surabaya.json` sesuai skema di bagian 7, dengan koordinat dalam meter lokal. Tuliskan langkah saya mengunduh data OSM dan GEBCO untuk area pelabuhan Surabaya. Lalu di render, gambar poligon daratan, jalan yang sudah ada, dan warna laut sesuai kedalaman (makin dalam makin gelap). Tambahkan atribusi OSM dan GEBCO di pojok layar dan di `CREDITS.md`.

Selesai bila: peta Surabaya tampil di game dengan garis pantai yang dikenali, laut berwarna sesuai kedalaman, dan atribusi terlihat.

### Bila masih ada waktu di minggu 1

- **Tugas 8** (`feat/save-skeleton`): `sim.save()` dan `sim.load()` untuk state yang sudah ada (jam, seed, speed), lengkap dengan `version`, `migrations.ts` kosong, dan test `save → load → save`.
- **Tugas 9** (`feat/audio-bus`): (1) Perbaiki tata letak container di mode uji performa (?perf=1) agar sesuai docs/gdd.md bagian 4.3: blok dibagi slot tetap 40 ft (2 TEU). Satu slot berisi satu container 40 ft atau dua container 20 ft berdampingan, tidak boleh dicampur, semua tier di slot itu ukurannya sama, dan tidak ada container yang melewati batas slot. Celah antar container 40 cm ke samping dan ke depan-belakang, termasuk antara dua 20 ft dalam satu slot. Ukuran dan celah disimpan sebagai konstanta di src/shared, dengan test Vitest yang memastikan aturan ini dipatuhi. FPS di ?perf=1 tetap minimal 30. (2) `src/audio/` sesuai bagian 11, semua slot `file: null`, panggil `play()` dari `routes.ts` saat ada event.

Keduanya kecil dan membuat fondasi lengkap sebelum minggu 2 (membangun dermaga, yard, jalan, dan gate).

Kerjakan berurutan. Satu tugas = satu commit (atau beberapa commit kecil) ke `dev` lewat GitHub Desktop; `main` hanya untuk versi stabil yang di-deploy. Blok kutipan bisa disalin sebagai prompt ke Claude Code. "Selesai bila" dipakai untuk mengecek hasil.

### Minggu 2 (22 sampai 28 Des): mode desain dan membangun

#### Tugas 10: Kerangka mode desain

> Baca docs/gdd.md bagian 4.3 dan 4.5, serta docs/architecture.md bagian 4 dan 5. Buat mode desain: tombol di HUD (dan tombol B) untuk pindah antara tampilan 3D dan mode desain 2D. Mode desain memakai kamera ortografis dari atas, gaya masterplan: warna datar, garis tepi, grid meter, dan skala. Simulasi tetap berjalan. Buat tipe `Plan` di `src/shared/` (daftar objek rencana: tambah dan bongkar) yang disimpan di store UI, bukan di sim. Fungsi hitung biaya dan validasi rencana ada di `src/shared/` agar preview instan. Tambah Command `applyPlan` yang di sim divalidasi ulang dan diterapkan sekaligus (semua atau tidak sama sekali): uang dipotong, struktur dibuat, hasilnya `ok` atau daftar kesalahan per objek. Biaya bangun per m² atau per m dan modal awal disimpan di `src/data/rules.json`. Panel rencana menampilkan total biaya, uang tersisa, tombol Setujui, Batal, dan Hapus objek. Belum ada alat gambar spesifik di tugas ini, cukup satu objek uji (kotak) untuk membuktikan alurnya. Tulis test Vitest untuk `applyPlan` (uang cukup, uang kurang, objek tidak valid).

Selesai bila: bisa pindah 3D ke 2D dan kembali, rencana uji menampilkan biaya, Setujui memotong uang dan objek muncul di 3D, test lolos.

#### Tugas 11: Dermaga dan trestle

> Di mode desain, buat alat gambar dermaga: pemain menggambar persegi panjang (panjang dan lebar dalam meter) yang menempel garis pantai, atau di ujung trestle yang tersambung ke darat. Snapping opsional 1 m dan 15 derajat. Validasi di `src/shared/geometry.ts`: harus menempel daratan atau trestle, tidak tumpang tindih, dalam area peta. Tampilkan panjang, lebar, kedalaman air di depan dermaga (dari grid depth peta), dan kapal terbesar yang bisa sandar menurut aturan GDD 3.4. Render 3D: dermaga dan trestle sebagai mesh beton low-poly. Tulis test validasi.

Selesai bila: dermaga dan trestle bisa digambar, ditolak bila melanggar aturan dengan alasan yang jelas, dan muncul di 3D setelah disetujui.

#### Tugas 12: Blok yard dan alokasinya

> Di mode desain, buat alat gambar blok yard (persegi panjang yang bisa diputar). Hitung grid slot sesuai docs/gdd.md bagian 4.3 memakai konstanta yang sudah ada di `src/shared/`, dikurangi jalur alat. Tampilkan jumlah row, lajur slot, dan kapasitas TEU saat menggambar. Pemain memilih peruntukan blok (impor atau ekspor) saat menggambar dan bisa mengubahnya nanti dari mode desain. Render 3D: garis slot di permukaan blok, warna tepi sesuai peruntukan. Tulis test hitung slot.

Selesai bila: blok yard bisa digambar dan diubah peruntukannya, kapasitas sesuai aturan 4.3, dan test lolos.

#### Tugas 13: Jalan lurus, gate, dan peringatan path

> Baca docs/architecture.md bagian 8. Di mode desain, buat alat gambar jalan lurus (lebar dalam meter, satu arah atau dua arah) dengan snapping ke ujung jalan lain dan ke jalan kota dari preset peta, serta alat taruh gate (ukuran tetap, bisa diputar). Isi `src/sim/nav/roadGraph.ts`: jalan menjadi graph, dibangun ulang hanya saat jalan berubah. Titik layanan (dermaga, blok yard, gate) disambungkan ke node terdekat. Cek keterhubungan ke gate dengan BFS. Bila ada tujuan yang tidak tersambung, kirim SimEvent `pathInvalid` dan tandai lokasinya di 2D dan 3D. Tulis test untuk graph dan BFS.

Selesai bila: jalan dan gate bisa dibangun, dermaga atau blok yang tidak tersambung diberi tanda peringatan, dan test lolos.

### Minggu 3 (29 Des sampai 4 Jan): kapal, alat, dan alur container

#### Tugas 14: Pathfinding dan lalu lintas kendaraan

> Baca docs/architecture.md bagian 8. Isi `src/sim/nav/astar.ts`, `src/sim/nav/reservations.ts`, dan `src/sim/systems/vehicles.ts`: A* dengan biaya panjang dibagi kecepatan plus penalti kepadatan, cache rute, kendaraan berhenti bila ada kendaraan di depan dalam jarak aman, dan reservasi persimpangan agar tidak deadlock. Tambahkan alat debug (hanya mode dev) untuk memunculkan truk yang bolak-balik antara gate dan blok yard. Render truk memakai layer `movers`. Tulis test A* dan test dua truk di satu persimpangan.

Selesai bila: puluhan truk debug berjalan, antre secara alami, tidak saling tembus, dan tidak macet total.

#### Tugas 15: Kapal feeder dan anchorage

> Isi `src/sim/systems/ships.ts`: kapal feeder (dari `ships.json`) masuk lewat `shippingLane` peta, berhenti di anchorage, menunggu, lalu pergi bila menunggu lebih dari 24 jam game (SimEvent `shipLeftAngry`). Untuk sementara kapal dimunculkan lewat alat debug, karena kontrak baru dibuat di Tugas 21. Render kapal di layer `ships` (model placeholder sesuai dimensi feeder). Klik kapal menampilkan nama, status, dan lama menunggu. Tulis test batas tunggu 24 jam.

Selesai bila: kapal debug datang ke anchorage, menunggu, dan pergi setelah 24 jam game.

#### Tugas 16: Tugboat dan berth otomatis

> Isi `src/sim/systems/tugs.ts`: Command `dispatchTug` mengirim tugboat yang menganggur ke kapal di anchorage. Dermaga dipilih otomatis (panjang dan kedalaman cukup, paling cepat kosong). Bila tidak ada tugboat menganggur atau dermaga cocok, command ditolak dengan alasan. Satu tugboat satu kapal. Tugboat menarik kapal ke dermaga, kapal sandar, lalu setelah selesai (sementara pakai timer) tugboat mengantar kapal keluar. Untuk sementara tugboat pertama diberikan gratis lewat debug. Tombol "Kirim tugboat" ada di panel kapal. Tulis test pemilihan dermaga dan batas jumlah tugboat.

Selesai bila: kapal bisa dijemput, sandar di dermaga yang cocok, lalu pergi, dan jumlah tugboat membatasi penjemputan bersamaan.

#### Tugas 17: Beli alat dan pengiriman

> Isi `src/data/equipment.json` untuk HMC, RTG atau reach stacker, truk internal, dan tugboat (nama plesetan, `refModel`, spesifikasi nyata). Buat layar beli alat. Isi `src/sim/systems/deliveries.ts` dan `gate.ts`: alat kecil datang dari dealer lewat jalan dan gate dalam batch, alat besar (HMC) datang dengan kapal pengangkut yang butuh dermaga kosong, tugboat berlayar sendiri. Setelah tiba, pemain menugaskan alat lewat panel inspector: HMC ke dermaga, alat yard ke blok, truk ke pool terminal. Harga boleh 0 dulu sampai Tugas 20. Tulis test lead time dan batch.

Selesai bila: alat yang dibeli tiba sesuai jalurnya dan bisa ditugaskan.

#### Tugas 18: Bongkar (impor)

> Isi `src/sim/systems/jobs.ts`, `cranes.ts`, dan `yard.ts`. Saat kapal sandar, container impor di kapal (dibuat otomatis, campuran ukuran sesuai `rules.json`) menjadi tugas di job queue. HMC mengangkat container ke truk internal, truk membawa ke blok impor, alat yard menumpuk sesuai aturan 4.3 sampai tier. Tugas diberikan ke alat kosong terdekat. Lalu truk eksternal datang lewat gate, mengambil container, dan keluar. Kecepatan alat memakai angka nyata dari `equipment.json`. Tulis test aturan tumpukan dan test alur satu container dari kapal sampai keluar gate.

Selesai bila: satu kapal bisa dibongkar habis, container tertumpuk rapi di yard, lalu diambil truk eksternal.

#### Tugas 19: Muat (ekspor) dan kapal berangkat

> Lanjutkan Tugas 18 untuk arah sebaliknya: truk eksternal membawa container ekspor lewat gate ke blok ekspor sebelum kapal datang, lalu saat kapal sandar container dimuat ke kapal (rencana susun di kapal otomatis dan sederhana). Kapal berangkat (dengan tugboat) setelah bongkar dan muat selesai. Catat KPI dasar: moves per hour per crane, berth time, waiting time. Tulis test satu kunjungan kapal lengkap.

Selesai bila: satu kunjungan kapal lengkap (bongkar, muat, berangkat) berjalan otomatis dan KPI tercatat.

### Minggu 4 (5 sampai 11 Jan): ekonomi dan manajemen

#### Tugas 20: Ekonomi

> Isi `src/sim/systems/economy.ts` sesuai GDD 5.1 dan 5.2: pemasukan bongkar muat (beda 20 ft dan 40 ft), penumpukan per hari (beberapa hari pertama gratis), dan jasa dermaga per meter per jam. Biaya: bangun (sudah dari Tugas 10), beli alat, operasional per jam, perawatan, dan biaya tetap bulanan. Semua tarif di `src/data/economy.json`. Simpan buku besar transaksi. Buat layar keuangan sederhana. Tentukan mata uang game dan isi harga alat. Tulis test tiap jenis pemasukan.

Selesai bila: uang bergerak sesuai transaksi dan layar keuangan menunjukkan rinciannya.

#### Tugas 21: Kontrak sekali sandar

> Isi `src/sim/systems/contracts.ts` sesuai GDD 5.3: shipping line fiktif (`shipping-lines.json`) mengirim tawaran berisi jadwal datang, jumlah container bongkar dan muat, tarif, dan SLA. Tawaran jarang di awal dan makin sering bila reputasi tinggi. Pemain menerima atau menolak di layar kontrak. Kontrak yang diterima memunculkan kapal sesuai jadwal (ganti spawner debug Tugas 15). Waktu tunggu di anchorage dihitung terhadap SLA. Pelanggaran SLA dan kapal yang pergi memberi penalti. Tulis test SLA dan penalti.

Selesai bila: kapal datang hanya dari kontrak, dan SLA, penalti, serta pembayaran berjalan.

#### Tugas 22: Perawatan, kerusakan, dan kecelakaan

> Isi `src/sim/systems/maintenance.ts` sesuai GDD 3.5 dan 5.5: kondisi alat turun seiring jam pakai dan umur, pemain menjadwalkan servis (alat berhenti sementara, ada biaya), peluang breakdown dan kecelakaan naik bila kondisi rendah atau alat tua. Semua angka acak lewat `rng.ts`. Buat layar perawatan berisi daftar alat, kondisi, dan tombol servis. Tulis test peluang kerusakan dengan seed tetap.

Selesai bila: alat yang tidak dirawat makin sering rusak, dan servis memulihkan kondisi.

#### Tugas 23: Reputasi, mode Sandbox dan Career, kondisi kalah

> Isi `src/sim/systems/reputation.ts` sesuai GDD 2.3 dan 2.4: skor 0 sampai 100, turun karena kecelakaan, kerusakan, denda, pelayanan lambat, naik bila kontrak tepat waktu. Peringatan saat pertama di bawah 20 dan tiap bulan game setelahnya. Career: kalah bila bangkrut atau reputasi di bawah 20 selama 3 bulan game. Sandbox: uang tak terbatas, denda dicatat tanpa mengurangi uang. Buat layar game baru: pilih site dan mode. Tulis test kondisi kalah.

Selesai bila: reputasi bergerak sesuai kejadian, peringatan muncul, dan Career bisa kalah.

#### Tugas 24: Cuaca musiman

> Isi `src/sim/systems/weather.ts` sesuai GDD 5.5: hujan, angin kencang, dan badai lebih sering di musim hujan (November sampai April). Crane berhenti bila angin di atas batas aman di `rules.json`. Di awal permainan hanya cuaca yang muncul sebagai event. Tampilkan cuaca di HUD dan tambah efek visual ringan (langit lebih gelap, hujan sederhana). Tulis test peluang cuaca per musim dengan seed tetap.

Selesai bila: cuaca berubah sesuai musim dan badai menghentikan crane.

#### Tugas 25: Upgrade

> Sesuai GDD 10.2, buat upgrade alat (contoh tingkat kecepatan atau kapasitas per unit, dengan biaya) dan upgrade kapasitas terminal. Definisi upgrade di `src/data/upgrades.json`. Upgrade dibeli dari panel inspector alat. Tulis test efek upgrade.

Selesai bila: upgrade bisa dibeli dan efeknya terasa pada kecepatan atau kapasitas.

### Sisa waktu (12 sampai 15 Jan): poles dan rilis ke teman

#### Tugas 26: HUD, notifikasi, dan audio

> Rapikan UI sesuai GDD 7.3: bar atas (uang, tanggal dan jam, kecepatan, reputasi, cuaca), notifikasi ringkas di pojok, menu mode desain di bilah bawah, inspector di kanan, dan layar penuh untuk keuangan, kontrak, dan perawatan. Light mode, huruf sans-serif, kontras rendah, satu warna aksen. Tambahkan semua SimEvent baru ke `src/audio/routes.ts`.

Selesai bila: semua layar konsisten dan semua event punya notifikasi dan slot suara.

#### Tugas 27: Save dan load lengkap

> Lengkapi `src/sim/save/` sesuai docs/architecture.md bagian 10 untuk seluruh state: struktur, alat, pesanan, kapal, container, kontrak, ekonomi, reputasi, cuaca, dan state RNG. Tombol Save dan Load di menu memakai `src/platform/files.ts`. Naikkan `version` dan tambah migrasi bila bentuk save berubah. Test wajib: save, load, save lagi menghasilkan JSON yang sama.

Selesai bila: save di tengah permainan, tutup browser, lalu load kembali tanpa data hilang.

#### Tugas 28: Peta Batam

> Jalankan `tools/build-map/` untuk area pelabuhan Batam dan hasilkan `src/data/maps/batam.json`. Tambahkan Batam di layar game baru. Pastikan atribusi tampil.

Selesai bila: game baru bisa dimulai di Batam.

#### Tugas 29: Uji ke teman

> Cek semua kriteria di GDD 10.5. Ukur FPS dalam sesi 30 menit di laptop grafis integrasi dan catat di `docs/perf-notes.md`. Tambahkan petunjuk singkat di layar pertama (cara pindah ke mode desain, membangun, dan mengirim tugboat). Pastikan build di GitHub Pages jalan.

Selesai bila: semua kriteria 10.5 terpenuhi dan minimal 3 teman sudah mencoba.

### Setelah MVP berjalan: terrain dan poles visual

#### Tugas 30: Terrain heightmap buatan sendiri

> Baca docs/gdd.md bagian 4.1 dan 7.1, serta docs/architecture.md subbagian "Terrain (heightmap buatan sendiri)". Ganti pemuatan data peta OSM/GEBCO saat runtime dengan heightmap 256 x 256 per peta 15 x 15 km. Buat skrip offline `tools/geo/` untuk peta kasar Indonesia dan preset Surabaya serta Batam. Buat mesh terrain dan laut dengan warna netral. Ratakan area bangun saat `applyPlan`. Simpan heightmap di save dengan migrasi versi. Tulis test sampling, `isLand`, dan `flattenRect`.

Selesai bila: Surabaya dan Batam tampil sebagai terrain 3D dengan pantai mirip aslinya, tidak ada request data geo saat runtime, bangunan berdiri rata, save dan load tetap jalan, dan test lolos.

#### Tugas 31: Jalur kapal di grid laut

> Baca docs/architecture.md subbagian "Jalur kapal (grid laut)". Buat `src/sim/nav/seaGrid.ts`, A* kapal, pelurusan jalur, cek keterjangkauan dari tepi peta, dan peringatan `berthUnreachable`. Ganti jalur kapal tetap dengan hasil pathfinding. Tulis test: jalur tidak pernah melewati sel darat, jalur sempit di bawah lebar kapal ditolak, dan dermaga di teluk tertutup diberi peringatan.

Selesai bila: kapal di Surabaya dan Batam selalu berlayar di air dari tepi peta ke dermaga, tidak pernah memotong daratan, dan test lolos.

#### Tugas 32: Galeri aset dan container

Prompt: `prompts/detailing/sesi-1-galeri-container.md`. Selesai bila galeri tampil dan container 20 ft serta 40 ft sudah detail di galeri dan di game.

#### Tugas 33: Penamaan objek dan rename

Prompt: `prompts/detailing/sesi-2-penamaan.md`. Selesai bila semua objek punya nama default, panel info menampilkan Nama, Jenis, Merek, dan rename tersimpan di save.

#### Tugas 34: Kapal feeder dan muatannya

Prompt: `prompts/detailing/sesi-3-kapal-feeder.md`. Selesai bila kapal feeder detail, kapasitasnya mirip kapal asli, container di geladak dan di dalam palka terlihat sesuai muatan, dan tutup palka per bay punya status buka dan tutup.

Catatan pelaksanaan:

1. **Data.** `ships.json` version 8 (lihat 9.1): `stowage` dan `model`. Helper slot di `shared/shipStowage.ts` (`bay40X`, `slotXZ`, `tierY`, `hatchCoverM`, `StowGrid`, `stowAll`), dipakai sim dan render agar posisinya sama.
2. **Model.** `render/models/feederShip.ts`: lambung dengan haluan dan buritan berbentuk (loft dari beberapa stasiun), warna lambung bawah air berbeda, forecastle dengan bulwark, palka terbuka per bay dengan dinding dalam, lantai, dan cell guide (LOD0), tutup palka per bay sebagai `parts` (`hatch0` ...), anjungan di buritan dengan jendela anjungan dan sayap, cerobong, tiang lampu. LOD1: lambung, tutup palka, dan siluet anjungan. Feeder kira-kira 1.540 segitiga di LOD0 dan 350 di LOD1, tutup palka 14 dan 10. Galeri menampilkan feeder dengan tutup dan tanpa tutup. Rak palka tidak boleh menembus lambung: `holdFrontX(c)` adalah ujung depan palka terdepan ditambah 1 m, dan di atas double bottom haluan baru menyempit di depan titik itu (`hullPoint` membatasi panjang haluan, `stations()` menambah stasiun di situ), jadi haluan lebih penuh. Air tidak menutupi palka terbuka: `buildWaterplane(c)` membuat bidang garis lambung pada tinggi draft, yang digambar lebih dulu (`render/waterCut.ts`, `renderOrder` -1, tanpa warna) dan menulis nilai stencil; material laut di `layers/terrain.ts` hanya menggambar piksel yang stencil-nya bukan nilai itu, jadi laut bolong di dalam lambung. Dasar laut di bawah permukaan juga dilubangi dengan cara yang sama (sejak perbaikan sesi 5): di depan dermaga dasar laut bisa lebih dangkal dari lantai palka (Surabaya dan Batam 2,3 sampai 4,2 m, lantai palka 7,2 m di bawah permukaan), jadi tanpa itu dasar laut menembus lambung dan menutupi lantai palka dan container tier bawah. `WebGLRenderer` dibuat dengan `stencil: true`.
3. **Tutup palka** (`sim/hatches.ts`, dipanggil dari `jobs.ts` `startHatchMoves` dan `cranes.ts` `hatchMoves`). `Ship.hatches[p]` per bay 40 ft. Kapal datang dengan semua tertutup. Tutup dibuka (diangkat HMC ke baris tutup di dermaga, lihat Tugas 35) hanya bila geladak bay itu sudah kosong dan palkanya punya kerja (impor di palka, atau ekspor yang harus masuk palka). Tutup dipasang lagi saat palka itu tidak punya kerja lagi. Satu perpindahan = dua setengah siklus HMC (angkat, taruh), dihitung ke jam kerja crane. Angin yang menghentikan crane menahan perpindahan baru.
4. **Urutan kerja.** Bongkar: geladak (tier teratas dulu), tutup ke dermaga, palka (tier teratas dulu). Muat: palka (tier terbawah dulu) sampai bagian palka (`1 - deckShare`) penuh atau palka habis, tutup kembali, lalu geladak. Container hanya diambil atau ditaruh di tempat yang sedang terbuka (`loadPlaceOpen`, `stowSpots`). `shipsAtWork` memuat kapal yang tutupnya belum semua `closed` atau masih dipegang crane, jadi kapal tidak minta tugboat sebelum semua tutup terpasang.
5. **Panel kapal.** Jumlah container di geladak dan di palka, TEU dari kapasitas, dan jumlah palka terbuka (`ShipView.load`, `ShipView.hatches`).
6. **Kapal keluar peta** sekarang menghapus container yang masih di atasnya (sebelumnya container ekspor yang sudah dimuat tertinggal di world).
7. **Test.** `tests/shipStowage.test.ts` (kapasitas, slot tidak bertumpuk dan di dalam lambung), `sim/hatches.test.ts` (tutup tertutup saat datang, urutan kunjungan penuh, palka tanpa kerja tidak dibuka, kapal tidak pergi dengan tutup terbuka, save dan load), `sim/cargo.test.ts` (rencana susun per zona), `sim/save/serialize.test.ts` (migrasi 19 ke 20, slot tidak valid ditolak), `tests/feederModel.test.ts` (ukuran, parts, batas segitiga, container di kapal tergambar di slotnya, palka hanya saat terbuka).

#### Tugas 35: HMC dan animasi angkat container

Prompt: `prompts/detailing/sesi-4-hmc.md`. Selesai bila HMC detail, terlihat mengangkat tutup palka sebelum mengambil container dari dalam palka, memindahkan container antara kapal dan truk, dan memasang kembali tutup palka sebelum kapal pergi.

Catatan pelaksanaan:

1. **Lajur dermaga** (`shared/quayLanes.ts`, `rules.json quay`, GDD 4.3). Dari sisi air: celah depan 1 m, lajur HMC (selebar footprint HMC terlebar, 14 m), celah 1 m, lajur truk di bawah crane (2,6 m), celah 1 m, lajur lewat (2,6 m, truk lain menyalip truk yang sedang dilayani), celah 1 m, baris tutup palka (14 m), buffer (sisa lebar), jalan balik (6 m) di sisi belakang. Lajur berjumlah 43,2 m, tetapi dermaga paling sempit `rules.quay.minWidthM` = 60 m (`quayLanes().minWidthM` = max(aturan, lajur dibulatkan ke atas), `BuildRules.quayMinWidthM`, `shared/plan.ts` menolak yang lebih sempit). Dermaga boleh lebih lebar; sisa lebar menjadi buffer. `quayLaneLayout(lanes, widthM)` memberi letak lajur di dermaga tertentu: jalan balik selalu di sisi belakang, dan dermaga lama yang lebih sempit dari lajurnya menyusutkan semua lajur dengan faktor yang sama (`squeeze`) sehingga semuanya tetap di atas dermaga. `sim/quays.ts`: `quayPoint(w, quay, along, dariDepanM)` memberi titik di lajur, `laneLayout(quay)` letak lajurnya, `straightHalfM(quay)` setengah panjang bagian lurus (di luar tikungan putar balik, `turnRadiusM`, `turnMarginM`). Tutup palka hanya diletakkan di bagian lurus. HMC parkir dan bekerja di lajur HMC, truk berhenti di lajur truk sejajar crane (`truckSpotAt`, dibatasi di bagian lurus).
2. **Gerak kait** (`sim/craneWork.ts`, `shared/craneMotion.ts`). Satu move = dua setengah siklus (angkat, taruh). Tiap setengah siklus: `slew` (berputar dan luff sampai kait di atas tempatnya, pada tinggi lintasan), `lower`, `latch` (twistlock), `hoist`. Waktunya dari `equipment.json cycle` dikali `liftS` (`3600 / movesPerHour / 2 / jobs.handlingSpeedFactor / upgrade`, GDD 3.5.2.1), dibulatkan ke detik dengan jumlah tepat (`halfPhases`); HMC LHM 420 (25 moves/jam × 1,2 = 30): 24 + 15 + 6 + 15 = 60 detik, satu move 120 detik bila truk sudah siap. Muatan berpindah tangan di akhir latch (`latchAt`). Crane tetap `working` sampai kaitnya naik lagi. Bila tempat taruh belum siap (truk belum datang, atau tempat di kapal belum terbuka), kait berayun ke atasnya lalu menunggu (`waiting`), dan diteruskan `continueHalf`. Gerak disimpan di `Unit.motion` (ikut save) dan dikirim utuh di `Snapshot.cranes`. Pose = key frame polar (sudut, jari-jari, tinggi, yaw) di sekitar pusat crane; di antaranya kait berayun dalam busur dan turun naik lurus vertikal.
3. **Tinggi lintasan** (`travelY`). Muatan high cube di spreader melewati titik tertinggi kapal di dermaga itu (`shipTopM`: tumpukan geladak penuh high cube, rumah geladak dan tiangnya, cerobong, tiang haluan), truk bermuatan, dan tumpukan tutup penuh, dengan jarak bebas `rules.jobs.hookClearanceM`. Kait yang mulai di bawah tinggi itu naik dulu sebelum berayun. Jadi muatan tidak menembus kapal, dinding palka, atau rumah geladak, di kecepatan berapa pun.
4. **Tutup palka di dermaga** (`sim/hatches.ts`). Tutup diletakkan di baris tutup, diputar 90 derajat (panjangnya melintang baris), di grid tempat sepanjang dermaga (jarak = lebar tutup + `coverGapM`). Tutup ditumpuk dulu di atas tutup kelas yang sama sampai `coverStackMax` (3), baru di tempat kosong terdekat di sampingnya (`quayCoverSpot`), hanya di tempat yang terjangkau kait (`maxHookRadiusM`). Tempat dicadangkan saat tugas buka diambil. Tutup hanya diambil kembali bila paling atas (`coverOnTop`). Gerakan tutup dihitung ke jam kerja crane tetapi tidak dihitung sebagai move di KPI.
5. **Model** (`render/models/hmc.ts`). LOD0 (sekitar 2.000 segitiga): undercarriage dengan baris roda, empat outrigger dengan jack dan pad di sudut footprint, ring putar, rumah mesin dengan counterweight, menara 30 m dengan kabin di samping boom, boom rangka 45,5 m (4 chord dan lacing zigzag), tali dari puncak menara ke ujung boom, tali angkat, spreader dengan headblock dan ujung teleskopik 20/40 ft. LOD1: siluet. `parts`: `slew` (berisi `boom`, `stay`, `hoist`, `spreader`); `poseHmc` memasang pose dari sudut slew, jari-jari kait, tinggi kait, yaw spreader, dan ukuran spreader. Galeri menampilkan demo gerak.
6. **Render** (`render/layers/movers.ts`). Satu salinan model per HMC. Pose dihitung dari `CraneMotion` pada waktu crane dari jam gambar (bagian 6, "Kehalusan gerak di layar"), dengan gerak lembut di antara key. Waktu itu berhenti di `latchAt` yang belum dilakukan sim, jadi container dan tutup tidak pernah lepas atau mendarat sebelum snapshot yang memindahkannya datang, di kecepatan berapa pun. Container yang diangkat menggantung di bawah spreader (`carryMatrix`), tutup palka juga (`spreaderMatrix`, layer kapal). Truk digambar dengan model detail sejak Tugas 36.
7. **Truk di dermaga** (`sim/quayTraffic.ts`, dipakai `jobs.ts`). Tiap dermaga punya loop satu arah (`quayLoop`): lajur lewat ke arah +along, lalu di ujung dermaga (di luar bagian lurus, jadi tidak melewati tutup palka) seperempat busur, garis melintang, dan seperempat busur ke jalan balik, jalan balik ke arah sebaliknya, lalu tikungan yang sama di ujung lain. Truk datang lewat jalan ke node dermaga, lurus ke jalan balik (`join`), menyusuri loop, lalu dalam `LANE_CHANGE_M` terakhir bergeser ke lajur truk di bawah crane (bila lajur truk di sana masih terisi, truk menunggu di lajur lewat). Setelah dilayani, truk keluar ke lajur lewat (`PULL_OUT_M`) bila tidak ada truk di belakangnya, lanjut lurus, putar balik di ujung dermaga, menyusuri jalan balik sampai sejajar node jalan, lalu keluar ke node (`leaveQuay`). Jarak antar truk dalam satu lajur = panjang truk + `traffic.safeGapM`. Truk bebas tanpa job juga meninggalkan dermaga (`freeTrucksOffQuays`). Perjalanan ini (`world.quayTrips`) tidak disimpan, sama seperti kendaraan di jalan: setelah load truk mencari titik loop terdekat dari posisinya. Target taruh HMC saat bongkar = posisi truk yang sudah parkir, selain itu tempat parkirnya (`dischargeTruckSpot`); bila truk berhenti di lajur lewat, kait berayun pendek ke sana (`continueHalf`).
8. **Dermaga lama yang sempit.** Dermaga dari save lama yang lebih sempit dari 60 m (`quayTooNarrow`) tetap melayani kapal yang sudah sandar (lajur menyusut, tutup tetap di atas dermaga), tetapi kapal baru tidak sandar di sana: `chooseBerth` melewatinya dengan pesan, `updateSeaWarnings` memberi `SeaWarning.narrow` (tanpa event `berthUnreachable`), dan panel desain meminta pemain melebarkannya.
9. **Test.** `sim/quayTraffic.test.ts` (loop tertutup di luar baris tutup, truk masuk lewat tikungan selatan, lurus di lajur lewat, parkir di lajur truk sejajar crane, putar balik di utara, kembali di jalan balik; truk tidak bertumpuk saat muat; dermaga lama sempit), `sim/systems/cranes.test.ts` (lajur, fase berurutan, total 144 detik, container kapal → spreader → truk tanpa hilang, kedalaman tier di palka, tinggi lintasan dan jangkauan boom, dua crane tidak saling lewat), `sim/hatches.test.ts` (urutan kerja per bay, tutup di baris tutup, LIFO, tumpukan lalu di samping, KPI tanpa move tutup), `sim/save/serialize.test.ts` (save di tengah angkatan, migrasi 20 ke 21), `tests/craneMotion.test.ts`, `tests/hmcModel.test.ts`, `tests/quayRules.test.ts` (lebar minimal 60 m).

#### Tugas 36: Truk dan chassis

Prompt: `prompts/detailing/sesi-5-truk.md`. Selesai bila truk dan chassis detail dan container terlihat di atas chassis.

Catatan pelaksanaan:

1. **Data.** `TruckModelSpec` (`shared/types.ts`): `loadForwardM` (tengah dek chassis di depan titik tengah kendaraan), `tractor` (panjang, lebar, tinggi rangka, letak gandar depan dan belakang, jumlah gandar belakang, roda, letak fifth wheel, `cab`, `hood` opsional, `tank`, `exhaust`), `chassis` (panjang, lebar, tinggi balok, letak kingpin, gandar, roda, `legsM` kaki penopang), `maxArticulationDeg`, `maxSteerDeg`. Truk internal: `equipment.json` `terminal-truck.truckModel` (version 7), tractor terminal pendek dengan kabin di samping kap mesin, chassis terminal 2 gandar tanpa kaki penopang, `loadForwardM` 0 karena HMC menaruh container di posisi truk (`truckTarget`). Truk eksternal: `rules.json` `gateTrucks.truckModel` dan `deckHeightM` (version 24), tractor jalan raya cab-over dengan gandar tandem, chassis 3 gandar dengan kaki penopang. `FullState.gateTrucks` membawanya ke render. Panjang model (15,1 m dan 16,2 m) di dalam panjang kendaraan sim (18 m dan 17 m).
2. **Posisi container di chassis** (`shared/chassis.ts`). `chassisSlotOffsetM(slot)`: tanpa slot (40 ft, atau 20 ft sendirian di twistlock tengah) di tengah dek; `fore` dan `aft` (dua 20 ft, Tugas 39) di kedua ujung slot 40 ft dengan celah kembar 76 mm. `chassisTwistlocksM`: letak twistlock (sudut 40 ft, sudut 20 ft tengah, ujung dalam dua 20 ft). Slot disimpan di sim (`Job.truckSlot` dan `loc.slot`), jadi target HMC dan gambar memakai fungsi yang sama dan container tidak berpindah tempat saat yang kedua datang.
3. **Model** (`render/models/truck.ts`). Truck space: x ke depan, y ke atas, z ke kanan, titik asal = posisi sim. Bagian: `paint` (kabin, atap, kap; putih, dikalikan warna instance), `fixed` (rangka, bumper, grille, lampu, kaca, spion, tangga, spakbor, mudflap, tangki solar, knalpot dengan pelindung panas, fifth wheel), `chassis` (balok utama, bolster, twistlock, gandar dan gantungannya, kaki penopang, mudflap, palang belakang, lampu belakang), dan roda (satu geometri per ukuran: ban, velg segi enam, batang hub agar putarannya terlihat). LOD0 sekitar 1.250 segitiga (internal) dan 1.650 (eksternal) termasuk roda; LOD1 sekitar 120, roda berupa balok. Galeri: truk internal kosong, 1 x 40 ft, 2 x 20 ft, truk eksternal dalam 7 warna, 1 x 40 ft, dan 2 x 20 ft, dengan roda berputar dan roda depan berbelok. Bagian galeri kini disalin per copy.
4. **Render** (`render/layers/trucks.ts`, dipakai `movers.ts`). Per jenis truk dan LOD satu `InstancedMesh` untuk `paint`, `fixed`, dan `chassis`, ditambah satu per ukuran roda di LOD0, diisi ulang tiap frame. Warna instance: `TRUCK.terminal` untuk truk internal, salah satu `TRUCK.external` (warna kusam, dipilih dari id truk) untuk truk eksternal. Chassis digambar di posisi dan arah sim. Kelengkungan jalan dihitung dari perubahan arah per jarak tempuh (dirata-rata sekitar 4 m, jadi sama di semua kecepatan); tractor berputar di kingpin sebesar `atan(kelengkungan x jarak kingpin ke gandar chassis)` dan roda depan berbelok `atan(kelengkungan x wheelbase)`, dibatasi data. Roda berputar sebesar jarak tempuh dibagi jari-jari. Truk yang melompat (load, truk baru) mulai lurus. LOD per truk menurut jarak ke kamera, selalu LOD1 di tampilan desain. `carryMatrix(id, out, tinggi, alongM)` memberi titik di dek chassis; layer container memberi `alongM` dari `chassisSlotOffsetM(loc.slot)`. Tanpa `truckModel` di data, bentuk sederhana lama yang dipakai.
5. **Test.** `src/shared/chassis.test.ts` (tengah, depan dan belakang dengan celah kembar, twistlock), `tests/truckModel.test.ts` (ukuran di dalam panjang kendaraan, dek di tinggi dek, batas segitiga, warna instance, roda berputar sesuai jarak, tractor menekuk saat belok kiri dan lurus lagi, lompatan; container 1 x 40 ft dan 2 x 20 ft di chassis truk internal dan eksternal lewat movers dan layer container).

#### Tugas 37: Tugboat, reach stacker, dan RTG

Prompt: `prompts/detailing/sesi-6-tugboat-yard.md`. Selesai bila ketiganya detail dan alat yard terlihat memindahkan container truk ke slot yard.

Catatan pelaksanaan:

1. **Tata letak melintang blok** (`shared/yardMachines.ts`, dipakai sim dan render). Truk yang dilayani berhenti sejajar blok dengan tengahnya `rules.json yard.truckLineM` (2,2 m) dari tepi row pertama (`laneSpot`), sisi luarnya di `truckSideM` (3,6 m), di dalam jalur truk selebar `truckLaneM` (4,0 m). RTG mengangkangi truk dan semua row: kaki dekat `rtgModel.legClearM` di luar sisi luar truk, kaki jauh sejauh itu di luar row terakhir (`rtgFrame`). Bentangnya selalu `rtgSpanM(specs.spanRows)` (sekitar 23,2 m untuk 6 row): RTG hanya ditugaskan ke CY yang row-nya sama dengan `spanRows`; hanya di CY lama (`legacyLane`) bentang RTG yang sudah bertugas mengikuti row bloknya. Jalur roda RTG (`wheelTracks`) berpusat di bawah kaki, selebar `yard.wheelTrackM`: 4,1 sampai 5,7 m dari row pertama dan 0,5 sampai 2,1 m di luar row terakhir; tepi CY di `nearEdgeM` (6,0 m) dan `farEdgeM` (2,4 m). Reach stacker bekerja dari luar CY di samping jalur truk, menghadap row, depannya `truckClearM` dari sisi luar truk (`reachStackerAcross`), dan mengangkat melewati truk; badannya berdiri di strip `yard.reachStackerApronM` di luar tepi CY. Tempat parkir alat yard di blok mengikuti garis ini (`units.ts parkArea`).
2. **Gerak spreader** (`sim/yardWork.ts`, `YardMotion` di `shared/types.ts`). Seperti HMC (Tugas 35), tiap pindah container adalah dua setengah siklus (ambil, taruh), masing-masing empat fase dari `equipment.json cycle` (bagian dari `liftS`, rumusnya di Tugas 35: RTG 68 detik, reach stacker 75 detik): traverse (alat berjalan sepanjang blok sampai sejajar, trolley atau boom membawa spreader ke atas titiknya di tinggi lintasan; reach stacker juga berputar menghadap row; fase ini lebih lama bila jaraknya melebihi kecepatan alat), lower, latch (container berpindah tangan di `latchAt`), hoist. Tinggi lintasan = puncak tumpukan dan truk bermuatan di antara titik awal dan tujuan, ditambah tinggi container dan `jobs.hookClearanceM`. Key berisi posisi badan sepanjang blok (`body`), arah, offset spreader di bingkai alat (`x` maju, `z` kiri), tinggi dasar spreader, dan yaw. Target: container di truk (separuh chassis bila dua 20 ft, `craneWork.truckTarget`; dek truk pemilik barang `gateTrucks.truckModel.loadForwardM` di depan tengahnya) atau puncak tumpukan (`yardTierBaseY`, sama dengan cara render menumpuk). Selama gerak berjalan posisi dan arah unit mengikuti gerak itu (`followYardMotion`).
3. **Kerja** (`systems/yard.ts work`, `latched`). Bongkar dan terima: ambil dari truk (truk terminal lepas saat latch), taruh di tumpukan. Ambil dan muat: container di atasnya dipindah dulu (satu siklus utuh ke tumpukan lain), lalu ambil, lalu taruh di truk. Container selalu di truk, di spreader (`loc.at = 'unit'`), atau di tumpukan.
4. **Snapshot.** `Snapshot.yardMachines`: per RTG dan reach stacker yang punya model, `YardMachineView` (`id`, `equipmentId`, `motion`, `spanM`). Alat tanpa gerak dikirim dengan pose parkir.
5. **Render** (`render/layers/yardMachines.ts`, dipakai `movers.ts`). Satu salinan model per alat (RTG per span). Spreader digambar pada waktu crane yang sama dengan HMC, berhenti di `latchAt` yang belum dilakukan sim. Badan alat mengikuti waktu objek bergerak (bagian 6): selama gerak, alat berdiri di posisi gerak (`center + along x body`); sebelum dan sesudahnya di posisi movers, spreader tetap relatif terhadap alat. Container yang dipegang menggantung di bawah spreader (`carryMatrix`). Galeri: RTG 6 row (trolley dan spreader bergerak) dan reach stacker (boom keluar-masuk, spreader naik-turun), keduanya bergantian 40 ft dan 20 ft.
6. **Data dan save.** `equipment.json` version 9, `rules.json` version 26, save version 23 (lihat bagian 10).
7. **Catatan.** Jangkauan reach stacker belum dibatasi: untuk row yang dalam boomnya keluar melebihi `maxExtensionM`. Aturan jangkauan (berapa row yang bisa dilayani) menyusul saat balancing.
8. **Test.** `src/sim/yardWork.test.ts` (fase berurutan dengan durasi dari `cycle`, container tumpukan → spreader → truk tanpa hilang, spreader tepat di container saat latch, tinggi lintasan di atas tumpukan, dua 20 ft dari satu truk ke dua tumpukan), `src/sim/systems/yard.test.ts` (75 detik per setengah siklus reach stacker), `src/sim/save/serialize.test.ts` (save di tengah gerak, migrasi 22 ke 23, tolak gerak rusak), `tests/rtgModel.test.ts`, `tests/reachStackerModel.test.ts`.

#### Tugas 38: Dermaga, yard, dan gate

Prompt: `prompts/detailing/sesi-7-struktur.md`. Selesai bila dermaga, trestle, blok yard, dan gate detail.

Catatan pelaksanaan:

1. **Data.** `structure-models.json` (version 1, lihat bagian 9), `FullState.structureModels`. Tidak ada perubahan sim atau save.
2. **Model.** Lihat "Model 3D prosedural" butir 13. Ketinggian struktur dipindah ke `render/models/structureLevels.ts` tanpa mengubah nilainya. `ribbonGeometry` (jalan lengkung) pindah ke `models/road.ts`.
3. **Render** (`render/layers/structures.ts`). Tiap struktur punya model detail (grup `structure-model-<id>`, dua LOD). `update(camera, designView)` dipanggil tiap frame oleh renderer. Detail kecil dikumpulkan dari semua struktur dan diisi ulang hanya saat struktur berubah.
4. **Galeri.** Dermaga 200 × 60 m, trestle 120 × 14 m, blok yard impor dan ekspor, gate, jalan dua arah, dan jalan satu arah melengkung, dengan detailnya.
5. **Test.** `tests/structureModels.test.ts`.
6. **Marka CY baru** (23 Des 2026). Lihat subbagian "Container yard per kotak": tanda plus, jalur roda, panah, dan tulisan IMP/EXP di LOD0, LOD1, mode desain, dan pratinjau; pita warna peruntukan dihapus. `structure-models.json` version 3.

#### Tugas 39: Truk terminal membawa dua 20 ft

Aturannya di GDD 3.5.1.5 dan 4.3.3. Truk terminal (`specs.teuCapacity` 2) membawa satu 40 ft atau dua 20 ft. Truk pemilik barang tetap satu container.

1. **Model data.** Muatan truk terminal adalah `Unit.truckJobs` (id job, paling banyak 2, urut naik ke truk); `Unit.jobId` tidak dipakai truk terminal lagi. Tiap job menyimpan separuh chassisnya di `Job.truckSlot` (`'fore'` atau `'aft'`, kosong untuk satu container di tengah). Container di truk menyimpan slot yang sama di `loc` (`{ at: 'unit', unitId, slot }`). `sim/rail.ts takeTruck(truck, job, slot)` menambah job ke muatan; `releaseTruck(truck, job)` melepasnya, dan truk baru `idle` bila muatannya kosong.
2. **Pasangan bongkar** (`startDischarges`). Setelah job pertama (20 ft) mendapat tumpukan yard (`job.to`), dicari pasangannya (`dischargePartner`): 20 ft dari kapal yang sama, sudah di puncak tumpukan (siap diangkat), belum punya crane, bay-nya paling jauh `rules.jobs.pairAlongM` dari job pertama di arah dermaga, bisa dicapai crane ini tanpa mendekati crane lain, dan masih ada tumpukan 20 ft di **blok yang sama** (`stackIn`). Bila tidak ada, truk jalan dengan satu container. Pasangan dipegang crane itu (`craneId`, `keptDischarge`): crane mengambilnya tepat setelah job pertama, tidak memulai tutup palka atau job baru selama ada pasangan yang dipegang, dan `craneStretch` ikut memasukkan bay-nya.
3. **Pasangan muat** (`startLoads`). Setelah job muat 20 ft dimulai, dicari 20 ft lain untuk kapal yang sama dari **blok yang sama**, dengan tempat di kapal paling jauh `pairAlongM` dari tempat yang pertama. Job kedua memakai truk yang sama (slot `aft`, yang pertama `fore`). Pasangan tidak dibatasi `loadsPerCrane`, karena batas itu dihitung per truk: dua 20 ft di satu truk tetap satu muatan. Bila tidak ada pasangan, truk jalan dengan satu container di tengah chassis dan tidak menunggu. (Perbaikan 23 Des 2026: dulu batas dihitung per container, sehingga crane yang masih punya satu muatan berjalan selalu menolak pasangan dan hampir semua 20 ft diangkut sendirian.)
4. **Gerak truk** (`jobs.ts`, per truk). Truk parkir sekali: di bawah crane untuk container pertama (bongkar) atau di jalur alat blok (muat). Ia tetap parkir selama masih ada job di tempat itu, lalu baru jalan bila semua job muatannya sudah sampai stage berikutnya. HMC dan alat yard memindahkan satu container per gerakan; target HMC digeser `chassisSlotOffsetM(slot)` searah truk (`craneWork.truckTarget`). Di yard, tiap container ke tumpukannya sendiri.
5. **Save** version 22 (lihat bagian 10). `rules.json` version 25 (`jobs.pairAlongM`).
6. **Test.** `src/sim/systems/truckPairs.test.ts` (bongkar: dua 20 ft ke blok yang sama, depan dan belakang, satu angkatan per gerakan, truk diam sampai keduanya naik, save di tengah; 40 ft selalu sendiri; tidak digabung bila yang kedua harus ke blok lain, dan truk tidak menunggu; muat: dua 20 ft dari blok yang sama untuk kapal yang sama; muat 12 container 20 ft dengan beberapa truk: pasangan terus terbentuk selama masih ada dua 20 ft yang cocok, save di tengah pemuatan pasangan), `src/sim/save/serialize.test.ts` (migrasi version 21 ke 22, tolak muatan lebih dari 2 atau slot salah), `tests/truckModel.test.ts` (dua 20 ft di depan dan belakang chassis, 20 ft sendirian di tengah), `tests/containerLayer.test.ts` (truk dengan slot `fore` dan `aft` menggambar dua container berjejer, berjarak satu panjang 20 ft ditambah `TWIN_GAP_M`).

#### Tugas 40: Peringatan alur terminal

Aturannya di GDD 7.3.4.3. Hanya di thread utama, seperti langkah awal (Tugas 29): tidak ada state tambahan di sim atau di save.

1. **Cek** (`ui/flowCheck.ts`, `flowWarnings`). Membaca `structures`, `pathWarnings`, `fleet`, dan `ships` dari store. Urutan peringatan: tempat yang belum ada (dermaga, CY impor, CY ekspor, gate, jalan), tempat dengan peringatan path (nama objek dan `pathProblemText`, yang pindah ke file ini dari `ui/design.ts`), dermaga tanpa HMC yang ditugaskan, blok yard tanpa RTG atau reach stacker yang ditugaskan, belum ada truk terminal, lalu hambatan (`kind: 'held'`): kapal sandar dengan `ShipView.stalled` (nama kapal dan `workHeld`), dan alat yang rusak atau sedang diperbaiki sampai selesai. Kosong bila belum ada struktur. Tiap peringatan punya `key` tetap dan `targetId` bila menunjuk satu objek.
2. **Tampilan** (`ui/hud/Notifications.tsx`, `FlowCard`). Kartu kuning paling atas di tumpukan notifikasi kanan bawah, dengan jumlah peringatan, bisa diciutkan. Judulnya "Alur terminal belum lengkap", atau "Pekerjaan terhambat" bila isinya hanya hambatan. Klik baris yang punya `targetId` memilih objek itu (`setSelectedId`).
3. **Test.** `src/ui/flowCheck.test.ts`.

#### Hambatan, tugboat otomatis, dan tinggi container (22 Des 2026, save versi 25)

1. **Tugboat otomatis.** Lihat bagian 8, Tugboat dan berth, poin 2. Command `dispatchTug` dihapus dari `shared/protocol.ts`; tombol "Kirim tugboat" dihapus dari panel kapal; teks panduan (`ui/guide.ts`, `NewGameScreen.tsx`, `ContractPanel.tsx`) dan notifikasi `shipArrivedAnchorage` tidak lagi menyuruh pemain mengirim tugboat.
2. **Alasan hambatan** (`sim/systems/jobs.ts` `workHeld`, untuk `ShipView.workHeld`). Berurutan: belum ada HMC, semua HMC rusak, angin di atas batas crane, belum ada truk atau semua rusak, CY impor belum ada atau penuh (menyebut 20 ft atau 40 ft bila hanya ukuran container yang menunggu itu yang penuh), container ekspor di CY yang tidak bekerja, HMC tidak bisa mencapai bay kapal karena HMC rusak di antaranya, truk kapal ini menunggu di blok yang semua alatnya rusak ("Menunggu alat CY"), crane menganggur dengan pekerjaan siap tetapi tidak ada truk bebas ("Menunggu truk terminal", atau "Menunggu alat CY" bila separuh truk atau lebih antre di satu blok), lalu ekspor yang masih dibawa truk luar (gate, CY ekspor belum ada atau penuh per ukuran, atau jumlah yang ditunggu). Untuk kapal `anchored`, `workHeld` berisi `fetchHeld` (bagian 8).
3. **Kartu hambatan.** `ShipTally.movedAt` (save versi 25, opsional) dicatat saat sandar (`startTally`) dan tiap container naik atau turun (`countMove`). `ShipView.stalled` benar bila kapal sandar masih punya pekerjaan dan `gameTime - movedAt` (atau `berthedSince` untuk save lama) paling sedikit `rules.jobs.stalledAfterS` (1800 detik). Barisnya hilang sendiri setelah container bergerak lagi.
4. **Status alat** (`sim/unitTask.ts`, `UnitView.task`). Untuk HMC, RTG, reach stacker, dan truk terminal yang `idle` atau `working` di tempat tugasnya: "Menunggu tugas", "Menuju HMC 2", "Menunggu HMC 2", "Membawa container impor ke CY 1", "Menunggu diangkat di CY 1", "Menunggu dimuati di CY 2", dan seterusnya. Panel alat menampilkannya sebagai Status. `fleetView` sudah dikirim hanya saat berubah (kunci JSON), jadi teks ini ikut terkirim saat berubah.
5. **Peruntukan ekspor** (`jobs.ts` `exportStock`, `Snapshot.exportStock`, `ExportStockView`). Jumlah container ekspor di CY per blok dan per kapal tujuan (job `load` yang container-nya di yard), dengan nama kapal (dari kontrak bila kapalnya belum datang). Panel CY menampilkan baris "Ekspor per kapal".
6. **Durasi sandar.** `ShipView.berthS` (lama sandar sampai sekarang, juga kapal angkut alat). Panel kapal menulisnya tepat di bawah Status dengan label "Durasi sandar".
7. **Tinggi container** (GDD 3.1). `cargo.ts` hanya mengundi `highCube` untuk 40 ft. Migrasi save 24 ke 25 mengubah 20 ft high cube menjadi standar. `shared/geometry.ts` `containerHeightM` dan `stackHeightM` dipakai `yardWork.ts` (`yardTierBaseY(stack, tier)`, `stackTarget`, rintangan di bawah spreader) dan `render/layers/containers.ts` (indeks tumpukan per blok, bay, row; container di atas digambar ulang saat yang di bawahnya datang, karena full state bisa datang tidak berurutan).
8. **Test.** `sim/systems/tugs.test.ts` (urutan tunggu, dermaga penuh, angin), `sim/systems/workHeld.test.ts` (tiap alasan, `stalled`, `unitTask`), `ui/flowCheck.test.ts` (kartu muncul dan hilang, alat rusak), `sim/cargo.test.ts` dan `sim/save/serialize.test.ts` (tidak ada 20 ft high cube, migrasi, save-load-save), `sim/yardWork.test.ts` dan `tests/containerLayer.test.ts` (tumpukan high cube).

#### Kapal pengirim membawa banyak alat (22 Des 2026, save versi 26)

Aturannya di GDD 3.5.4.2.

1. **Batch.** `equipment.json` version 10: `delivery.batch` HMC 4, RTG 6. `rules.json` version 29: `deliveries.unloadPerUnitH` 1, `quay.parkGapM` 1.
2. **Jadwal turun** (`deliveries.ts`). Saat sandar, `cargo.nextAt = gameTime + UNLOAD_S`. Saat waktunya tiba, unit berikutnya turun bila ada tempat parkir, lalu `nextAt` maju satu `UNLOAD_S`. Bila tidak ada tempat, unit menunggu dan dicoba lagi tiap `rules.jobs.retryS` detik (pencarian tempat tidak murah). `nextUnloadAt(ship)` dan `cargoHeld(w, ship)` diekspor untuk `ShipView.cargo` (lewat `ShipWork.cargo` di `jobs.ts`).
3. **Tempat parkir** (`sim/quayParking.ts`). Zona parkir di kerangka dermaga (u memanjang dari tengah, f dari tepi air): di antara baris tutup palka dan jalan balik truk, `parkGapM` dari keduanya, di bagian lurus (`|u| <= straightHalfM`, putar balik truk di luarnya). Truk masuk ke jalan balik dari belakang dermaga, jadi zona ini tidak memotong jalurnya. `quayParkSpot(w, quay, unit, nearU)` mencoba arah dermaga, lalu tegak lurus; kandidat tiap 1 m memanjang (terdekat ke kapal lebih dulu) dan baris dari depan zona. Kotak alat (setengah ukuran berputar, `halfExtents`) tidak boleh bertumpuk dengan alat darat yang diam atau sedang menuju `parkAt`, dengan celah `parkGapM`.
4. **Tampilan.** `ShipView.cargo` (`ShipCargoView`: `equipmentId`, `count`, `total`, `nextAt`, `held`). Panel kapal: "Muatan: X dari Y × nama", "Alat berikutnya: turun dalam …", atau alasan tertahan. Notifikasi `equipmentDelivered` bisa diklik: `bridge/selection.ts focusObject(id)` memilih unit dan memusatkan kamera padanya (`MoverLayer.positionOf`). Kartu alur (`ui/flowCheck.ts`) menulis "RTG 2 belum ditugaskan." untuk alat darat yang diam tanpa tugas (bukan tugboat), bisa diklik.
5. **Model di geladak** (`render/models/deckCargo.ts`). `buildDeckModel(item)` membangun model HMC (boom paling tegak, spreader di bawah ujungnya) atau RTG (bentang sesuai footprint), lalu `bakeModel` menggabungkan semua bagian yang sudah diberi pose menjadi satu geometri statis per LOD (bagian yang dicerminkan dibalik urutan segitiganya). `render/layers/ships.ts` menggambar satu `InstancedMesh` per LOD per kapal angkut, menyembunyikan blok muatan pengganti, dan menaruh unit dengan `deckSlots` dari buritan ke haluan di geladak `standInDeck(class)`, paling jauh 2 m antar unit. Slot tetap menurut `total`, sehingga unit di haluan turun lebih dulu dan sisanya tidak bergeser. `setWorld` menerima katalog alat (`full.equipment`).
6. **Test.** `sim/systems/deliveries.test.ts` (6 RTG satu kapal, 7 RTG dua kapal, posisi parkir tidak bertumpuk dan di luar jalur, menunggu di kapal saat dermaga penuh, save di tengah penurunan), `sim/save/serialize.test.ts` (migrasi 25 ke 26), `ui/flowCheck.test.ts` (alat belum ditugaskan), `tests/carrierDeck.test.ts` (batch penuh muat di geladak, jumlah unit yang digambar ikut berkurang).

#### Perbaikan kecil sesudah sesi 4 (22 Des 2026, save versi 27)

1. **Peringatan kapal menunggu** (GDD 3.4.6). `rules.json` version 31 `ships.waitWarnH` 2. `ships.ts warnWaiting` dipanggil untuk kapal `anchored` tanpa tugboat (kapal angkut alat dilewati) dan mengirim `SimEvent` `shipWaitWarning { shipId, kind: 'sla' | 'leave', inS }` tepat saat lama tunggu = batas tunggu SLA kontraknya (`sla.maxWaitS`) − `waitWarnH`, dan saat = `MAX_ANCHOR_WAIT_S` − `waitWarnH`. Notifikasi (`ui/notify.ts`): "… hampir kena denda" (peringatan) dan "… hampir pergi" (bahaya), dengan sisa waktu dan `ShipView.workHeld`. Suara `ui_warning`.
2. **Gate minimalis.** Lihat "Model 3D prosedural" butir 13.
3. **Pool truk** (GDD 3.5.1.5.6). Struktur baru `truckPool` (`TruckPoolShape`, persegi panjang, digambar tiga klik seperti container yard; kategori Darat di toolbar, ikon `parking`; nama bawaan "Pool Truk N"). Harga `prices.json buildCost.truckPoolPerM2` (version 6). Slot dari `shared/truckPool.ts` (`poolLayout`, `poolSlots`): lajur selebar `truckPool.laneM` memanjang pool, truk sepanjang truk terminal terpanjang (`sim/quays.ts TRUCK_LENGTH_M`, `BuildRules.truckLengthM`) dengan `gapM` di antaranya, `edgeM` di tepi; semua menghadap `rotation`, diisi lajur demi lajur dari depan. `checkShape` menolak pool yang tidak muat satu truk atau tidak seluruhnya di darat. Sim (`sim/truckPools.ts`, `jobs.ts sendTrucksHome` setelah `freeTrucksOffQuays`): truk terminal yang `idle`, tanpa `truckJobs`, dan tidak sedang keluar dari dermaga pergi ke slot bebas di pool terdekat yang tidak berperingatan path (lewat `laneArrive`: jalan ke node pool, lalu lurus ke slot, `Unit.parkAt`). Slot terpakai = truk yang berdiri di pool atau yang `parkAt`-nya di pool. `takeTruck` menghapus `parkAt` saat truk mendapat job pertamanya. Tanpa pool, truk tetap menunggu di tempatnya. `unitTask`: "Pulang ke Pool Truk 1", "Parkir di Pool Truk 1, menunggu tugas". Truk terminal sudah satu warna (`palette TRUCK.terminal`).
4. **Jalan satu arah** sudah ada sejak Tugas 13 (`RoadShape.oneWay`, tombol "Satu arah").
5. **Sirkulasi satu arah container yard** (GDD 4.3.3). Lihat bagian 8 butir 2 dan 9. Test layout di `sim/testing/terminal.ts` memakai `oneWayLoop` dan `yardLoop` (dua jalan satu arah dari jalan utama ke tepi blok). Perbaikan ikut: truk yang keluar dari lajur truk dermaga menjaga jarak dengan truk di lajur lewat di depannya (`quayTraffic.ts`).
6. **Jalan 4 lajur.** Lihat bagian 8 butir 4 dan 5. `RoadShape.lanes`, `rules.json road.fourLaneMinWidthM` 14, cek rencana: hanya dua arah dan paling sempit 14 m. UI: tombol "4 lajur" di pilihan jalan (`setRoadFourLane` menaikkan lebar ke batas itu), label "4 lajur" di daftar rencana dan panel. Marka 3D dan 2D: lihat "Model 3D prosedural" butir 13.
7. **Rak palka tidak menembus lambung** dan 8. **Laut bolong di dalam lambung:** lihat Tugas 34 butir 2 (kapal feeder, `holdFrontX`, `buildWaterplane`, `render/waterCut.ts`). Sejak perbaikan sesi 5 dasar laut di bawah permukaan ikut bolong di dalam lambung, daratan di atas permukaan tidak (lihat subbagian "Perbaikan sesi 5").
9. **Reach stacker** lebih mirip reach stacker: lihat "Model 3D prosedural" butir 12. `equipment.json` version 11, `palette REACH_STACKER` menambah `beacon` dan `lamp`.
10. **Test.** `tests/truckPool.test.ts` (slot, cek rencana, truk pulang dan parkir berbaris, dipanggil tugas lalu pulang lagi, tanpa pool, save di tengah jalan pulang), `tests/fourLaneRoads.test.ts` (edge kembar, cek rencana, kedua lajur terisi dan antre berdampingan tanpa tumpang tindih, lajur luar tetap terpisah di sambungan, save), `sim/nav/reservations.test.ts` (dua lajur berdampingan di sambungan), `sim/systems/ships.test.ts` (peringatan tunggu), `tests/feederModel.test.ts` (palka di dalam lambung, bidang garis air), `tests/structureModels.test.ts` (gate, galeri), `shared/roadGraph.test.ts` dan `sim/nav/roadGraph.test.ts` (jalan masuk dan keluar container yard).

#### Pekerjaan tertunda yang diselesaikan (22 Des 2026)

1. **Alat dari dealer terlihat datang** lewat jalan kota: lihat bagian 8 butir 6. `rules.json deliveries.roadApproachM` 1500. Test `sim/systems/gate.test.ts` ("is seen coming").
2. **Alat dari kapal pengirim tidak menumpuk** alat yang sudah ditugaskan tetapi belum berangkat: `quayParking.ts quayParkSpot` dan `units.ts freeSpot` kini menghitung semua alat darat, termasuk yang `traveling` tanpa `parkAt` (di posisinya sekarang). Test `sim/systems/deliveries.test.ts`.
3. **Durasi sandar** kapal pengirim dan **alat terlihat di geladak** sudah dikerjakan di sesi 3 dan 4 (`ShipView.berthS`, `models/deckCargo.ts`).

#### Kecepatan nyata, tinggi alat, galeri alat, dan UI baru (22 Des 2026, save versi 29)

1. **Kecepatan** (GDD 3.2). `Speed` = `0 | 1 | 60 | 300 | 600` (detik game per detik nyata), `SPEEDS` dan `DEFAULT_SPEED` (60) di `shared/protocol.ts`. `TIME_SCALE` dihapus: `Clock.stepsFor` dan jam crane di `render/layers/movers.ts` langsung memakai `speed`. Tombol 1 sampai 4 di bar atas. Save versi 29: migrasi 28 ke 29 mengubah kecepatan lama 1, 5, 10 menjadi 60, 300, 600. Kembali ke kecepatan bawaan: lihat bagian 6.
2. **Tinggi alat** (GDD 7.1.9). `shared/levels.ts` memegang tinggi permukaan tiap struktur (`STRUCTURE_LEVELS`, `driveTopY`, `QUAY_TOP_Y`, `YARD_TOP_Y`); `render/models/structureLevels.ts` mengekspor ulang. Sim: truk di bawah HMC, tutup palka di dermaga, dan spreader HMC parkir memakai `QUAY_TOP_Y` (`truckTarget(..., groundY)`, `travelY`, `coverOnQuayTarget`); tumpukan CY, truk di lajur CY, dan spreader alat yard memakai `YARD_TOP_Y` (`yardTierBaseY`, `obstacleTopY`, `parkedKey`). Render: `render/surface.ts` (`SurfaceIndex`, sel 64 m, potongan cembung dari `shapePieces`) memberi tinggi struktur tertinggi di bawah titik, atau tanah. Truk, HMC, RTG, reach stacker, dan kotak pengganti berdiri di situ; tinggi kait = `key.y` sim dikurangi tinggi dasar alat, jadi spreader tetap tepat di container. Container di CY digambar di atas `YARD_TOP_Y`, tutup palka di dermaga di atas `QUAY_TOP_Y`.
3. **Galeri alat** (GDD 7.3.7). `ui/equipmentCatalog.ts`: `EQUIPMENT_GROUPS` (Quay Cranes, Yard Equipment, Internal Vehicles, Tug Services) dan `specRows`. `ui/panels/EquipmentPanel.tsx`: tab Katalog, Pesanan, Armada; kartu per kelompok dengan gambar model; panel detail dengan model 3D, spesifikasi, harga, jumlah, dan Beli. Gambar dan model datang dari `render/equipmentViewer.ts` lewat `bridge/modelViewer.ts` (`provideModelViewer` di `renderer.ts`, `getModelViewer` di UI): `thumbnail(item)` (PNG 360 x 240, disimpan per id) dan `mount(canvas, item)` (WebGLRenderer sendiri, OrbitControls, demo gerak yang sama dengan galeri aset). Model per item dari `models/index.ts equipmentEntry` (RTG selebar footprint). Kamera di-fit ke sudut bounding box model (untuk tampilan hidup: gabungan semua pose demo). Scene penampil tidak memakai fog, karena shader fog game (`edgeFog.ts`) menghitung jarak ke tepi peta; lantainya cakram yang memudar ke warna latar.
4. **Layar awal** (GDD 7.3.9). Store `startStage` (`'intro' | 'title' | 'setup'`), `ui/panels/StartScreens.tsx`: video `assets/video/intro.mp4` (URL dari `import.meta.env.BASE_URL`; tanpa file atau gagal diputar, langsung ke menu utama; klik, Escape, Enter, atau Spasi melewati), menu utama dengan wordmark Portizen dan tombol Play, lalu `NewGameScreen` (tombol kembali ke menu utama). Setelah kalah, "Game baru" langsung ke pilihan lokasi.
5. **Panel dev** bisa diciutkan (`DevPanel.tsx`, tertutup di awal, diingat di `localStorage` `port-sim.devPanelOpen`); panel uji performa juga.
6. **Test.** `sim/attention.test.ts`, `sim/clock.test.ts` (langkah per kecepatan, berhenti saat melambat), `sim/save/serialize.test.ts` (migrasi 28 ke 29), `render/surface.test.ts`, `ui/equipment.test.ts`, `tests/containerLayer.test.ts`, `sim/yardWork.test.ts` (tinggi CY).

#### Kecepatan 1200x (22 Des 2026, save versi 30)

1. `Speed` = `0 | 1 | 60 | 300 | 1200`: 600x diganti 1200x (tombol 4, 1 detik nyata = 20 menit game). Di 1200x satu tick (50 ms) menjalankan 60 langkah; komputer yang tidak sanggup tertahan oleh `MAX_STEPS_PER_TICK` dan utang langkahnya dilepas, jadi game hanya berjalan lebih lambat dari 1200x.
2. Save versi 30: migrasi 29 ke 30 mengubah kecepatan 600 menjadi 1200 (save versi 28 dengan 10x lewat 600 lalu 1200).
3. Video intro sudah ada: `assets/video/intro.mp4` (H.264 dan AAC, 1280 x 720, 24 detik).

#### Gerak halus di 1x dan bongkar muat 1,2x lebih cepat (23 Des 2026)

1. **Jam gambar** (bagian 5 dan 6). `Snapshot.clockTime` (`buildSnapshot(w, fraction)`, `SimLoop.fraction()`, `Clock.fraction`). `TICK_MS` pindah ke `shared/time.ts`. `render/renderClock.ts` (`createRenderClock`, `DrawTimes`) dibuat sekali di `renderer.ts`, di-push tiap snapshot, di-reset tiap `FullState`, dan di-update tiap frame sebelum layer. `render/frameHistory.ts` menyimpan frame movers dan kapal menurut `gameTime`. Jam crane lama di `movers.ts` dihapus. Hasil sim tidak berubah: `SIM_DT`, `TICK_MS`, dan laju snapshot tetap.
2. **Gerak lembut** (`shared/easing.ts`, `easeSegment`): parameter ketiga opsional `ease` di `poseAt` dan `yardPoseAt`, hanya diisi oleh render.
3. **Bongkar muat 1,2x** (GDD 3.2.4 dan 3.5.2.1). `rules.json` version 32 `jobs.handlingSpeedFactor` 1,2 (`JobRules`). Hanya `rail.ts liftS` yang memakainya, jadi gerak kait dan spreader (animasi) dan waktu sim ikut cepat bersama, dan alat angkat baru yang memakai `liftS` otomatis ikut. Tidak berubah: `speedMs`, truk, truk pemilik barang, tugboat, kapal, kecepatan jalan HMC, RTG, reach stacker, dan traverse yard yang dibatasi jarak. Angka dasar `movesPerHour` di `equipment.json` tetap; `FullState.handlingSpeedFactor` membawa faktornya ke UI, dan katalog alat (`specRows(item, factor)`) menampilkan angka efektif (dibulatkan). Gerak yang sedang berjalan di save lama selesai dengan waktu lamanya; format save tidak berubah.

   | Alat | Setengah siklus | Satu move | Moves/jam |
   |---|---|---|---|
   | HMC | 72 → 60 detik | 144 → 120 detik | 25 → 30 |
   | RTG | 82 → 68 detik | 164 → 136 detik | 22 → 26 |
   | Reach stacker | 90 → 75 detik | 180 → 150 detik | 20 → 24 |

   Tanpa upgrade dan tanpa waktu menunggu truk.
4. **Test.** `tests/renderClock.test.ts` (`Clock` asli, 60 FPS, jeda tick acak 50 sampai 56 ms dengan seed tetap: gerak di setiap frame dan perpindahan dalam 5% di 1x dan 60x, pause, ganti kecepatan, load ke waktu lebih awal), `render/frameHistory.test.ts`, `shared/easing.test.ts`, `tests/smoothMotion.test.ts` (layer movers dan kapal tetap bergerak saat `gameTime` sama), `tests/hmcModel.test.ts` (badan HMC mengikuti waktu objek bergerak), `sim/rail.test.ts` (`liftS` 60, 68, 75; `speedMs` tetap), `sim/clock.test.ts` (`fraction`), `ui/equipment.test.ts` (angka efektif katalog), `sim/systems/cranes.test.ts` (60 detik), `sim/systems/yard.test.ts` (75 detik). Layer memakai `createMoverLayer(surface, times)` dan `createShipLayer(spreaderOf, times)`; `push(…, gameTime)` dan `update(camera, designView)` tanpa waktu nyata.

#### Container yard per kotak (23 Des 2026, save versi 31)

Aturannya di GDD 3.5.1.3, 3.5.1.4, 4.3.3, 4.3.6, 4.5.5, dan 7.1.10.

1. **Data.** `rules.json` version 33 (`yard.minRows`, `maxRows`, `truckLaneM`, `wheelTrackM`, `nearEdgeM`, `farEdgeM`, `reachStackerApronM`; `equipmentLaneM` hanya untuk CY lama). `structure-models.json` version 3 (`yard.plus`, `wheelTrack`, `arrow`, `letter`; `useBandM` dihapus). Warna marka di `palette.ts YARD_MARK`.
2. **Ukuran** (`shared/yard.ts`). `yardShapeSize(slots, rows, rules)` memberi panjang dan lebar persis; `yardSize(shape, rules)` membaca balik slot dan row; `yardSizeProblem` menolak lebar atau panjang yang bukan kelipatan kotak, row di luar `minRows..maxRows`, atau kurang dari 1 slot. `yardLayout` CY baru: row 0 mulai `nearEdgeM` dari sisi A–B (kanan), slot memenuhi seluruh panjang. CY lama (`legacyLane: true`) memakai rumus lama. `yardSizeText` ("15 slot × 6 baris + 1 jalur truk") dipakai label gambar, daftar rencana, panel desain, dan panel CY. `checkPlan` menolak `legacyLane` di objek baru dan menolak resize CY lama ("Container yard lama tidak bisa diubah ukurannya. Bongkar lalu bangun ulang.").
3. **Menggambar** (`ui/drawRect.ts` `snapYardLength`, `snapYardWidth`; `ui/design.ts`). Klik kedua menempel per slot (paling sedikit 1), klik ketiga per row (tertahan di `minRows..maxRows`); edge snap hanya untuk titik awal, tidak untuk panjang dan lebar CY. Resize CY memakai langkah yang sama. Pratinjau menggambar marka CY (kotaknya terlihat). Panel desain menulis alat yang cocok (`yardFitText`: "6 baris: RTG 6+1 atau reach stacker", "8 baris: hanya reach stacker", dari katalog di store).
4. **Kecocokan alat** (`shared/yardFit.ts`, dipakai sim dan UI). `yardMachineProblem(item, yard, structures, rules)`: RTG butuh row = `specs.spanRows` (juga di CY lama, untuk penugasan baru); reach stacker di CY baru butuh `apronRect` (strip `reachStackerApronM` di luar sisi jalur truk, sepanjang CY) yang tidak bertumpuk dengan struktur lain. `units.ts assignUnit` menolak dengan alasan itu. `UnitPanel` menulis CY yang tidak cocok sebagai pilihan nonaktif beserta alasannya. Katalog (`ui/equipmentCatalog.ts`) menulis "Bentang: 6 baris + 1 jalur truk"; panel detail memberi peringatan dekat tombol Beli bila belum ada CY yang cocok.
5. **Jalur truk** (`sim/yardTraffic.ts`, seperti `quayTraffic.ts`, `World.yardTrips` tidak disimpan). Tiap CY baru punya satu jalur (`yardPath`): dari node `arrive`, memutar di luar row bila perlu (`aroundRows`: jalan terpendek lewat sudut kotak row yang diperbesar `PATH_CLEAR_M`), masuk ke garis truk `RUN_IN_M` sebelum ujung masuk, lurus sepanjang jalur truk searah `dir`, keluar `RUN_IN_M` setelah ujung keluar, lalu memutar ke node `leave`. Truk (unit atau truk pemilik barang, kunci id kendaraan) menunggu di jalan di node `arrive` (kendaraannya tetap ada, `driveTo` dengan keep) sampai awal jalur kosong (`yardEntryFree`), lalu lurus dari tempatnya ke awal jalur (`YardTrip.joinFrom`, tanpa lompatan), maju dengan jarak `traffic.safeGapM` dari truk di depan (tidak pernah menyalip), berhenti sejajar slotnya (`laneSpot`; truk yang tertahan truk parkir di depannya dalam `EARLY_STOP_M` (2 slot) dari tempatnya berhenti di situ dan dilayani dari situ), dan setelah dilayani maju lagi sampai ujung jalur (depan di node `leave`). Dari sana ia masuk jalan dari node `leave` (`driveTo` memakai `yardExitNode`). Truk terminal tanpa tugas keluar dari jalur dan menunggu di samping ujung keluar, atau pulang ke pool. Kendaraan yang baru masuk jalan di ujung jalur dihitung sebagai penghalang sampai ia pergi. Setelah load, truk mencari tempatnya lagi di jalur dari posisinya. CY lama tetap memakai `laneArrive` lama (lurus ke tempatnya, `Unit.parkAt`).
6. **Alat yard** (`systems/yard.ts`). Job yang belum punya alat diurutkan: truk yang paling depan di jalurnya lebih dulu (`frontFirst`), supaya antrean tidak saling mengunci. Di CY baru tumpukan tujuan dipilih `newYardStack`: tumpukan rendah, slot dari ujung keluar lebih dulu (truk berikutnya tidak tertahan), dan tidak berdekatan (`TRUCK_LENGTH_M` + jarak aman) dengan tumpukan tujuan job lain, supaya truk tidak berhenti di tempat yang sama; container kedua satu truk (20 ft) dipilih di dekat yang pertama (`near`). Muat: pasangan 20 ft di CY baru harus dalam `rules.jobs.pairAlongM` memanjang dari yang pertama (`startLoad`), karena truknya berhenti sekali. `yardStackAlong` memberi letak memanjang sebuah tumpukan. Truk berhenti dengan arah jalur (`laneHeading`).
7. **Render.** Marka CY dibuat sekali di `render/models/yardMarkings.ts` (bingkai blok) dan dipakai model 3D (`yardBlock.ts`, LOD0 dan LOD1), tampilan desain dan pratinjau (`layers/structures.ts yardParts`). Arah panah dari `yardLane` pada graph jalan yang sudah dibangun layer struktur (pratinjau: `PlanPreview.yardDirs` dari graph pratinjau `ui/design.ts`). Tulisan IMP dan EXP dibuat dua-duanya; yang tampil mengikuti peruntukan (juga peruntukan baru di rencana). Penyebab marka grid lama "hilang" di game: layer struktur memberi model CY bentuk yang membawa pusatnya di dunia, dan `yardMarks` menulis `{ center: { x: 0, z: 0 }, ...bentuk }`, jadi pusat dunia menimpa pusat (0, 0). Grid dihitung di dunia lalu digambar lagi di bingkai blok, sehingga bergeser sejauh letak CY di peta (ratusan meter, di luar blok). Test model hanya memberi panjang dan lebar, jadi tidak ketahuan. Selain itu garisnya hanya 0,15 m (lebih tipis dari satu piksel pada jarak kamera biasa) dan LOD1 (lebih dari 450 m) tidak punya marka. Kini bingkai blok ditulis sesudah bentuk (`{ ...bentuk, center: (0, 0), rotation: 0 }`), tanda plus 0,3 m dan ada di kedua LOD, dan `tests/structureModels.test.ts` memeriksa marka CY yang berdiri jauh dari titik (0, 0).
8. **Save versi 31.** Migrasi 30 ke 31 memberi `legacyLane: true` ke semua `yardBlock`. Load memeriksa field itu (`true` atau tidak ada). Alat bantu test: `sim/testing/yards.ts testYard(center, slots, rows, rotation, use)` membuat CY baru berukuran kotak, dan `sim/testing/terminal.ts makeLegacyYard(w, id)` menjadikan CY terminal test sebagai CY lama (graph jalan dibangun ulang).
9. **Test.** `shared/yard.test.ts` (ukuran, penampang, plus), `ui/drawRect.test.ts` (snap slot dan row), `tests/yardRules.test.ts` (5 dan 11 row ditolak, 6 dan 10 diterima, resize kelipatan kotak, CY lama tidak bisa diubah), `shared/yardFit.test.ts` dan `sim/systems/units.test.ts` (RTG 6+1 di 6 sampai 10 row, reach stacker, strip kosong dan terisi), `tests/rtgModel.test.ts` (penampang 6 row: truk tidak menyentuh container dan kaki, jalur roda di bawah kaki), `tests/yardLane.test.ts` (tiga truk sekaligus: tidak tumpang tindih, tidak memotong row, semua selesai; impor, ekspor, dua 20 ft, save di tengah antrean), `shared/roadGraph.test.ts` (titik layanan di ujung, arah), `sim/save/serialize.test.ts` (migrasi: posisi container di CY lama tetap), `tests/structureModels.test.ts` (marka), dan kedua peta di `tests/mvpPlaythrough.test.ts`.

#### Tutorial sesi 1: pilihan di Game baru, alur langkah, dan kartu (23 Des 2026)

Aturannya di GDD 7.5. Murni di thread utama (`ui/`, `platform/autosave.ts`): sim, aturan game, dan format save tidak berubah. Penunjuk di lapangan dan garis contoh ada di subbagian sesi 2 di bawah.

1. **File.**
   - `ui/tutorial.ts` (murni, tanpa React dan bridge, dites di Node): `TUTORIAL_STEPS` (22 langkah: `id`, `chapter`, `kind` `'info' | 'action'`, `title`, dan `done(input)` untuk aksi), `TutorialInput` (field store yang dibaca), `TutorialState`, `activeTutorialCard(input, state)` (kartu aktif), `tutorialCard(id, input, state)` (isi satu kartu, juga untuk "Kembali"), `tutorialTip(input, state)` (tips sesuai keadaan), `waitingTips(input)` (kartu info bergantian di langkah menunggu), `flowCardHidden(input, state)`, `tutorialFromAutosave(info)`. Isi kartu: paragraf dengan `**tebal**`, peringatan, baris data langsung, daftar centang alat, target sorotan, dan kecepatan percepat. Angka diambil dari input: ukuran dermaga contoh = panjang kapal terkecil di `shipClasses` + panjang kapal pengirim alat + 2 × `berth.safetyLengthM`, dibulatkan ke atas per 10 m, lebarnya `quayMinWidthM`; baris CY = bentang RTG terkecil (`specs.spanRows`), atau `yard.minRows`; batas angin dan jam peringatan dari `weatherRules`; harga dari `prices`; lama kirim dari `delivery.leadDays`. Hanya contoh jumlah (15 slot, 1 HMC, 2 alat yard, 4 truk, 1 tugboat, sama dengan GDD 10.5.2) yang tetap di file ini.
   - `ui/hud/TutorialCard.tsx`: kartu (`side` `'left' | 'right'`), sorotan, dan tombol. `ui/App.tsx` memasang kartu kiri di samping `GuidePanel` dan kartu kanan paling atas di `.hud-right`.
   - `ui/tutorial.test.ts`.
2. **State.** Store `tutorial: TutorialState = { active, seen[] }`. `seen` berisi id kartu info yang sudah di-"Lanjut", kartu kapal pergi (`missed:<id kontrak>`), dan tips yang sudah ditutup (`tip:<nama>`). Store `assignRejection` (alasan penugasan terakhir yang ditolak, dari `UnitPanel`) dan `guideOpen` (kartu terbuka atau diciutkan; saat tutorial mati: Langkah awal). Game baru, load file, dan Lanjutkan memanggil `setNextTutorial` sebelum meminta dunia baru; `onFullState` memakai nilai itu (bawaan: mati), jadi urutan jawaban worker tidak berpengaruh. `AutosaveInfo.tutorial` (opsional) ikut ditulis setiap autosave; Lanjutkan membacanya lewat `tutorialFromAutosave` (tanpa field: mati). File save dari komputer selalu mati.
3. **Langkah aktif.** Langkah pertama yang belum selesai, dicari berurutan setiap render. Info selesai bila id-nya ada di `seen`. Aksi selesai bila `done(input)` benar saat itu, jadi aksi yang sudah dipenuhi lebih awal dilewati dan tidak perlu disimpan. Syarat aksi dibuat stabil: mode desain dihitung selesai juga bila sudah ada rencana atau bangunan; dermaga, container yard (paling sedikit 2), gate, jalan, dan pool truk dihitung dari bangunan atau item rencana (jalan: paling sedikit satu jalan satu arah, dan sejak sesi 2 juga tanpa masalah path untuk dermaga, container yard, dan gate pada rencana tanpa draft, `TutorialInput.planPathProblems`); Setujui butuh semuanya dibangun dan `pathWarnings` kosong; alat dihitung dari unit + sisa pesanan (`count - sent`) + muatan kapal pengirim (`ShipView.cargo`); tunggu dan tugaskan butuh HMC di dermaga, alat yard di CY impor dan CY ekspor, paling sedikit satu truk di pool tanpa truk yang tiba tetapi belum ditugaskan, dan tugboat yang sudah tiba; kontrak butuh kontrak aktif; kapal datang butuh kapal kontrak ditarik ke dermaga atau sandar; bongkar muat dan kartu selesai butuh kontrak di riwayat dengan hasil selain `missed`. Kontrak `missed` yang belum dibaca menampilkan kartu sebabnya lebih dulu; setelah "Lanjut", langkah kontrak aktif lagi karena syaratnya dibaca langsung. "Lanjut bermain" di kartu terakhir mematikan tutorial.
4. **Tampilan.** Kartu di kiri (`.tutorial-card`) di tampilan 3D; di mode desain dan saat layar penuh terbuka di `.hud-right` (di atas inspector, z-index di atas `.screen-dim`, tidak menutupi panel desain di kiri, bilah alat di bawah, atau notifikasi yang z-index-nya lebih tinggi). Tombol yang harus diklik punya `data-tutorial`: `design-mode`, `menu-<layar>`, `tool-<alat desain>`, `approve`, `equip-<jenis alat>`, `tab-<tab layar Alat>`, `fleet-row`, `buy`, `assign`, `yard-export`, `contract-accept`. Kartu menulis satu elemen `<style>` yang memberi cincin berdenyut pada `[data-tutorial="…"]` target langkah aktif (diam di `prefers-reduced-motion`). Selama tutorial aktif, `GuidePanel` tidak tampil dan `FlowCard` disembunyikan sampai langkah "Apa itu kontrak dan SLA". Tombol ? di bar atas membuka dan menciutkan kartu (juga di mode desain).
5. **Layar Game baru.** Sakelar "Tutorial" (bawaan aktif) di kolom kanan, di atas "Cara bermain"; saat aktif, "Cara bermain" hanya berisi kamera dan waktu. Pilihan lokasi dan mode berjajar dua kolom supaya semua muat di 1366 x 768, juga saat tombol Lanjutkan tampil.
6. **Test.** `ui/tutorial.test.ts`: urutan dari dunia kosong sampai selesai, aksi yang sudah dipenuhi dilewati, objek rencana dihitung, `missed` kembali ke kontrak, `late` dan `met` menyelesaikan, tips hanya sekali, lanjut dari autosave dan autosave lama tanpa field tutorial.

#### Tutorial sesi 2: penunjuk di lapangan dan garis contoh (23 Des 2026)

Aturannya di GDD 7.5.7.2, 7.5.12, dan 7.5.13. Masih hanya thread utama: sim tidak membaca data contoh, dan format save tidak berubah.

1. **Data.** `src/data/tutorial.json` (version 2): `yardSlots` (15), `yardRows` (6), `roadWidthM` (10), lalu per peta (`maps.<id>`) klik tiap objek dalam meter `[x, z]`: `quay` (3 klik, laut di sisi klik ketiga), `yards` (klik 1, `lengthDir`, `widthDir`: arah mata angin; klik 2 dan 3 dihitung dari `yardShapeSize`, bukan ditulis dalam meter), `gate` (`center`, `angleDeg`), `roads` (ruas `A` sampai `D`, `oneWay`, titik berurutan; tiap dua titik berurutan satu jalan), dan `pool` (3 klik). Tipe: `TutorialData`, `TutorialMapLayout`, `TutorialLayout` di `shared/types.ts`. `sim/api.ts` mengirim tata letak peta yang dimainkan di `FullState.tutorialLayout` (null bila tidak ada), dan store menyimpannya. Titik ini sudah diuji di sim dengan CY per kotak (`tests/tutorialLayout.test.ts`).
2. **Bentuk contoh** (`ui/tutorialLayout.ts`, murni). `exampleObjects(layout, buildRules)` memakai fungsi gambar mode desain: `rectFromPoints` (dermaga, pool truk), `rectFromSide` + `snapYardWidth` (CY, seperti `rectAt`), gate seperti `gateAt` tanpa ujung jalan di dekatnya, dan `fitRoadEnds` + `roadFromPoints` (jalan, ujungnya dipas ke garis luar dermaga, CY, dan pool contoh). `sameAsExample` (sudut dalam 2 m; jalan: kedua ujung, searah bila satu arah), `exampleDone`, `exampleBlocked` (bertumpuk dengan bangunan atau rencana lain yang tidak boleh ditumpuk, `shared/plan.ts shapesClash`), `stepExamples` (objek langkah yang belum ada dan tidak terhalang; jalan hanya ruas pertama yang belum selesai), `nextClick`, `exampleGuide` (bentuk, titik bernomor, nomor berikutnya, panah satu arah), `snapToExample` (`EXAMPLE_SNAP_PX` 20 px), `exampleShapesToAdd` ("Gambarkan untuk saya"), `exampleSeaPoint`, `exampleCityPoint`, dan `ROAD_STRETCH_TEXT` (judul ruas).
3. **Garis contoh di mode desain.** Store `exampleStep` (langkah bangun yang aktif, ditulis kartu tutorial; null bila tutorial mati atau langkah lain). `ui/design.ts exampleGuideOf` menghitung panduan dari store, dan `PlanPreview.example` (`bridge/design.ts`) membawanya ke `render/layers/tutorialExample.ts`: garis luar putus-putus dan isi transparan warna aksen (`palette.ts TUTORIAL`), titik bernomor (sprite, ukuran tetap di layar, nomor berikutnya berdenyut kecuali `prefers-reduced-motion`), dan panah jalan satu arah. Titik di bawah kursor dan klik menempel ke titik bernomor lebih dulu (`exampleSnapOf` di `rectStartPoint`, `rectEndPoint`, `rectAt`, `roadPoint`, `gateShapeAt`), dan titik yang menempel dipakai apa adanya, tanpa snap tepi atau snap ujung jalan. `drawExampleForMe()` menambahkan `exampleShapesToAdd` ke rencana sebagai item bangun biasa.
4. **Saat langkah mulai** (`ui/tutorialGuide.ts useTutorialGuide`, dipanggil sekali oleh `ui/hud/TutorialPointer.tsx`, apa pun sisi kartunya). Kunci langkah = id kartu, plus ruas untuk jalan. Di mode desain, setiap kunci baru sekali: pilih alat (`ExampleObject.tool`), untuk jalan `setRoadOneWay` dan `setRoadWidth`, untuk gate `setGateAngleDeg`, lalu minta tampilan desain bergeser dan zoom ke kotak contoh (`bridge/tutorialGuide.ts requestLook` jenis `box`, dengan tepi layar yang tertutup panel desain, kolom kanan, bar atas, dan bilah alat; `designView.glideToBox`). Di tampilan 3D, setiap kunci baru sekali: kamera bergeser halus ke target pertama (`requestLook` jenis `targets`, `camera.ts glideTo`, berhenti bila pemain menyentuh mouse atau tombol). Kunci 3D = id kartu plus target pertama, jadi kamera ikut lagi bila targetnya berganti (alat berikutnya, lalu tempat tugasnya). Tombol "Lihat lokasi" (`lookAgain`) mengulanginya, dan "Gambarkan untuk saya" memanggil `drawExampleForMe`. Dunia baru (`gameId`) memulai ulang kunci ini.
5. **Penunjuk di tampilan 3D.** `bridge/tutorialGuide.ts`: UI menulis target (`GuideTarget`: id objek, atau titik tanah, dengan label opsional), render menulis posisi layarnya tiap frame (`GuideScreen`: x, y dalam piksel CSS, di layar atau tidak), hanya bila berubah. Render memakai `positionOfTarget`: alat dari `movers.positionOf`, kapal dari grup kapalnya, titik tanah dari terrain; kamera yang aktif (3D atau desain) yang dipakai. Tanpa target, render tidak menghitung apa pun. `focusObject` (klik notifikasi) kini juga mengenal kapal dan struktur (pusat bentuknya), lewat resolver yang sama. `ui/hud/TutorialPointer.tsx` menggambar penanda berdenyut, garis tipis dari tepi kartu (`[data-tutorial-card]`) ke target, dan panah di tepi layar untuk target di luar layar. Elemennya diperbarui langsung di DOM dari listener (bukan state React tiap frame), `pointer-events: none`, dan disembunyikan saat layar penuh terbuka. Garis disembunyikan saat kartu diciutkan.
6. **Target per langkah** (`TutorialCardView.pointers`, dari `tutorial.ts`): `flows` laut di depan dermaga contoh lalu jalan kota, `gate` gate contoh dan jalan kota, `exportUse` kedua CY, `assign` alat yang tiba tetapi belum ditugaskan, atau saat alat itu dipilih tempat tugasnya (dermaga, CY yang belum punya alat yard, pool), `shipArrives` kapal kontrak dan tugboat yang menjemput, `work` HMC yang ditugaskan di dermaga lalu kapal yang ditarik keluar, `finish` kapalnya bila masih di peta. Titik tanah dari data contoh hanya ada bila peta punya data contoh.
7. **Langkah jalan.** Selesai bila ada jalan satu arah dan `planPathProblems` (masalah path dermaga, CY, dan gate pada rencana tanpa draft, `ui/design.ts planPathProblemCountOf`) nol. Judul kartu menyebut ruas yang aktif (`ROAD_STRETCH_TEXT`), dan baris data menulis "Ruas A dari 4".
8. **Test.** `tests/tutorialLayout.test.ts` (kedua peta di sim: rencana diterima tanpa path warning dan sea warning, HMC dan 2 RTG turun di dermaga, RTG cocok di tiap CY, truk melewati jalur CY searah ruas B, kontrak pertama bukan `missed`), `ui/tutorialLayout.test.ts` (bentuk contoh sama dengan fungsi gambar, cocok dan terhalang, ruas, nomor berikutnya, snap 20 px, "Gambarkan untuk saya"), dan `ui/tutorial.test.ts` (judul ruas, target penunjuk).

#### Perbaikan sesi 5: lantai palka dan warna muatan kapal (23 Des 2026)

Aturannya di GDD 3.3.7. Format save tidak berubah.

1. **Lantai palka** (`render/layers/terrain.ts`). Lantai krem yang miring di palka terbuka ternyata dasar laut yang menembus lambung, bukan lantai kapal. Di tampilan 3D, mesh `ground` kini digambar dua kali dengan geometri yang sama: `ground` (bagian tinggi ≥ 0, tanpa stencil) dan `groundUnderwater` (bagian tinggi < 0, `cutBySeaMarks` seperti laut). Keduanya memakai `terrainMaterial(part)`: shader membuang piksel menurut `vTerrainH`, dan `customProgramCacheKey` berbeda per bagian, supaya three.js tidak memakai satu program untuk keduanya. Stencil tidak dipasang di seluruh terrain, karena bukit di depan kapal akan ikut berlubang di balik bidang garis air. Mode desain tetap satu mesh (`ground` dengan warna datar); `groundUnderwater` disembunyikan. Bagian bawah ikut dibangun ulang saat `setTerrain`, dibersihkan saat `dispose`, dan menerima bayangan. Heightmap, kedalaman laut, ukuran palka, dan posisi container tidak berubah: lantai palka tetap di `doubleBottomM` = `stowBaseY` tier 1.
2. **Pemilik container** (`sim/cargo.ts pickOwners`, `rules.json` version 34 `cargoOwners`). Lihat Tugas 18 butir 1. Container di save lama tetap memakai `lineId` lamanya.
3. **Test.** `src/render/layers/terrain.test.ts` (bagian atas tanpa stencil, bagian bawah dengan `WATER_CUT_REF` dan `NotEqualStencilFunc`, cache key berbeda, mode desain, `setTerrain`, `dispose`), `tests/feederModel.test.ts` (lantai palka rata di `doubleBottomM`, seukuran `hatchOpeningM`, sama dengan `stowBaseY` tier 1), `sim/cargo.test.ts` (porsi milik maskapai kapal 75% sampai 90%, paling banyak 3 maskapai lain, awalan kode cocok, seed sama hasil sama, impor dan ekspor, juga muatan kecil).

#### Perbaikan sesi 7: zona buffer CY, spreader, sorotan objek, dan ukuran panel (23 Des 2026, save versi 32)

Aturannya di GDD 3.6.10, 4.3.3, 7.3.11, dan 7.3.12.

1. **Zona buffer CY** (GDD 4.3.3). `rules.json` version 35: `yard.endBufferM` (12,192 m). `YardBlockShape.noEndBuffer?: true` untuk CY per kotak dari save sebelum versi 32.
   - `shared/yard.ts`: `yardEndBufferM(shape, rules)` (0 untuk CY lama dan `noEndBuffer`), `yardShapeSize` dan `yardLengthM(slots, rules)` menambah dua buffer, `yardSize`, `yardSizeProblem`, dan `yardLayout` menguranginya. Slot tetap di tengah panjang blok, jadi buffer sama panjang di kedua ujung.
   - `shared/roadGraph.ts yardLane`: lihat bagian 7, Titik layanan.
   - `sim/yardTraffic.ts`: `rowsBox` memanjang hanya sepanjang row (+ `PATH_CLEAR_M`), jadi jalur truk boleh lewat di zona buffer. Ujung garis truk (`laneEndM`) di tepi blok untuk CY dengan buffer, `lengthM / 2 + RUN_IN_M` untuk yang lain; `laneS` memakai angka yang sama.
   - `shared/plan.ts`: objek baru tidak boleh membawa `noEndBuffer`; resize CY `noEndBuffer` ditolak ("Container yard tanpa zona buffer tidak bisa diubah ukurannya. Bongkar lalu bangun ulang."). `sim/build.ts` menyalin flag itu. `ui/panels/YardPanel.tsx` menulis "Tanpa zona buffer. Bongkar lalu bangun ulang.".
   - Menggambar (`ui/drawRect.ts snapYardLength`) memakai `yardLengthM`, jadi klik kedua tetap menempel per slot dan buffer ikut di panjangnya.
   - Render (`render/models/yardMarkings.ts`): marka `buffer`, kotak arsir kuning (`palette.ts YARD_MARK.buffer`, ukuran garis dari `yard.wheelTrack`) di atas lebar row di tiap zona buffer. Tanda plus tetap hanya di grid slot.
   - Teks peringatan path `noYardIn` dan `noYardOut` (`ui/flowCheck.ts pathProblemText`) menyebut sisi lebar.
   - Contoh tutorial (`tutorial.json` version 2): kedua CY dimulai lebih dekat ke dermaga, dan ruas B menjadi loop satu arah lima potong yang menempel di kedua ujung CY; jalan di tengah antara dua CY dihapus. Rotasi CY mengikuti sisi A-B (jalur truk selalu di kanan arah panjang, `ui/drawRect.ts rectFromSide`), jadi klik ketiga tiap CY contoh ada di kiri garis A-B: rotasinya searah klik 1 ke 2, ujung -1 di dekat dermaga, dan seri antar ujung memilih ujung itu sebagai pintu masuk. Persimpangan ruas A dan C tidak boleh tepat di tengah ujung CY (minimal beberapa meter), karena jalan dua arah yang masuk ke node itu searah panjang CY ikut menentukan arah lajur. Di Batam kelompok CY digeser ke timur agar kaki barat ruas B tetap di daratan. Pool truk digeser agar tetap menempel jalan.
   - Alat bantu test: `oneWayLoop` / `yardLoop` (`sim/testing/terminal.ts`) kini memotong tepat di kedua ujung blok (jalan menempel sisi lebar), lalu memutar lewat sisi seberang. Opsi `reachM` membuat loop berpengumpan: masuk dari jalan `reachM` sebelum ujung awal lewat sisi seberang, turun di ujung awal, naik di ujung akhir, lalu kembali ke jalan `reachM` setelahnya. Dengan begitu, truk yang menunggu masuk berdiri di loop, bukan di jalan utama. Tanpa itu, di terminal sibuk (`tests/terminalFlow.test.ts`) antrean masuk di jalan utama menutup titik gabung truk yang keluar, dan semuanya terkunci. Ruas ujung dari jalan utama ke node masuk hanya ±28 m, lebih pendek dari truk ditambah kotak persimpangan, sehingga truk `through` berhenti di jalan utama.
   - `sim/systems/jobs.ts toYardStop`: truk yang punya vehicle (sedang di jalan) selalu lewat jalan dulu, walau posisinya kurang dari 1 m dari ujung CY (di zona buffer jalan menempel sisi itu). Sebelumnya truk yang baru keluar dan langsung dapat tugas lagi dianggap masih di lajur, sehingga mendapat trip lajur dan vehicle sekaligus. Bila tugasnya lalu dilepas (`giveBackLoad`), vehicle itu tertinggal di jalan dan menahan truk lain.
   - Save versi 32: migrasi 31 ke 32 memberi `noEndBuffer: true` ke semua `yardBlock` yang bukan `legacyLane`; load memeriksa field itu.
2. **Spreader tidak memutar 180 derajat** (GDD 3.6.10, `sim/yardWork.ts startYardHalf`). Sudut spreader di atas target = sudut target yang ditambah kelipatan π yang paling dekat ke sudut spreader sekarang (`nearestYaw`), jadi putarannya paling banyak 90 derajat. RTG yang memindah container antara tumpukan dan truk (keduanya sejajar blok) tidak memutar sama sekali.
3. **Sorotan objek terpilih** (GDD 7.3.11). `bridge/selectionMark.ts`: render (`renderer.ts projectSelection`) menulis posisi layar objek terpilih tiap frame bila berubah (alat, kapal, struktur; `positionOfObject` dan proyeksi `toScreen` yang sama dengan penunjuk tutorial), UI membacanya. Container terpilih tidak diberi penanda. `ui/hud/SelectionMarker.tsx`: ikon pin di atas objek, garis putus-putus dari tepi inspector (`.card.inspector`) ke ikon atau ke panah, dan panah di tepi layar bila objek di luar layar. Hitungan posisinya ada di `ui/screenMarks.ts` (`nearestOnRect`, `edgeSpot`), dipakai bersama `TutorialPointer.tsx`. Warna `--select-mark` (magenta), berbeda dari cincin biru (`--accent`) penunjuk tutorial. Tidak menghalangi klik, disembunyikan saat layar penuh terbuka. Tidak ada state baru di sim atau save.
4. **Ukuran panel tetap** (GDD 7.3.12, `ui/theme.css`). Inspector (`--inspector-h`), kartu kiri langkah awal dan tutorial (`--left-card-h`), kartu tutorial di kolom kanan, panel desain, dan daftar kartu alur di notifikasi (`--flow-list-h`) memakai `height` tetap (bukan `max-height`), dengan isi yang digulir di dalamnya. Layar penuh sudah tetap (atas, bawah, dan lebar dikunci). Notifikasi tetap bertumpuk satu kartu per pesan. Di bawah lebar 760 px: panel selebar layar, inspector pindah ke bawah (tinggi 42vh), kartu kiri dan panel desain di atas (40vh), dan layar penuh mengisi lebar layar.
5. **Test.** `shared/yard.test.ts` (panjang dengan buffer, slot di tengah, `noEndBuffer`), `shared/roadGraph.test.ts` (jalan di sisi panjang tidak melayani, jalan di ujung melayani, tie ke `e = -1`), `tests/yardLane.test.ts` (truk lewat zona buffer, tidak menyentuh row), `tests/yardRules.test.ts` (resize `noEndBuffer` ditolak), `sim/save/serialize.test.ts` (migrasi 31 ke 32), `sim/yardWork.test.ts` (yaw spreader tidak berputar π, `nearestYaw`), `tests/reachStackerModel.test.ts` (spreader sejajar blok ke arah mana pun), `ui/screenMarks.test.ts` dan `bridge/selectionMark.test.ts` (posisi layar dan kanalnya), dan test contoh tutorial di kedua peta.

### Aturan baru GDD yang belum ada di kode (22 Des 2026)

Aturan ini sudah ada di GDD, tetapi kodenya belum diubah.

Kosong: semua aturan di daftar ini sudah dikerjakan (kapal pengirim alat di sesi 4, panjang jalan minimum di save versi 24).
