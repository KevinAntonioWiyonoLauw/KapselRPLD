import { test, expect, Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Dashboard e2e + accessibility tests (#19), updated for the login form.
// Requires the stack running: backend (mock) + dashboard at BASE_URL.
// Demo account: admin / admin123 (from .env).

async function login(page: Page) {
  await page.goto("/");
  await page.locator("#username").fill("admin");
  await page.locator("#password").fill("admin123");
  await page.getByRole("button", { name: "Masuk" }).click();
}

async function waitLoaded(page: Page) {
  await login(page);
  await expect(page.getByText("Total pekerjaan")).toBeVisible({ timeout: 30_000 });
}

test("login form authenticates and reveals the dashboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Masuk ke Console" })).toBeVisible();
  // Wrong password is rejected.
  await page.locator("#username").fill("admin");
  await page.locator("#password").fill("salah-sekali");
  await page.getByRole("button", { name: "Masuk" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  // Correct credentials log in.
  await page.locator("#password").fill("admin123");
  await page.getByRole("button", { name: "Masuk" }).click();
  await expect(page.getByText("Total pekerjaan")).toBeVisible({ timeout: 30_000 });
});

test("dashboard loads with KPI cards and 7 tabs", async ({ page }) => {
  await waitLoaded(page);
  await expect(page.getByText("Tingkat sukses")).toBeVisible();
  for (const t of ["Ringkasan", "Konektivitas", "Pekerjaan", "Konflik", "Pemetaan", "Transformasi", "Integrasi"]) {
    await expect(page.getByRole("tab", { name: t })).toBeVisible();
  }
});

test("tabs navigate and jobs tab shows the jobs panel", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("tab", { name: "Pekerjaan" }).click();
  // The jobs panel header is always present after navigating to the tab,
  // regardless of how many jobs exist (fresh CI DB may have zero).
  await expect(page.getByText("Riwayat pekerjaan sinkronisasi")).toBeVisible();
});

test("dark mode toggle applies and persists across reload", async ({ page }) => {
  await waitLoaded(page);
  // start from a known light state
  await page.evaluate(() => localStorage.setItem("theme", "light"));
  await page.reload();
  await expect(page.getByText("Total pekerjaan")).toBeVisible();
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
  expect(await isDark()).toBe(false);
  await page.getByRole("button", { name: /mode gelap/i }).click();
  expect(await isDark()).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("dark");
  await page.reload();
  await expect(page.getByText("Total pekerjaan")).toBeVisible();
  expect(await isDark()).toBe(true); // persisted
});

test("login resolves a role and shows the badge", async ({ page }) => {
  await waitLoaded(page);
  await expect(page.locator('[aria-label^="Peran saat ini"]')).toBeVisible();
});

test("logout returns to the login form", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("button", { name: "Keluar" }).click();
  await expect(page.getByRole("heading", { name: "Masuk ke Console" })).toBeVisible();
});

test("login page has no serious accessibility violations", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Masuk ke Console" })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious, "Pelanggaran a11y serius (login): " + JSON.stringify(serious.map((v) => v.id))).toEqual([]);
});

test("dashboard has no serious accessibility violations", async ({ page }) => {
  await waitLoaded(page);
  // Ensure data has finished loading before scanning (avoid transient states).
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical"
  );
  expect(
    serious,
    "Pelanggaran a11y serius: " + JSON.stringify(serious.map((v) => v.id))
  ).toEqual([]);
});

test("transform tab shows flow, before/after, and applied rules", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("tab", { name: "Transformasi" }).click();
  // Panel header + flow indicator present
  await expect(page.getByText("Transformasi (pratinjau langsung)")).toBeVisible();
  await expect(page.getByText("transform", { exact: true })).toBeVisible();
  // Run preview with the default scenario (OpenMRS -> SATUSEHAT Observation)
  await page.getByRole("button", { name: "Pratinjau transformasi" }).click();
  // Before/after panels + applied rules appear
  await expect(page.getByText("Sumber (sebelum)")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Hasil transform (sesudah)")).toBeVisible();
  await expect(page.getByText(/Aturan yang diterapkan/)).toBeVisible();
  // The LOINC mapping rule is rendered for the body_temp preset
  await expect(page.getByText(/loinc-mapped\(body_temp->8310-5\)/)).toBeVisible();
});

