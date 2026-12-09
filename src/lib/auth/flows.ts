const credentials = ["email", "password"] as const;

export const flows = {
  masuk: {
    title: "Masuk ke Dompi",
    description: "Lanjutkan mencatat dan melihat rekap keuanganmu.",
    action: "Masuk",
    endpoint: "login",
    fields: credentials,
  },
  daftar: {
    title: "Buat akun Dompi",
    description: "Mulai catat keuanganmu dengan satu akun.",
    action: "Daftar",
    endpoint: "register",
    fields: ["displayName", ...credentials, "confirmPassword"],
  },
  "lupa-kata-sandi": {
    title: "Lupa kata sandi?",
    description: "Masukkan email akunmu untuk menerima tautan atur ulang.",
    action: "Kirim tautan",
    endpoint: "forgot-password",
    fields: ["email"],
  },
  "kirim-ulang-verifikasi": {
    title: "Kirim ulang verifikasi",
    description: "Masukkan email yang kamu pakai untuk mendaftar.",
    action: "Kirim tautan",
    endpoint: "resend-verification",
    fields: ["email"],
  },
  "verifikasi-email": {
    title: "Verifikasi email",
    description: "Konfirmasi alamat email untuk mengaktifkan akun Dompi.",
    action: "Verifikasi email",
    endpoint: "confirm",
    fields: [],
  },
  "atur-ulang-kata-sandi": {
    title: "Atur ulang kata sandi",
    description: "Buat kata sandi baru untuk akun Dompi.",
    action: "Simpan kata sandi",
    endpoint: "reset-password",
    fields: ["password", "confirmPassword"],
  },
} as const;

export type Flow = keyof typeof flows;

export function isFlow(value: string): value is Flow {
  return Object.hasOwn(flows, value);
}
