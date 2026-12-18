# Pembuat peta (`tools/build-map`)

Skrip ini mengubah data nyata menjadi preset peta game (`src/data/maps/<id>.json`, bentuknya di `docs/architecture.md` bagian 7):

- **Garis pantai, jalan, dan dermaga** dari OpenStreetMap (OSM).
- **Kedalaman laut** dari GEBCO.

Hasilnya memakai meter lokal: titik (0, 0) adalah pojok barat daya peta 15 x 15 km, `x` ke timur, `z` ke selatan.

Skrip hanya dijalankan sekali, di komputer sendiri, setiap kali data peta ingin diperbarui. Game tidak menjalankannya.

## Area peta Surabaya

Kotak 15 x 15 km ini mencakup pelabuhan Gresik dan Terminal Teluk Lamong (sisi barat), Tanjung Perak dan Terminal Petikemas Surabaya (sisi timur), alur pelayaran di Selat Madura, dan Kamal (Madura) di utara. Tiap pelabuhan berjarak sekitar 2 sampai 4 km dari tepi peta.

|                               | Lintang (lat) | Bujur (lon) |
| ----------------------------- | ------------- | ----------- |
| Pojok barat daya (titik 0, 0) | -7,2500       | 112,6300    |
| Pojok timur laut              | -7,1144       | 112,7658    |

Untuk **mengunduh**, pakai kotak yang sedikit lebih besar (tepi sekitar 1 km), supaya garis pantai yang memotong tepi peta ikut terambil utuh:

| Selatan | Barat  | Utara  | Timur   |
| ------- | ------ | ------ | ------- |
| -7,26   | 112,62 | -7,104 | 112,776 |

Di situs dan di file, tulis angka desimal dengan **titik**, bukan koma (contoh `-7.26`).

Angka ini juga dicetak oleh `npm run build-map -- surabaya --bbox`. Pojok peta diatur di `maps/surabaya.json` (field `origin`).

## Area peta Batam

Kotak ini mencakup pesisir utara Pulau Batam: Pelabuhan Batu Ampar di sisi barat teluk tengah, Batam Centre di tenggara, dan Selat Singapura (laut dalam) di sepertiga utara peta. Anchorage ada sekitar 2 km di utara mulut teluk, dan jalur kapal masuk dari tepi utara.

|                               | Lintang (lat) | Bujur (lon) |
| ----------------------------- | ------------- | ----------- |
| Pojok barat daya (titik 0, 0) | 1,1000        | 103,9700    |
| Pojok timur laut              | 1,2357        | 104,1048    |

Kotak unduhan:

| Selatan | Barat  | Utara  | Timur    |
| ------- | ------ | ------ | -------- |
| 1,09    | 103,96 | 1,2457 | 104,1148 |

Batam ada di utara khatulistiwa, jadi semua lintangnya positif. Config ada di `maps/batam.json`, query OSM di `maps/batam.overpass`.

Cara tercepat untuk Batam memakai terminal (PowerShell, dari folder repo), tanpa aplikasi web:

```powershell
# OSM (bila error 429, 502, atau 504, tunggu satu menit lalu ulangi)
curl.exe -A "port-sim-build-map" -o tools/build-map/input/batam-osm.geojson --data-urlencode "data@tools/build-map/maps/batam.overpass" https://overpass-api.de/api/interpreter
# GEBCO 2021 dari server ERDDAP Ifremer, format Esri ASCII
curl.exe -A "port-sim-build-map" -o tools/build-map/input/batam-gebco.asc "https://erddap.ifremer.fr/erddap/griddap/gebco2021.esriAscii?elevation%5B(1.09):1:(1.2457)%5D%5B(103.96):1:(104.1148)%5D"
npm run build-map -- batam
```

Server Overpass menolak permintaan tanpa nama program (error 406), jadi opsi `-A` wajib. Bila GEBCO diambil dari tahun lain (misalnya lewat download.gebco.net), ubah teks GEBCO di `attribution` pada `maps/batam.json` dan di `CREDITS.md`.

## Langkah 1: siapkan folder

1. Pastikan Node versi 22.18 atau lebih baru: jalankan `node -v`. Skrip ini file TypeScript yang dijalankan langsung oleh Node, dan Node lama belum bisa melakukannya.
2. Buat folder `tools/build-map/input/`. Folder ini masuk `.gitignore`, jadi file unduhan mentah tidak ikut di-commit.

## Langkah 2: unduh data OpenStreetMap

Cara termudah lewat browser, memakai Overpass Turbo:

