"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "react-toastify";

const money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
type AssetPreview = { digest: string; rows: { name: string; value: number; currentValue: number | null }[] };

export function AssetImport({ today, initialFile, onDone }: { today: string; initialFile?: File; onDone: () => void }) {
  const router = useRouter();
  const [file, setFile] = useState(initialFile);
  const [date, setDate] = useState("");
  const [preview, setPreview] = useState<AssetPreview>();
  const [selected, setSelected] = useState<number[]>([]);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changesExisting = Boolean(preview?.rows.some((row, index) => selected.includes(index) &&
    row.currentValue !== null && row.value !== row.currentValue));

  async function submit() {
    if (!file || !date) return;
    if (!file.name.toLowerCase().endsWith(".xlsx") || file.size > 2 * 1024 * 1024) {
      setError("Pilih file Excel (.xlsx) maksimal 2 MB.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/assets/import?date=" + encodeURIComponent(date), {
        method: "POST", body: file, headers: preview ? {
          "X-Asset-Preview": preview.digest, "X-Asset-Selection": selected.join(","),
          "X-Asset-Replace": String(replace),
        } : undefined,
      });
      if (response.status === 401) { router.replace("/masuk"); return; }
      const body = await response.json();
      if (!response.ok) {
        if (body.error?.code === "ASSET_PREVIEW_CHANGED") { setPreview(undefined); setReplace(false); }
        throw new Error(body.error?.message ?? "Nilai aset gagal diimpor.");
      }
      if (preview) {
        toast.success(body.data.count + " nilai aset tersimpan.");
        onDone();
      } else {
        const result: AssetPreview = body.data;
        setPreview(result);
        setSelected(result.rows.flatMap((row, index) => row.currentValue === null ? [index] : []));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Nilai aset gagal diimpor.");
    } finally { setBusy(false); }
  }

  return <form className="finance-feature-panel finance-form finance-asset-import" aria-label="Impor nilai aset"
    onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <h2>Impor nilai aset</h2>
    {initialFile ? <p className="hint">{initialFile.name}</p> : <label>File Excel (.xlsx)
      <input type="file" accept=".xlsx" required disabled={busy} onChange={(event) => {
        setFile(event.target.files?.[0]); setPreview(undefined); setReplace(false); setError("");
      }} />
    </label>}
    <label>Tanggal penilaian<input type="date" value={date} max={today} required disabled={busy} onChange={(event) => {
      setDate(event.target.value); setPreview(undefined); setReplace(false); setError("");
    }} /></label>
    {error && <p className="notice-error" role="alert">{error}</p>}
    {preview && <fieldset disabled={busy} className="finance-asset-picker">
      <legend>Pilih aset</legend>
      {preview.rows.map((item, index) => <label key={item.name}>
        <input type="checkbox" checked={selected.includes(index)} onChange={(event) => {
          setSelected(event.target.checked ? [...selected, index] : selected.filter((position) => position !== index));
          setReplace(false);
        }} />
        <span><strong>{item.name}</strong><small>{money.format(item.value)}</small>
          {item.currentValue !== null && <small>
            {item.currentValue === item.value ? "Nilai yang sama sudah tersimpan" : "Nilai tersimpan " + money.format(item.currentValue)}
          </small>}
        </span>
      </label>)}
      {changesExisting && <label>
        <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
        <span>Ganti nilai aset yang sudah tersimpan pada tanggal ini</span>
      </label>}
    </fieldset>}
    <button className="primary-button" disabled={busy || !file || Boolean(preview && (!selected.length || changesExisting && !replace))}>
      {busy ? "Memproses…" : preview ? "Simpan nilai aset" : "Lihat pratinjau aset"}
    </button>
  </form>;
}
