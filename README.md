# Executive Insight — Excel → Decision Support

Aplikasi web untuk mengunggah file Excel/CSV. Sistem membaca file tersebut dan mengolahnya menjadi informasi untuk Direksi: ringkasan eksekutif, kinerja vs RKAP, matriks unit, pipeline/uplift, tata kelola, kualitas data, serta **Analis AI** (Claude) yang menyusun keputusan, risiko, dan rencana aksi.

## Menjalankan dengan Docker

```bash
cp .env.example .env          # isi ANTHROPIC_API_KEY untuk mengaktifkan Analis AI
docker compose up -d --build
```

Buka http://localhost:8080. Data hasil analisis tersimpan di volume `insight-data`.

| Variabel | Default | Keterangan |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | Mengaktifkan Analis AI. Tanpa key, analisis berbasis aturan tetap berjalan. |
| `AI_MODEL` | `claude-opus-5-5` | Model Claude. |
| `AI_EFFORT` | `high` | Tingkat penalaran: `low`…`max`. |
| `AI_AUTO_ANALYZE` | `true` | Jalankan analisis AI otomatis setelah unggah. |
| `APP_PASSWORD` / `APP_USER` | – / `direksi` | Proteksi login HTTP Basic (disarankan bila diakses di jaringan). |
| `MAX_UPLOAD_MB` | `25` | Batas ukuran file. |
| `HOST_PORT` | `8080` | Port di host. |

## Cara kerja

1. **Parser format bebas** (`src/analyzer/parse.js`): mencari baris header, menangani sel gabungan, placeholder (`...`, `(diisi)`), angka teks format Indonesia (`1.234,5`), tanggal Excel, baris TOTAL, dan baris catatan.
2. **Lapisan semantik** (`src/analyzer/semantic.js`): mengenali peran kolom (RKAP/target, realisasi, proyeksi, gap, status, PIC, probabilitas, tenggat, unit/area) dalam Bahasa Indonesia & Inggris, kolom periode (`s.d. 27 Nop`, `2026-03`, `Q1`), dan satuan (`Rp M`, `%`, `juta`).
3. **Mesin analisis** (`src/analyzer/analyze.js`): setiap sheet diklasifikasikan sebagai *KPI*, *pipeline*, *tracker*, *deret waktu*, *umum*, atau *referensi*, lalu:
   - status ON TRACK/PERLU PERHATIAN/GAP dihitung ulang (indikator "lebih rendah lebih baik", seperti BOPO dan biaya, ditangani),
   - deteksi proyeksi yang lebih rendah dari realisasi berjalan, rasio yang memburuk, dan data unit yang berupa salinan template,
   - nilai tertimbang pipeline dihitung ulang dengan probabilitas dibatasi 100%, inisiatif tertahan, dan konsentrasi,
   - tenggat yang terlewat dan template yang belum diisi,
   - rekonsiliasi antar-sheet untuk indikator yang sama,
   - skor keandalan data dan rekomendasi tindak lanjut.
4. **Analis AI** (`src/ai.js`): Claude menerima temuan otomatis beserta isi tabel, lalu mengembalikan JSON terstruktur (headline, temuan, keputusan dan opsinya, rencana aksi, peta risiko, pertanyaan rapat, keterbatasan data). Fitur tanya-jawab memakai konteks yang sama (di-cache). Hasil analisis disimpan agar tidak ditagih ulang.

> Saat Analis AI aktif, ringkasan temuan dan isi tabel file dikirim ke Anthropic API.

## Gabung Data (multi-file)

Menu **Gabung Data** menampilkan checklist semua file yang sudah diunggah. Centang minimal 2 file, pilih mode, lalu klik **Gabungkan & Analisis**. Hasilnya satu dataset baru yang dianalisis di semua halaman (ringkasan, kinerja, unit, pipeline, AI, dll.). File baru bisa langsung diunggah dari halaman tersebut (boleh beberapa sekaligus) dan otomatis tercentang.

| Mode | Untuk | Perilaku |
|---|---|---|
| **Konsolidasi (dijumlahkan)** | Entitas berbeda: regional, cabang, anak usaha | Indikator nominal dijumlahkan menjadi "Total gabungan"; rasio (%) = rata-rata tertimbang pendapatan; kontribusi per file ditampilkan. File identik dikecualikan agar tidak terhitung ganda; perbedaan tanggal data diperingatkan. |
| **Bandingkan periode** | Entitas sama, tanggal cut-off berbeda | Snapshot terbaru menjadi angka utama; perubahan realisasi, revisi proyeksi, perubahan status, dan perubahan RKAP antar snapshot dilaporkan; tren per periode tampil di halaman Tren. |

Sistem menyarankan mode secara otomatis (entitas sama + tanggal berbeda → bandingkan periode). Sheet berstruktur sama di beberapa file (pipeline, tracker, dll.) ditumpuk dengan kolom **Sumber File**; skala nilai yang berbeda antar file (Rupiah vs miliar) ditandai kritis. Sumber dataset gabungan dapat diubah kemudian lewat **Ubah sumber**.

File asli disimpan di `/data/files` agar dapat digabung ulang. File yang diunggah sebelum fitur ini tersedia ditandai "unggah ulang" dan perlu diunggah kembali.

API: `POST /api/merge` dengan body `{ "ids": ["…","…"], "mode": "sum" | "compare", "name": "opsional", "replaceId": "opsional" }`.

## Pengembangan lokal

```bash
npm install
npm start                                  # http://localhost:8080
node scripts/smoke.js "file.xlsx"          # lihat hasil analisis di terminal
```

## Akses lewat Internet (Cloudflare Tunnel)

Tidak perlu IP publik atau membuka port router. Wajib isi `APP_PASSWORD` di `.env`:
tanpa password, permintaan dari internet ditolak (403). Setelah 10 kali salah
login dari satu IP, IP itu diblokir selama 15 menit.

| Kebutuhan | Perintah |
|---|---|
| Alamat cepat (acak, `*.trycloudflare.com`, berganti setiap restart) | `docker compose --profile internet up -d`, lalu `docker compose logs tunnel` |
| Alamat tetap di domain sendiri | Buat tunnel di Cloudflare Zero Trust → public hostname ke `http://executive-insight:8080` → isi `TUNNEL_TOKEN` di `.env` → `docker compose --profile internet-domain up -d` |
| Matikan akses internet | `docker compose stop tunnel` (aplikasi lokal tetap jalan) |

Login: user `APP_USER` (default `direksi`), password `APP_PASSWORD`.
