# GDD Container Terminal

> File ini adalah sumber utama GDD. Claude Doc di claude.ai adalah salinan lama.

## 1. Ringkasan

### 1.1 Judul kerja

1. Nama game ditunda. Kandidat sementara: Portizen.
2. Nama "Port Architect" tidak dipakai karena terlalu mirip Airport Architect.

### 1.2 Pitch satu kalimat

1. Game membangun dan menyimulasikan terminal peti kemas, di mana pemain berperan sebagai perusahaan operator pelabuhan yang membangun terminal impiannya, mengelola keuangan, mengatur keluar-masuk container, dan mengembangkan perusahaannya hingga meraih keuntungan.

### 1.3 Pilar desain

1. **Simulasi realistis, tanpa detail yang merepotkan**: skala, ukuran, dan kecepatan alat mengikuti dunia nyata, sementara jam game dipadatkan (lihat 3.2).
   1. Aset dan dunia berukuran asli (meter, knot, TEU).
   2. Grafis sederhana: low-poly, tanpa tekstur, rendering ringan.
   3. Hal yang terlalu teknis berjalan otomatis, misalnya pengiriman tugboat, pemilihan dermaga (berth allocation), dan gerakan crane saat bongkar muat. Pemain tidak mengendalikannya secara manual.
2. **Empat keputusan inti pemain**:
   1. Upgrade fasilitas dan peralatan.
   2. Manajemen perawatan alat (alat yang tidak dirawat bisa rusak sampai breakdown).
   3. Mengambil kontrak dari shipping line.
   4. Alokasi lapangan (yard): blok mana untuk container apa.
3. **Ekonomi yang nyata**: pemasukan, biaya, dan reputasi terasa nyata.
4. **Kecepatan bongkar muat adalah segalanya**: pemain selalu berpacu dengan kapal yang mengantre di laut atau selat. Hindari antrean kapal, antrean truk, dan yard yang penuh (overload storage).
5. **Bangun, lalu biarkan berjalan otomatis**: pemain merancang dan mengambil keputusan, operasi berjalan sendiri, diganggu event yang masuk akal (lihat 5.5).

### 1.4 Target pemain

1. Target utama: pemain sim PC (Steam), usia 16 sampai 35 tahun, yang suka game membangun dan manajemen.
2. Game yang mereka sukai: Cities: Skylines, Microsoft Flight Simulator, Euro Truck Simulator 2, Transport Fever, Construction Simulator.
3. Penggemar logistik, kapal, dan pelabuhan, termasuk komunitas pekerja pelabuhan di Indonesia.
4. Sesi bermain: 30 sampai 90 menit, bisa dilanjutkan dari save.

### 1.5 Referensi dan pembeda

1. **Airport Architect (Roblox)**: desain dan membangun bandara.
   1. Kekurangan: setelah level 20+ jadi membosankan.
   2. Kekurangan: tidak ada persaingan, hanya room berisi 5 orang.
2. **Cities: Skylines**: city builder realistis dan terbaik saat ini.
   1. Kekurangan: fokus ke kota secara umum, tidak spesifik ke satu area.
3. **Trainz Simulator**: membangun ekosistem kereta sekaligus menjadi simulatornya.
   1. Kekurangan: tidak ada faktor ekonomi, hanya membangun dan simulasi mekanisme yang realistis.
4. **I Am An Air Traffic Controller 4**: simulasi ATC dengan operasi sederhana, pemain fokus mengatur slot.
   1. Kekurangan: hanya sebagai operator, tidak membangun bandara.
   2. Kekurangan: akses pemain terbatas.
5. **Pembeda game ini**: satu-satunya builder yang fokus penuh ke terminal peti kemas, dengan skala nyata, ekonomi, dan persaingan antar terminal.

## 2. Gameplay inti

### 2.1 Core loop

1. **Mulai**: pilih site (awal: Surabaya atau Batam), lalu mulai dengan lahan kosong dan modal awal Rp 1.000.000.000.000 (1 triliun).
2. **Bangun dasar**: dermaga pertama, blok yard, jalan, gate, truk, dan alat bongkar muat pertama.
3. **Ambil kontrak**: terima tawaran kontrak dari shipping line sesuai kapasitas terminal.
4. **Layani kapal**: kapal tiba di anchorage, tugboat berangkat sendiri menjemputnya begitu ada tugboat bebas dan dermaga yang cocok, lalu sandar dan bongkar muat berjalan otomatis. Pemain mengatur alokasi yard dan merawat alat.
5. **Kembangkan**: uang dipakai untuk upgrade peralatan dan kapasitas, sehingga kapal yang lebih besar mau datang (sistem level, unlock item baru).
6. **Setelah MVP**: muncul 2 sampai 3 terminal pesaing di sekitar pemain, dan persaingan ekonomi makin ketat.

Siklus menit ke menit: kapal datang, bongkar muat, container keluar lewat gate, uang masuk, pemain memperbaiki hambatan (bottleneck), lalu membangun lagi.

### 2.2 Tujuan pemain

1. **Jangka pendek**: optimalkan bongkar muat dengan terminal yang masih kecil.
2. **Jangka menengah**: tetap untung walau biaya operasional membesar dan pesaing bermunculan.
3. **Jangka panjang**: pembangunan, alat, dan kegiatan berskala masif, tetap untung walau operasional besar dan jumlah pesaing sudah maksimal.

### 2.3 Kondisi menang dan kalah

1. **Menang**: tidak ada. Permainan terus berjalan dengan tantangan yang makin berat.
2. **Reputasi** (skor 0 sampai 100): turun karena kecelakaan kerja, alat rusak, denda, dan pelayanan lambat. Naik bila kontrak terpenuhi tepat waktu.
3. **Kalah** (hanya di mode Career):
   1. Bangkrut.
   2. Reputasi di bawah 20 selama 3 bulan game berturut-turut, sehingga izin operasi dicabut.
4. **Peringatan**: pemain mendapat peringatan saat reputasi pertama kali turun di bawah 20, dan pengingat tiap bulan game setelahnya.

### 2.4 Mode permainan

1. **Sandbox** (dibuat lebih dulu): permainan berjalan tanpa kalah dan uang tidak habis. Denda, hukuman, dan event acak tetap berjalan.
2. **Career**: mulai dari nol dengan ekonomi penuh. Bisa kalah.
3. Mode operator (mengendalikan alat langsung) adalah game terpisah, di luar dokumen ini.

## 3. Simulasi dan skala

### 3.1 Skala dan satuan

1. Satuan dasar: meter (jarak), knot (kecepatan kapal), km/jam (kendaraan darat), ton (berat), TEU (volume container).
2. 1 unit di engine 3D = 1 meter.
3. Dimensi acuan:
   1. Container 20 ft: 6,06 x 2,44 x 2,59 m (1 TEU). Tingginya selalu 2,59 m.
   2. Container 40 ft: 12,19 x 2,44 x 2,59 m (2 TEU), atau tinggi 2,90 m bila high cube. High cube hanya untuk 40 ft, jadi 20 ft tidak pernah lebih tinggi dari 40 ft.
   3. Kapal feeder: panjang sekitar 150 m, 1.000 sampai 3.000 TEU, draft sekitar 9 m.
   4. Kapal Panamax: sekitar 290 m, 4.000 sampai 5.000 TEU, draft sekitar 12 m.
   5. Kapal Neo-Panamax: sekitar 366 m, 12.000 sampai 15.000 TEU, draft sekitar 15 m.
   6. Kapal ULCV: sekitar 400 m, 20.000 sampai 24.000 TEU, draft sekitar 16 m.
4. Kapasitas container tiap kelas kapal mengikuti kapal asli sebagai acuan, disusun sebagai bay, row, dan tier (di geladak dan di palka). Contoh MVP: feeder sekitar 1.000 TEU, panjang sekitar 147 m, lebar sekitar 23 m.

### 3.2 Waktu dan kecepatan

1. Pilihan kecepatan: pause, 1x, 60x, 300x, dan 1200x. Angkanya adalah kelipatan waktu nyata yang sebenarnya. Game dimulai di 60x (kecepatan bawaan).
2. Skala waktu: 1x = waktu nyata (1 detik nyata = 1 detik game), untuk pemain yang ingin menikmati gerak alat dan kapal dengan kecepatan aslinya. 60x = 1 detik nyata = 1 menit game (1 hari game = 24 menit nyata). 300x = 1 detik nyata = 5 menit game, 1200x = 1 detik nyata = 20 menit game (1 hari game = 72 detik nyata).
3. Contoh: satu kali sandar kapal (12 sampai 24 jam game) selesai dalam 12 sampai 24 menit nyata di 60x, 2 sampai 5 menit di 300x, dan 36 detik sampai 1,2 menit di 1200x.
4. Kecepatan alat dan kendaraan tetap memakai angka nyata (meter per detik). Yang dipadatkan hanya jam game. Satu pengecualian: bongkar muat semua alat angkat (HMC, STS nanti, RTG, reach stacker, dan sejenisnya) 1,2x lebih cepat dari moves per jam acuannya (lihat 3.5), supaya pekerjaan dermaga dan yard tidak terasa lambat. Kecepatan jalan kendaraan dan alat tetap angka nyata.
5. Siklus visual siang dan malam (setelah MVP) mengikuti jam game, jadi satu hari game = 24 menit nyata di 60x.
6. Opsi "siang terus": tampilan selalu siang, tetapi mekanisme malam tetap berjalan.
7. Saat ada hal yang butuh perhatian pemain, kecepatan berapa pun (termasuk 1x) kembali ke kecepatan bawaan 60x: kapal tiba di anchorage, kapal hampir kena denda atau hampir pergi, kapal pergi, tawaran kontrak baru, alat tiba, alat rusak atau kecelakaan, peringatan reputasi, peringatan cuaca, dan dermaga yang tidak bisa dicapai kapal. Game yang sedang pause tetap pause.

### 3.3 Alur container

