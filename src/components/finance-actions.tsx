"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ToastContainer } from "react-toastify";
import { CircleCheck, Ellipsis, type LucideIcon } from "lucide-react";

type RowAction = { label: string; icon: LucideIcon; action: () => void; danger?: boolean };

export function FinanceRowActions({ label, busy, actions }: {
  label: string;
  busy: boolean;
  actions: RowAction[];
}) {
  const [open, setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !group.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function choose(action: () => void) {
    setOpen(false);
    trigger.current?.focus();
    action();
  }

  return (
    <div className="finance-account-menu" ref={group}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button type="button" className="finance-account-trigger" ref={trigger}
        aria-label={label} aria-expanded={open} aria-controls={id}
        disabled={busy} onClick={() => setOpen(!open)}>
        <Ellipsis size={18} strokeWidth={1.5} aria-hidden="true" />
      </button>
      <div id={id} className="finance-account-menu-panel" hidden={!open}>
        {actions.map(({ label, icon: Icon, action, danger }) => (
          <button key={label} type="button" className={danger ? "finance-danger" : undefined}
            onClick={() => choose(action)}>
            <Icon size={18} strokeWidth={1.5} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FinanceDeleteDialog({ title, description, busy, error, confirmationText, cancel, confirm }: {
  title: string;
  description: ReactNode;
  busy: boolean;
  error: string;
  confirmationText?: string;
  cancel: () => void;
  confirm: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    cancelButton.current?.focus();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className="finance-delete-dialog" aria-labelledby={id + "-title"}
      aria-describedby={id + "-description"} aria-busy={busy}
      onCancel={(event) => { event.preventDefault(); if (!busy) cancel(); }}>
      <h2 id={id + "-title"}>{title}</h2>
      <p id={id + "-description"}>{description}</p>
      {confirmationText && <label className="finance-delete-label">
        Ketik <strong>{confirmationText}</strong> untuk melanjutkan
        <input value={typed} onChange={(event) => setTyped(event.target.value)}
          autoComplete="off" spellCheck={false} disabled={busy} />
      </label>}
      {error && <p className="notice-error finance-error" role="alert">{error}</p>}
      <div className="finance-delete-actions">
        <button ref={cancelButton} type="button" className="finance-outline" disabled={busy} onClick={cancel}>Batal</button>
        <button type="button" className="finance-delete-confirm"
          disabled={busy || Boolean(confirmationText && typed !== confirmationText)} onClick={confirm}>
          {busy ? "Menghapus…" : "Hapus permanen"}
        </button>
      </div>
    </dialog>
  );
}

export function FinanceToasts() {
  return <ToastContainer position="top-center" className="dompi-toast-container"
        toastClassName="dompi-toast" autoClose={4500} role="status" limit={3}
        aria-label="Notifikasi Rekap Dompi" hideProgressBar closeButton={false}
        icon={<CircleCheck size={20} strokeWidth={1.75} aria-hidden="true" />} />;
}
