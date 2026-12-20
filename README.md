# Rekap Dompi

Fitur akun memakai Next.js, Supabase Auth, dan PostgreSQL. Antarmuka web memanggil REST API pada origin yang sama.

## Setup database dan autentikasi

1. Gunakan Node.js 22 atau lebih baru. Buka folder proyek dan jalankan `npm ci`.
2. Buat proyek Supabase yang kosong. Isi koneksi PostgreSQL seperti petunjuk di bawah; tabel aplikasi disinkronkan otomatis dari model TypeScript.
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

Struktur aplikasi dibuat otomatis sebelum `npm run dev`, `npm run build`, dan `npm start`. Tidak perlu menjalankan SQL satu per satu. Jalankan perintah npm tersebut saat deploy; `next dev`, `next build`, dan `next start` secara langsung tidak menjalankan sinkronisasi.

## Koneksi PostgreSQL untuk backend

Di Supabase, buka **Connect** dan salin URI **Transaction pooler**. Isi `DATABASE_URL` pada `.env.local` dengan URI tersebut dan kata sandi database proyek. Enkode karakter khusus pada kata sandi sebagai URL. Gunakan TLS dengan `sslmode=verify-full`. Variabel ini khusus server.

## Sinkronisasi skema dari model

Sumber skema adalah `src/db/schema.ts`: tabel, kolom, default, constraint, indeks, sequence, dan kebijakan RLS didefinisikan dengan Drizzle. Tidak ada file SQL, folder migrations, snapshot, atau tabel riwayat migrasi. Drizzle Kit `push` membandingkan model dengan database lalu menerapkan perbedaannya secara langsung. Ubah model tersebut, kemudian jalankan aplikasi atau `npm run db:sync`.

`src/db/access.ts` menyatakan hak akses terkini dan atribut foreign key deferred yang belum didukung model Drizzle. Sinkronisasi menyiapkan role backend, menyelaraskan skema, lalu menerapkan ulang izin akses. Advisory lock menyerialkan proses sinkronisasi yang dijalankan melalui script proyek, termasuk melalui transaction pooler. Drizzle CLI menggunakan koneksi terpisah; seluruh proses bukan satu transaksi atomik. Jika proses terputus, perbaiki kegagalannya dan jalankan ulang sebelum melayani request.

Sinkronisasi hanya mengelola tabel model aplikasi pada schema public; `tablesFilter` di `drizzle.config.ts` diturunkan otomatis dari model. Saat menambah model tabel baru, nyatakan RLS pada model dan tambahkan aturan izin aksesnya di `src/db/access.ts`. Auth dan Storage bawaan Supabase tidak dikelola. Pengaturan provider, template email, redirect URL, dan SMTP tetap melalui dashboard Supabase.

Script tidak menggunakan `--force`. Perubahan yang berpotensi menghapus data atau ambigu seperti rename mungkin memerlukan konfirmasi Drizzle; selesaikan melalui `npm run db:sync` sebelum deployment otomatis. Hindari menganggap rename kolom sebagai penambahan dan penghapusan tanpa memindahkan data terlebih dahulu. Penghapusan tabel dari daftar model tidak otomatis membersihkan tabel yang sudah dikeluarkan dari `tablesFilter`.

Backend tetap memakai query SQL PostgreSQL dan role terbatas dengan RLS setelah autentikasi Supabase Auth. Profil dibuat saat pengguna terverifikasi mengakses API. Untuk TLS `verify-full`, gunakan CA yang dipercaya driver; jika memakai `sslrootcert`, path sertifikat harus tersedia pada mesin deployment.

Pemeriksaan integrasi database: `npm run test:db`. Tes memakai koneksi pada environment server atau `.env.local` dan membatalkan seluruh data uji melalui rollback.

## Onboarding dan Beranda

Skema onboarding disiapkan otomatis dari model. Setelah masuk, buka **Mulai mencatat**, **Impor dari Excel**, atau **Lewati dulu**.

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

Skema Riwayat dan Portofolio, termasuk pengarsipan aset dan urutan alokasi investasi, disiapkan otomatis dari model.

Buka **Riwayat** untuk mencatat atau memetakan rekening sumber dan aset tujuan dari transaksi impor. Buka **Portofolio** untuk membuat aset dan memasukkan nilai pada tanggal tertentu. Menyimpan nilai di tanggal yang sama memperbarui penilaian hari itu. Beranda menghitung alokasi dalam periode aktif sesuai tanggal mulai pada profil dan kas berdasarkan transaksi terkonfirmasi.