1. **Impor**: kapal, STS crane, kendaraan internal, yard, gate, truk eksternal pemilik barang.
2. **Ekspor**: truk eksternal, gate, yard, kendaraan internal, STS crane, kapal.
3. **Transshipment**: kapal A, yard, kapal B (tidak lewat gate).
4. **Container Freight Station (CFS)**: gudang untuk pemeriksaan bea cukai dan bongkar/muat barang LCL (kiriman kecil yang digabung dalam satu container).
5. **Container kosong**: belum ada di MVP. Setelah MVP, lihat 9.1.
6. **Campuran ukuran**: container 40 ft menyumbang sekitar 2/3 dari total TEU, sisanya 20 ft. Karena satu container 40 ft = 2 TEU, jumlah container 40 ft dan 20 ft kira-kira sama banyak. Angkanya ada di `rules.json` (`containerMix.teuShare40ft`).
7. **Campuran pemilik container**: satu kapal membawa container beberapa maskapai, seperti di dunia nyata. Sebagian besar milik maskapai kapal itu sendiri (75% sampai 90% dari jumlah container, diacak per kapal), sisanya milik 1 sampai 3 maskapai lain. Berlaku untuk impor dan ekspor, masing-masing diacak sendiri, dan maskapai kapal tetap paling banyak juga di muatan kecil. Warna dan awalan kode container mengikuti pemiliknya. Kontrak, tarif, SLA, dan jumlah TEU tetap milik maskapai kapal. Angkanya ada di `rules.json` (`cargoOwners`).

### 3.4 Kapal dan jadwal sandar

1. Jenis dan ukuran kapal sesuai 3.1.
2. Cara datang:
   1. Kapal dari kontrak yang sudah diambil pemain, tiba di area labuh (anchorage) sesuai jadwal.
   2. Kapal tidak terjadwal (ad hoc) sebagai pemasukan tambahan (setelah MVP).
3. Kapal menunggu di anchorage sampai dijemput tugboat. Pemain hanya menyetujui kontrak: setelah kapal tiba di anchorage, tugboat berangkat sendiri begitu ada tugboat bebas dan dermaga yang cocok. Bila beberapa kapal menunggu, kapal yang paling lama menunggu didahulukan.
4. Pemain harus membeli tugboat, dan jumlahnya membatasi berapa kapal yang bisa dijemput bersamaan (mirip builder hut di Clash of Clans). Satu tugboat hanya bisa menjemput satu kapal dalam satu waktu. Tugboat juga mengantar kapal keluar dari dermaga, dan selama itu tidak bisa menjemput kapal lain.
5. Dermaga dipilih otomatis (berth allocation otomatis): dermaga yang cocok (panjang, dan kedalaman setelah MVP) dan paling cepat kosong. Bila tidak ada dermaga kosong, kapal tetap menunggu di anchorage sampai ada. Bila beberapa dermaga sama-sama kosong, dipilih yang paling dekat ke kapal. Dermaga yang panjang bisa dipakai beberapa kapal sekaligus.
   1. Kapal kontrak hanya dijemput ke dermaga yang punya minimal satu HMC yang ditugaskan ke dermaga itu. Bila belum ada, kapal menunggu di anchorage dan panel kapal menulis alasan "Belum ada HMC yang ditugaskan di dermaga."
   2. Kapal pengirim alat (3.5.4) yang menunggu di anchorage didahulukan dari kapal kontrak saat ada dermaga kosong, supaya alat yang dibutuhkan untuk melayani kapal bisa turun.
   3. Bila kapal kontrak sandar di dermaga tanpa HMC (misalnya dari save lama) dan ada kapal pengirim alat yang menunggu, tugboat menarik kapal kontrak itu kembali ke anchorage. Kapal itu tidak pergi lagi karena batas 24 jam, dan waktu tunggunya yang kedua ikut dihitung terhadap SLA.
6. Waktu tunggu di anchorage dihitung terhadap SLA kontrak. Makin lama kapal menunggu, makin besar risiko penalti dan turunnya reputasi. Bila menunggu lebih dari 24 jam game, kapal pergi mencari pelabuhan lain: kontrak batal, pemain kena penalti, dan reputasi turun. Kapal yang sudah dijemput tugboat tidak pergi lagi. Kapal yang masih menunggu di anchorage memberi notifikasi peringatan 2 jam game sebelum batas tunggu SLA kontraknya habis (lalu kena denda), dan notifikasi bahaya 2 jam game sebelum batas 24 jam (lalu pergi), masing-masing sekali, dengan alasan kapal belum dijemput. Selisih 2 jam itu diatur di data aturan.
7. Aturan sandar: panjang dermaga minimal sepanjang kapal plus jarak aman, dan sisi depannya menghadap air. Di MVP kedalaman air tidak diperiksa: asal sisi depan dermaga menghadap air, kapal bisa sandar. Setelah MVP (9.1), kedalaman air minimal sebesar draft kapal plus margin.

### 3.5 Peralatan

1. Daftar alat:
   1. HMC (harbour mobile crane): crane beroda yang bisa berpindah di dermaga, cocok untuk terminal kecil dan kapal feeder. Crane utama di early game dan MVP.
   2. STS crane (ship-to-shore): crane besar berrel untuk kapal besar, sekitar 25 sampai 35 moves per jam. Dibuka lewat upgrade.
   3. Gantry crane yard: RTG (roda karet) dan RMG (rel), menyusun container di yard. Bentang RTG tetap, tertulis di namanya: RTG 6+1 membentang 6 baris container + 1 jalur truk. RTG hanya bisa ditugaskan ke container yard yang jumlah barisnya **sama persis** dengan bentangnya (RTG 6+1 hanya ke container yard 6 baris); container yard yang lebih lebar atau lebih sempit ditolak dengan alasannya, misalnya "RTG 6+1 butuh CY 6 baris. CY 2 punya 8 baris." Bentang tiap RTG tertulis di data alat, jadi RTG berbentang lain cukup ditambahkan di data. Katalog dan panel detail RTG menulis "Bentang: 6 baris + 1 jalur truk". Bila belum ada container yard yang cocok, katalog memberi peringatan di dekat tombol Beli, tetapi pembelian tetap boleh.
   4. Reach stacker: fleksibel, cocok untuk terminal kecil. Bisa bekerja di container yard dengan jumlah baris dan slot berapa pun. Reach stacker tidak muat di jalur truk, jadi ia bekerja dari luar container yard, di samping jalur truk, dan mengangkat container melewati truk. Karena itu di luar tepi sisi jalur truk harus ada strip kosong selebar 10 m (angka di data aturan) sepanjang container yard. Bila strip itu terisi bangunan atau jalan, reach stacker tidak bisa ditugaskan ke container yard itu dan alasannya ditampilkan. RTG tidak butuh strip ini.
   5. Internal transfer vehicle (truk terminal): angkut container antara dermaga dan yard. Kapasitasnya 2 TEU: satu container 40 ft, atau dua container 20 ft sekaligus (di depan dan belakang chassis).
      1. Dua 20 ft hanya digabung dalam satu truk bila tujuannya sama: saat bongkar, keduanya masuk ke blok yard yang sama; saat muat, keduanya untuk kapal yang sama (dan diambil dari blok yard yang sama, supaya truk cukup berhenti sekali di yard).
      2. Pasangan ditentukan saat truk mendapat tugas, dari container yang sudah siap saat itu (saat bongkar: ada di puncak tumpukan di kapal yang sama, dekat posisi crane). Bila tidak ada pasangan yang siap, truk jalan dengan 1 container dan tidak menunggu.
      3. Container 40 ft selalu sendirian di truk.
      4. HMC tetap mengangkat 1 container per gerakan (tanpa twin-lift). Truk berdiri di bawah crane sampai kedua container naik, lalu baru berangkat. Di yard, alat yard menurunkan atau menaikkan container satu per satu.
      5. Truk eksternal pemilik barang tetap membawa 1 container per truk.
      6. Semua truk terminal berwarna seragam (truk pemilik barang berwarna-warni). Truk yang menganggur pulang ke **pool truk** terdekat yang masih punya tempat, lalu parkir di sana sampai dipanggil tugas berikutnya. Truk yang baru dibeli juga langsung ke pool. Pool truk adalah lapangan beraspal yang digambar pemain seperti container yard (tiga klik, ukuran bebas, bisa diganti namanya). Truk parkir berbaris satu di belakang yang lain di lajur-lajur sepanjang pool (bukan parkir serong atau paralel), semua menghadap ke arah yang sama, yaitu arah sisi pertama yang digambar, sehingga truk selalu keluar dengan maju. Barisan diisi dari depan. Lebar lajur, jarak antar truk, dan jarak tepi diatur di data aturan. Tanpa pool, truk menunggu di tempat tugas terakhirnya selesai.
   6. Straddle carrier: angkut sekaligus menyusun container, tanpa truk.
   7. Forklift: untuk CFS.
   8. Tugboat: menjemput kapal dari anchorage ke dermaga secara otomatis (lihat 3.4).
2. Atribut tiap alat: merek, harga, kecepatan, kapasitas, biaya operasi per jam, umur pakai (life span), kondisi (kesehatan alat).
   1. Kecepatan bongkar muat alat angkat (HMC, STS nanti, RTG, reach stacker, dan sejenisnya) = 1,2x moves per jam model acuannya. Angka 1,2 ada di data aturan dan berlaku sama untuk semua alat angkat. Katalog alat menampilkan angka yang sudah dikali (contoh HMC 25 menjadi 30 moves per jam). Kecepatan jalan alat, truk, truk pemilik barang, tugboat, dan kapal tetap angka nyata.
3. Merek memakai nama plesetan yang lucu, tetapi tiap alat merujuk ke model asli sebagai acuan bentuk dan spesifikasi.
4. Pengadaan alat: alat yang dibeli tidak langsung muncul, tetapi dikirim dengan waktu tunggu.
   1. Alat kecil (truk, reach stacker, forklift): datang lewat darat dari dealer, beberapa unit sekaligus, masuk lewat gate. Alat tidak muncul tiba-tiba di ujung jalan terminal: ia terlihat datang menyusuri jalan kota dari jauh (sekitar 1,5 km, angkanya di data aturan) di lajurnya sendiri, beriringan dengan jarak aman, lalu belok masuk ke jalan terminal dan ke gate.
   2. Alat besar (HMC, RTG, STS): datang lewat laut dengan kapal pengangkut, sandar di dermaga, lalu dibongkar. Butuh dermaga kosong. Satu kapal membawa beberapa alat sejenis sekaligus: RTG 5 sampai 7 unit, HMC atau STS 4 sampai 5 unit. Pesanan yang lebih kecil tetap dikirim. Alat terlihat dengan bentuk aslinya di atas kapal, bukan kotak abu-abu, lalu diturunkan satu per satu ke dermaga, satu alat tiap 1 jam game. Alat yang turun parkir di dermaga di luar jalur truk dan HMC tanpa menumpuk alat lain. Bila tidak ada tempat, alat menunggu di kapal dan panel kapal menyebut alasannya. Panel kapal menampilkan sisa alat dan waktu sampai alat berikutnya turun. Alat yang belum ditugaskan muncul di kartu alur kanan bawah.
   3. Tugboat: datang lewat laut dengan tenaga sendiri.