1. Buka <https://overpass-turbo.eu>.
2. Hapus semua teks di editor kiri.
3. Salin seluruh isi file `tools/build-map/maps/surabaya.overpass`, lalu tempel ke editor.
4. Klik **Run** (Jalankan). Tunggu sampai garis-garis muncul di peta kanan. Bila muncul peringatan bahwa datanya besar, pilih tetap lanjut.
5. Klik **Export** (Ekspor), pilih **GeoJSON**, lalu **download**.
6. Simpan file itu sebagai `tools/build-map/input/surabaya-osm.geojson`.

Cara lain lewat terminal (PowerShell, dari folder repo). Hasilnya JSON Overpass, dan skrip juga bisa membacanya:

```powershell
curl.exe -A "port-sim-build-map" -o tools/build-map/input/surabaya-osm.geojson --data-urlencode "data@tools/build-map/maps/surabaya.overpass" https://overpass-api.de/api/interpreter
```

Bila server Overpass sibuk (error 429 atau 504), tunggu beberapa menit lalu coba lagi.

## Langkah 3: unduh data GEBCO

GEBCO memakai aplikasi web "GEBCO Grid Subsetting App". Alurnya: pilih dataset, tentukan kotak area, pilih layer dan format, masukkan ke keranjang (basket), kirim keranjang, tunggu, lalu unduh zip. Nama tombol di bawah bisa sedikit berbeda bila aplikasinya diperbarui.

**A. Buka aplikasi**

1. Buka <https://download.gebco.net>.
2. Saat pertama kali dibuka, muncul petunjuk singkat. Tutup petunjuk itu.

**B. Pilih dataset**

3. Nama dataset yang sedang aktif tampil di layar. Klik nama itu untuk membuka jendela **Select the grid version**.
4. Pilih versi **Global** tahun terbaru (contoh **GEBCO 2026 - Global**), lalu klik **Select**. Versi North Polar dan South Polar hanya untuk daerah kutub.

**C. Tentukan kotak area**

Kotak area tidak perlu digambar. Cara termudah adalah mengetik angkanya:

5. Klik tombol **Select subset options**. Muncul panel **Coordinates**.
6. Isi keempat batas kotak:

   | Batas           | Angka     |
   | --------------- | --------- |
   | Utara (north)   | `-7.104`  |
   | Selatan (south) | `-7.26`   |
   | Barat (west)    | `112.62`  |
   | Timur (east)    | `112.776` |

   Pakai titik sebagai pemisah desimal. Utara bernilai negatif karena Surabaya ada di selatan khatulistiwa. Angka utara (`-7.104`) lebih besar daripada selatan (`-7.26`).

7. Kotak di peta seharusnya pindah ke Surabaya: pantai utara ujung timur Pulau Jawa, di seberang Pulau Madura.

Bisa juga menggambar kotak dengan mouse: tahan tombol **Ctrl** (**Command** di Mac), tekan klik kiri, lalu seret. Tanpa Ctrl, seretan hanya menggeser peta. Setelah itu klik **Select subset options** untuk mengecek dan merapikan angkanya.

**D. Pilih layer dan format**

8. Masih di panel yang sama, centang hanya layer **Bathymetry**. Jangan centang:
   - **Bathymetry (sub ice)**: dasar batuan di bawah es kutub, tidak perlu untuk Surabaya.
   - **Type identifer grid (TID)**: kode sumber data, bukan kedalaman.
9. Di bagian **Formats**, centang **Geotiff (Data)**. Jangan pilih format bertanda **(Image)** (Color map, Hillshade): isinya gambar, bukan angka kedalaman. **NetCDF (Data)** dan **ASCII (Data)** juga bisa dibaca skrip, tapi cukup pilih satu.
10. Klik tombol untuk menambahkan ke keranjang (**Add to basket**).

**E. Kirim keranjang dan unduh**

11. Klik tombol **keranjang (basket)**. Isinya daftar area yang tadi ditambahkan.
12. Kolom email boleh dikosongkan. Kolom itu hanya untuk menerima tautan unduhan lewat email.
13. Kirim keranjang (**Submit**). Aplikasi menampilkan kemajuan prosesnya. Untuk area sekecil ini biasanya hanya beberapa detik sampai beberapa menit.
14. Setelah selesai, muncul tautan unduhan. Klik untuk mengunduh file `.zip`.

**F. Taruh file di folder input**

