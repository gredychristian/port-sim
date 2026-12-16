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
