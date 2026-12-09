# Rekap Dompi

Fitur akun memakai Next.js, Supabase Auth, dan PostgreSQL. Antarmuka web memanggil REST API pada origin yang sama.

## Setup database dan autentikasi

1. Gunakan Node.js 22 atau lebih baru. Buka folder proyek dan jalankan `npm ci`.
2. Buat proyek Supabase yang kosong. Buka **SQL Editor**, lalu jalankan isi `supabase/migrations/20261209000000_create_profiles.sql` satu kali. Migrasi ini membuat tabel profil, aturan baca per pemilik, dan trigger yang mengisi profil saat pendaftaran.
3. Salin `.env.example` ke `.env.local` dengan `Copy-Item .env.example .env.local`. Isi `SUPABASE_URL` dan `SUPABASE_PUBLISHABLE_KEY` dari dialog **Connect** proyek Supabase. Gunakan kunci **Publishable**. Biarkan `APP_URL=http://localhost:3000` untuk pengujian lokal.
4. Di **Authentication → Sign In / Providers → Email**, aktifkan login email, pendaftaran, dan **Confirm email**. Untuk nilai minimum yang konsisten, atur panjang minimum kata sandi ke 12.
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