### 3.6 Lalu lintas dan pathfinding

1. Jalan dibangun pemain dalam satuan meter (panjang dan lebar nyata), bisa satu arah, dua arah (satu lajur tiap arah), atau 4 lajur (dua lajur tiap arah, dengan marka garis ganda utuh yang tegas di tengah dan garis putus-putus di antara dua lajur tiap arah). Jalan 4 lajur selalu dua arah dan paling sempit 14 m (angka di data aturan). Kendaraan memilih lajur yang lebih sepi saat masuk jalan 4 lajur, lalu tetap di lajur itu sampai simpul berikutnya, jadi kedua lajur terisi dan antre berdampingan. Di balik layar, jalan menjadi jaringan jalur (graph).
2. Kendaraan mencari rutenya sendiri dengan A\* di jaringan jalan tersebut. Pemain tidak mengatur rute.
3. Pekerjaan memindahkan container masuk ke antrean tugas (job queue), lalu diberikan ke alat yang kosong dan terdekat.
4. Kemacetan terjadi alami: bila kendaraan terlalu ramai atau terlambat, antrean terbentuk di bawah crane, di blok yard, di persimpangan, dan di gate.
5. Persimpangan memakai sistem reservasi sederhana agar kendaraan tidak saling tabrak dan tidak macet total (deadlock).
6. Peringatan path tidak valid: bila suatu tujuan (dermaga, blok yard, gate, pool truk) tidak tersambung jalan, game memberi peringatan dan menandai lokasinya. Container yard butuh jalan satu arah yang masuk dan jalan satu arah yang keluar (lihat 4.3.3); tanpa itu container yard diberi peringatan dan tidak dipakai.
7. Kapal mencari jalurnya sendiri di grid laut yang dibuat dari heightmap terrain. Kapal tidak boleh melewati daratan, dan jalurnya harus cukup lebar untuk badan kapal. Game mengecek ada jalur dari tepi peta ke tiap dermaga; bila tidak ada, dermaga itu diberi peringatan. Grid laut dihitung ulang setiap kali terrain berubah. Dengan begitu kapal tidak pernah berjalan di atas daratan.
8. Alat di satu rel (HMC di satu dermaga, RTG dan reach stacker di satu blok yard) tidak pernah saling melewati dan selalu menjaga jarak aman. Alat yang benar-benar menganggur (tanpa job, tanpa muatan) tidak menghalangi: ia bergeser minggir dan ikut mendorong alat menganggur berikutnya. Alat yang rusak atau sedang diservis tetap menghalangi. Alat yang terlanjur terlalu dekat menjauh sendiri.
9. Bay sebuah kapal dibagi rata ke HMC siap di dermaga itu menjadi zona berurutan di sepanjang kapal. Tiap HMC mengerjakan zonanya dulu (bongkar, muat, dan tutup palka). HMC yang zonanya sudah habis membantu zona lain bila jalannya aman.
10. RTG dan reach stacker tidak memutar container 180 derajat. Kedua ujung container dianggap sama, jadi spreader hanya berputar seperlunya (paling banyak 90 derajat) untuk menyejajarkan container dengan truk atau tumpukan. RTG yang mengangkat container dari tumpukan ke chassis truk, atau sebaliknya, langsung mengangkat dan menaruhnya tanpa memutar, karena truk berdiri sejajar tumpukan.

### 3.7 Tingkat kedalaman simulasi

1. **Disimulasikan detail**:
   1. Setiap container punya ID, ukuran, berat, asal, tujuan, dan posisi di yard sampai tingkat tumpukan (blok, bay, row, tier).
   2. Setiap gerakan alat dan kendaraan per container.
   3. Dermaga, antrean kapal, dan antrean truk.
   4. Kondisi alat (keausan, kebutuhan perawatan).
   5. Uang masuk dan keluar per transaksi.
2. **Otomatis** (berjalan sendiri, pemain tidak mengendalikan manual):
   1. Pengiriman tugboat, pemilihan dermaga (berth allocation), dan manuver sandar.
   2. Gerakan crane dan kendaraan saat bongkar muat.
   3. Rencana susunan container di kapal (stowage plan).
3. **Disederhanakan**:
   1. Pemeriksaan bea cukai menjadi timer di CFS.
   2. Pekerja melekat ke alat (lihat 9.1).
   3. Gerak kapal di laut memakai pathfinding di grid laut dan fisika sederhana.
4. **Diabstraksi** (tidak terlihat): isi barang di dalam container, harga komoditas, dan ekonomi dunia luar terminal.
5. Render ribuan container tetap ringan dengan instancing.

## 4. Membangun terminal

### 4.1 Lahan dan peta

1. Site awal yang bisa dipilih: Surabaya dan Batam, sebagai titik preset. Memilih titik bebas di peta Indonesia, dengan validasi lokasi, masuk setelah MVP.
2. Terrain dibuat sendiri oleh game, bukan diimpor dari data geo saat bermain. Setiap peta berupa heightmap 256 x 256 titik untuk area 15 x 15 km (sekitar 60 m per titik). Bentuk pantai dan elevasi mirip aslinya secara kasar, tidak harus persis.
3. Sumber bentuk: sekali saja secara offline dibuat peta kasar Indonesia (batas darat dan laut, elevasi resolusi rendah) yang disimpan di repo. Untuk site preset, garis pantainya diambil dari OpenStreetMap karena peta kasar terlalu kasar untuk area 15 km. Pier dan tonjolan sempit dibuang, garis pantainya dihaluskan secara prosedural, lalu hasilnya disimpan di file save. Atribusi sumber data tetap dicantumkan.
4. Area bangun di daratan diratakan otomatis, sehingga bangunan selalu berdiri di permukaan datar.
5. Kedalaman laut diabaikan untuk saat ini: laut dianggap cukup dalam di mana pun.
6. Ukuran area bermain: 15 x 15 km (cukup untuk 2 sampai 3 dermaga besar, anchorage, dan 2 sampai 3 terminal pesaing setelah MVP).
7. Batas area bangun: bangunan harus menempel daratan. Dermaga boleh menjorok ke laut hanya bila tersambung ke darat lewat trestle (jembatan dermaga). Area yang terlalu jauh dari bibir pantai tidak bisa dibangun.
8. Perluasan lahan (setelah MVP). Heightmap sudah disiapkan agar bisa diubah saat bermain:
   1. Reklamasi: menambah daratan di laut, mahal dan lama.
   2. Pengerukan dan kolam dermaga baru: menggali daratan atau laut dangkal menjadi kolam untuk dermaga.
   3. Membeli atau menyewa lahan tambahan di sekitar terminal.

### 4.2 Objek yang bisa dibangun

1. **Sisi laut**: dermaga (quay), area labuh, jalur pelayaran, pemecah gelombang.
2. **Yard**: pemain mengatur alokasi tiap blok (impor, ekspor, transshipment, reefer). Ini salah satu keputusan inti pemain, karena alokasi yang buruk membuat alat bekerja dua kali. Blok reefer (container berpendingin, butuh listrik).
3. **Sisi darat**: gate masuk dan keluar, jalan, pool truk terminal (lihat 3.5.1.5.6), parkir truk, rel kereta (setelah MVP).
4. **Gedung**: kantor terminal, CFS, bengkel alat, pos tugboat, gardu listrik.
5. **Peralatan**: dibeli lalu ditempatkan di dermaga, yard, atau jalan (lihat 3.5).

### 4.3 Aturan penempatan

