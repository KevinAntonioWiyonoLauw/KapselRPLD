"use client";

// Dialog "Bantuan" in-app: ringkasan cepat + tautan ke manual RS (docs/manual/*).
// Dibuka dari header dashboard. Aksesibel (role=dialog, aria-modal, Escape/backdrop).
import { useEffect } from "react";
import { BookOpen, ExternalLink, LifeBuoy, X } from "lucide-react";

import { Button } from "@/components/ui/button";

const REPO_DOCS =
  "https://github.com/KevinAntonioWiyonoLauw/KapselRPLD/blob/main/docs/manual";

const CHAPTERS: { file: string; title: string; desc: string }[] = [
  { file: "bab-01-instalasi-sizing.md", title: "Bab 01 — Instalasi & Sizing", desc: "Prasyarat, docker compose, port, TLS, backup, sizing VPS." },
  { file: "bab-02-referensi-konfigurasi.md", title: "Bab 02 — Referensi Konfigurasi", desc: "Semua environment variable + perbedaan mode mock/sandbox/real." },
  { file: "bab-03-onboarding-rumah-sakit.md", title: "Bab 03 — Onboarding RS", desc: "Daftar sistem, mapping identitas (verified-only), LOINC, uji E2E." },
  { file: "bab-04-panduan-pengguna.md", title: "Bab 04 — Panduan Pengguna", desc: "Login, 7 tab, alur kerja harian, arti status, transformasi." },
  { file: "bab-05-admin-keamanan.md", title: "Bab 05 — Admin & Keamanan", desc: "RBAC, token, inbound policy, retensi data, hardening." },
  { file: "bab-06-troubleshooting.md", title: "Bab 06 — Troubleshooting", desc: "Status & kategori error, masalah umum, retry vs review." },
];

const TIPS: { q: string; a: string }[] = [
  { q: "Login", a: "Pakai username+password akun peran. Akun demo: admin/admin123 (ganti sebelum produksi)." },
  { q: "Status job", a: "success = terkirim; needs_review = cek mapping/validasi; failed_temp = retry; failed_perm = perbaiki dulu; conflict = resolve manual." },
  { q: "Tab Transformasi", a: "Pratinjau read-only: alur Sumber → transform → Tujuan, panel before/after, dan aturan yang diterapkan." },
  { q: "Data & privasi", a: "Middleware tidak menyimpan data klinis — hanya metadata integrasi (mapping, status, audit)." },
];

export default function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        className="w-full max-w-2xl rounded-xl border border-border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-start gap-2">
            <LifeBuoy className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" />
            <div>
              <h2 id="help-title" className="text-base font-semibold text-foreground">
                Bantuan &amp; Manual
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Ringkasan cepat + tautan ke manual lengkap rumah sakit.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="icon"
            onClick={onClose}
            aria-label="Tutup bantuan"
            autoFocus
            className="shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="max-h-[70vh] space-y-5 overflow-y-auto p-5">
          <section>
            <h3 className="mb-2 text-sm font-semibold text-foreground">Tips cepat</h3>
            <ul className="space-y-2">
              {TIPS.map((t) => (
                <li key={t.q} className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                  <span className="font-medium text-foreground">{t.q}:</span>{" "}
                  <span className="text-muted-foreground">{t.a}</span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <BookOpen className="h-4 w-4" aria-hidden="true" /> Manual Rumah Sakit
            </h3>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CHAPTERS.map((c) => (
                <li key={c.file}>
                  <a
                    href={`${REPO_DOCS}/${c.file}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-start gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm hover:bg-accent"
                  >
                    <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span>
                      <span className="font-medium text-foreground">{c.title}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{c.desc}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <p className="text-xs text-muted-foreground">
            Butuh bantuan lebih? Hubungi admin sistem RS Anda. Manual juga tersedia di repo
            (<code className="rounded bg-muted px-1">docs/manual/</code>).
          </p>
        </div>
      </div>
    </div>
  );
}
