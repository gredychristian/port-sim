# Credits

## Data peta

Terrain di preset peta `src/data/maps/` dibuat oleh `tools/geo/` (`npm run geo:build`) dari sumber berikut. Peta kasar Indonesia disimpan di `src/data/geo/`. Game tidak membaca data geo saat berjalan, hanya heightmap di preset. Atribusi preset tampil di pojok kanan bawah layar game.

### OpenStreetMap

- Garis pantai preset Surabaya dan Batam: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), diambil lewat Overpass API.
- Lisensi: [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- File preset di `src/data/maps/*.json` berisi data turunan OSM, jadi file tersebut berlisensi ODbL (bukan GPL-3.0 seperti kode).

### Natural Earth

- Garis pantai peta kasar Indonesia (`src/data/geo/`): Natural Earth 10m Land, dari [naturalearthdata.com](https://www.naturalearthdata.com/) (salinan di [GitHub nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector)). Tidak dipakai untuk garis pantai preset karena terlalu kasar untuk peta 15 km.
- Lisensi: domain publik ([syarat pemakaian](https://www.naturalearthdata.com/about/terms-of-use/)).

### NOAA ETOPO 2022

- Ketinggian daratan: NOAA National Centers for Environmental Information (2022), ETOPO 2022 Global Relief Model, resolusi 60 arc-second (DOI: [10.25921/fd45-gt74](https://doi.org/10.25921/fd45-gt74)).
- Lisensi: domain publik (data pemerintah Amerika Serikat).
- Kedalaman laut dari ETOPO tidak dipakai. Laut di game selalu 15 m.

## Huruf

### Roboto

- Huruf HUD dan menu: Roboto oleh Christian Robertson (Google), versi variable dari paket npm [`@fontsource-variable/roboto`](https://fontsource.org/fonts/roboto), ikut di build game.
- Lisensi: [SIL Open Font License 1.1](https://openfontlicense.org/). Teks lisensinya ada di `node_modules/@fontsource-variable/roboto/LICENSE`.
