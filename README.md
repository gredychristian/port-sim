# port-sim

Game simulasi terminal container berbasis web (TypeScript + Three.js). Arsitektur: [docs/architecture.md](docs/architecture.md).

## Menjalankan di komputer sendiri

Butuh [Node.js](https://nodejs.org/) versi 20 atau lebih baru.

```bash
npm install      # pasang dependency (sekali, atau saat package.json berubah)
npm run dev      # jalankan dev server, buka alamat yang muncul (biasanya http://localhost:5173)
npm test         # jalankan test (Vitest)
npm run lint     # cek kode dan batas import antar folder (ESLint)
npm run build    # build untuk produksi ke folder dist/
npm run preview  # buka hasil build
npm run format   # rapikan format kode (Prettier)
```

## Kontribusi

Buat issue dulu, baru kerjakan perbaikannya. Format issue, label, nama branch, dan aturan pull request ada di [CONTRIBUTING.md](CONTRIBUTING.md).

## Lisensi

- Kode: GPL-3.0 ([LICENSE](LICENSE)).
- Aset di `assets/`: CC BY-NC 4.0 ([assets/LICENSE](assets/LICENSE)).
- Atribusi pihak ketiga: [CREDITS.md](CREDITS.md).