## Sinkronisasi Google Sheets

1. Jalankan aplikasi agar sinkronisasi model menyiapkan tabel Google Sheets.
2. Di Google Cloud, aktifkan Google Sheets API, Google Picker API, dan Google Drive API. Buat klien OAuth jenis **Web application** dan masukkan origin `APP_URL` serta redirect URI `APP_URL/api/v1/sheets/oauth`. Konfigurasikan layar persetujuan OAuth dan tambahkan akun Google sebagai pengguna uji jika aplikasi masih dalam mode pengujian. Buat API key untuk Picker. Pada pembatasan **Websites**, tambahkan origin aplikasi dengan akhiran `/*` dan `https://docs.google.com/*`. Pada **API restrictions**, pilih Google Picker API dan Google Drive API.
3. Salin variabel `GOOGLE_*` dari `.env.example` ke `.env.local` dan ke konfigurasi server produksi. Isi nomor project Google Cloud, ID dan secret OAuth, serta API key Picker. Buat dua nilai acak yang berbeda dengan menjalankan perintah berikut dua kali. Isi hasil pertama sebagai `GOOGLE_TOKEN_ENCRYPTION_KEY` dan hasil kedua sebagai `GOOGLE_SHEETS_WORKER_SECRET`. Simpan kunci enkripsi yang sama selama kredensial masih digunakan.

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

4. Aplikasi mencoba sinkronisasi segera setelah transaksi tersimpan atau saat kamu memilih **Coba lagi**. Untuk memproses antrean yang tersisa dan percobaan ulang otomatis di produksi, jadwalkan HTTP **POST** setiap menit ke `/api/internal/sheets` dengan header `Authorization: Bearer <GOOGLE_SHEETS_WORKER_SECRET>`. Pantau status di **Akun saya → Google Sheets**.
5. Gunakan tab transaksi yang mempunyai header `Item | Outflow | Via | Inflow | Via` di A1:E1. Rekap Dompi membaca area ini langsung.
6. Impor XLSX di Beranda, lalu buka **Hubungkan Google Sheets**, beri izin Google, dan pilih spreadsheet asal. Aplikasi mendeteksi tab serta hari awal periode, memasangkan transaksi, dan mengaktifkan sinkronisasi. Transaksi identik dengan jumlah yang sama di kedua tempat dipasangkan satu per satu. Pengaturan manual tersedia di **Pengaturan lanjutan**. Perbedaan data dapat diperiksa lewat **Cek perubahan dari Google Sheets**.
7. Uji catat, edit tanggal ke periode lain, dan hapus di salinan file. Transaksi baru mengisi ruang kosong pada blok tanggal yang sama atau menambah baris di kolom A–E. Untuk periode baru, Dompi meletakkan tab di paling kiri dan memakai format serta dropdown dari tab contoh hingga baris terakhir. Jika format ringkasan G–H dan tabel rekap Dashboard dikenali, Dompi mengisi rumus ringkasan, menambahkan periode ke tabel, dan menyesuaikan rentang grafik arus kas. Saat periode buatan Dompi kosong, Dompi menghapus tab dan entri Dashboard yang dibuatnya jika tab serta entri tersebut bebas dari perubahan manual.

Jika sel transaksi di Google Sheets telah diubah manual, buka pratinjau dan konfirmasikan kembali pasangan sebelum meneruskan perubahan dari Dompi. Jika Google mencabut akses, lakukan **Otorisasi ulang Google** lalu **Coba lagi**. Memutus koneksi menghapus kredensial lokal dan antrean Dompi. Untuk mencabut persetujuan di Google juga, gunakan pengaturan akses pihak ketiga akun Google.

Untuk mengambil perubahan dari tab yang terhubung, buka **Akun saya → Google Sheets → Cek perubahan dari Google Sheets**. Tinjau baris baru, perubahan transaksi tertaut, dan baris yang hilang. Pilih perubahan yang ingin disimpan, lalu tekan **Terapkan pilihan**. Baris yang cocok dengan transaksi Dompi yang belum tertaut perlu dipasangkan lebih dulu. Alokasi investasi baru muncul di antrean tinjauan Portofolio. Penghapusan transaksi dari Dompi memerlukan konfirmasi.

