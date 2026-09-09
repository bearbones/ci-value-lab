import { test, expect } from "@playwright/test";
const complete = async (page: import("@playwright/test").Page) =>
  await expect(page.locator("#status")).toContainText("Simulation complete", {
    timeout: 45000,
  });
test("consolidate shards, inspect accounting, save and restore a scenario", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await complete(page);
  const baseline = await page
    .getByRole("row")
    .filter({ hasText: "Monthly occupied runner time" })
    .innerText();
  await page
    .getByRole("button", { name: "3 → 1, same service time", exact: true })
    .click();
  await complete(page);
  await expect(
    page.getByRole("spinbutton", { name: "Shards value", exact: true }),
  ).toHaveValue("1");
  await expect(page.locator("#service-preview")).toContainText(
    "24.0 min/shard × 1 shards",
  );
  expect(
    await page
      .getByRole("row")
      .filter({ hasText: "Monthly occupied runner time" })
      .innerText(),
  ).not.toBe(baseline);
  await expect(
    page.locator(".value-ledger>div").first().locator("strong"),
  ).toHaveText("$0");
  await page
    .getByLabel("Scenario name", { exact: true })
    .fill("Faster unit suite");
  await page
    .getByRole("button", { name: "Save scenario", exact: true })
    .click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await complete(page);
  await page
    .getByRole("button", { name: "Faster unit suite", exact: true })
    .click();
  await complete(page);
  await expect(
    page.getByRole("spinbutton", { name: "Shards value", exact: true }),
  ).toHaveValue("1");
  await page.reload();
  await complete(page);
  await page
    .getByLabel("Build configuration", { exact: true })
    .selectOption("unit");
  await expect(
    page.getByRole("spinbutton", { name: "Shards value", exact: true }),
  ).toHaveValue("1");
  expect(errors).toEqual([]);
});
test("baseline validation, provenance and JSON roundtrip", async ({ page }) => {
  await page.goto("/");
  await complete(page);
  await page
    .getByText("Edit baseline observations and assumptions", { exact: true })
    .click();
  const input = page.getByLabel("Baseline model JSON", { exact: true });
  const model = JSON.parse(await input.inputValue());
  const invalid = structuredClone(model);
  invalid.jobs[0].deps = ["package"];
  await input.fill(JSON.stringify(invalid));
  await page.getByRole("button", { name: "Apply new baseline" }).click();
  await expect(page.locator("#status")).toContainText("cycle");
  model.name = "Measured fixture";
  model.evidence["jobs.unit.mean"] = {
    kind: "measured",
    note: "Synthetic test observation",
    samples: 30,
  };
  await input.fill(JSON.stringify(model));
  await page.getByRole("button", { name: "Apply new baseline" }).click();
  await complete(page);
  await page
    .getByLabel("Build configuration", { exact: true })
    .selectOption("unit");
  await expect(page.locator("aside .help").first()).toContainText("measured");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON", exact: true }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).toBeTruthy();
  await page.locator("#file").setInputFiles(path!);
  await complete(page);
  await expect(page.locator(".model-strip")).toContainText("Measured fixture");
});
test("viewport has no document overflow and numeric intervention updates", async ({
  page,
}) => {
  await page.goto("/");
  await complete(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("spinbutton", {
      name: "Time removed per shard value",
      exact: true,
    })
    .fill("10");
  await complete(page);
  await expect(page.locator("#service-preview")).toContainText(
    "14.0 min/shard",
  );
  await expect(page.locator("#results")).toHaveAttribute("aria-busy", "false");
});
test("contribution graph traces variable paths and reconciles monthly and horizon costs", async ({
  page,
}) => {
  await page.goto("/");
  await complete(page);
  const initial = await page.locator('[data-cost="total"]').innerText();
  await page.locator('.causal-node[data-causal-node="service"]').click();
  await expect(page.locator(".causal-inspector h3")).toHaveText(
    "Per-shard service",
  );
  await expect(
    page.locator('.causal-node[data-causal-node="total"]'),
  ).toHaveClass(/on-path/);
  await expect(
    page.locator('.causal-node[data-causal-node="fleet"]'),
  ).toHaveClass(/off-path/);
  await page.locator('.causal-node[data-causal-node="service"]').press("Enter");
  await expect(
    page.locator('.causal-node[data-causal-node="service"]'),
  ).toBeFocused();
  await page
    .getByLabel("Cost comparison", { exact: true })
    .selectOption("horizon");
  await expect(page.locator('[data-cost="implementation"]')).toHaveText(
    "$4,800.00",
  );
  expect(await page.locator('[data-cost="total"]').innerText()).not.toBe(
    initial,
  );
  const money = (text: string) =>
    Number(text.replace("−", "-").replace(/[$,]/g, ""));
  const numbers = await page
    .locator(".cost-reconciliation [data-cost]")
    .allTextContents();
  expect(
    Math.abs(
      numbers
        .slice(0, 4)
        .map(money)
        .reduce((a, b) => a + b, 0) - money(numbers[4]),
    ),
  ).toBeLessThan(0.04);
  await page.getByRole("button", { name: "Expand graph", exact: true }).click();
  await expect(page.locator(".causal-section")).toHaveClass(/expanded/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".causal-section")).not.toHaveClass(/expanded/);
  await page
    .getByRole("button", { name: "3 → 1, same service time", exact: true })
    .click();
  await complete(page);
  await expect(
    page.locator('.causal-node[data-causal-node="work"] .causal-value'),
  ).toHaveText("3 → 1 shards");
});