1. Semua objek memakai ukuran nyata dalam meter, tanpa grid kotak-kotak.
2. Dermaga: pemain menggambar panjang dan lebarnya dalam meter di garis pantai atau di ujung trestle. Dermaga dibagi menjadi lajur, dari sisi air: rel HMC (atau QCC), tempat truk antar dan terima container di bawah crane, lajur lewat untuk truk lain, baris tutup palka, buffer, lalu jalan balik truk di sisi belakang. Tutup palka ditumpuk ke atas (paling tinggi 3), dan bila tumpukannya penuh diletakkan di sampingnya. Karena itu dermaga paling sempit 60 m, supaya selalu muat crane terbesar, lajur truk, tutup palka terbesar, dan jalan truk. Dermaga boleh lebih lebar; sisanya menjadi buffer. Truk yang datang ke dermaga masuk lewat jalan balik, berjalan lurus di lajur lewat lalu berhenti di bawah crane, lalu lurus lagi, putar balik di ujung dermaga, dan keluar lewat jalan balik. Dermaga lama yang lebih sempit dari batas ini tetap menyelesaikan kapal yang sedang sandar, tetapi kapal baru tidak mau sandar sampai dermaganya dilebarkan. Lebar lajur dan batas lebar diatur di data aturan.
3. Blok yard: ukurannya dihitung per kotak, bukan per meter. Lebarnya 6 sampai 10 baris container (row) + 1 jalur truk; batas 6 dan 10 ada di data aturan. Panjangnya kelipatan slot: 1 kotak = 1 slot 40 ft, minimal 1 slot. Di kedua ujung blok (sisi lebarnya) ada **zona buffer** kosong sepanjang satu container 40 ft (12,19 m, angkanya di data aturan), selebar blok. Zona buffer tidak pernah diisi container: truk memakainya untuk masuk dari jalan ke jalur truk dan keluar lagi, jadi tumpukan tidak langsung bertemu jalan raya. Persegi panjang blok dihitung dari jumlah kotak itu ditambah dua zona buffer, tanpa sisa lahan dan tanpa pembulatan ke meter. Label gambar, daftar rencana, dan panel menulis ukurannya sebagai "15 slot × 6 baris + 1 jalur truk". Game menolak ukuran di luar aturan dengan alasan yang jelas. Istilah: **row** adalah garis memanjang blok, searah panjang container. **Lajur slot** adalah satu garis melintang blok, yaitu slot di posisi memanjang yang sama di semua row. Setiap lajur slot hanya berisi satu ukuran: lajur 20 ft atau lajur 40 ft. Ukuran tidak boleh dicampur dalam satu lajur, jadi bila satu slot di lajur itu berisi 20 ft, slot lain di lajur yang sama juga 20 ft, di semua row dan semua tier. Lajur yang bersebelahan boleh beda ukuran. Grid slot tetap dan sama untuk semua lajur: panjang slot = 2 x 20 ft + celah 40 cm, jarak antar slot 40 cm (pitch sekitar 12,92 m memanjang), jarak antar row 2,84 m. Slot di lajur 20 ft berisi dua container 20 ft; slot di lajur 40 ft berisi satu container 40 ft yang diletakkan di tengah slot. Posisi tumpukan tidak pernah bergeser karena beda panjang container. Kapasitas blok yang ditampilkan dihitung dengan tumpukan 5 tier: setiap slot berisi 2 TEU per tier (dua container 20 ft atau satu container 40 ft). Tinggi tumpukan ini diatur di data aturan.

   **Penampang blok** (lebar tetap, diukur dari tepi luar row pertama ke arah luar; angkanya di data aturan, jalur roda diturunkan dari ukuran RTG):

   | Bagian | Jarak |
   |---|---|
   | Jalur truk, muat satu truk | 0 sampai 4,0 m (tengah truk 2,2 m) |
   | Jalur roda RTG sisi truk | 4,1 sampai 5,7 m |
   | Tepi blok sisi truk | 6,0 m |
   | Jalur roda RTG sisi seberang | 0,5 sampai 2,1 m di luar row terakhir, tepi blok di 2,4 m |

   Lebar total = jumlah row × 2,84 m + 8,4 m. Jalur truk ada di sepanjang sisi panjang yang digambar pertama. Truk selalu berdiri di antara row pertama dan kaki RTG, jadi muat di kolong RTG tanpa menyentuh container maupun kaki RTG. Reach stacker bekerja dari luar blok (lihat 3.5.1.4).

   **Truk tertib di satu jalur.** Truk masuk dari satu ujung jalur truk, maju searah panah, berhenti di slotnya, lalu keluar di ujung lain. Truk tidak pernah memotong row container. Ini berlaku untuk truk terminal dan truk pemilik barang. Arahnya mengikuti jalan satu arah: ujung masuk adalah ujung yang paling dekat ke jalan masuk; bila sama dekat, arahnya mengikuti arah jalan di sampingnya, dan bila itu pun tidak memutuskan (misalnya jalan melintang di kedua ujung), ujung masuk adalah ujung tempat container yard mulai digambar. Titik layanan jalan dipilih yang terdekat ke tiap ujung blok, bukan ke tengahnya. Bila titik itu ada di sudut blok, truk berbelok di dalam zona buffer menuju jalur truk, tanpa memotong row container. Tidak ada yang menyalip: truk di belakang menjaga jarak aman lalu lintas dari truk di depannya. Alat yard mendahulukan truk yang paling depan dan sudah berhenti, supaya antrean tidak saling mengunci. Bila container yang dijemput truk terminal untuk dimuat ke kapal tertimbun, semua alat yard di blok itu menganggur, dan tidak satu pun bisa memindahkan container di atasnya (blok penuh, atau satu-satunya tempat kosong terhalang alat lain yang tidak punya ruang untuk minggir), truk tidak menunggu: tugas container itu dikembalikan ke antrean muat, truk jalan dengan muatan yang sudah naik (atau kosong), dan container itu dijemput lagi nanti. Truk terminal yang membawa dua 20 ft ke blok yang sama berhenti sekali, lalu kedua container diturunkan satu per satu ke tumpukannya masing-masing (lihat 3.5.1.5). Truk yang sudah selesai dan tidak punya tugas keluar dari jalur lalu menunggu di samping ujung keluar (atau pulang ke pool truk).

   **Container yard lama** (dari save sebelum aturan ini) tetap memakai tata letak lama sampai dibongkar: jalur alat 15 m di sisi yang digambar pertama, slot di sisa lahannya, dan truk langsung menuju tempatnya di jalur alat. Container di dalamnya tidak bergeser. RTG yang sudah bertugas di sana tetap bekerja dengan bentang lamanya, tetapi penugasan RTG baru mengikuti aturan bentang yang sama persis (3.5.1.3). Container yard lama tidak bisa diubah ukurannya; game menulis alasan "Bongkar lalu bangun ulang". Slot container yard ekspor dibagi menurut urutan kapal: kapal yang sedang sandar dulu, lalu kapal yang datang lebih awal. Truk pemilik barang untuk kapal berikutnya baru dipanggil bila sisa slot (dihitung per ukuran, 20 ft dan 40 ft) masih cukup untuk ekspor kapal sebelumnya yang belum masuk, ditambah sedikit ruang untuk menggali container yang tertimbun. Sirkulasi truk di container yard satu arah: pemain harus membuat jalan satu arah yang masuk ke container yard dan jalan satu arah yang keluar darinya. Keduanya harus menempel di **sisi lebar** (ujung) blok: jalan masuk di satu ujung, jalan keluar di ujung seberangnya. Truk masuk lewat zona buffer di ujung masuk, lurus di jalur truk, lalu keluar lewat zona buffer di ujung keluar. Jalan yang hanya menempel di sisi panjang blok tidak dipakai untuk keluar masuk truk; pemain tetap boleh membangunnya selama tidak menimpa blok. Truk dan alat datang lewat jalan masuk dan pergi lewat jalan keluar. Jalan dua arah yang menyentuh container yard tidak dipakai untuk melayaninya. **Container yard tanpa zona buffer** (dari save sebelum aturan buffer) tetap seperti apa adanya sampai dibongkar: container di dalamnya tidak bergeser, dan ia tetap dilayani jalan satu arah yang menyentuh tepi mana pun. Ukurannya tidak bisa diubah, dan panelnya menulis "Tanpa zona buffer. Bongkar lalu bangun ulang."
4. Jalan: digambar dalam meter dengan snapping ke ujung jalan lain, badan jalan lain (jalan otomatis bercabang di situ menjadi pertigaan atau perempatan), ujung gate, tepi blok yard dan dermaga, trestle, dan jalan kota. Jalan bisa lurus (dua klik: titik awal dan titik akhir) atau melengkung (tiga klik: titik awal, titik sudut tikungan, titik akhir). Tikungan tidak boleh lebih tajam dari jari-jari minimum di data aturan. Jalan punya panjang dan lebar minimum yang realistis, angkanya di data aturan: panjang paling sedikit 10 m (diukur di garis tengahnya) dan lebar 4 sampai 30 m. Mode desain menolak jalan di bawah batas itu dengan alasannya, dan garis pratinjau sudah merah dengan alasan itu sebelum diklik. Semua alat bisa melewati ruas jalan sependek apa pun yang tersambung, termasuk jalan lama di save yang lebih pendek dari 10 m. Marka jalan berhenti di bidang persimpangan.
5. Gedung: ukuran tetap dalam meter, bisa diputar. Gate: truk lewat di sepanjang gate, kedua ujungnya terbuka dan kedua sisinya dibatasi kerb rendah. Bentuknya minimalis: satu atap sayap tipis yang bertumpu pada satu tiang di tengah, dengan pos jaga kaca dan palang di tiap lajur. Jalan hanya boleh menyambung ke ujung gate yang terbuka, lurus segaris dengan gate.
6. Snapping agar mudah merapikan: titik, panjang, dan lebar selalu dibulatkan ke meter. Pengecualian: container yard menempel per kotak. Klik kedua menempel per slot (minimal 1 slot), klik ketiga per row dan tertahan di 6 sampai 10 row, dan kotak slotnya terlihat saat menggambar. Label gambar menulis alat yang cocok menurut katalog, misalnya "6 baris: RTG 6+1 atau reach stacker" atau "8 baris: hanya reach stacker", supaya pemain tahu sebelum membayar. Untuk arah sisi, pemain memilih snap per 15 derajat (bawaan), mengetik sudutnya sendiri (0 derajat = timur, 90 derajat = utara), atau bebas tanpa snap sudut. Jalan yang dimulai dari ujung jalan atau gate juga bisa snap lurus melanjutkannya. Jalan yang menempel ke blok yard, dermaga, trestle, atau jalan kota tetap lurus mengikuti sudutnya, kecuali mode bebas.
7. Batasan:
   1. Dermaga hanya di garis pantai atau tersambung trestle. Panjang sisi depannya menentukan kapal terbesar yang bisa sandar (setelah MVP juga kedalaman di depannya, lihat 3.4.7).
   2. Objek tidak boleh tumpang tindih.
   3. Daratan dianggap datar. Kemiringan diabaikan di MVP.

### 4.4 Alat bantu dan tampilan info

1. Overlay informasi (setelah MVP): kepadatan yard, kemacetan, utilisasi alat, kondisi alat, elevasi daratan.
2. Panel statistik (setelah MVP): grafik pemasukan, biaya, TEU, dan KPI (lihat 5.4).
3. UI builder yang bersih dan mudah dinavigasi.
4. Klik objek untuk melihat detailnya: kapal, alat, dan blok. Panel detail saat container diklik (setelah MVP).

### 4.5 Mode desain (masterplan 2D)

