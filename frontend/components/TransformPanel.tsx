"use client";

// Tab "Transformasi" — memperlihatkan proses transform middleware secara langsung:
// alur (Sumber -> transform -> Tujuan), hasil before/after, dan aturan yang
// diterapkan. Memakai endpoint read-only POST /api/v1/transform/preview
// (tidak menyimpan data, tidak mengirim ke sistem tujuan).
import { useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Code2,
  Loader2,
  Sparkles,
  TriangleAlert,
  Wand2,
} from "lucide-react";

import { apiPost } from "../lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type Preset = {
  id: string;
  label: string;
  source: string; // label sistem sumber (untuk indikator alur)
  target: "openmrs" | "openemr" | "satusehat";
  context: Record<string, any>;
  resource: any;
};

const TARGET_LABEL: Record<string, string> = {
  openmrs: "OpenMRS",
  openemr: "OpenEMR",
  satusehat: "SATUSEHAT",
};

const PRESETS: Preset[] = [
  {
    id: "openmrs-satusehat-obs",
    label: "OpenMRS → SATUSEHAT · Observation (LOINC)",
    source: "OpenMRS",
    target: "satusehat",
    context: {},
    resource: {
      resourceType: "Observation",
      status: "final",
      code: { text: "body_temp" },
      valueQuantity: { value: 36.8, unit: "Cel" },
      subject: { reference: "Patient/MRN-001" },
    },
  },
  {
    id: "openemr-satusehat-obs",
    label: "OpenEMR → SATUSEHAT · Observation (LOINC)",
    source: "OpenEMR",
    target: "satusehat",
    context: {},
    resource: {
      resourceType: "Observation",
      status: "final",
      code: { text: "heart_rate" },
      valueQuantity: { value: 82, unit: "/min" },
      subject: { reference: "Patient/1" },
    },
  },
  {
    id: "openmrs-openemr-patient",
    label: "OpenMRS → OpenEMR · Patient (name official)",
    source: "OpenMRS",
    target: "openemr",
    context: {},
    resource: {
      resourceType: "Patient",
      identifier: [{ system: "http://openmrs.org/mrn", value: "MRN-001" }],
      name: [{ family: "Santoso", given: ["Budi"] }],
      gender: "male",
      birthDate: "1990-01-01",
    },
  },
  {
    id: "openemr-openmrs-patient",
    label: "OpenEMR → OpenMRS · Patient (identifier normalized)",
    source: "OpenEMR",
    target: "openmrs",
    context: {},
    resource: {
      resourceType: "Patient",
      identifier: [{ system: "http://openemr.org/pid", value: "1" }],
      name: [{ use: "official", family: "Santoso", given: ["Budi"] }],
    },
  },
  {
    id: "satusehat-openmrs-obs",
    label: "SATUSEHAT → OpenMRS · Observation",
    source: "SATUSEHAT",
    target: "openmrs",
    context: { patient_ref: "Patient/100000030009" },
    resource: {
      resourceType: "Observation",
      status: "final",
      code: { coding: [{ system: "http://loinc.org", code: "8310-5", display: "Body temperature" }] },
      valueQuantity: { value: 37.1, unit: "Cel" },
    },
  },
  {
    id: "openmrs-satusehat-encounter-bundle",
    label: "OpenMRS → SATUSEHAT · Encounter → transaction Bundle (real)",
    source: "OpenMRS",
    target: "satusehat",
    context: {
      satusehat_mode: "sandbox",
      patient_ihs: "100000030009",
      encounter_id: "enc-123",
    },
    resource: {
      resourceType: "Encounter",
      status: "finished",
      diagnoses: [
        { code: "J06.9", display: "Acute upper respiratory infection, unspecified" },
      ],
    },
  },
];

function pretty(v: any): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

