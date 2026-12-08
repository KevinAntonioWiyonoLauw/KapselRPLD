"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CopyX,
  ExternalLink,
  GitCompareArrows,
  Inbox,
  Link2,
  ListChecks,
  LifeBuoy,
  Loader2,
  LogOut,
  Moon,
  MoreHorizontal,
  PlugZap,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sun,
  Timer,
  Zap,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { apiGet, apiPost, logout as apiLogout, getSession } from "../lib/api";
import LoginForm from "../components/LoginForm";
import TransformPanel from "../components/TransformPanel";
import HelpDialog from "../components/HelpDialog";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/* Reading this as: an operations console for interoperability engineers monitoring
   OpenMRS / OpenEMR / SATUSEHAT syncs, in a calm clinical-instrument style, dial
   ENERGY 1 / RHYTHM 2 / MOTION 1. The question the screen answers first is
   "what is healthy and what needs my attention right now?" */

type Tone = "success" | "review" | "warning" | "destructive" | "info" | "secondary";

const STATUS_LABEL: Record<string, string> = {
  success: "Sukses",
  needs_review: "Perlu review",
  failed_temp: "Gagal sementara",
  failed_perm: "Gagal permanen",
  conflict: "Konflik",
  pending: "Menunggu",
  processing: "Diproses",
};

const STATUS_TONE: Record<string, Tone> = {
  success: "success",
  needs_review: "review",
  failed_temp: "warning",
  failed_perm: "destructive",
  conflict: "destructive",
  pending: "secondary",
  processing: "info",
};

// Hex values for chart fills only (Recharts needs concrete colors).
const STATUS_HEX: Record<string, string> = {
  success: "#047857",
  needs_review: "#6d28d9",
  failed_temp: "#b45309",
  failed_perm: "#b91c1c",
  conflict: "#b91c1c",
  pending: "#64748b",
  processing: "#0369a1",
};

const ACTIONABLE = ["needs_review", "failed_temp", "failed_perm"];

// Rows per page for the long lists (jobs, conflicts, mappings).
const PAGE_SIZE = 10;

const SSRME_FIELDS = [
  { key: "patient_id", label: "IHS pasien" },
  { key: "patient_name", label: "Nama pasien" },
  { key: "practitioner_id", label: "IHS tenaga kesehatan" },
  { key: "practitioner_name", label: "Nama tenaga kesehatan" },
  { key: "organization_id", label: "IHS organisasi" },
  { key: "organization_name", label: "Nama organisasi" },
] as const;

type SsrmeFields = Record<(typeof SSRME_FIELDS)[number]["key"], string>;

function toneOf(status: string): Tone {
  return STATUS_TONE[status] ?? "secondary";
}

function labelOf(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

function fmtTime(iso?: string | null): string {
  if (!iso) return "n/a";
  const d = new Date(iso);
  if (Number.isNaN(+d)) return "n/a";
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function unwrap<T>(payload: any): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && Array.isArray(payload.value)) return payload.value as T[];
  return [];
}