1. Semua pembangunan dilakukan lewat mode desain. Permainan dimulai di tampilan 3D dengan modal awal. Saat ingin membangun, pemain pindah ke mode desain.
2. Mode desain menampilkan peta dari atas dalam 2D, seperti gambar masterplan: garis pantai, elevasi daratan, bangunan yang sudah ada, dan grid ukuran dalam meter. Simulasi tetap berjalan di latar.
3. Pemain menggambar dermaga dan trestle, blok yard (di layar disebut **container yard**), jalan (lurus atau melengkung), dan gate. Gambar ini masih rencana: belum dibangun dan belum membayar.
4. Selama menggambar, game menampilkan ukuran tiap objek, jumlah slot yard, kapal terbesar yang bisa sandar, peringatan aturan (tumpang tindih, di luar area bangun, jalan tidak tersambung), dan total biaya rencana dibandingkan uang yang dimiliki.
5. Pemain bisa mengubah, menghapus, atau membatalkan seluruh rencana sebelum disetujui. Membongkar bangunan yang sudah jadi juga dilakukan di mode desain. Panjang dan lebar dermaga dan container yard (yang sudah jadi maupun yang masih rencana) bisa diubah dengan menarik sisinya. Container yard berubah dengan langkah yang sama seperti saat digambar: per slot memanjang dan per row melintang (6 sampai 10 row). Container yard lama (4.3.3) tidak bisa diubah ukurannya: bongkar lalu bangun ulang. Luas yang bertambah dibayar sesuai harga bangun. Luas yang berkurang mendapat pengembalian sebagian harganya (bagiannya diatur di data harga). Dermaga atau container yard yang sedang dipakai (ada kapal sandar, alat yang ditugaskan, atau container) tidak bisa diubah ukurannya. Saat menggambar atau mengubah ukuran, sisi yang digerakkan menempel ke garis sisi bangunan atau jalan lain yang sejajar di dekatnya, dan garis itu tampil putus-putus sebagai bantuan. Peruntukan blok yard (impor atau ekspor) tidak dipilih saat menggambar: blok baru berperuntukan impor, dan pemain mengubahnya di tampilan 3D dengan mengklik blok itu, tanpa biaya.
6. Tombol **Setujui** (Approve) menjalankan rencana: uang langsung dipotong sebesar total biaya, bangunan langsung muncul, dan pemain tetap di mode desain untuk lanjut merencanakan. Pemain kembali ke tampilan 3D sendiri (tombol Tampilan 3D atau B). Rencana yang melanggar aturan atau melebihi uang tidak bisa disetujui.
7. Setelah MVP: durasi pembangunan. Bangunan yang disetujui menjadi area konstruksi dulu dan baru bisa dipakai setelah waktu tertentu.

## 5. Manajemen dan ekonomi

### 5.1 Sumber pemasukan

1. **Masuk MVP**:
   1. Jasa bongkar muat (stevedoring/THC): tarif per container yang dibongkar atau dimuat, beda untuk 20 ft dan 40 ft.
   2. Jasa penumpukan (storage): tarif per container per hari di yard. Beberapa hari pertama gratis.
   3. Jasa dermaga (dockage/berth fee): biaya sandar per meter panjang kapal per jam.
2. **Setelah MVP** (dibuka lewat progresi):
   1. Demurrage: tarif naik tajam bila container tidak diambil pemiliknya melewati batas waktu.
   2. Jasa pandu dan tugboat per kapal.
   3. Jasa reefer: listrik dan monitoring per container per hari.
   4. Jasa CFS: pemeriksaan, stuffing, dan stripping barang LCL.
   5. Bonus kontrak dari shipping line bila target produktivitas tercapai.

### 5.2 Biaya

Mata uang game adalah Rupiah (Rp). Harga dan tarif dibuat mirip harga asli di Indonesia, tetapi tidak harus persis. Modal awal Rp 1.000.000.000.000 (1 triliun). Angka modal awal ini sementara dan akan dibalans setelah playtest.

1. Biaya bangun: dermaga, yard, jalan, gedung, reklamasi, pengerukan.
2. Biaya beli alat.
3. Biaya operasional: BBM dan listrik alat, gaji (melekat ke alat, lihat 9.1).
4. Biaya perawatan: naik seiring umur alat. Alat yang tidak dirawat lebih cepat rusak.
5. Biaya tetap bulanan (setelah MVP): sewa lahan atau konsesi ke pemerintah, pajak, asuransi.
6. Denda: dari pemerintah (kecelakaan kerja) dan dari shipping line (keterlambatan).
7. Sementara tanpa pinjaman.

### 5.3 Kontrak dan pelanggan

1. Pelanggan utama adalah shipping line fiktif, masing-masing dengan rute, ukuran kapal, dan volume.
2. **Kontrak sekali sandar** (MVP): shipping line menawarkan satu kunjungan kapal (satu kali sandar). Pemain menerima atau menolak sesuai kapasitas terminal. Early game masih sepi, jadi tawaran datang jarang.
3. Isi tawaran: jadwal kedatangan (window sandar), jumlah container bongkar dan muat, tarif, dan SLA.
4. SLA contoh: kapal selesai dilayani dalam waktu tertentu, produktivitas minimal per crane.
5. Penalti keterlambatan dan penurunan reputasi bila SLA dilanggar. Reputasi tinggi membuat tawaran lebih sering dan kapal lebih besar.
6. **Kontrak berjangka** (setelah MVP): kontrak berlaku 6 sampai 12 bulan game, lalu diperpanjang atau pindah ke pesaing.

### 5.4 KPI dan performa

1. Moves per hour, per crane dan per kapal.
2. Berth time: lama kapal di dermaga.
3. Waiting time: lama kapal antre di anchorage.
4. Dwell time (setelah MVP): lama container menginap di yard.
5. Yard occupancy (setelah MVP): persen yard terisi (ideal di bawah 70 sampai 80 persen).
6. Truck turnaround time (setelah MVP): lama truk eksternal dari masuk gate sampai keluar.
7. Throughput TEU per bulan dan per tahun (setelah MVP).
8. Kepuasan pelanggan dan reputasi.

### 5.5 Event dan gangguan

1. Prinsip: event hanya muncul bila kondisinya masuk akal, bukan acak murni.
2. Event di MVP (tingkat mudah):
   1. **Cuaca**: badai, gelombang tinggi, dan angin kencang lebih sering di musim hujan. Crane berhenti bila angin di atas batas aman. Satu-satunya event yang muncul sejak awal permainan.
   2. **Alat rusak dan kecelakaan kerja**: peluangnya naik bila alat tidak dirawat atau sudah tua.
3. Event tidak bisa dimatikan, termasuk di Sandbox.
4. Di Sandbox, denda tetap tercatat tetapi tidak mengurangi uang (uang tak terbatas).
5. Setelah MVP: kelalaian manusia (acak, sangat jarang), lonjakan volume (contoh: menjelang hari raya), dan tingkat kesulitan event yang lebih tinggi.

## 6. Progresi, endgame, dan retensi

### 6.1 Progresi

1. Yang terbuka seiring waktu: fasilitas, alat, lahan, customer (shipping line), dan kapal yang lebih besar.
2. Pemicunya: performa dan level pelabuhan.
3. Usulan tingkat level:
   1. Level 1 sampai 5 (Pelabuhan lokal): kapal feeder, HMC, reach stacker, truk.
   2. Level 6 sampai 10 (Pelabuhan regional): STS crane, RTG, kapal Panamax, kontrak pertama.
   3. Level 11 sampai 20 (Hub nasional): kapal Neo-Panamax, reefer, CFS, pesaing muncul.
   4. Level 21+ (Hub internasional): ULCV, transshipment, RMG, reklamasi besar.
4. Level naik dari gabungan throughput TEU dan reputasi, bukan dari waktu bermain saja.

### 6.2 Kurva tingkat kesulitan

1. **Jam 0 sampai 1**: belajar. 1 dermaga, 1 kapal kecil per hari, tanpa event besar.
2. **Jam 1 sampai 5**: optimasi. Kapal makin sering, yard mulai penuh, pemain belajar menata alur truk.
3. **Jam 5 sampai 15**: tekanan. Kontrak dengan SLA, event cuaca, alat mulai rusak, pesaing pertama muncul.
4. **Jam 15 sampai 50**: skala. Kapal raksasa, banyak dermaga, persaingan merebut kontrak, biaya tetap besar.
5. Prinsip: tiap kenaikan level menambah satu masalah baru, bukan sekadar angka yang lebih besar.

Angka jam masih perkiraan dan akan diuji bersama tester: catat kapan mereka berhenti bermain, lalu beri tantangan baru di titik itu.

### 6.3 Endgame

1. Optimasi: mengejar rekor KPI (moves per hour, berth time terendah).
2. Skenario sulit: badai beruntun, lonjakan volume, krisis keuangan.
3. Rekor pribadi: throughput TEU tertinggi per bulan dan per tahun.
4. Usulan tambahan: membuka terminal kedua di lokasi lain dengan uang dari terminal pertama.

### 6.4 Strategi retensi

1. Prioritas utama (dibuat setelah MVP):
   1. **Masalah baru di tiap tahap**: lihat 6.2. Airport Architect membosankan setelah level 20 karena tidak ada masalah baru.
   2. **Kontrak berjangka**: alasan kembali bermain untuk memperpanjang kontrak atau merebut kontrak baru.
   3. **Pesaing AI**: merebut kontrak bila pelayanan pemain buruk, sehingga terminal yang sudah jadi tetap perlu dijaga.
2. Pendukung:
   1. **Site nyata yang beragam**: tiap site punya bentuk pantai, lahan, dan arus kapal berbeda, sehingga rasanya seperti game baru.
   2. **Leaderboard dan tantangan berkala**: setelah komunitas terbentuk (lihat 6.5).

### 6.5 Konten buatan pemain dan komunitas

1. Berbagi layout terminal lewat file save.
2. Leaderboard menyusul nanti, karena butuh server dan anti-cheat sederhana.
3. Tidak ada dukungan mod.

## 7. Visual dan audio

### 7.1 Gaya visual