15. Ekstrak zip. Di dalamnya ada file data dengan nama yang diawali `gebco`, contoh `gebco_2026_n-7.104_s-7.26_w112.62_e112.776.tif`. Mungkin ada juga file dokumen (PDF atau teks); file itu tidak dipakai.
16. Salin file data itu (`.tif`, `.nc`, atau `.asc`) ke `tools/build-map/input/`. Skrip lebih dulu mencari nama dari config (`surabaya-gebco.tif`, juga dengan akhiran `.nc` atau `.asc`). Bila tidak ada, skrip memakai satu-satunya file berawalan `gebco` di folder itu. Karena ada lebih dari satu peta, paling aman ganti nama file itu menjadi `<id>-gebco.<akhiran>`, contoh `surabaya-gebco.tif` atau `batam-gebco.tif`.
17. Lihat tahun di nama file. Bila bukan 2026, ubah teks GEBCO di bagian `attribution` pada `maps/surabaya.json` dan di `CREDITS.md`, contoh menjadi `GEBCO Compilation Group (2025) GEBCO 2025 Grid`.

Bila skrip menolak file NetCDF dengan pesan "NetCDF-4 (HDF5)", unduh ulang dalam format GeoTIFF.

## Langkah 4: jalankan skrip

Dari folder repo:

```bash
npm run build-map -- surabaya
```

Skrip menulis `src/data/maps/surabaya.json` dan mencetak ringkasan (jumlah poligon daratan, jalan, dan ukuran file).

## Langkah 5: cek di game

1. Jalankan `npm run dev` dan buka game.
2. Peta seharusnya menampilkan garis pantai Surabaya, jalan kota berwarna abu-abu gelap, dan laut yang makin gelap makin dalam. Atribusi OSM dan GEBCO tampil di pojok kanan bawah.
3. Bila skrip mencetak peringatan bahwa anchorage atau jalur kapal ada di darat, geser titiknya di `maps/surabaya.json` (field `anchorage` dan `shippingLane`, dalam lat dan lon), lalu jalankan skrip lagi.
4. Commit `src/data/maps/surabaya.json`. File di `input/` tidak perlu di-commit.

## Cara kerja skrip (ringkas)

1. **Proyeksi**: lat/lon diubah ke meter dengan skala tetap yang diukur di tengah peta. Untuk 15 km, selisihnya jauh di bawah 1 m.
2. **Daratan**: di OSM, daratan selalu ada di **kiri** garis pantai. Skrip menyambung potongan garis pantai, memotongnya di tepi peta, lalu menutupnya dengan menyusuri tepi peta berlawanan arah jarum jam. Pulau (cincin tertutup) langsung menjadi poligon. Area dermaga (`man_made=pier`) ikut menjadi daratan.
3. **Jalan**: jalan utama (motorway sampai tertiary) dipotong di tepi peta. Lebarnya dari tag OSM `width`, lalu `lanes` x 3,5 m, lalu tabel `widthByHighwayM` di config.
4. **Penyederhanaan**: titik yang hampir segaris dibuang (toleransi 2 m untuk pantai, 1,5 m untuk jalan) agar file tetap kecil.
5. **Kedalaman**: grid 300 x 300 sel (50 m). Tiap sel laut mengambil nilai GEBCO yang dihaluskan dari 4 titik terdekat. Sel di darat diisi 0. Sel laut yang menurut GEBCO kering diberi kedalaman minimum (`minWaterDepthM`).

Resolusi GEBCO sekitar 460 m per sel, jadi alur pelayaran yang dikeruk dan kolam dermaga tidak terlihat. Kedalaman di peta adalah perkiraan kasar, cukup untuk aturan game.

## Bila ada masalah

| Pesan                                 | Artinya                                        | Yang dilakukan                                                                                                                                         |
| ------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Garis pantai terputus di dalam peta` | Ada garis pantai yang berhenti di tengah peta. | Pastikan kotak unduhan OSM lebih besar dari kotak peta. Bila tetap muncul, buka lokasinya di openstreetmap.org: mungkin data OSM di sana memang rusak. |
| `Tidak ada garis pantai`              | Query OSM tidak mengambil `natural=coastline`. | Ulangi Langkah 2 dengan query dari file `.overpass`.                                                                                                   |
| `GeoTIFF ini berisi gambar berwarna`  | Yang diunduh GeoTIFF gambar.                   | Unduh ulang GEBCO dengan format GeoTIFF data.                                                                                                          |
| `NetCDF-4 (HDF5)`                     | Format NetCDF baru belum didukung.             | Unduh ulang GEBCO dalam GeoTIFF.                                                                                                                       |
| `sel laut di luar file GEBCO`         | Kotak GEBCO lebih kecil dari peta.             | Unduh ulang dengan kotak unduhan di atas.                                                                                                              |

## Lisensi data

- Data OSM: © OpenStreetMap contributors, lisensi ODbL. File peta yang dihasilkan adalah turunan data OSM, jadi ikut berlisensi ODbL dan wajib mencantumkan atribusi.
- Data GEBCO: boleh dipakai bebas dengan atribusi.

Lihat `CREDITS.md` di root repo.
