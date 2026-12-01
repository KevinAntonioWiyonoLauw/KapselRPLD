# Harness uji integrasi NYATA (bukan mock) — manual, bukan CI.
# Prasyarat: EHR real + SATUSEHAT sandbox hidup, .env sudah diisi (mode real/sandbox),
# backend jalan (APP_PORT), seed sudah dijalankan.
# Jalankan: powershell -ExecutionPolicy Bypass -File scripts/test-real.ps1 [-BaseUrl http://localhost:8001]
param(
  [string]$BaseUrl = "http://localhost:8001",
  [string]$AdminUser = "admin",
  [string]$AdminPass = "admin123"
)
$ErrorActionPreference = "Stop"
$B = $BaseUrl
Write-Host "=== UJI INTEGRASI REAL @ $B ===" -ForegroundColor Cyan

$t = (Invoke-RestMethod -Method Post -Uri "$B/api/v1/auth/login" -ContentType "application/json" `
      -Body (@{username=$AdminUser;password=$AdminPass}|ConvertTo-Json)).token
$HJ = @{ Authorization = "Bearer $t"; "Content-Type" = "application/json" }
$H  = @{ Authorization = "Bearer $t" }

function Poll($id){
  for($i=0;$i -lt 20;$i++){
    $j = Invoke-RestMethod "$B/api/v1/jobs/$id" -Headers $H
    if($j.status -in @('success','needs_review','failed_perm','failed_temp','conflict')){ return $j }
    Start-Sleep -Seconds 3
  }
  return $j
}
function Enq($src,$tgt,$res){
  $body = @{ source_system=$src; target_system=$tgt; resource=$res } | ConvertTo-Json -Depth 20
  $j = Invoke-RestMethod -Method Post -Uri "$B/api/v1/jobs/enqueue" -Headers $HJ -Body $body
  return (Poll $j.job_id)
}
function Show($label,$j){ Write-Host ("  {0,-46} -> {1} {2}" -f $label,$j.status,$j.last_error) }

# 1) Connectivity
Write-Host "`n[1] Cek konektivitas sistem:"
foreach($s in "openmrs","openemr","satusehat"){
  try { $r = Invoke-RestMethod -Method Post -Uri "$B/api/v1/systems/$s/check" -Headers $H -TimeoutSec 30
        Write-Host ("  {0,-10} ok={1} http={2}" -f $s,$r.ok,$r.http_status) }
  catch { Write-Host ("  {0,-10} EXC {1}" -f $s,$_.Exception.Message) }
}

# 2) Outbound ke SATUSEHAT sandbox (pasien IHS valid = MRN-001 -> 100000030009)
Write-Host "`n[2] Outbound -> SATUSEHAT sandbox:"
Show "OpenMRS -> SATUSEHAT Encounter"  (Enq "openmrs" "satusehat" @{resourceType="Encounter";status="finished";subject=@{reference="Patient/MRN-001"};diagnoses=@(@{code="J06.9";display="Acute URI"})})
Show "OpenMRS -> SATUSEHAT Observation" (Enq "openmrs" "satusehat" @{resourceType="Observation";status="final";subject=@{reference="Patient/MRN-001"};code=@{text="body_temp"};valueQuantity=@{value=37.2;unit="Cel"}})
Show "OpenEMR -> SATUSEHAT Encounter"  (Enq "openemr" "satusehat" @{resourceType="Encounter";status="finished";subject=@{reference="Patient/MRN-001"};diagnoses=@(@{code="J06.9";display="Acute URI"})})
Show "OpenEMR -> SATUSEHAT Observation" (Enq "openemr" "satusehat" @{resourceType="Observation";status="final";subject=@{reference="Patient/MRN-001"};code=@{text="body_weight"};valueQuantity=@{value=62;unit="kg"}})

# 3) Bidirectional OpenMRS <-> OpenEMR (via adapter, mode real)
Write-Host "`n[3] OpenMRS <-> OpenEMR:"
Show "OpenMRS -> OpenEMR Patient" (Enq "openmrs" "openemr" @{resourceType="Patient";identifier=@(@{system="http://openmrs.org/mrn";value="MRN-001"});name=@(@{family="Santoso";given=@("Budi")});gender="male";birthDate="1990-01-01"})

# 4) Inbound SATUSEHAT -> OpenMRS (policy + pull)
Write-Host "`n[4] Inbound SATUSEHAT -> OpenMRS:"
try {
  $pol = @{ resource_type="Observation"; target_system="openmrs"; filter=@{subject="Patient/100000030009"}; enabled=$true } | ConvertTo-Json
  $p = Invoke-RestMethod -Method Post -Uri "$B/api/v1/satusehat/inbound-policies" -Headers $HJ -Body $pol
  $pull = Invoke-RestMethod -Method Post -Uri "$B/api/v1/satusehat/inbound/pull" -Headers $HJ
  Write-Host ("  pull: " + ($pull.results | ConvertTo-Json -Compress))
} catch { Write-Host ("  inbound EXC: " + $_.Exception.Message) }

Write-Host "`n=== SELESAI. Lihat docs/real-test-report.md untuk interpretasi. ===" -ForegroundColor Green