1. Low-poly tanpa tekstur. Warna berasal dari material polos (flat color).
2. Rendering siang dan malam tetap ada (lampu sorot dermaga, lampu kendaraan).
3. Warna realistis dan netral seperti di dunia nyata, tidak colorful, karena ini bukan game anak-anak. Contoh: laut biru keabuan, daratan hijau zaitun dan cokelat kusam, beton dan aspal abu-abu, alat kuning atau oranye yang pudar, container dengan 6 sampai 8 warna shipping line fiktif yang kalem. Aturan ini berlaku untuk objek, jalan, terrain, dan laut.
4. Detailing objek dilakukan bertahap setelah terrain baru selesai: container, kapal feeder, HMC, truk dan chassis, tugboat, reach stacker, RTG, lalu dermaga, yard, dan gate. Tetap low-poly, tetapi detail penting harus terlihat dari jarak kamera normal (contoh: corrugation dan pintu container, rumah geladak dan palka kapal, outrigger dan boom HMC, fender dan bollard dermaga). Semua memakai dimensi asli. Upgrade ke grafis HD bisa dilakukan nanti.
5. Animasi minimal tetapi jujur: container benar-benar terlihat diangkat crane dari kapal ke truk, dibawa truk, dan disusun di yard, begitu juga sebaliknya. Tidak ada container yang muncul atau hilang begitu saja.
6. Container di kapal terlihat nyata, baik di geladak maupun di dalam palka: jumlah dan tumpukannya sesuai muatan saat itu, dan berkurang atau bertambah satu per satu saat bongkar muat. Urutan kerja per bay mengikuti praktik nyata: container geladak di atas tutup palka dibongkar dulu, crane mengangkat tutup palka dan menaruhnya di dermaga, lalu mengambil atau memasukkan container di dalam palka. Setelah palka selesai, tutup palka dipasang kembali sebelum container geladak dimuat. Kapal hanya boleh pergi bila semua tutup palka sudah tertutup.
7. Bayangan matahari pada container, alat, kapal, dan bangunan agar tidak terlihat mengambang. Bayangan hanya digambar di area dekat titik pandang kamera, mati sendiri saat kamera jauh dan di mode desain, dan bisa dimatikan untuk laptop yang berat dengan `?shadows=0` di alamat game.
8. Peralihan warna terrain (laut dangkal, pasir, rumput, bukit, beton tanah yang diratakan) halus, tidak bertangga mengikuti grid heightmap. Ini hanya soal tampilan: data heightmap dan aturan daratan di sim tidak berubah.
9. Alat dan kendaraan berdiri di permukaan bangunan di bawahnya (dek dermaga, lantai container yard, jalan, gate, pool truk), bukan di tanah atau terrain, sehingga roda tidak tenggelam. Di luar bangunan mereka berdiri di tanah yang diratakan. Container di container yard dan tutup palka di dermaga juga berdiri di permukaan bangunannya.
10. Marka container yard, sama di tampilan 3D (dekat dan jauh), mode desain, dan pratinjau gambar. Ukuran marka di data model, warnanya di palet. Huruf dibuat dari bentuk sederhana, tanpa font atau tekstur.
    1. Slot container: tanda plus (+) putih di tiap sudut slot, cukup tebal supaya tetap terlihat dari jarak kamera biasa.
    2. Jalur roda RTG: kotak oranye tegas berarsir garis miring, di kedua sisi, sepanjang container yard.
    3. Jalur truk: panah satu arah tiap 25 m, menunjuk arah truk (4.3.3).
    4. Peruntukan: tulisan cat besar **IMP** atau **EXP** di jalur truk, berselang dengan panah dan tidak bertumpuk. Tulisan langsung berganti saat peruntukan diubah. Tidak ada lagi pita warna impor dan ekspor di tepi container yard, juga di mode desain.
    5. Container yard lama tetap memakai marka jalur alat lamanya, tetapi tanda plus dan tulisan IMP/EXP juga berlaku untuknya.

### 7.2 Kamera dan kontrol

1. Kamera dan kontrol seperti Google Earth: zoom dari skala kota sampai skala satu container, putar, dan miringkan.
2. Mouse (sementara, dievaluasi saat playtest): klik kiri lalu seret untuk geser peta, klik kiri tanpa bergerak untuk memilih objek di bawah kursor, klik tengah lalu seret untuk memutar dan memiringkan kamera, scroll untuk zoom ke arah kursor, klik kanan untuk membatalkan pilihan.
3. Keyboard: WASD geser kamera, Q dan E putar, Spasi untuk pause, angka 1, 2, 3, 4 untuk kecepatan 1x, 60x, 300x, 1200x.
4. Kamera awal: game baru mulai di titik mulai milik peta (disimpan di data peta), yaitu daratan dekat pantai dengan laut, garis pantai, dan jalan kota terlihat, sehingga mode desain langsung menampilkan tempat membangun dermaga. Setelah load, kamera langsung ke terminal pemain (tengah semua bangunan).

### 7.3 UI dan HUD

1. Gaya: minimalis seperti Microsoft Flight Simulator, Euro Truck Simulator 2, dan aplikasi web/desktop modern. Tidak norak dan tidak terlihat seperti template AI.
2. Aturan visual:
   1. Huruf sans-serif: Roboto, ikut di file game (tidak diambil dari server font).
   2. Warna lembut dengan kontras rendah, satu warna aksen.
   3. Light mode untuk saat ini. Dark mode setelah MVP.
   4. Ikon sederhana bergaris (outline).
3. Acuan tambahan: Cities: Skylines II untuk tata letak, MarineTraffic untuk overlay data kapal dan peta.
4. Selalu terlihat:
   1. Bar atas: uang, tanggal dan jam game, tombol kecepatan, reputasi. Bar selalu satu baris, juga pada layar 1366 x 768: di bawah lebar 1500 px label tombol menu diringkas menjadi ikon dengan tooltip. Panel, kartu, dan layar penuh selalu mulai di bawah bar.
   2. Notifikasi ringkas di pojok (kapal tiba, alat rusak, peringatan reputasi).
   3. Peringatan alur terminal di kanan bawah, di atas notifikasi: tetap tampil selama alur container (kapal, dermaga, CY, gate) belum lengkap, dan hilang sendiri setelah diperbaiki. Isinya: dermaga, CY impor, CY ekspor, gate, atau jalan yang belum ada; tempat yang belum tersambung jalan (beserta alasannya); dermaga tanpa HMC; CY tanpa RTG atau reach stacker; dan belum ada truk terminal. Kartu yang sama juga menampilkan hambatan kerja: kapal sandar yang masih punya pekerjaan tetapi tidak ada container naik atau turun selama 30 menit game (nama kapal dan alasannya, misalnya menunggu truk terminal, menunggu alat CY, CY impor penuh untuk 40 ft, HMC terhalang alat rusak, angin, atau menunggu ekspor dari truk luar), dan alat yang rusak sampai selesai diperbaiki. Baris hambatan hilang sendiri setelah pekerjaan jalan lagi. Klik satu baris untuk memilih objeknya. Kartu ini bisa diciutkan, dan tidak tampil sebelum pemain membangun apa pun (panduan langkah awal yang memandu).
5. Menu bangun: bilah bawah dengan kategori (laut, yard, jalan, gedung, alat). Alat uji (Kotak uji) hanya ada di build pengembangan, seperti panel dev.
6. Panel kanan: detail objek yang diklik (inspector). Setiap objek (alat, kendaraan, kapal, dermaga, blok yard, gate, gedung) punya nama default berupa jenis objek diikuti nomor urut, bukan merek, misalnya HMC 1, Truk 3, Dermaga 1, Blok Yard 2. Panel menampilkan berurutan: Nama, Jenis objek, lalu Merek. Pemain bisa mengganti nama (rename), dan nama baru tersimpan di save. Panel kapal menampilkan lama sandar dengan label "Durasi sandar" tepat di bawah Status (juga untuk kapal pengirim alat), dan alasan bila kapal belum dijemput tugboat atau pekerjaannya tertahan. Panel HMC, RTG, reach stacker, dan truk menulis apa yang sedang dikerjakan atau ditunggu (misalnya "Menunggu tugas", "Menunggu HMC 2", "Menunggu diangkat di CY 1"). Panel CY ekspor menampilkan jumlah container per kapal tujuan.
7. Layar penuh terpisah: keuangan, kontrak, alat, perawatan alat, dan statistik (setelah MVP).
   1. Layar Alat berupa galeri katalog yang dikelompokkan: Quay Cranes (HMC, nanti STS), Yard Equipment (RTG, reach stacker, nanti RMG dan straddle carrier), Internal Vehicles (truk terminal), dan Tug Services (tugboat). Tiap alat tampil sebagai kartu dengan gambar model 3D-nya, nama, merek, dan harga. Alat yang dipilih tampil di panel detail dengan model 3D yang bisa diputar dan di-zoom (sedang bekerja, misalnya boom HMC berputar), spesifikasi, cara dan lama pengiriman, harga, biaya operasi, jumlah, dan tombol Beli. Pesanan dan armada ada di tab sendiri.
8. Tombol "Laporkan masalah" di layar Game baru dan bar atas: menyalin versi game, peta, mode, tanggal game, browser, dan ukuran layar ke clipboard, lalu mengingatkan pemain untuk melampirkan file save. Tidak ada yang dikirim ke server.
9. Urutan saat game dibuka: video intro (bisa dilewati dengan klik atau tombol), lalu menu utama berisi wordmark Portizen dengan huruf sans dan tombol Play di bawahnya, lalu layar pilih lokasi dan mode game, dengan sakelar Tutorial (7.5, bawaan aktif). Tanpa file video, menu utama langsung tampil.
10. Panel alat dev (hanya build pengembangan) bisa diciutkan menjadi satu bar kecil dan dibuka lagi, supaya tidak menutupi layar saat menguji.
11. **Sorotan objek terpilih.** Memilih objek dari mana pun (nama di notifikasi, kartu alur, daftar alat, daftar perawatan, kontrak, bar atas, daftar bangunan, atau klik di peta) menampilkan ikon penanda di atas objek itu dan garis tipis dari panel info objek ke ikon, selama objek masih terpilih. Bila objek di luar layar, panah kecil di tepi layar menunjuk arahnya. Ikon dan warnanya berbeda dari penunjuk tutorial (7.5.13), supaya keduanya tidak tertukar. Berlaku untuk alat, kapal, dan bangunan.
12. **Ukuran panel tetap.** Setiap jenis panel dan jendela (inspector, kartu, layar penuh, panel desain) punya lebar dan tinggi tetap. Ukurannya tidak berubah karena isinya bertambah, memanjang, atau berkurang; isi yang lebih panjang digulir di dalam panel. Di layar kecil (ponsel) ukuran itu mengikuti layar: lebar penuh layar dan tinggi tetap sebagian layar, tetap tanpa berubah karena isinya.

### 7.4 Audio

1. MVP: belum ada file audio. Kode audio sudah disiapkan: daftar slot suara (musik latar, ambient, klakson kapal, mesin crane, truk, klik UI) dan pemanggilnya di setiap kejadian game. Slot yang kosong tidak berbunyi.
2. Nanti file audio tinggal dimasukkan ke slot tanpa mengubah kode game.
3. Sumber audio: file berlisensi CC0 dari Freesound atau OpenGameArt. Sumber setiap file dicatat di file CREDITS.

### 7.5 Tutorial