export default function TransformPanel() {
  const [presetId, setPresetId] = useState<string>(PRESETS[0].id);
  const preset = useMemo(
    () => PRESETS.find((p) => p.id === presetId) ?? PRESETS[0],
    [presetId]
  );

  const [target, setTarget] = useState<Preset["target"]>(preset.target);
  const [sourceLabel, setSourceLabel] = useState<string>(preset.source);
  const [context, setContext] = useState<Record<string, any>>(preset.context);
  const [resourceText, setResourceText] = useState<string>(pretty(preset.resource));

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string>("");
  const [parseError, setParseError] = useState<string>("");

  function applyPreset(id: string) {
    const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0];
    setPresetId(id);
    setTarget(p.target);
    setSourceLabel(p.source);
    setContext(p.context);
    setResourceText(pretty(p.resource));
    setResult(null);
    setError("");
    setParseError("");
  }

  async function runPreview() {
    setError("");
    setResult(null);
    let resource: any;
    try {
      resource = JSON.parse(resourceText);
      setParseError("");
    } catch (e: any) {
      setParseError("JSON tidak valid: " + String(e.message || e));
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost("/api/v1/transform/preview", {
        resource,
        target_system: target,
        context,
      });
      setResult(r);
    } catch (e: any) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }

  const isBuilder = result?.path === "satusehat-builder";

  return (
    <div className="space-y-4">
      <section className="panel">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">Transformasi (pratinjau langsung)</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Lihat alur Sumber → transform → Tujuan, hasil before/after, dan aturan yang
              diterapkan. Read-only: tidak menyimpan data, tidak mengirim ke sistem tujuan.
            </p>
          </div>
        </div>

        <div className="space-y-4 p-5">
          {/* Pemilih skenario */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                Skenario / arah transform
              </span>
              <select
                value={presetId}
                onChange={(e) => applyPreset(e.target.value)}
                className="min-h-[40px] w-full rounded-md border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                Sistem tujuan (target profile)
              </span>
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value as Preset["target"])}
                className="min-h-[40px] w-full rounded-md border border-border bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="satusehat">SATUSEHAT</option>
                <option value="openmrs">OpenMRS</option>
                <option value="openemr">OpenEMR</option>
              </select>
            </label>
          </div>

          {/* Indikator alur */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            <Badge variant="info">{sourceLabel}</Badge>
            <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 font-medium text-primary">
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" /> transform
            </span>
            <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Badge variant="success">{TARGET_LABEL[target]}</Badge>
            {context?.satusehat_mode && (
              <span className="ml-auto text-xs text-muted-foreground">
                jalur SATUSEHAT real (transaction Bundle)
              </span>
            )}
          </div>

          {/* Editor resource sumber */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Code2 className="h-3.5 w-3.5" aria-hidden="true" /> Resource sumber (FHIR JSON, bisa diedit)
              </span>
            </div>
            <textarea
              value={resourceText}
              onChange={(e) => setResourceText(e.target.value)}
              spellCheck={false}
              rows={10}
              className="w-full rounded-md border border-border bg-muted/40 p-3 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Resource sumber (FHIR JSON)"
            />
            {parseError && (
              <p className="mt-1 flex items-center gap-1 text-xs text-[color:var(--danger,#b91c1c)]">
                <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" /> {parseError}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={runPreview} disabled={busy} className="min-h-[44px] sm:min-h-9">
              {busy ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
              )}
              Pratinjau transformasi
            </Button>
            {result?.path && (
              <Badge variant={isBuilder ? "review" : "secondary"}>
                {isBuilder ? "jalur: SATUSEHAT builder (Bundle)" : "jalur: generik"}
              </Badge>
            )}
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-[color:var(--danger,#b91c1c)]/40 bg-[color:var(--danger,#b91c1c)]/5 p-3 text-sm text-[color:var(--danger,#b91c1c)]">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Gagal: {error}</span>
            </div>
          )}
        </div>
      </section>

      {/* Hasil: before/after + aturan */}
      <div aria-live="polite">
        {result && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="panel">
                <div className="border-b border-border/70 px-5 py-3">
                  <h3 className="text-sm font-semibold text-foreground">Sumber (sebelum)</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {result.source?.resourceType ?? "resource"} apa adanya
                  </p>
                </div>
                <pre className="max-h-[420px] overflow-auto p-4 font-mono text-xs">
{pretty(result.source)}
                </pre>
              </section>

              <section className="panel">
                <div className="border-b border-border/70 px-5 py-3">
                  <h3 className="text-sm font-semibold text-foreground">Hasil transform (sesudah)</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    untuk target <strong>{TARGET_LABEL[result.target ?? target]}</strong>
                  </p>
                </div>
                <pre className="max-h-[420px] overflow-auto p-4 font-mono text-xs">
{pretty(result.transformed)}
                </pre>
              </section>
            </div>

            <section className="panel">
              <div className="border-b border-border/70 px-5 py-3">
                <h3 className="text-sm font-semibold text-foreground">
                  Aturan yang diterapkan ({result.rules_applied?.length ?? 0})
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Transformasi bersifat deterministik — aturan inilah yang mengubah sumber menjadi hasil.
                </p>
              </div>
              <div className="p-5">
                {result.rules_applied?.length ? (
                  <ul className="flex flex-wrap gap-2">
                    {result.rules_applied.map((r: string, i: number) => (
                      <li key={i}>
                        <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-1 font-mono text-xs">
                          <CheckCircle2 className="h-3.5 w-3.5 text-[color:var(--success,#047857)]" aria-hidden="true" />
                          {r}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Tidak ada aturan yang diubah untuk kombinasi ini (resource sudah sesuai target).
                  </p>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
