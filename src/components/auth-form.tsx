"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { flows, type Flow } from "@/lib/auth/flows";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";

type Errors = Record<string, string[] | undefined>;

const labels = {
  displayName: "Nama",
  email: "Email",
  password: "Kata sandi",
  confirmPassword: "Ulangi kata sandi",
};

function Field({ name, errors, currentPassword }: {
  name: keyof typeof labels;
  errors?: string[];
  currentPassword: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const isPassword = name === "password" || name === "confirmPassword";
  const hasHint = name === "password" && !currentPassword;
  const describedBy = [hasHint && "password-hint", errors?.length && `${name}-error`].filter(Boolean).join(" ");
  return (
    <div className="field">
      <div className="label-row">
        <label htmlFor={name}>{labels[name]}</label>
        {name === "password" && currentPassword && <Link href="/lupa-kata-sandi">Lupa kata sandi?</Link>}
      </div>
      <div className="input-wrap">
        <input
          id={name} name={name}
          type={isPassword && !visible ? "password" : name === "email" ? "email" : "text"}
          autoComplete={isPassword ? (currentPassword ? "current-password" : "new-password") : name === "email" ? "email" : "name"}
          aria-invalid={Boolean(errors?.length)}
          aria-describedby={describedBy || undefined}
          className={isPassword ? "password-input" : undefined}
          required
        />
        {isPassword && (
          <button type="button" className="reveal" aria-controls={name} aria-pressed={visible}
            aria-label={`Tampilkan ${labels[name].toLowerCase()}`} onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}
          </button>
        )}
      </div>
      {hasHint && <p id="password-hint" className="hint">Minimal {MIN_PASSWORD_LENGTH} karakter.</p>}
      {errors?.length ? <p id={`${name}-error`} className="field-error">{errors[0]}</p> : null}
    </div>
  );
}

export function AuthForm({ flow, tokenHash }: { flow: Flow; tokenHash: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<Errors>({});
  const [message, setMessage] = useState("");
  const config = flows[flow];
  const needsToken = flow === "verifikasi-email" || flow === "atur-ulang-kata-sandi";
  const retryLink = flow === "verifikasi-email" ? "/kirim-ulang-verifikasi" : "/lupa-kata-sandi";

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setFields({});
    setError("");
    try {
      const data = Object.fromEntries(new FormData(form));
      const response = await fetch(`/api/v1/auth/${config.endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(needsToken ? { ...data, tokenHash } : data),
      });
      const result = await response.json();
      if (!response.ok) {
        setFields(result.error?.fields ?? {});
        setError(result.error?.message ?? "Permintaan gagal. Coba lagi.");
        requestAnimationFrame(() => {
          const invalid = form.querySelector<HTMLElement>('[aria-invalid="true"]');
          (invalid ?? form.querySelector<HTMLElement>('[role="alert"]'))?.focus();
        });
        return;
      }
      if (flow === "masuk") {
        router.replace("/beranda");
        return;
      }
      if (needsToken) window.history.replaceState(null, "", window.location.pathname);
      setMessage(result.data.message);
    } catch {
      setError("Tidak dapat menghubungi layanan. Periksa koneksi dan coba lagi.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="auth-content" aria-labelledby="auth-title">
      <h1 id="auth-title">{config.title}</h1>
      <p className="intro">{config.description}</p>
      {message ? (
        <div className="completion" role="status">
          <CircleCheck size={22} aria-hidden="true" />
          <p>{message}</p><Link href="/masuk">Kembali ke halaman masuk</Link>
        </div>
      ) : needsToken && !tokenHash ? (
        <div className="completion">
          <p role="alert">Tautan tidak lengkap atau sudah tidak valid.</p>
          <Link href={retryLink}>Kembali dan minta tautan baru</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="auth-form" aria-busy={pending}>
          {error && <p className="notice-error" tabIndex={-1} role="alert">{error}</p>}
          {config.fields.map((name) => <Field key={name} name={name} errors={fields[name]} currentPassword={flow === "masuk"} />)}
          <button type="submit" className="primary-button" disabled={pending}>
            {pending && <LoaderCircle size={19} className="spinner" aria-hidden="true" />}
            {pending ? "Memproses…" : config.action}
          </button>
          {needsToken && error && <Link className="center-link" href={retryLink}>Minta tautan baru</Link>}
        </form>
      )}
      {!message && (
        <p className="auth-footer">{flow === "masuk" ? <>Belum punya akun? <Link href="/daftar">Daftar</Link><br /><Link href="/kirim-ulang-verifikasi">Kirim ulang verifikasi</Link></>
          : flow === "daftar" ? <>Sudah punya akun? <Link href="/masuk">Masuk</Link></>
          : <Link href="/masuk">Kembali ke halaman masuk</Link>}</p>
      )}
    </section>
  );
}