1. Tujuan: pemain yang tidak tahu apa-apa soal pelabuhan bisa membangun terminal, membeli alat, mengambil kontrak, dan melayani satu kapal sampai pergi, sambil paham alurnya.
2. Pilihan di layar Game baru: sakelar "Tutorial", bawaan aktif ("Dipandu langkah demi langkah sampai kapal pertama selesai dilayani. Cocok untuk pemain baru."). Saat aktif, kotak "Cara bermain" diringkas menjadi kontrol kamera dan waktu saja. Tutorial mati: game berjalan dengan kartu Langkah awal (10.5.2).
3. Tutorial hanya bagian tampilan: tidak mengubah simulasi, aturan game, atau isi file save. Kemajuannya ikut di autosave, jadi "Lanjutkan" meneruskan tutorial. Autosave lama tanpa data tutorial dan file save dari komputer selalu mulai dengan tutorial mati.
4. Dua jenis kartu:
   1. **Aksi**: selesai sendiri saat dunia game memenuhi syaratnya. Aksi yang sudah dipenuhi lebih awal dilewati.
   2. **Info**: selesai lewat tombol "Lanjut".
5. Isi kartu: nama bab dan progres (contoh "Bangun, 3 dari 8"), judul, isi paling banyak 3 kalimat pendek dengan istilah penting ditebalkan, lalu tombol Lanjut (kartu info), Kembali, Ciutkan, dan "Lewati tutorial" (dengan konfirmasi di dalam kartu). "Kembali" hanya membuka ulang bacaan, tidak membatalkan aksi. Angka di teks (ukuran, jam, batas angin, harga) diambil dari data game.
6. Posisi kartu: kiri di tampilan 3D. Di mode desain dan saat layar penuh terbuka: kanan, di bawah bar atas, di atas lapisan redup. Kartu tidak menutupi panel desain, bilah alat, inspector, atau notifikasi. Tombol yang harus diklik diberi cincin berdenyut (diam bila pemain memilih gerak dikurangi). Tombol ? di bar atas membuka lagi kartu yang diciutkan.
7. Langkah:
   1. **Kenalan**: selamat datang (tugas pemain), dua arah barang (impor: kapal, dermaga, CY impor, truk pemilik barang; ekspor: truk, CY ekspor, kapal; sebagai diagram ikon), dan kontrol (geser, putar, zoom, kecepatan).
   2. **Bangun** (mode desain): buka mode desain (rencana dulu, uang dipotong saat Setujui); dermaga (contoh 10.5.2); dua container yard (lebar harus pas dengan bentang RTG, satu impor dan satu ekspor); gate; jalan, dipandu per ruas (12) dan selesai bila ada jalan satu arah (CY butuh jalan satu arah masuk dan keluar) serta dermaga, container yard, dan gate, yang sudah dibangun atau masih rencana, semuanya tersambung jalan sampai jalan kota; pool truk; Setujui (selesai bila semua bangunan itu ada dan semuanya tersambung jalan; bila belum, kartu menyebut nama tempat dan sebabnya); atur peruntukan satu CY menjadi ekspor di tampilan 3D. Objek yang masih rencana dihitung selesai untuk langkah dermaga sampai pool truk. Bila jumlah baris CY tidak cocok dengan bentang RTG mana pun di katalog, kartu memperingatkan (misalnya "CY ini 8 baris, RTG yang ada membentang 6 baris. Ubah lebarnya, atau pakai reach stacker."), tetapi pemain tetap boleh lanjut.
   3. **Beli alat**: jenis alat (empat kelompok dan tempatnya), lalu beli 1 HMC, 2 RTG (reach stacker juga dihitung), 4 truk terminal, dan 1 tugboat; tiap kartu menulis fungsi alat lalu tempatnya. Langkah menunggu dan menugaskan menampilkan daftar centang per alat (dikirim, tiba, ditugaskan) dengan perkiraan tibanya, alasan bila penugasan ditolak, dan tombol "Masukkan semua truk ke pool" setelah truk pertama ditugaskan. Selama menunggu, kartu info bergantian di bawah daftar: bottleneck, yard penuh, perawatan, dan cuaca.
   4. **Kontrak dan kapal pertama**: apa itu kontrak dan SLA; terima satu tawaran (arti bongkar, muat, TEU, tarif, tunggu maks, sandar maks); kapal datang ke anchorage (hitung mundur, dan alasan bila kapal tertahan); bongkar muat (sisa bongkar dan muat secara langsung, ajakan mengikuti satu container); selesai (hasil kontrak, lama sandar, pemasukan bongkar muat, dan tiga saran berikutnya), dengan tombol "Lanjut bermain" yang menutup tutorial.
8. Tutorial selesai saat ada kontrak yang ditutup dengan hasil selain kapal pergi (5.3): kapal selesai bongkar muat dan ditarik dari dermaga. Bila kapal pergi karena menunggu terlalu lama, kartu menjelaskan sebabnya, lalu tutorial kembali ke langkah kontrak.
9. Tips sesuai keadaan muncul sekali saat terjadi, tanpa menggeser langkah aktif: peringatan cuaca atau crane berhenti karena angin, kapal sandar tetapi pekerjaannya macet (dengan alasannya), dan alat rusak.
10. Percepat: kecepatan kembali ke 60x di setiap kejadian (3.2), jadi di langkah menunggu (alat dikirim, tawaran kontrak, kapal datang) kartu punya tombol "Percepat 1200x" yang muncul lagi setiap kecepatan turun. Saat bongkar muat, kartu menawarkan paling tinggi 300x supaya gerakannya sempat terlihat.
11. Selama tutorial aktif, kartu Langkah awal tidak tampil, dan peringatan alur terminal (7.3.4.3) baru tampil mulai langkah kontrak. Saat tutorial mati, tombol ? tetap membuka Langkah awal, dan kartu itu punya tombol "Mulai tutorial".
12. **Garis contoh** (mode desain):
    1. Tiap peta punya satu tata letak contoh yang pasti jalan (`src/data/tutorial.json`): dermaga 340 x 60 m, dua container yard 15 slot × 6 baris (pas untuk RTG 6+1), gate, jalan selebar 10 m dalam empat ruas, dan pool truk. Kedua container yard berjajar memanjang dari dermaga ke arah gate, dengan celah kosong di antaranya. Ruas A dua arah dari dermaga ke persimpangan. Ruas B satu arah: loop yang memutari kedua container yard dan menempel di kedua ujungnya (sisi lebar). Truk masuk di ujung yang dekat dermaga dan keluar di ujung yang dekat gate (4.3.3). Ruas C dua arah dari persimpangan ke gate, dan ruas D dua arah dari gate ke jalan kota. Contoh ini memakai RTG (6+1 baris).
    2. Untuk langkah bangun yang aktif (dermaga, container yard, gate, jalan, pool truk), bentuk contoh digambar dengan garis putus-putus dan isi transparan warna aksen, plus titik klik bernomor 1, 2, 3. Nomor berikutnya yang harus diklik berdenyut (diam bila pemain memilih gerak dikurangi). Jalan satu arah juga diberi panah arah.
    3. Jalan dipandu per ruas, A sampai D. Judul kartu menyebut ruas yang aktif, contoh "Jalan dari dermaga ke persimpangan".
    4. Saat langkah atau ruas mulai: alat desain yang benar terpilih, dan tampilan desain bergeser serta zoom ke objek contoh. Untuk jalan: satu arah atau dua arah dan lebar 10 m sesuai ruas. Untuk gate: sudutnya.
    5. Klik dalam 20 piksel layar dari titik bernomor menempel tepat ke titik itu, mendahului snap lain. Ini hanya berlaku selama garis contoh tampil.
    6. Tombol kecil di kartu, "Gambarkan untuk saya", menambahkan objek contoh langkah itu ke rencana (untuk jalan: ruas yang aktif). Pemain tetap menekan Setujui sendiri.
    7. Garis contoh hanya saran. Pemain boleh membangun di tempat lain, dan langkah tetap selesai berdasarkan syaratnya. Contoh yang bertumpuk dengan bangunan atau rencana lain disembunyikan. Peta tanpa data contoh: tutorial tetap jalan tanpa garis.
13. **Penunjuk di lapangan**:
    1. Kartu menunjuk tempatnya langsung di peta: penanda berdenyut di target dan garis tipis dari kartu ke target. Bila target di luar layar, panah kecil di tepi layar menunjuk arahnya.
    2. Saat langkah berganti, kamera bergeser halus ke target sekali saja, lalu pemain bebas menggerakkan kamera. Tombol "Lihat lokasi" di kartu mengulanginya.
    3. Target per langkah: laut lalu jalan kota (Dua arah barang), gate dan jalan kota tempat truk pemilik barang datang (Taruh gate), kedua container yard (peruntukan), alat yang baru tiba lalu tempat tugasnya, kapal di anchorage, tugboat yang menjemput, HMC yang bekerja, lalu kapal yang berangkat.
    4. Penanda disembunyikan saat layar penuh (Alat, Kontrak, dan lainnya) terbuka, dan tidak menghalangi klik.

## 8. Teknis

### 8.1 Platform dan tech stack

1. Platform: web (browser). Jangka panjang: desktop/Steam lewat Tauri.
2. Stack:
   1. Bahasa: TypeScript.
   2. Build tool: Vite.
   3. Render 3D: Three.js, dengan InstancedMesh untuk ribuan container.
   4. Simulasi: Web Worker sejak awal, dengan tick tetap. Komunikasi memakai library Comlink.
   5. UI: HTML/CSS di atas canvas, dengan React.
   6. Test: Vitest untuk logika simulasi.
   7. Hosting: GitHub Pages.
3. Alur data: worker menjalankan simulasi, lalu tiap tick mengirim snapshot (posisi kendaraan, kapal, container, uang) ke thread utama. Thread utama hanya menggambar dan mengirim perintah pemain ke worker.
4. Aset 3D: model low-poly dibuat oleh Claude secara prosedural di kode Three.js (gabungan bentuk dasar yang di-merge agar cocok untuk instancing), dengan 2 tingkat LOD. Ukuran mengikuti dimensi nyata di 3.1. Saat pengembangan ada halaman galeri aset (?gallery) untuk meninjau bentuk tiap model.

### 8.2 Target performa

1. Spesifikasi minimum: laptop dengan grafis terintegrasi (contoh Intel Iris Xe) bisa memainkan.
2. FPS minimal 30.
3. Usulan batas jumlah objek:
   1. Container di yard: 20.000 (setara terminal menengah).
   2. Kendaraan bergerak bersamaan: 200.
   3. Kapal di area peta: 20.
   4. Alat besar (crane): 40.

