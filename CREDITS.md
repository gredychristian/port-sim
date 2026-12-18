# Credits

## Data peta

Terrain di preset peta `src/data/maps/` dibuat oleh `tools/geo/` (`npm run geo:build`) dari dua sumber berikut. Data kasarnya disimpan di `src/data/geo/`. Game tidak membaca data geo saat berjalan, hanya heightmap di preset. Atribusi yang sama tampil di pojok kanan bawah layar game.

### Natural Earth

- Garis pantai: Natural Earth 10m Land, dari [naturalearthdata.com](https://www.naturalearthdata.com/) (salinan di [GitHub nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector)).
- Lisensi: domain publik ([syarat pemakaian](https://www.naturalearthdata.com/about/terms-of-use/)).

### NOAA ETOPO 2022

- Ketinggian daratan: NOAA National Centers for Environmental Information (2022), ETOPO 2022 Global Relief Model, resolusi 60 arc-second (DOI: [10.25921/fd45-gt74](https://doi.org/10.25921/fd45-gt74)).
- Lisensi: domain publik (data pemerintah Amerika Serikat).
- Kedalaman laut dari ETOPO tidak dipakai. Laut di game selalu 15 m.