export default function Home() {
  const [role, setRole] = useState<string>("");
  const canOperate = role === "admin" || role === "operator";
  const [authReady, setAuthReady] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [tab, setTab] = useState("overview");
  const [helpOpen, setHelpOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [systems, setSystems] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [jobTotal, setJobTotal] = useState(0);
  const [attentionJobs, setAttentionJobs] = useState<any[]>([]);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [conflictTotal, setConflictTotal] = useState(0);
  const [mappings, setMappings] = useState<any[]>([]);
  const [mapTotal, setMapTotal] = useState(0);
  const [mappingTypes, setMappingTypes] = useState<string[]>([]);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [err, setErr] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [pulling, setPulling] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string>("");

  const [jobFilter, setJobFilter] = useState<string>("all");
  const [mapQuery, setMapQuery] = useState<string>("");
  const [debouncedMapQuery, setDebouncedMapQuery] = useState("");
  const [mapType, setMapType] = useState<string>("all");
  // Form pemetaan IHS (demo): hubungkan pasien lokal ke pasien SATUSEHAT yang
  // sudah ada, karena SATUSEHAT tidak mengizinkan fasilitas membuat Patient.
  const [ihsSourceSystem, setIhsSourceSystem] = useState<string>("openemr");
  const [ihsSourceId, setIhsSourceId] = useState<string>("");
  const [ihsValue, setIhsValue] = useState<string>("");
  const [ihsBusy, setIhsBusy] = useState(false);
  const [jobPage, setJobPage] = useState<number>(1);
  const [mapPage, setMapPage] = useState<number>(1);
  const [conflictPage, setConflictPage] = useState<number>(1);

  const [checkState, setCheckState] = useState<
    Record<string, { status: "idle" | "loading" | "ok" | "fail"; msg?: string }>
  >({});
  const [busyJob, setBusyJob] = useState<string>("");
  const [busyConflict, setBusyConflict] = useState<string>("");

  const [inbound, setInbound] = useState<any>(null);
  const [inboundBusy, setInboundBusy] = useState(false);
  const [inboundIhs, setInboundIhs] = useState("");
  const [inboundError, setInboundError] = useState("");
  const [ssrme, setSsrme] = useState<any>(null);
  const [ssrmeBusy, setSsrmeBusy] = useState(false);
  const [ssrmeEmergency, setSsrmeEmergency] = useState(false);
  const [ssrmeError, setSsrmeError] = useState("");
  const [ssrmeFields, setSsrmeFields] = useState<SsrmeFields>({
    patient_id: "",
    patient_name: "",
    practitioner_id: "",
    practitioner_name: "",
    organization_id: process.env.NEXT_PUBLIC_SATUSEHAT_ORG_ID || "",
    organization_name: "",
  });
  const requestIdRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMapQuery(mapQuery), 300);
    return () => window.clearTimeout(timer);
  }, [mapQuery]);

  const loadAll = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setErr("");
    setLoading(true);
    try {
      const jobParams = new URLSearchParams({
        limit: String(PAGE_SIZE), offset: String((jobPage - 1) * PAGE_SIZE),
      });
      if (jobFilter !== "all") jobParams.set("status", jobFilter);
      const conflictParams = new URLSearchParams({
        limit: String(PAGE_SIZE), offset: String((conflictPage - 1) * PAGE_SIZE),
      });
      const mapParams = new URLSearchParams({
        limit: String(PAGE_SIZE), offset: String((mapPage - 1) * PAGE_SIZE),
      });
      if (mapType !== "all") mapParams.set("identifier_type", mapType);
      if (debouncedMapQuery.trim()) mapParams.set("q", debouncedMapQuery.trim());
      const [m, s, j, c, mp, tl, attention] = await Promise.all([
        apiGet("/api/v1/metrics"),
        apiGet("/api/v1/systems"),
        apiGet(`/api/v1/jobs/page?${jobParams}`),
        apiGet(`/api/v1/conflicts/page?${conflictParams}`),
        apiGet(`/api/v1/mappings/page?${mapParams}`),
        apiGet("/api/v1/metrics/timeline").catch(() => null),
        apiGet("/api/v1/jobs/attention"),
      ]);
      if (requestId !== requestIdRef.current) return;
      setMetrics(m);
      setSystems(unwrap(s));
      setJobs(unwrap(j?.items));
      setJobTotal(j?.total ?? 0);
      setAttentionJobs(unwrap(attention));
      setConflicts(unwrap(c?.items));
      setConflictTotal(c?.total ?? 0);
      setMappings(unwrap(mp?.items));
      setMapTotal(mp?.total ?? 0);
      setMappingTypes(unwrap<string>(mp?.types));
      setTimeline(unwrap(tl));
      setLastUpdated(
        new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      );
    } catch (e: any) {
      if (requestId === requestIdRef.current) setErr(String(e.message || e));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [jobPage, jobFilter, conflictPage, mapPage, mapType, debouncedMapQuery]);

  // On mount: resolve the session from the httpOnly cookie before showing the UI.
  useEffect(() => {
    (async () => {
      const s = await getSession();
      setRole(s?.role || "");
      setAuthReady(true);
    })();
  }, []);

  useEffect(() => {
    if (role) loadAll();
  }, [role, loadAll]);

  async function handleLogout() {
    try {
      await apiLogout();
      setRole("");
    } catch (e: any) {
      setErr(String(e?.message || e));
    }
  }

  // Theme: read the class set by the pre-paint script, then keep in sync.
  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
  }, []);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("theme", next);
    } catch {}
  }

  async function checkConn(name: string) {
    setCheckState((prev) => ({ ...prev, [name]: { status: "loading" } }));
    try {
      const r = await apiPost(`/api/v1/systems/${name}/check`);
      setCheckState((prev) => ({
        ...prev,
        [name]: {
          status: r?.ok ? "ok" : "fail",
          msg: r?.ok ? `HTTP ${r?.http_status ?? 200}` : r?.error || "Tidak terhubung",
        },
      }));
    } catch (e: any) {
      setCheckState((prev) => ({ ...prev, [name]: { status: "fail", msg: String(e.message || e) } }));
    }
  }

  async function retryJob(id: string) {
    setBusyJob(id);
    try {
      await apiPost(`/api/v1/jobs/${id}/retry`);
      await loadAll();
    } catch (e: any) {
      setErr(String(e.message || e));
    } finally {
      setBusyJob("");
    }
  }

  // Tarik perubahan dari EHR sekarang + proses job langsung, tanpa menunggu
  // siklus poller (30s) dan worker (5s). Backend membatasi jumlah job & durasi
  // supaya request tidak menggantung; sisanya tetap diproses worker.
  async function pullNow() {
    setPulling(true);
    setErr("");
    setNotice("");
    try {
      const r: any = await apiPost("/api/v1/jobs/pull");
      const parts = [
        `${r?.enqueued ?? 0} baru diantrekan`,
        `${r?.processed ?? 0} diproses`,
        `${r?.success ?? 0} sukses`,
      ];
      if (r?.needs_review) parts.push(`${r.needs_review} perlu review`);
      if (r?.failed) parts.push(`${r.failed} gagal`);
      if (r?.remaining) parts.push(`${r.remaining} sisa di antrean`);
      setNotice(parts.join(" · "));
      await loadAll();
    } catch (e: any) {
      setErr(String(e.message || e));
    } finally {
      setPulling(false);
    }
  }

  // Buat pemetaan IHS: pasien lokal -> pasien SATUSEHAT yang sudah ada.
  // Tanpa ini, pasien baru akan berhenti di needs_review karena SATUSEHAT
  // tidak mengizinkan fasilitas membuat Patient lewat API.
  async function createIhsMapping() {
    const sid = ihsSourceId.trim();
    const ihs = ihsValue.trim();
    setErr("");
    setNotice("");
    if (!sid) {
      setErr("ID sumber (uuid pasien lokal) wajib diisi.");
      return;
    }
    if (!/^\d+$/.test(ihs)) {
      setErr("IHS harus berupa angka (contoh 100000030009).");
      return;
    }
    setIhsBusy(true);
    try {
      await apiPost("/api/v1/mappings", {
        resource_type: "Patient",
        source_system: ihsSourceSystem,
        target_system: "satusehat",
        source_identifier: sid,
        target_identifier: ihs,
        identifier_type: "ihs",
        validation_status: "verified",
      });
      setNotice(`Pemetaan IHS dibuat: ${sid} → ${ihs}`);
      setIhsSourceId("");
      setIhsValue("");
      await loadAll();
    } catch (e: any) {
      setErr(String(e.message || e));
    } finally {
      setIhsBusy(false);
    }
  }

  async function resolveConflict(id: string) {
    setBusyConflict(id);
    try {
      await apiPost(`/api/v1/conflicts/${id}/resolve`, { note: "Ditandai selesai dari console" });
      await loadAll();
    } catch (e: any) {
      setErr(String(e.message || e));
    } finally {
      setBusyConflict("");
    }
  }

  async function runInbound() {
    const ihs = inboundIhs.trim();
    if (!/^\d+$/.test(ihs)) {
      setInboundError("Isi IHS pasien dengan angka sebelum mengambil data.");
      return;
    }
    setInboundError("");
    setInboundBusy(true);
    setInbound(null);
    try {
      const identifier = encodeURIComponent(`https://fhir.kemkes.go.id/id/ihs-number|${ihs}`);
      const r = await apiGet(`/api/v1/satusehat/inbound/Patient?identifier=${identifier}`);
      setInbound(r);
    } catch (e: any) {
      setInbound({ ok: false, error: String(e.message || e) });
    } finally {
      setInboundBusy(false);
    }
  }

  async function runSsrme(kind: "chlink" | "shlink") {
    const fields = Object.fromEntries(
      SSRME_FIELDS.map(({ key }) => [key, ssrmeFields[key].trim()])
    ) as SsrmeFields;
    if (SSRME_FIELDS.some(({ key }) => !fields[key])) {
      setSsrmeError("Lengkapi seluruh identitas sebelum membuat tautan SSRME.");
      return;
    }
    if (![fields.patient_id, fields.practitioner_id, fields.organization_id].every((id) => /^\d+$/.test(id))) {
      setSsrmeError("IHS pasien, tenaga kesehatan, dan organisasi harus berupa angka.");
      return;
    }
    setSsrmeError("");
    setSsrmeBusy(true);
    setSsrme(null);
    try {
      const r = await apiPost(`/api/v1/ssrme/${kind}`, {
        ...fields,
        emergency: kind === "shlink" ? ssrmeEmergency : false,
      });
      setSsrme(r);
    } catch (e: any) {
      setSsrme({ ok: false, error: String(e.message || e) });
    } finally {
      setSsrmeBusy(false);
    }
  }

  const statusData = useMemo(() => {
    const bs = metrics?.by_status || {};
    return Object.entries(bs).map(([k, v]) => ({
      key: k,
      label: labelOf(k),
      value: v as number,
      color: STATUS_HEX[k] || "#64748b",
      tone: toneOf(k),
    }));
  }, [metrics]);

  const statusTotal = useMemo(
    () => statusData.reduce((a, b) => a + b.value, 0),
    [statusData]
  );

  const resourceData = useMemo(() => {
    return Object.entries(metrics?.by_resource_type || {})
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => (b.value as number) - (a.value as number));
  }, [metrics]);

  const timelineData = useMemo(
    () =>
      timeline.map((t: any) => ({
        label: t.hour
          ? new Date(t.hour).toLocaleString("id-ID", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
            })
          : "n/a",
        count: t.count as number,
      })),
    [timeline]
  );

  const jobStatuses = useMemo(() => {
    return Object.keys(metrics?.by_status || {});
  }, [metrics]);

  const jobTotalPages = Math.max(1, Math.ceil(jobTotal / PAGE_SIZE));
  const mapTotalPages = Math.max(1, Math.ceil(mapTotal / PAGE_SIZE));
  const conflictTotalPages = Math.max(1, Math.ceil(conflictTotal / PAGE_SIZE));

  useEffect(() => setJobPage(1), [jobFilter]);
  useEffect(() => setMapPage(1), [mapQuery, mapType]);
  useEffect(() => {
    if (jobPage > jobTotalPages) setJobPage(jobTotalPages);
  }, [jobPage, jobTotalPages]);
  useEffect(() => {
    if (mapPage > mapTotalPages) setMapPage(mapTotalPages);
  }, [mapPage, mapTotalPages]);
  useEffect(() => {
    if (conflictPage > conflictTotalPages) setConflictPage(conflictTotalPages);
  }, [conflictPage, conflictTotalPages]);

  // Mobile actions menu: close on Escape or outside click (R-26/R-32).
  useEffect(() => {
    if (!actionsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActionsOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) {
        setActionsOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [actionsOpen]);

  const successCount = metrics?.by_status?.success ?? 0;
  const totalJobs = metrics?.total_jobs ?? 0;
  const processedJobs = metrics?.processed_jobs ?? 0;
  const successRate = metrics?.success_rate_percent ?? 0;
  const avgLatency = metrics?.avg_latency_seconds;

  // Gate: show the login form until an authenticated session exists.
  if (!authReady) {
    return (
      <div className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Memeriksa sesi...
        </span>
      </div>
    );
  }
  if (!role) {
    return <LoginForm onSuccess={(r) => setRole(r)} />;
  }

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Lewati ke konten
      </a>

      {/* Header / landmark banner. Mobile: satu baris ringkas (brand + tema + menu
          aksi), tidak sticky agar tidak menutupi konten (R-03). Desktop (lg): penuh
          & sticky seperti semula. */}
      <header className="relative z-30 border-b border-border bg-background/90 backdrop-blur lg:sticky lg:top-0">
        <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground sm:h-11 sm:w-11"
              aria-hidden="true"
            >
              <Activity className="h-5 w-5 sm:h-6 sm:w-6" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
                Console Interoperabilitas FHIR
              </h1>
              <p className="hidden text-xs text-muted-foreground sm:block">
                OpenMRS, OpenEMR, dan SATUSEHAT · HL7 FHIR R4
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Desktop: full action row */}
            <div className="hidden items-center gap-2 md:flex">
              {role && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium",
                    role === "admin" && "border-primary/50 bg-primary/10 text-foreground",
                    role === "operator" && "border-amber-500/50 bg-amber-500/10 text-foreground",
                    role === "viewer" && "border-border bg-muted text-foreground"
                  )}
                  aria-label={`Peran saat ini: ${role}`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {role}
                </span>
              )}
              <Button
                variant="outline"
                onClick={pullNow}
                disabled={pulling || loading}
                className="min-h-[44px] sm:min-h-9"
                title="Tarik perubahan dari OpenMRS/OpenEMR sekarang, lalu kirim ke target tanpa menunggu poller"
              >
                <Zap className={cn("mr-2 h-4 w-4", pulling && "animate-pulse")} aria-hidden="true" />
                {pulling ? "Menarik…" : "Tarik & kirim"}
              </Button>
              <Button onClick={loadAll} disabled={loading} className="min-h-[44px] sm:min-h-9">
                <RefreshCw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} aria-hidden="true" />
                Muat ulang
              </Button>
              <Button
                variant="outline"
                onClick={() => setHelpOpen(true)}
                className="min-h-[44px] sm:min-h-9"
                aria-label="Buka bantuan"
                title="Bantuan & manual"
              >
                <LifeBuoy className="mr-2 h-4 w-4" aria-hidden="true" />
                Bantuan
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={toggleTheme}
                className="min-h-[44px] w-11 sm:min-h-9"
                aria-label={theme === "dark" ? "Aktifkan mode terang" : "Aktifkan mode gelap"}
                title={theme === "dark" ? "Mode terang" : "Mode gelap"}
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
              <Button
                variant="outline"
                onClick={handleLogout}
                className="min-h-[44px] sm:min-h-9"
                aria-label="Keluar"
              >
                <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
                Keluar
              </Button>
            </div>

            {/* Mobile: tema + menu aksi (disclosure) */}
            <div className="flex items-center gap-2 md:hidden">
              <Button
                variant="outline"
                size="icon"
                onClick={toggleTheme}
                className="min-h-[44px] w-11"
                aria-label={theme === "dark" ? "Aktifkan mode terang" : "Aktifkan mode gelap"}
                title={theme === "dark" ? "Mode terang" : "Mode gelap"}
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
              <div className="relative" ref={actionsRef}>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setActionsOpen((v) => !v)}
                  className="min-h-[44px] w-11"
                  aria-label="Menu aksi"
                  aria-haspopup="true"
                  aria-expanded={actionsOpen}
                  aria-controls="mobile-actions-menu"
                >
                  <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                </Button>
                {actionsOpen && (
                  <div
                    id="mobile-actions-menu"
                    className="absolute right-0 top-full z-30 mt-2 w-56 rounded-md border border-border bg-card p-1.5 shadow-lg"
                  >
                    {role && (
                      <div
                        className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-muted-foreground"
                        aria-label={`Peran saat ini: ${role}`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Peran: {role}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setActionsOpen(false);
                        pullNow();
                      }}
                      disabled={pulling || loading}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded px-2.5 text-sm text-foreground hover:bg-accent disabled:opacity-50"
                    >
                      <Zap className="h-4 w-4" aria-hidden="true" />
                      {pulling ? "Menarik…" : "Tarik & kirim"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionsOpen(false);
                        loadAll();
                      }}
                      disabled={loading}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded px-2.5 text-sm text-foreground hover:bg-accent disabled:opacity-50"
                    >
                      <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} aria-hidden="true" />
                      Muat ulang
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionsOpen(false);
                        setHelpOpen(true);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded px-2.5 text-sm text-foreground hover:bg-accent"
                    >
                      <LifeBuoy className="h-4 w-4" aria-hidden="true" />
                      Bantuan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionsOpen(false);
                        handleLogout();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded px-2.5 text-sm text-foreground hover:bg-accent"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      Keluar
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-[1180px] px-4 py-6 sm:px-6">
        {/* Hasil tombol "Tarik & kirim" */}
        {notice && (
          <div
            role="status"
            className="mb-5 flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">Tarik &amp; kirim selesai</p>
              <p className="mt-0.5 text-muted-foreground">{notice}</p>
            </div>
          </div>
        )}

        {/* Error state for the data fetch */}
        {err && (
          <div
            role="alert"
            className="mb-5 flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-medium">Gagal memuat data dari Management API</p>
              <p className="mt-0.5 text-destructive/90">{err}</p>
            </div>
          </div>
        )}

        {/* KPI row */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi
            label="Total pekerjaan"
            value={loading && !metrics ? <Skel w="w-16" /> : totalJobs}
            sub="Seluruh job sinkronisasi tercatat"
            icon={ListChecks}
          />
          <Kpi
            label="Tingkat sukses"
            value={loading && !metrics ? <Skel w="w-20" /> : `${successRate}%`}
            sub={
              loading && !metrics
                ? "Menghitung"
                : `${successCount} sukses dari ${processedJobs} job selesai`
            }
            icon={CheckCircle2}
            bar={typeof successRate === "number" ? successRate : undefined}
          />
          <Kpi
            label="Latensi rata-rata"
            value={
              loading && !metrics ? (
                <Skel w="w-16" />
              ) : avgLatency === null || avgLatency === undefined ? (
                "n/a"
              ) : (
                `${avgLatency}s`
              )
            }
            sub="Waktu proses job yang sukses"
            icon={Timer}
          />
          <Kpi
            label="Duplikat dilewati"
            value={loading && !metrics ? <Skel w="w-12" /> : metrics?.duplicate_skips ?? 0}
            sub="Idempotensi mencegah tulis ganda"
            icon={CopyX}
          />
        </div>

        {/* Tabs */}
        <Tabs value={tab} onValueChange={setTab} className="mt-6">
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-muted/70 p-1">
              <TabsTrigger value="overview" className="min-h-[40px] flex-1 sm:flex-none">
                Ringkasan
              </TabsTrigger>
              <TabsTrigger value="connections" className="min-h-[40px] flex-1 sm:flex-none">
                Konektivitas
              </TabsTrigger>
              <TabsTrigger value="jobs" className="min-h-[40px] flex-1 sm:flex-none">
                Pekerjaan
              </TabsTrigger>
              <TabsTrigger value="conflicts" className="min-h-[40px] flex-1 sm:flex-none">
                Konflik
              </TabsTrigger>
              <TabsTrigger value="mappings" className="min-h-[40px] flex-1 sm:flex-none">
                Pemetaan
              </TabsTrigger>
              <TabsTrigger value="transform" className="min-h-[40px] flex-1 sm:flex-none">
                Transformasi
              </TabsTrigger>
              <TabsTrigger value="integrations" className="min-h-[40px] flex-1 sm:flex-none">
                Integrasi
              </TabsTrigger>
            </TabsList>
          </div>

          {/* OVERVIEW */}
          <TabsContent value="overview" className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
              <Panel
                className="lg:col-span-3"
                title="Kesehatan antrean"
                desc="Proporsi job per status saat ini"
              >
                {loading && !metrics ? (
                  <Skel block />
                ) : statusData.length === 0 ? (
                  <EmptyState
                    icon={Inbox}
                    title="Belum ada job"
                    hint="Antrean kosong. Job akan muncul setelah sinkronisasi berjalan."
                  />
                ) : (
                  <div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>Total {statusTotal} job</span>
                      <span className="font-medium text-foreground">{successRate}% sukses</span>
                    </div>
                    <div
                      className="mt-2 flex h-3 w-full overflow-hidden rounded-full bg-muted"
                      role="img"
                      aria-label={`Distribusi status: ${statusData
                        .map((d) => `${d.value} ${d.label}`)
                        .join(", ")}`}
                    >
                      {statusData.map((d) => (
                        <span
                          key={d.key}
                          style={{
                            width: `${(d.value / (statusTotal || 1)) * 100}%`,
                            backgroundColor: d.color,
                          }}
                          title={`${d.label}: ${d.value}`}
                        />
                      ))}
                    </div>
                    <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {statusData.map((d) => (
                        <li key={d.key} className="rounded-lg border border-border bg-card p-3">
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: d.color }}
                              aria-hidden="true"
                            />
                            {d.label}
                          </span>
                          <span className="mt-1 block font-mono-num text-2xl font-semibold text-foreground">
                            {d.value}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {Math.round((d.value / (statusTotal || 1)) * 100)}% dari total
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Panel>

              <Panel
                className="lg:col-span-2"
                title="Beban per resource"
                desc="Jumlah job menurut tipe resource FHIR"
              >
                {loading && !metrics ? (
                  <Skel block />
                ) : resourceData.length === 0 ? (
                  <EmptyState icon={Inbox} title="Belum ada resource" hint="Belum ada job yang tercatat." />
                ) : (
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={resourceData}
                        layout="vertical"
                        margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e5e9ef" />
                        <XAxis type="number" allowDecimals={false} fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={78}
                          fontSize={12}
                          tickLine={false}
                          axisLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: "rgba(37,126,123,0.06)" }}
                          contentStyle={tooltipStyle}
                        />
                        <Bar dataKey="value" fill="#257e7b" radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Panel>
            </div>

            <Panel
              title="Tren pembuatan job"
              desc="Jumlah job yang dibuat per jam"
            >
              {loading && !metrics ? (
                <Skel block />
              ) : timelineData.length === 0 ? (
                <EmptyState
                  icon={Inbox}
                  title="Belum ada data tren"
                  hint="Data tren muncul setelah ada job pada satu jam penuh."
                />
              ) : (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={timelineData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e9ef" />
                      <XAxis dataKey="label" fontSize={11} tickLine={false} axisLine={false} />
                      <YAxis fontSize={11} allowDecimals={false} tickLine={false} axisLine={false} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Line
                        type="monotone"
                        dataKey="count"
                        stroke="#257e7b"
                        strokeWidth={2}
                        dot={{ r: 3, fill: "#257e7b" }}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Panel>

            <Panel
              title="Perlu perhatian"
              desc="Job yang butuh tindakan: review, gagal sementara, gagal permanen"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[40px] sm:min-h-8"
                  onClick={() => setTab("jobs")}
                >
                  Lihat semua pekerjaan
                </Button>
              }
            >
              {loading && !metrics ? (
                <Skel block />
              ) : attentionJobs.length === 0 ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="h-4 w-4 text-[#047857]" aria-hidden="true" />
                  Tidak ada job yang butuh tindakan saat ini.
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {attentionJobs.map((j) => (
                    <li key={j.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Badge variant={toneOf(j.status)}>{labelOf(j.status)}</Badge>
                      <span className="font-medium">{j.resource_type}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                        {j.last_error || "Tanpa pesan error"}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[40px] sm:min-h-8"
                        onClick={() => retryJob(j.id)}
                        disabled={busyJob === j.id || !canOperate}
                        aria-label={`Retry job ${j.resource_type} ${j.source_resource_id}`}
                      >
                        {busyJob === j.id ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Retry
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsContent>

          {/* CONNECTIONS */}
          <TabsContent value="connections" className="mt-5">
            <Panel
              title="Status konektivitas"
              desc="Uji ketersediaan tiap sistem terintegrasi lewat adapter-nya"
            >
              {loading && systems.length === 0 ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Skel block />
                  <Skel block />
                  <Skel block />
                </div>
              ) : systems.length === 0 ? (
                <EmptyState icon={Server} title="Belum ada sistem" hint="Daftarkan sistem eksternal terlebih dahulu." />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {systems.map((s) => {
                    const st = checkState[s.name] || { status: "idle" as const };
                    return (
                      <div key={s.id} className="min-w-0 rounded-lg border border-border bg-card p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <Server className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                            <span className="truncate font-medium capitalize">{s.name}</span>
                          </div>
                          <Badge variant="outline">{s.system_type}</Badge>
                        </div>
                        <p className="mt-2 break-all font-mono text-xs text-muted-foreground" title={s.fhir_base_url}>
                          {s.fhir_base_url}
                        </p>
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              s.enabled ? "bg-[#047857]" : "bg-muted-foreground"
                            )}
                            aria-hidden="true"
                          />
                          {s.enabled ? "Aktif" : "Nonaktif"} · {s.auth_type}
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-[40px] sm:min-h-8"
                            onClick={() => checkConn(s.name)}
                            disabled={st.status === "loading"}
                          >
                            {st.status === "loading" ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <PlugZap className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            Cek konektivitas
                          </Button>
                          {st.status === "ok" && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-[#047857]">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              {st.msg}
                            </span>
                          )}
                          {st.status === "fail" && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                              {st.msg}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
          </TabsContent>

          {/* JOBS */}
          <TabsContent value="jobs" className="mt-5">
            <Panel
              title="Riwayat pekerjaan sinkronisasi"
              desc={`${jobTotal} dari ${totalJobs} job`}
              action={
                <div className="flex flex-wrap gap-1.5">
                  <FilterChip active={jobFilter === "all"} onClick={() => setJobFilter("all")}>
                    Semua
                  </FilterChip>
                  {jobStatuses.map((s) => (
                    <FilterChip key={s} active={jobFilter === s} onClick={() => setJobFilter(s)}>
                      {labelOf(s)}
                    </FilterChip>
                  ))}
                </div>
              }
            >
              <div className="overflow-x-auto">
                <Table>
                  <caption className="sr-only">
                    Daftar job sinkronisasi beserta status, jumlah percobaan, sumber, dan aksi retry
                  </caption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Waktu</TableHead>
                      <TableHead>Resource</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Percobaan</TableHead>
                      <TableHead>ID sumber</TableHead>
                      <TableHead>Error terakhir</TableHead>
                      <TableHead className="text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading && jobs.length === 0 ? (
                      <SkeletonRows cols={7} rows={6} />
                    ) : jobs.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7}>
                          <EmptyState
                            icon={Inbox}
                            title="Tidak ada job pada filter ini"
                            hint="Ubah filter status untuk melihat job lain."
                          />
                        </TableCell>
                      </TableRow>
                    ) : (
                      jobs.map((j) => (
                        <TableRow key={j.id}>
                          <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                            {fmtTime(j.created_at)}
                          </TableCell>
                          <TableCell className="font-medium">{j.resource_type}</TableCell>
                          <TableCell>
                            <Badge variant={toneOf(j.status)}>{labelOf(j.status)}</Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono-num">{j.attempt_count}</TableCell>
                          <TableCell className="max-w-[200px] truncate font-mono text-xs text-muted-foreground" title={j.source_resource_id}>
                            {j.source_resource_id}
                          </TableCell>
                          <TableCell className="max-w-[320px] truncate text-muted-foreground" title={j.last_error || ""}>
                            {j.last_error || <span className="text-muted-foreground/70">n/a</span>}
                          </TableCell>
                          <TableCell className="text-right">
                            {ACTIONABLE.includes(j.status) ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="min-h-[40px] sm:min-h-8"
                                onClick={() => retryJob(j.id)}
                                disabled={busyJob === j.id || !canOperate}
                                aria-label={`Retry job ${j.resource_type} ${j.source_resource_id}`}
                              >
                                {busyJob === j.id ? (
                                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                Retry
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground/70">n/a</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              <Pagination page={jobPage} totalPages={jobTotalPages} total={jobTotal}
                onPage={setJobPage} label="pekerjaan" />
            </Panel>
          </TabsContent>

          {/* CONFLICTS */}
          <TabsContent value="conflicts" className="mt-5">
            <Panel
              title="Konflik data"
              desc={`${conflictTotal} konflik terdeteksi, perlu peninjauan manual`}
            >
              {loading && conflicts.length === 0 ? (
                <Skel block />
              ) : conflicts.length === 0 ? (
                <EmptyState
                  icon={GitCompareArrows}
                  title="Tidak ada konflik"
                  hint="Tidak ditemukan perbedaan versi yang butuh peninjauan."
                />
              ) : (
                <ul className="space-y-3">
                  {conflicts.map((c) => (
                    <li key={c.id} className="rounded-lg border border-border bg-card p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <GitCompareArrows className="h-4 w-4 text-primary" aria-hidden="true" />
                          <span className="font-medium">{c.resource_type}</span>
                          <Badge variant={c.resolution === "pending" ? "warning" : "success"}>
                            {c.resolution === "pending" ? "Menunggu" : "Selesai"}
                          </Badge>
                        </div>
                        <span className="text-xs text-muted-foreground">{fmtTime(c.detected_at)}</span>
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="rounded-md bg-muted/60 px-3 py-2">
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Versi sumber</p>
                          <p className="truncate font-mono text-xs" title={c.source_version}>{c.source_version}</p>
                        </div>
                        <div className="rounded-md bg-muted/60 px-3 py-2">
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Versi tujuan</p>
                          <p className="truncate font-mono text-xs" title={c.target_version}>{c.target_version}</p>
                        </div>
                      </div>
                      <p className="mt-3 text-sm text-muted-foreground">{c.note}</p>
                      {c.resolution === "pending" && (
                        <div className="mt-3">
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-[40px] sm:min-h-8"
                            onClick={() => resolveConflict(c.id)}
                            disabled={busyConflict === c.id || !canOperate}
                          >
                            {busyConflict === c.id ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            Tandai selesai
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <Pagination page={conflictPage} totalPages={conflictTotalPages} total={conflictTotal}
                onPage={setConflictPage} label="konflik" />
            </Panel>
          </TabsContent>

          {/* MAPPINGS */}
          <TabsContent value="mappings" className="mt-5">
            <Panel
              title="Pemetaan identitas"
              desc={`${mapTotal} pemetaan lintas sistem sesuai filter`}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      value={mapQuery}
                      onChange={(e) => setMapQuery(e.target.value)}
                      placeholder="Cari identifier"
                      className="min-h-[40px] w-full pl-8 sm:min-h-8 sm:w-56"
                      aria-label="Cari pemetaan berdasarkan identifier"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <FilterChip active={mapType === "all"} onClick={() => setMapType("all")}>
                      Semua tipe
                    </FilterChip>
                    {mappingTypes.map((t) => (
                      <FilterChip key={t} active={mapType === t} onClick={() => setMapType(t)}>
                        {t}
                      </FilterChip>
                    ))}
                  </div>
                </div>
              }
            >
              {/* Form pemetaan IHS — pasien lokal ke pasien SATUSEHAT yang sudah ada.
                  Hanya untuk Patient; Encounter/Observation mengikuti otomatis. */}
              <form
                className="mb-4 rounded-lg border border-border bg-muted/30 p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  createIhsMapping();
                }}
              >
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Petakan pasien lokal ke IHS SATUSEHAT
                </p>
                <div className="grid gap-2 sm:grid-cols-[9rem_1fr_11rem_auto]">
                  <select
                    value={ihsSourceSystem}
                    onChange={(e) => setIhsSourceSystem(e.target.value)}
                    aria-label="Sistem sumber pasien"
                    className="min-h-[40px] rounded-md border border-border bg-background px-2 text-sm sm:min-h-9"
                  >
                    <option value="openemr">OpenEMR</option>
                    <option value="openmrs">OpenMRS</option>
                  </select>
                  <Input
                    value={ihsSourceId}
                    onChange={(e) => setIhsSourceId(e.target.value)}
                    placeholder="uuid pasien di sistem sumber"
                    aria-label="Identifier pasien di sistem sumber"
                    className="min-h-[40px] font-mono text-xs sm:min-h-9"
                  />
                  <Input
                    value={ihsValue}
                    onChange={(e) => setIhsValue(e.target.value)}
                    placeholder="IHS tujuan (angka)"
                    inputMode="numeric"
                    aria-label="Nomor IHS tujuan di SATUSEHAT"
                    className="min-h-[40px] font-mono text-xs sm:min-h-9"
                  />
                  <Button type="submit" disabled={ihsBusy} className="min-h-[40px] sm:min-h-9">
                    {ihsBusy ? "Menyimpan…" : "Petakan"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  SATUSEHAT tidak mengizinkan pembuatan Patient lewat API, jadi pasien harus
                  sudah ada di SATUSEHAT. Pemetaan langsung berstatus terverifikasi.
                </p>
              </form>

              <div className="overflow-x-auto">
                <Table>
                  <caption className="sr-only">Pemetaan identifier sumber ke target antar sistem</caption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID sumber</TableHead>
                      <TableHead>ID target</TableHead>
                      <TableHead>Tipe</TableHead>
                      <TableHead>Status validasi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading && mappings.length === 0 ? (
                      <SkeletonRows cols={4} rows={6} />
                    ) : mappings.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <EmptyState
                            icon={Link2}
                            title="Tidak ada pemetaan cocok"
                            hint="Ubah kata kunci atau filter tipe identifier."
                          />
                        </TableCell>
                      </TableRow>
                    ) : (
                      mappings.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="font-mono text-xs">{m.source_identifier}</TableCell>
                          <TableCell className="font-mono text-xs">{m.target_identifier}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{m.identifier_type}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant={m.validation_status === "verified" ? "success" : "warning"}>
                              {m.validation_status === "verified" ? "Terverifikasi" : m.validation_status}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              <Pagination page={mapPage} totalPages={mapTotalPages} total={mapTotal}
                onPage={setMapPage} label="pemetaan" />
            </Panel>
          </TabsContent>

          {/* INTEGRATIONS */}
          <TabsContent value="transform" className="mt-5">
            <TransformPanel />
          </TabsContent>

          <TabsContent value="integrations" className="mt-5">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Panel
                title="Inbound SATUSEHAT (selektif)"
                desc="Baca Patient dari SATUSEHAT berdasarkan IHS, hanya baca"
              >
                <form onSubmit={(e) => { e.preventDefault(); runInbound(); }} className="space-y-3">
                  <div className="space-y-1.5">
                    <label htmlFor="inbound-ihs" className="text-sm font-medium">IHS pasien</label>
                    <Input
                      id="inbound-ihs"
                      inputMode="numeric"
                      value={inboundIhs}
                      onChange={(e) => { setInboundIhs(e.target.value); setInboundError(""); setInbound(null); }}
                      placeholder="Masukkan nomor IHS pasien"
                      autoComplete="off"
                      required
                    />
                  </div>
                  {inboundError && <p role="alert" className="text-sm text-destructive">{inboundError}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="outline" size="sm"
                      className="min-h-[44px] sm:min-h-9" disabled={inboundBusy || !canOperate}
                      title={!canOperate ? "Butuh role operator" : undefined}>
                      {inboundBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        : <Link2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
                      Ambil Patient
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => {
                      setInboundIhs("100000030009"); setInboundError("");
                    }}>Isi contoh demo</Button>
                  </div>
                  <p className="text-xs text-muted-foreground">Contoh demo hanya untuk mode mock atau sandbox.</p>
                </form>
                <pre className="mt-3 max-h-64 overflow-auto rounded-md border border-border bg-muted/50 p-3 font-mono text-xs">
{inboundBusy
  ? "Memuat…"
  : inbound
  ? JSON.stringify(inbound, null, 2)
  : "Belum ada permintaan. Tekan tombol untuk membaca Patient."}
                </pre>
              </Panel>

              <Panel
                title="SSRME: akses RME nasional"
                desc="Tautan persetujuan pasien (CHLink) dan tautan buka RME (SHLink)"
              >
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {SSRME_FIELDS.map(({ key, label }) => (
                      <div key={key} className="space-y-1.5">
                        <label htmlFor={`ssrme-${key}`} className="text-sm font-medium">{label}</label>
                        <Input id={`ssrme-${key}`} value={ssrmeFields[key]}
                          inputMode={key.endsWith("_id") ? "numeric" : "text"}
                          autoComplete="off" required
                          onChange={(e) => {
                            setSsrmeFields((prev) => ({ ...prev, [key]: e.target.value }));
                            setSsrmeError("");
                            setSsrme(null);
                          }} />
                      </div>
                    ))}
                  </div>
                  {ssrmeError && <p role="alert" className="text-sm text-destructive">{ssrmeError}</p>}
                  <Button type="button" variant="ghost" size="sm" onClick={() => {
                    setSsrmeFields({
                      patient_id: "100000030009", patient_name: "Budi Santoso",
                      practitioner_id: "10009880010", practitioner_name: "dr. Contoh",
                      organization_id: process.env.NEXT_PUBLIC_SATUSEHAT_ORG_ID || "100000000000001",
                      organization_name: "STAGING",
                    });
                    setSsrmeError("");
                  }}>Isi contoh demo</Button>
                  <p className="text-xs text-muted-foreground">Periksa semua identitas sebelum membuat tautan. Contoh demo hanya untuk mode mock atau sandbox.</p>
                  <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-[44px] sm:min-h-9"
                    onClick={() => runSsrme("chlink")}
                    disabled={ssrmeBusy || !canOperate}
                  >
                    {ssrmeBusy ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <GitCompareArrows className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Buat tautan persetujuan (CHLink)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-[44px] sm:min-h-9"
                    onClick={() => runSsrme("shlink")}
                    disabled={ssrmeBusy || !canOperate}
                  >
                    {ssrmeBusy ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <PlugZap className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Buat tautan buka RME (SHLink)
                  </Button>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[color:var(--primary)]"
                      checked={ssrmeEmergency}
                      onChange={(e) => setSsrmeEmergency(e.target.checked)}
                    />
                    Mode darurat (EMERGENCY)
                  </label>
                  </div>
                </div>

                <div className="mt-3 rounded-md border border-border bg-muted/40 p-3" aria-live="polite">
                  {ssrmeBusy ? (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Membuat tautan SSRME…
                    </div>
                  ) : !ssrme ? (
                    <p className="text-sm text-muted-foreground">
                      Belum ada tautan. Pilih aksi di atas untuk membuat tautan persetujuan atau buka RME.
                    </p>
                  ) : ssrme.ok === false ? (
                    <div className="flex items-start gap-2 text-sm text-[color:var(--danger,#b91c1c)]">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Gagal: {String(ssrme.error || "respons tidak valid")}</span>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {ssrme.verification_url && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm">
                            Tautan persetujuan pasien siap
                            {ssrme.kind === "chlink" ? " (CHLink)" : ""}.
                          </span>
                          <a
                            href={ssrme.verification_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-primary bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90"
                          >
                            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                            Buka tautan persetujuan
                          </a>
                        </div>
                      )}
                      {ssrme.shlink_url && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm">
                            Tautan buka RME nasional siap
                            {ssrme.emergency ? " (mode darurat)" : ""}.
                          </span>
                          <a
                            href={ssrme.shlink_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-primary bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90"
                          >
                            <ExternalLink className="h-4 w-4" aria-hidden="true" />
                            Buka RME nasional
                          </a>
                        </div>
                      )}
                      {!ssrme.verification_url && !ssrme.shlink_url && (
                        <p className="text-sm text-muted-foreground">
                          Permintaan diterima, tetapi tautan tidak tersedia pada respons.
                        </p>
                      )}
                      <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer select-none">Lihat respons mentah</summary>
                        <pre className="mt-2 max-h-48 overflow-auto rounded bg-background p-2 font-mono">
{JSON.stringify(ssrme.data ?? ssrme, null, 2)}
                        </pre>
                      </details>
                    </div>
                  )}
                </div>
              </Panel>
            </div>
          </TabsContent>
        </Tabs>
      </main>

      <footer className="mx-auto max-w-[1180px] px-4 pb-8 pt-2 text-xs text-muted-foreground sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <span>
            Sumber data: Management API
            {lastUpdated ? ` · diperbarui ${lastUpdated}` : ""}
          </span>
          <a
            href="/api/proxy/docs"
            target="_blank"
            rel="noreferrer"
            className="rounded underline-offset-2 hover:underline"
          >
            Dokumentasi API
          </a>
        </div>
      </footer>

      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

const tooltipStyle = {
  borderRadius: 8,
  border: "1px solid #dcdfe5",
  fontSize: 12,
  boxShadow: "0 6px 18px rgba(15,23,42,0.08)",
};

/* ---------- small building blocks ---------- */

function Kpi({
  label,
  value,
  sub,
  icon: Icon,
  bar,
}: {
  label: string;
  value: React.ReactNode;
  sub: React.ReactNode;
  icon: any;
  bar?: number;
}) {
  return (
    <div className="panel p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
          <p className="mt-1 font-mono-num text-3xl font-semibold tracking-tight text-foreground">
            {value}
          </p>
        </div>
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground"
          aria-hidden="true"
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
      {typeof bar === "number" && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.max(0, Math.min(100, bar))}%` }}
          />
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}

function Panel({
  title,
  desc,
  action,
  children,
  className,
}: {
  title: string;
  desc?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("panel", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {desc && <p className="mt-0.5 text-xs text-muted-foreground">{desc}</p>}
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function EmptyState({ icon: Icon, title, hint }: { icon: any; title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
      <span className="grid h-10 w-10 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
        <Icon className="h-5 w-5" />
      </span>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="max-w-xs text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "min-h-[34px] rounded-md border px-2.5 text-xs font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground"
      )}
    >
      {children}
    </button>
  );
}

function Pagination({
  page,
  totalPages,
  total,
  onPage,
  label,
}: {
  page: number;
  totalPages: number;
  total: number;
  onPage: (p: number) => void;
  label: string;
}) {
  if (total === 0) return null;
  const start = (page - 1) * PAGE_SIZE + 1;
  const end = Math.min(page * PAGE_SIZE, total);
  return (
    <nav
      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
      aria-label={`Navigasi halaman ${label}`}
    >
      <p className="text-xs text-muted-foreground">
        Menampilkan <span className="font-mono-num font-medium text-foreground">{start}</span>
        {"–"}
        <span className="font-mono-num font-medium text-foreground">{end}</span> dari{" "}
        <span className="font-mono-num font-medium text-foreground">{total}</span> {label}
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="min-h-[36px]"
          onClick={() => onPage(page - 1)}
          disabled={page <= 1}
          aria-label={`Halaman ${label} sebelumnya`}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Sebelumnya
        </Button>
        <span className="px-1 text-xs text-muted-foreground" aria-hidden="true">
          <span className="font-mono-num font-medium text-foreground">{page}</span> / {totalPages}
        </span>
        <Button
          variant="outline"
          size="sm"
          className="min-h-[36px]"
          onClick={() => onPage(page + 1)}
          disabled={page >= totalPages}
          aria-label={`Halaman ${label} berikutnya`}
        >
          Berikutnya
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

function Skel({ block, w = "w-full" }: { block?: boolean; w?: string }) {
  return (
    <span
      className={cn(
        "block animate-pulse rounded bg-muted",
        block ? "h-24 w-full" : `h-5 ${w}`
      )}
      aria-hidden="true"
    />
  );
}

function SkeletonRows({ cols, rows }: { cols: number; rows: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <TableRow key={r}>
          {Array.from({ length: cols }).map((__, c) => (
            <TableCell key={c}>
              <span className="block h-4 w-full animate-pulse rounded bg-muted" aria-hidden="true" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}
