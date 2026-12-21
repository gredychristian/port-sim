# Catatan uji performa

Uji performa minggu 1 (GDD 8.2, `docs/architecture.md` bagian 14 Tugas 6).

## Cara menguji

1. Jalankan `npm run build` lalu `npm run preview`. Angka dari mode dev (`npm run dev`) lebih lambat dan tidak dipakai.
   Penghitung FPS hanya tampil di mode dev, jadi untuk build produksi pakai penghitung FPS bawaan browser (Chrome: DevTools, menu ⋮ > More tools > Rendering > Frame Rendering Stats).
2. Buka `http://localhost:4173/port-sim/?perf=1`.
3. Isi uji: 20.000 container (20 ft dan 40 ft, tumpukan sampai tier 5, warna dari 6 shipping line fiktif) dan 200 truk pengganti di jalur melingkar. Blok yard mengikuti GDD 4.3: tiap row berisi satu ukuran (row 20 ft atau row 40 ft) di grid slot tetap yang sama, celah 40 cm.
4. Catat FPS untuk tiap skenario di tabel di bawah, kira-kira setelah 10 detik:
   - **Jauh**: posisi kamera awal, seluruh yard terlihat.
   - **Dekat**: zoom ke yard sampai beberapa blok memenuhi layar.
   - **Acak**: seperti "Jauh", ditambah tombol "Acak 50 container/detik" menyala, kecepatan 10x.
5. Target: minimal 30 FPS di laptop dengan grafis terintegrasi (contoh Intel Iris Xe). Bila di bawah 30 FPS, catat angkanya agar batas jumlah objek di GDD 8.2 diturunkan.

## Hasil

| Tanggal | Perangkat (CPU, GPU) | Browser | Resolusi | Jauh | Dekat | Acak | Catatan |
|---|---|---|---|---|---|---|---|
| 2026-12-16 | belum dicatat | belum dicatat | belum dicatat | belum diukur | belum diukur | 60 | 20.000 container, 200 truk, acak 50 container/detik aktif |
| 2026-12-16 | belum dicatat | belum dicatat | belum dicatat | 60 | 60 | 60 | Setelah aturan lajur slot (satu ukuran per lajur, 40 ft sekitar 2/3 TEU): 20.000 container (10.106 x 40 ft, 9.894 x 20 ft), 200 truk. |

## Kesimpulan

`?perf=1` mencapai 60 FPS di ketiga skenario (Jauh, Dekat, Acak), juga setelah tata letak yard diubah ke aturan lajur slot (GDD 4.3). Angka ini jauh di atas target 30 FPS, jadi batas jumlah objek di GDD 8.2 tidak perlu diturunkan. Detail perangkat, browser, dan resolusi belum dicatat.

## Model container detail (Tugas 32)

Container sekarang berupa model prosedural dengan dua LOD (`render/models/container.ts`): LOD0 530 segitiga (20 ft) dan 794 (40 ft), hanya untuk sel yard yang lebih dekat dari 150 m ke kamera; sisanya LOD1 (44 segitiga). Yard dibagi per sel 64 x 64 m, jadi sel di luar layar tidak digambar.

Hitungan per frame di `?perf=1` (20.000 container, 200 truk), dari `renderer.info` di Chrome headless (render perangkat lunak, jadi hanya hitungannya yang dipakai, bukan FPS-nya):

| Posisi kamera | Segitiga per frame | Draw call |
|---|---|---|
| Awal (seluruh yard terlihat, semua LOD1) | sekitar 1,14 juta | 259 |
| Dekat di atas yard (sebagian LOD0) | sekitar 1,5 juta | 29 |
| Rendah di antara tumpukan (sebagian LOD0) | sekitar 1,54 juta | 24 |

Sebelumnya container berupa kotak 12 segitiga (sekitar 240.000 segitiga untuk 20.000 container, 2 draw call). FPS di laptop grafis terintegrasi belum diukur: ulangi skenario Jauh, Dekat, dan Acak di atas dan catat hasilnya di tabel Hasil.

## Sesi 30 menit (Tugas 29, GDD 10.5.3)

Kriteria: satu sesi 30 menit berjalan stabil di minimal 30 FPS pada laptop grafis integrasi.

### Cara menguji

1. Buka `https://gredychristian.github.io/port-sim/?fps=1` (atau `npm run build`, `npm run preview`, lalu `http://localhost:4173/port-sim/?fps=1`). Dengan `?fps=1`, penghitung FPS tampil di pojok kiri bawah juga di build produksi.
2. Penghitung menulis: FPS sekarang, rata-rata, FPS terendah (per setengah detik), dan lama sesi. 10 detik pertama (memuat, shader) tidak dihitung, dan jeda saat tab disembunyikan juga tidak dihitung. Muat ulang halaman untuk mulai sesi baru.
3. Mainkan seperti biasa selama 30 menit: bangun terminal, beli alat, terima kontrak, layani kapal, sebagian waktu di 10x. Jangan pindah tab.
4. Setelah 30 menit (penghitung menulis `30:00`), catat rata-rata dan terendah di tabel. Tulis juga isi terminal saat itu (jumlah container di yard, kendaraan, kapal).

### Hasil

| Tanggal | Perangkat (CPU, GPU) | Browser | Resolusi | Peta | Rata-rata | Terendah | Catatan |
|---|---|---|---|---|---|---|---|
| belum diukur | | | | | | | |

Catatan: pengecekan otomatis dengan Chrome headless (tanpa GPU, render perangkat lunak) hanya memastikan tidak ada error di console. Angka FPS-nya tidak dipakai.
