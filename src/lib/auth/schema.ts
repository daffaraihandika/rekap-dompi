import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "./password-policy";

const email = z.email("Masukkan alamat email yang valid.").max(254);
const password = z.string().min(1, "Masukkan kata sandi.").max(72, "Maksimal 72 karakter.");
const newPassword = z.string()
  .min(MIN_PASSWORD_LENGTH, `Gunakan minimal ${MIN_PASSWORD_LENGTH} karakter.`)
  .refine((value) => new TextEncoder().encode(value).length <= 72, "Kata sandi terlalu panjang.");
const tokenHash = z.string().regex(/^[a-zA-Z0-9_-]{16,256}$/, "Tautan email tidak valid.");

const matchingPasswords = <T extends { password: string; confirmPassword: string }>(value: T) =>
  value.password === value.confirmPassword;

export const authSchemas = {
  login: z.object({ email, password }),
  register: z.object({
    displayName: z.string().trim().min(1, "Masukkan nama.").max(80, "Maksimal 80 karakter."),
    email,
    password: newPassword,
    confirmPassword: z.string(),
  }).refine(matchingPasswords, { path: ["confirmPassword"], message: "Kata sandi belum sama." }),
  forgot: z.object({ email }),
  confirm: z.object({ tokenHash }),
  reset: z.object({ password: newPassword, confirmPassword: z.string(), tokenHash })
    .refine(matchingPasswords, { path: ["confirmPassword"], message: "Kata sandi belum sama." }),
};
