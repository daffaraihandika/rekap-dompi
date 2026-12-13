# Rekap Dompi

Fitur akun memakai Next.js, Supabase Auth, dan PostgreSQL. Antarmuka web memanggil REST API pada origin yang sama.

## Setup database dan autentikasi

1. Gunakan Node.js 22 atau lebih baru. Buka folder proyek dan jalankan `npm ci`.
2. Buat proyek Supabase yang kosong. Buka **SQL Editor**, lalu jalankan isi `supabase/migrations/20261209000000_create_profiles.sql` satu kali. Migrasi ini membuat tabel profil, aturan baca per pemilik, dan trigger yang mengisi profil saat pendaftaran.
3. Salin `.env.example` ke `.env.local` dengan `Copy-Item .env.example .env.local`. Isi `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY` dari dialog **Connect** proyek Supabase. Gunakan kunci **Publishable**. Biarkan `APP_URL=http://localhost:3000` untuk pengujian lokal.
4. Di **Authentication → Sign In / Providers → Email**, aktifkan login email, pendaftaran, dan **Confirm email**. Untuk nilai minimum yang konsisten, atur panjang minimum kata sandi ke 7.
5. Di **Authentication → URL Configuration**, set **Site URL** ke nilai `APP_URL`. Pakai alamat yang sama saat membuka web, termasuk port.
6. Di **Authentication → Email Templates**, ganti isi dua template berikut:

   **Confirm signup**
   ```html
   <p>Konfirmasi alamat email untuk mengaktifkan akun Rekap Dompi.</p>
   <p><a href="{{ .SiteURL }}/verifikasi-email?token_hash={{ .TokenHash }}">Verifikasi email</a></p>
   ```

   **Reset password**
   ```html
   <p>Gunakan tautan ini untuk membuat kata sandi baru Rekap Dompi.</p>
   <p><a href="{{ .SiteURL }}/atur-ulang-kata-sandi?token_hash={{ .TokenHash }}">Atur ulang kata sandi</a></p>
   ```

   Untuk mengirim email ke pengguna di luar tim proyek, siapkan [SMTP khusus di Supabase](https://supabase.com/docs/guides/auth/auth-smtp). Saat deploy, set `APP_URL` dan **Site URL** ke origin HTTPS aplikasi.
7. Jalankan `npm run dev` dan buka `http://localhost:3000`. Daftar, buka tautan verifikasi, masuk, cek halaman Akun, lalu uji keluar dan reset kata sandi.

Jika proyek database dikelola dengan Supabase CLI, terapkan migrasi yang sama lewat `npx supabase link --project-ref REF_PROYEK` dan `npx supabase db push`. Pilih jalur SQL Editor atau CLI untuk migrasi awal agar migrasi tidak diterapkan dua kali.

## Koneksi PostgreSQL untuk backend

Di Supabase, buka **Connect** dan salin URI **Transaction pooler**. Isi `DATABASE_URL` pada `.env.local` dengan URI tersebut dan kata sandi database proyek. Enkode karakter khusus pada kata sandi sebagai URL. Gunakan TLS dengan `sslmode=verify-full`. Variabel ini khusus server.

Untuk database yang sudah menjalankan migrasi sebelumnya, siapkan variabel tersebut dan terapkan migrasi `00005` saat berganti ke versi aplikasi ini. Migrasi menghapus RPC serta trigger aplikasi lama dan mempertahankan tabel, data, serta constraint. Backend memakai peran terbatas dengan RLS setelah mengautentikasi pengguna lewat Supabase Auth. Profil baru dibuat saat pengguna terverifikasi pertama kali mengakses API profil atau Beranda.

## Onboarding dan Beranda

Jika tabel profil sudah ada, jalankan migrasi berikut dari folder `supabase/migrations` secara berurutan di **SQL Editor**:

1. `20261209000001_add_onboarding_completed_at_to_profiles.sql`
2. `20261209000002_create_onboarding_finances.sql`
3. `20261209000003_validate_onboarding_account_names.sql`
4. `20261209000005_move_business_logic_to_nextjs.sql`

Lewati migrasi yang sudah diterapkan. Untuk setup manual lewat SQL Editor, migrasi 00005 bisa langsung dijalankan setelah 00003, baik 00004 sudah diterapkan maupun belum. Jika menggunakan Supabase CLI, biarkan CLI menjalankan urutan migrasi yang tercatat. Proyek baru perlu menjalankan migrasi pembuatan profil terlebih dahulu. Setelah masuk, buka **Mulai mencatat**, **Impor dari Excel**, atau **Lewati dulu**.

Impor mendukung tab dengan header di baris pertama `Item | Outflow | Via | Inflow | Via` dan baris tanggal di kolom Item. Nama akun diambil dari kolom Via. Periksa pratinjau sebelum menyimpan. Batasnya 2 MB dan 5.000 transaksi per file. File yang sama hanya disimpan sekali untuk tiap pengguna.

## REST API

| Metode | Path | Input |
|---|---|---|
| POST | `/api/v1/auth/register` | `displayName`, `email`, `password`, `confirmPassword` |
| POST | `/api/v1/auth/login` | `email`, `password` |
| POST | `/api/v1/auth/logout` | Cookie sesi |
| POST | `/api/v1/auth/forgot-password` | `email` |
| POST | `/api/v1/auth/resend-verification` | `email` |
| POST | `/api/v1/auth/confirm` | `tokenHash` dari email |
| POST | `/api/v1/auth/reset-password` | `tokenHash`, `password`, `confirmPassword` |
| GET | `/api/v1/me` | Cookie sesi atau `Authorization: Bearer <access_token>` |

POST autentikasi berbasis browser memerlukan header Origin yang sesuai `APP_URL`. Request dengan body memakai JSON. Respons sukses berupa `{ data }`, dan respons galat berupa `{ error: { code, message, fields? } }`.

Gunakan `authenticatedApi` dari `@/lib/auth/guard` untuk setiap endpoint privat baru. Guard memvalidasi access JWT melalui Supabase Auth, mensyaratkan email terverifikasi, dan menyediakan client database dengan sesi pengguna untuk penerapan RLS. Browser menerima cookie HttpOnly dan memakai koneksi HTTPS di deploy. Klien eksternal yang memakai Bearer perlu memperoleh dan memperbarui token melalui Supabase Auth. Logout mencabut refresh token sesi browser. Access JWT yang sudah diterbitkan bisa berlaku sampai kedaluwarsa.

## Pemeriksaan

```sh
npm run lint
npm run typecheck
npm run build
```

## Riwayat dan Portofolio

Jalankan `20261210000006_investment_portfolio.sql` setelah `00005` sebelum memakai Riwayat dan Portofolio. Uji terlebih dahulu pada database salinan. Migrasi menandai transaksi lama dengan akun bernama Alokasi Investasi agar bisa ditinjau. Jalankan juga `20261210000007_manage_portfolio_assets.sql` untuk mengaktifkan pengarsipan dan hapus permanen aset.

Buka **Riwayat** untuk mencatat atau memetakan rekening sumber dan aset tujuan dari transaksi impor. Buka **Portofolio** untuk membuat aset dan memasukkan nilai pada tanggal tertentu. Menyimpan nilai di tanggal yang sama memperbarui penilaian hari itu. Beranda menghitung alokasi dalam periode aktif sesuai tanggal mulai pada profil dan kas berdasarkan transaksi terkonfirmasi.

## Sinkronisasi Google Sheets

1. Jalankan migrasi `20261210000008_google_sheets_sync.sql` di Supabase setelah `00007`. Migrasi diperlukan sebelum menjalankan versi aplikasi ini karena penyimpanan transaksi memeriksa koneksi Sheets.
2. Di Google Cloud, aktifkan Google Sheets API, Google Picker API, dan Google Drive API. Buat klien OAuth jenis **Web application** dan masukkan origin `APP_URL` serta redirect URI `APP_URL/api/v1/sheets/oauth`. Konfigurasikan layar persetujuan OAuth dan tambahkan akun Google sebagai pengguna uji jika aplikasi masih dalam mode pengujian. Buat API key untuk Picker. Pada pembatasan **Websites**, tambahkan origin aplikasi dengan akhiran `/*` dan `https://docs.google.com/*`. Pada **API restrictions**, pilih Google Picker API dan Google Drive API.
3. Salin variabel `GOOGLE_*` dari `.env.example` ke `.env.local` dan ke konfigurasi server produksi. Isi nomor project Google Cloud, ID dan secret OAuth, serta API key Picker. Buat dua nilai acak yang berbeda dengan menjalankan perintah berikut dua kali. Isi hasil pertama sebagai `GOOGLE_TOKEN_ENCRYPTION_KEY` dan hasil kedua sebagai `GOOGLE_SHEETS_WORKER_SECRET`. Simpan kunci enkripsi yang sama selama kredensial masih digunakan.

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

4. Aplikasi mencoba sinkronisasi segera setelah transaksi tersimpan atau saat kamu memilih **Coba lagi**. Untuk memproses antrean yang tersisa dan percobaan ulang otomatis di produksi, jadwalkan HTTP **POST** setiap menit ke `/api/internal/sheets` dengan header `Authorization: Bearer <GOOGLE_SHEETS_WORKER_SECRET>`. Pantau status di **Akun saya → Google Sheets**.
5. Gunakan tab transaksi yang mempunyai header `Item | Outflow | Via | Inflow | Via` di A1:E1. Rekap Dompi membaca area ini langsung.
6. Impor XLSX di Beranda, lalu buka **Hubungkan Google Sheets**, beri izin edit pada file asal lewat Picker, dan pasangkan tab yang sudah ada ke tanggal awal masing-masing periode. Hari awal periode juga menjadi pengaturan rekap pada profil. Periksa pratinjau, tautkan kecocokan otomatis, pasangkan baris yang ambigu secara manual, lalu aktifkan koneksi. Baris sumber berformula dilewati saat penautan.
7. Uji catat, edit tanggal ke periode lain, dan hapus di salinan file. Transaksi baru mengisi ruang kosong pada blok tanggal yang sama atau menambah baris di kolom A–E. Untuk periode baru, Dompi meletakkan tab di paling kiri dan memakai format serta dropdown dari tab contoh hingga baris terakhir. Jika format ringkasan G–H dan tabel rekap Dashboard dikenali, Dompi mengisi rumus ringkasan, menambahkan periode ke tabel, dan menyesuaikan rentang grafik arus kas. Saat periode buatan Dompi kosong, Dompi menghapus tab dan entri Dashboard yang dibuatnya jika tab serta entri tersebut bebas dari perubahan manual.

Jika sel transaksi di Google Sheets telah diubah manual, buka pratinjau dan konfirmasikan kembali pasangan sebelum meneruskan perubahan dari Dompi. Jika Google mencabut akses, lakukan **Otorisasi ulang Google** lalu **Coba lagi**. Memutus koneksi menghapus kredensial lokal dan antrean Dompi. Untuk mencabut persetujuan di Google juga, gunakan pengaturan akses pihak ketiga akun Google.

Untuk mengambil perubahan dari tab yang terhubung, buka **Akun saya → Google Sheets → Cek perubahan dari Google Sheets**. Tinjau baris baru, perubahan transaksi tertaut, dan baris yang hilang. Pilih perubahan yang ingin disimpan, lalu tekan **Terapkan pilihan**. Baris yang cocok dengan transaksi Dompi yang belum tertaut perlu dipasangkan lebih dulu. Alokasi investasi baru muncul di antrean tinjauan Portofolio. Penghapusan transaksi dari Dompi memerlukan konfirmasi.

Untuk mulai ulang setelah impor yang keliru, jalankan migrasi `20261211000009_grant_finance_reset.sql` setelah `00008`. Di bagian bawah Beranda, pilih **Hapus semua data keuangan**. Reset menghapus transaksi, akun keuangan, aset dan penilaian, serta riwayat impor milik pengguna yang sedang masuk. Setelah impor ulang, periksa kembali pasangan baris sebelum mengaktifkan sinkronisasi Google Sheets.