Angka di atas belum diuji. Uji performa dilakukan di minggu pertama: tampilkan 20.000 container dengan instancing di laptop target. Bila di bawah 30 FPS, angkanya diturunkan.

4. Target 30 FPS berlaku dengan bayangan menyala (7.1.7). Bila bayangan membuat FPS turun di bawah 30, resolusi atau area bayangan dikecilkan. Pemain dengan laptop berat bisa mematikannya dengan `?shadows=0`. Hasil uji dicatat di `docs/perf-notes.md`.

### 8.3 Save dan load

1. MVP: save ke file lokal dan load dari file lokal.
2. Setiap file save punya nomor versi. Saat game diupdate, save lama diubah ke format baru lewat fungsi migrasi.
3. MVP: autosave di browser (IndexedDB), satu slot, tiap 2 menit nyata dan saat tab disembunyikan. Layar Game baru menampilkan tombol "Lanjutkan" dengan lokasi dan tanggal game bila ada autosave. Browser menampilkan peringatan saat tab ditutup ketika game berjalan. Autosave yang gagal tidak menghentikan game.
4. Cloud save diperlukan, tetapi metodenya ditentukan bersama sistem online game nanti. Bila rilis di Steam, Steam Cloud bisa dipakai tanpa server sendiri.

### 8.4 Lisensi dan open source

1. Kode: GPL-3.0.
2. Aset (model 3D, audio): CC BY-NC.
3. CLA dipertimbangkan bila mulai ada kontributor.
4. Atribusi wajib untuk data OpenStreetMap (ODbL, garis pantai preset), sumber data peta lain (Natural Earth dan NOAA ETOPO 2022), dan audio pihak ketiga.

## 9. Roadmap setelah MVP

### 9.1 Fitur lanjutan

1. **Prioritas retensi** (lihat 6.4):
   1. Masalah baru di tiap tahap dan progresi level penuh.
   2. Kontrak berjangka.
   3. Terminal pesaing AI (2 sampai 3) dan perebutan kontrak.
2. **Operasional**:
   1. Container kosong: setelah dibongkar, pemain memilih menyimpannya di yard atau mengirimnya ke depo luar terminal. Simpan di yard memakan ruang, kirim ke depo luar memakan biaya angkut.
   2. Transshipment, CFS, reefer, dan pemasukan tambahan di 5.1.
   3. Manajemen pekerja: shift kerja, penggajian, dan jumlah pekerja. Sebelum fitur ini ada, membeli alat otomatis menyertakan pekerjanya.
   4. Lonjakan volume dan event yang lebih sulit.
   5. Biaya tetap bulanan: sewa lahan atau konsesi, pajak, asuransi (5.2).
3. **Dunia dan bangunan**: pilih titik bebas di peta Indonesia dengan validasi lokasi, aturan kedalaman air di depan dermaga (3.4.7), reklamasi, pengerukan dan kolam dermaga baru (mengubah heightmap), durasi pembangunan (lihat 4.5).
4. **Sistem**: laporan keuangan bulanan, autosave, cloud save, leaderboard, dark mode.
5. **Info dan statistik**: overlay informasi (4.4), panel dan layar statistik (4.4, 7.3), KPI dwell time, yard occupancy, truck turnaround time, dan throughput (5.4), panel detail saat container diklik (4.4).

### 9.2 Ide yang ditunda

1. Rel kereta api ke yard (intermodal).
2. Terminal otomatis: AGV (kendaraan tanpa sopir) dan crane otomatis sebagai teknologi akhir.
3. Container khusus: barang berbahaya (dangerous goods) dan container oversize.
4. Terminal kedua di site lain.
5. Multiplayer: beberapa pemain sebagai terminal yang bersaing di satu peta.
6. Mode operator (mengendalikan alat langsung) sebagai game terpisah.

Ide di atas baru dipertimbangkan setelah ada masukan pemain.

## 10. Scope MVP

### 10.1 Tujuan MVP

1. Membuktikan core loop seru dimainkan selama 30 menit: bangun terminal, ambil kontrak, layani kapal, rawat alat, dapat uang, upgrade.
2. Skala kecil: satu terminal milik pemain, tanpa pesaing.
3. Pertanyaan yang ingin dijawab: apakah empat keputusan inti (upgrade, perawatan, kontrak, alokasi yard) sudah cukup menarik tanpa fitur lain?

### 10.2 Fitur yang masuk

1. **Mode**: Sandbox dan Career (kalah bila bangkrut atau reputasi di bawah 20 selama 3 bulan game).
2. **Site**: 2 titik preset, Surabaya dan Batam (keduanya wajib ada), dengan terrain heightmap buatan game dan jalur kapal yang tidak menembus daratan.
3. **Bangun** (ukuran nyata dalam meter): lewat mode desain 2D (lihat 4.5), pemain menggambar dermaga (termasuk trestle), blok yard, jalan (lurus atau melengkung), dan gate sebagai rencana, melihat total biaya, lalu menyetujuinya. Uang langsung dipotong dan bangunan langsung jadi.
4. **Alokasi yard**: pemain menentukan peruntukan tiap blok (impor atau ekspor).
5. **Peralatan**: HMC (harbour mobile crane), RTG atau reach stacker, truk internal, tugboat. Alat dikirim setelah dibeli: alat kecil lewat gate, alat besar dan tugboat lewat laut.
6. **Kapal**: 1 ukuran (feeder). Kapal mengantre di anchorage sampai ada tugboat bebas dan dermaga yang cocok, lalu dijemput otomatis (yang paling lama menunggu didahulukan), dan pergi bila menunggu lebih dari 24 jam game. Pemilihan dermaga dan sandar otomatis.
7. **Alur container**: impor dan ekspor container berisi muatan, bongkar muat otomatis.
8. **Lalu lintas**: kendaraan mencari rute sendiri, bisa macet, dan ada peringatan bila path tidak valid.
9. **Kontrak**: terima atau tolak tawaran kontrak sekali sandar dari shipping line.
10. **Perawatan alat**: kondisi alat turun seiring pemakaian, pemain menjadwalkan servis, alat yang tidak dirawat bisa rusak.
11. **Upgrade**: upgrade alat dan kapasitas terminal.
12. **Ekonomi**: mata uang Rupiah, modal awal Rp 1.000.000.000.000 (1 triliun). 3 pemasukan (bongkar muat, penumpukan, jasa dermaga) dan biaya (bangun, beli alat, operasional, perawatan).
13. **Reputasi**: skor 0 sampai 100 dengan peringatan.
14. **Event (mudah)**: cuaca musiman, serta kerusakan dan kecelakaan akibat kurang perawatan. Early game hanya cuaca.
15. **Waktu**: pause, 1x (60 kali waktu nyata, default), 5x, 10x. Tampilan selalu siang.
16. **UI**: HUD minimalis light mode, panel detail objek, layar kontrak dan perawatan.
17. **Audio**: kode dan slot suara siap, file audio diisi nanti.
18. **Save dan load**: file lokal, dan autosave di browser (satu slot, lihat 8.3).

### 10.3 Fitur yang tidak masuk

1. Terminal pesaing dan kontrak berjangka.
2. Kontrol manual yang terlalu teknis: berth allocation manual dan bongkar muat crane manual (tidak akan dibuat sama sekali).
3. Kapal Panamax dan yang lebih besar, STS crane.
4. Siklus visual siang malam.
5. Event kelalaian manusia dan lonjakan volume.
6. Container kosong.
7. Transshipment, CFS, reefer.
8. Shift, jumlah, dan gaji pekerja.
9. Pilih titik bebas di peta Indonesia, aturan kedalaman air di depan dermaga, reklamasi, pengerukan, kolam dermaga baru, durasi pembangunan.
10. Pemasukan tambahan (demurrage, tugboat, reefer, CFS, bonus kontrak).
11. Cloud save, leaderboard.
12. File audio (musik dan efek suara).
13. Grafis HD, dark mode, dan mode operator.
14. Biaya tetap bulanan.
15. Overlay informasi, panel statistik, dan layar statistik.
16. KPI dwell time, yard occupancy, truck turnaround time, dan throughput.
17. Panel detail saat container diklik.

### 10.4 Target

1. Waktu pengembangan: 1 bulan, 15 Desember 2026 sampai 15 Januari 2027.
2. Platform: web (browser desktop).
3. Tester: teman dulu.
4. Aset 3D dibuat oleh Claude sesuai tugas yang diberikan.
5. Rencana mingguan:
   1. Minggu 1 (15 sampai 21 Des): setup repo, Web Worker dan Comlink, peta Surabaya, kamera, uji performa 20.000 container.
   2. Minggu 2 (22 sampai 28 Des): bangun dermaga, trestle, blok yard dan alokasinya, jalan, gate (semua dalam meter).
   3. Minggu 3 (29 Des sampai 4 Jan): kapal feeder, anchorage dan tugboat, berth otomatis, HMC dan alat yard, pathfinding kendaraan, alur container impor ekspor.
   4. Minggu 4 (5 sampai 11 Jan): ekonomi, kontrak, perawatan, upgrade, reputasi, event.
   5. Sisa waktu (12 sampai 15 Jan): HUD, slot audio, save dan load, peta Batam, uji ke teman.

### 10.5 Kriteria selesai

1. Semua fitur di 10.2 bisa dimainkan dari awal sampai akhir tanpa error fatal.
2. Pemain baru bisa membangun terminal pertama dan melayani kapal pertama dalam 10 menit tanpa dibantu. Panduan langkah awal memberi contoh ukuran yang pasti jalan: dermaga 340 x 60 m (muat satu feeder dan satu kapal pengirim alat sekaligus), container yard 15 slot × 6 baris + 1 jalur truk (cocok untuk RTG 6+1 dan reach stacker), jalan lebar 10 m, 1 HMC, 2 alat yard, 4 truk, dan 1 tugboat. Tutorial (7.5, bawaan aktif di Game baru) memandu pemain yang belum tahu apa-apa soal pelabuhan dengan contoh ukuran yang sama sampai kapal pertama selesai dilayani.
3. Satu sesi 30 menit berjalan stabil di minimal 30 FPS pada laptop grafis terintegrasi.
4. Save ke file, tutup browser, lalu load kembali tanpa data hilang.
5. Game bisa dibuka lewat link GitHub Pages dan minimal 3 teman sudah mencoba serta memberi masukan (lewat tombol "Laporkan masalah", dengan file save terlampir).
