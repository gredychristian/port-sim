# tools/geo

Skrip offline untuk terrain peta (GDD 4.1, `docs/architecture.md` subbagian "Terrain"). Skrip ini dijalankan manual dan tidak ikut `npm run build`. Game tidak membaca data geo saat berjalan, hanya heightmap di preset.

## Perintah

```bash
npm run geo:build               # peta kasar Indonesia, lalu semua preset
npm run geo:build -- presets    # hanya preset, dari peta kasar yang sudah ada di src/data/geo/
node tools/geo/preview.ts       # tampilkan preset sebagai teks (bisa diberi id: surabaya batam)
```

Butuh Node 22.18 atau lebih baru (atau Node 23.6+), karena file `.ts` dijalankan langsung tanpa compile.

## Yang dikerjakan

1. Mengunduh sumber ke `tools/geo/cache/` (di-ignore git, cukup sekali):
   - Natural Earth 10m Land (GeoJSON, sekitar 10 MB), untuk peta kasar.
   - NOAA ETOPO 2022 60″ (GeoTIFF). Hanya potongan Indonesia yang dibaca lewat HTTP range, bukan seluruh file 466 MB.
2. Menulis peta kasar 94–142° BT, 12° LS–7° LU ke `src/data/geo/` (sekitar 2,1 MB):
   - `indonesia-coarse-land.geojson`: daratan, garis pantai disederhanakan sekitar 90 m.
   - `indonesia-coarse-elev.bin`: elevasi Int16 (meter), grid 1/30°, baris pertama di utara.
   - `indonesia-coarse.json`: ukuran grid dan sumber data.
3. Mengunduh garis pantai OpenStreetMap untuk area tiap preset (peta + 1,5 km di sekelilingnya) lewat Overpass API, sekali, ke `tools/geo/cache/osm-coast-<id>-<lat>_<lon>.json` (`osm.ts`). Natural Earth terlalu kasar untuk peta 15 km (meleset beberapa kilometer), jadi preset memakai pantai OSM. Bila semua server Overpass sibuk, skrip mencoba server lain dan mengulang beberapa kali.
4. Memotong tiap preset di `presets.json` menjadi heightmap 256 x 256 untuk area 15 x 15 km (`src/shared/terrain/cut.ts`):
   - Pier, jetty, dan tonjolan daratan yang lebih sempit dari 150 m dihapus, supaya pantainya bersih untuk dibangun.
   - Garis pantai digeser noise dengan seed tetap, paling jauh 40 m.
   - Laut −15 m. Darat = elevasi kasar + noise kecil, paling rendah 1,5 m, dengan pantai landai.
5. Menambah satu jalan akses dari titik darat dekat tengah peta ke tepi peta, lalu meratakan tanah di bawahnya (`preset.ts`).
6. Menulis `src/data/maps/<id>.json`.

## Menambah site

Tambahkan baris di `presets.json` (`id`, `name`, `lat`, `lon` titik tengah, `seed`), lalu jalankan `npm run geo:build -- presets`. Cek hasilnya dengan `node tools/geo/preview.ts <id>`. Bila pantai kurang pas, geser titik tengah atau ganti seed. Site baru juga perlu ditambahkan di `src/ui/panels/NewGameScreen.tsx`.

Hasil potongan selalu sama untuk data, titik tengah, dan seed yang sama. Mengganti seed atau titik tengah mengubah garis pantai, jadi save lama di site itu tetap memakai heightmap yang tersimpan di save-nya.

## Atribusi

Natural Earth dan ETOPO berlisensi domain publik. Garis pantai OSM berlisensi ODbL, jadi file preset ikut ODbL dan atribusi OSM wajib tampil di layar game (`attribution` di preset). Semua sumber dicatat di `CREDITS.md`.
