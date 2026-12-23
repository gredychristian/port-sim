# Panduan Kontribusi

Alur kerja: **buat issue dulu, baru kerjakan perbaikannya.**

## 1. Menulis issue

Saat membuat issue baru di GitHub, pilih template **Bug** atau **Fitur atau peningkatan**. Isinya sudah memakai format di bawah.

Judul ditulis singkat dalam bahasa Indonesia dan langsung menyebut masalah atau fiturnya.
Contoh: `Dasar laut terlihat menembus lantai palka kapal`.

Isi issue memakai dua heading ini:

```md
## Permasalahan

- Apa yang salah atau kurang, dan di mana terlihat.
- Dampaknya ke pemain atau ke game.

## Perbaikan

- Apa yang harus berubah.
- Batasan, misalnya apa yang tidak boleh ikut berubah.
```

- Gunakan list dengan tanda strip (`-`), satu poin per baris.
- Lampirkan screenshot atau video bila masalahnya visual.
- Beri satu atau dua label (lihat bagian 2).

## 2. Label

| Label            | Warna     | Fungsi                                   |
| ---------------- | --------- | ---------------------------------------- |
| `bug`            | `#d73a4a` | Sesuatu tidak berjalan semestinya        |
| `enhancement`    | `#a2eeef` | Fitur baru atau peningkatan              |
| `performance`    | `#fbca04` | FPS, kecepatan simulasi, atau memori     |
| `visual`         | `#c5def5` | Model 3D, warna, marka, animasi          |
| `ui`             | `#bfd4f2` | Panel, HUD, menu, kontrol                |
| `gameplay`       | `#0e8a16` | Aturan, ekonomi, kontrak, alur pelabuhan |
| `tutorial`       | `#5319e7` | Panduan pemain baru                      |
| `docs`           | `#0075ca` | GDD, arsitektur, README                  |
| `playtest`       | `#f9d0c4` | Temuan dari uji coba pemain              |
| `post-mvp`       | `#ededed` | Ditunda ke setelah MVP                   |
| `priority: high` | `#b60205` | Harus beres sebelum rilis berikutnya     |
| `wontfix`        | `#ffffff` | Tidak akan dikerjakan                    |

## 3. Branch

- `main`: versi stabil yang tampil di GitHub Pages. Tidak dikerjakan langsung.
- `dev`: tempat kerja harian. Semua branch issue berasal dari sini.

Format nama branch issue: `jenis/nomor-issue-ringkasan`, huruf kecil, dipisah tanda hubung.

| Jenis     | Dipakai untuk                                  | Contoh                 |
| --------- | ---------------------------------------------- | ---------------------- |
| `fix/`    | Perbaikan bug                                  | `fix/31-lantai-palka`  |
| `feat/`   | Fitur baru atau peningkatan                    | `feat/34-tutorial`     |
| `perf/`   | Performa                                       | `perf/40-indeks-yard`  |
| `docs/`   | Dokumen                                        | `docs/42-update-gdd`   |
| `hotfix/` | Bug darurat di versi rilis, dibuat dari `main` | `hotfix/45-save-rusak` |

## 4. Pull request

- Branch issue di-merge ke `dev` lewat PR yang mencantumkan `Refs #nomor`.
- Rilis dilakukan lewat PR `dev` ke `main`. Cantumkan `Closes #nomor` untuk setiap issue yang selesai, satu per baris, supaya issue tertutup otomatis saat di-merge.
- `hotfix/` di-merge ke `main`, lalu `main` di-merge kembali ke `dev`.