test("transform tab has no serious accessibility violations", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("tab", { name: "Transformasi" }).click();
  await page.getByRole("button", { name: "Pratinjau transformasi" }).click();
  await expect(page.getByText("Sumber (sebelum)")).toBeVisible({ timeout: 15_000 });
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical"
  );
  expect(
    serious,
    "Pelanggaran a11y serius (transform): " + JSON.stringify(serious.map((v) => v.id))
  ).toEqual([]);
});

test("help dialog opens with manual links and closes", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("button", { name: "Buka bantuan" }).click();
  const dialog = page.getByRole("dialog", { name: "Bantuan & Manual" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Manual Rumah Sakit")).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Bab 01/ })).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Bab 06/ })).toBeVisible();
  await page.getByRole("button", { name: "Tutup bantuan" }).click();
  await expect(dialog).toBeHidden();
});

test("help dialog has no serious accessibility violations", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("button", { name: "Buka bantuan" }).click();
  await expect(page.getByRole("dialog", { name: "Bantuan & Manual" })).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical"
  );
  expect(
    serious,
    "Pelanggaran a11y serius (bantuan): " + JSON.stringify(serious.map((v) => v.id))
  ).toEqual([]);
});

test("integration forms use entered identifiers and validate SSRME identity", async ({ page }) => {
  await waitLoaded(page);
  await page.getByRole("tab", { name: "Integrasi" }).click();
  await expect(page.locator("#inbound-ihs")).toHaveValue("");

  let requestedIdentifier = "";
  await page.route("**/api/proxy/api/v1/satusehat/inbound/Patient?*", async (route) => {
    requestedIdentifier = new URL(route.request().url()).searchParams.get("identifier") || "";
    await route.fulfill({ json: { ok: true, data: { resourceType: "Bundle" } } });
  });
  await page.locator("#inbound-ihs").fill("123456789");
  await page.getByRole("button", { name: "Ambil Patient", exact: true }).click();
  await expect(page.getByText(/"resourceType": "Bundle"/)).toBeVisible();
  expect(requestedIdentifier).toBe("https://fhir.kemkes.go.id/id/ihs-number|123456789");

  await page.getByRole("button", { name: "Buat tautan persetujuan (CHLink)" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Lengkapi seluruh identitas" })).toBeVisible();
  await page.getByRole("button", { name: "Isi contoh demo" }).nth(1).click();
  await expect(page.locator("#ssrme-patient_id")).toHaveValue("100000030009");
  await page.locator("#ssrme-patient_id").fill("bukan-ihs");
  await page.getByRole("button", { name: "Buat tautan persetujuan (CHLink)" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "harus berupa angka" })).toBeVisible();
});

// --- Mobile layout (R-03 / antislop-layoutmobile) ---
test.describe("mobile layout", () => {
  test("no horizontal overflow across all tabs @mobile", async ({ page }) => {
    await waitLoaded(page);
    const tabs = ["Ringkasan", "Konektivitas", "Pekerjaan", "Konflik", "Pemetaan", "Transformasi", "Integrasi"];
    for (const t of tabs) {
      await page.getByRole("tab", { name: t }).click();
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `horizontal overflow on tab "${t}" (px)`).toBeLessThanOrEqual(0);
    }
    // Header is compact: not a tall stacked block eating the screen.
    const box = await page.locator("header").boundingBox();
    expect(box!.height, "header height on mobile").toBeLessThan(120);
  });

  test("mobile actions menu opens, has items, and closes @mobile", async ({ page }) => {
    await waitLoaded(page);
    await page.getByRole("button", { name: "Menu aksi" }).click();
    const menu = page.locator("#mobile-actions-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByText("Bantuan")).toBeVisible();
    await expect(menu.getByText("Keluar")).toBeVisible();
    // Escape closes it (R-32).
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });

  test("mobile has no serious accessibility violations @mobile", async ({ page }) => {
    await waitLoaded(page);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(serious, "mobile a11y: " + JSON.stringify(serious.map((v) => v.id))).toEqual([]);
  });
});