Untuk mulai ulang setelah impor yang keliru, izin reset sudah disiapkan otomatis. Buka **Setting → Data keuangan → Hapus semua data keuangan**, lalu ketik **HAPUS** pada konfirmasi. Reset menghapus transaksi, akun keuangan, aset dan penilaian, serta riwayat impor milik pengguna yang sedang masuk. Setelah impor ulang, hubungkan kembali spreadsheet melalui Google Sheets.

## Pemasangan aplikasi

Rekap Dompi menyediakan manifest dan service worker untuk pemasangan PWA. Buka aplikasi melalui HTTPS atau localhost, lalu pilih **Setting → Aplikasi Rekap Dompi → Pasang aplikasi** ketika browser menawarkan pemasangan. Di Safari iPhone atau iPad, gunakan **Bagikan → Tambahkan ke Layar Utama**.

Saat jaringan terputus, navigasi menampilkan halaman offline dengan tombol **Coba lagi**. Transaksi, autentikasi, dan sinkronisasi membutuhkan internet. Cache service worker hanya berisi halaman offline serta ikon aplikasi.

## Deploy ke Vercel dan CI/CD

1. Login ke Vercel melalui GitHub, pilih paket Hobby, lalu **Add New → Project** dan impor repository `daffaraihandika/rekap-dompi`.
2. Gunakan preset **Next.js**, Root Directory `./`, Node.js **22.x**, Install Command `npm ci`, dan Build Command `npm run lint && npm run build`. Biarkan Output Directory mengikuti preset.
3. Tentukan nama proyek dan alamat produksi, misalnya `https://rekap-dompi.vercel.app`. Jika nama itu sudah digunakan, sesuaikan alamat pada seluruh konfigurasi berikut.
4. Tambahkan environment variables pada lingkungan **Production**. Salin nilai dari `.env.local`, lalu ubah `APP_URL` menjadi origin HTTPS produksi tanpa garis miring terakhir. Variabel yang digunakan adalah `APP_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_PICKER_API_KEY`, `GOOGLE_CLOUD_PROJECT_NUMBER`, `GOOGLE_TOKEN_ENCRYPTION_KEY`, dan `GOOGLE_SHEETS_WORKER_SECRET`. Pertahankan kunci enkripsi Google yang sudah digunakan agar kredensial tersimpan tetap dapat dibaca.
5. Klik **Deploy**. Perintah build menjalankan sinkronisasi skema database yang sudah digunakan proyek. Pastikan `DATABASE_URL` berisi URI pooler Supabase yang dapat diakses dari Vercel.
6. Di Supabase **Authentication → URL Configuration**, ubah **Site URL** ke alamat produksi. Daftarkan alamat redirect produksi yang digunakan aplikasi. Template email yang memakai `{{ .SiteURL }}` akan mengikuti alamat tersebut.
7. Di klien OAuth Google, tambahkan origin produksi pada **Authorized JavaScript origins**, lalu `https://ALAMAT-PRODUKSI/api/v1/sheets/oauth` pada **Authorized redirect URIs**. Pada pembatasan website API key Picker, tambahkan `https://ALAMAT-PRODUKSI/*`. Pertahankan localhost untuk pengembangan lokal.
8. Jika environment variables berubah sesudah deployment, lakukan **Redeploy**. Uji login, simpan transaksi, sinkronisasi Sheets, dan pemasangan PWA.

Workflow `.github/workflows/ci.yml` menjalankan `npm ci`, lint, dan production build pada pull request ke `main` serta push ke `main`. Build CI memakai `next build` langsung sehingga tidak menjalankan hook sinkronisasi database dan tidak memerlukan secret produksi.

Integrasi Git Vercel melakukan deployment produksi otomatis setiap push ke `main`. CI GitHub dan build Vercel berjalan secara terpisah. Gunakan pull request dan wajibkan pemeriksaan **Lint and production build** lewat aturan branch GitHub yang tersedia untuk repository kamu agar perubahan diperiksa sebelum digabungkan.

Untuk menggunakan Preview Deployments, siapkan konfigurasi lingkungan Preview dengan proyek Supabase pengujian. Hook build juga menyinkronkan skema database pada deployment preview.

Sinkronisasi Sheets dicoba sesudah transaksi tersimpan. Pemrosesan ulang berkala memerlukan pemanggil terjadwal untuk HTTP POST `/api/internal/sheets` dengan header `Authorization: Bearer <GOOGLE_SHEETS_WORKER_SECRET>`. Pemanggil terjadwal tersebut belum dibuat oleh workflow CI.
