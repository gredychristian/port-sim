# Credits

## Data peta

Preset peta di `src/data/maps/` dibuat oleh `tools/build-map/` dari sumber berikut. Atribusi yang sama tampil di pojok kanan bawah layar game.

### OpenStreetMap

- Garis pantai, jalan, dan area dermaga: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- Lisensi: [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- File peta di `src/data/maps/*.json` berisi data turunan OSM, jadi file tersebut berlisensi ODbL (bukan GPL-3.0 seperti kode).

### GEBCO

- Kedalaman laut:
  - Surabaya: GEBCO Compilation Group (2026) GEBCO 2026 Grid, dari [download.gebco.net](https://download.gebco.net).
  - Batam: GEBCO Compilation Group (2021) GEBCO 2021 Grid, diambil lewat [ERDDAP Ifremer](https://erddap.ifremer.fr/erddap/griddap/gebco2021.html).
- Data GEBCO boleh dipakai bebas dengan menyebutkan sumbernya ([syarat pemakaian](https://www.gebco.net/data-products/gridded-bathymetry-data)).
- Bila grid yang diunduh dari tahun lain, sesuaikan nama grid di sini dan di field `attribution` pada `tools/build-map/maps/<id>.json`.
