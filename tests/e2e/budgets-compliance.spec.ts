import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "./fixtures";
import { strFromU8, unzipSync } from "fflate";

//
// Budgets get the same data rights as the rest of the user's data: they are
// in the export, removed with their category, and erased on account
// deletion. Outages are simulated per user via /test-budgets-outage.

type ExportJson = {
  categories: { id: string; name: string }[];
  budgets: { id: string; category_id: string; limit_minor: number }[];
  budget_alerts: unknown[];
};

async function addBudget(page: Page, category: string, limit: string) {
  await page.getByRole("button", { name: "Add budget" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add budget" });
  await dialog.getByLabel("Category").selectOption({ label: category });
  await dialog.getByLabel(/Monthly limit/).fill(limit);
  await dialog.getByRole("button", { name: "Add budget" }).click();
  await expect(dialog).toBeHidden();
}

async function fetchExport(page: Page) {
  const res = await page.request.get("/api/export-data");
  expect(res.status()).toBe(200);
  const files = unzipSync(new Uint8Array(await res.body()));
  return {
    files,
    json: JSON.parse(strFromU8(files["export.json"])) as ExportJson,
  };
}

async function deleteCategory(page: Page, name: string) {
  await page.goto("/categories");
  const row = page
    .getByTestId("category-row")
    .filter({ has: page.getByText(name, { exact: true }) });
  await row.getByTestId("delete-category").click();
  await page
    .getByRole("alertdialog", { name: "Delete Category" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(
    page.locator("main").getByText(name, { exact: true }),
  ).toBeHidden();
}

async function setOutage(page: Page, on: boolean) {
  const res = await page.request.post(`/test-budgets-outage?on=${on ? 1 : 0}`);
  expect(res.ok()).toBeTruthy();
}

test.describe("Budgets data rights", () => {
  test("the downloaded export contains the created budget", async ({
    page,
    signedInUser: _u,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "250");

    await page.goto("/settings");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download my data" }).click();
    const download = await downloadPromise;
    const bytes = await readFile(await download.path());
    const files = unzipSync(new Uint8Array(bytes));
    const json = JSON.parse(strFromU8(files["export.json"])) as ExportJson;

    const groceries = json.categories.find((c) => c.name === "Groceries");
    expect(json.budgets).toHaveLength(1);
    expect(json.budgets[0].category_id).toBe(groceries?.id);
    expect(json.budgets[0].limit_minor).toBe(25000);
    expect(json.budget_alerts).toEqual([]);
    expect(strFromU8(files["budgets.csv"])).toContain('"Groceries","250.00","25000"');
    expect(files["budget_alerts.csv"]).toBeDefined();
  });

  test("deleting a category removes its budget and its subcategories' budgets", async ({
    page,
    signedInUser: _u,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Transport", "300");
    await addBudget(page, "Public Transport", "100");
    await addBudget(page, "Health", "50");
    await expect(page.getByTestId("budget-row")).toHaveCount(3);

    await deleteCategory(page, "Transport");

    // Export reads the service without a category snapshot, so this proves
    // the explicit delete (not the service's next-snapshot self-heal).
    const { json } = await fetchExport(page);
    const health = json.categories.find((c) => c.name === "Health");
    expect(json.budgets.map((b) => b.category_id)).toEqual([health?.id]);

    await page.goto("/budgets");
    const rows = page.getByTestId("budget-row");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Health");
  });

  test("with the service down, export fails but category deletion still succeeds", async ({
    page,
    signedInUser: _u,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Health", "50");

    await setOutage(page, true);
    const res = await page.request.get("/api/export-data");
    expect(res.ok()).toBeFalsy();
    expect(res.headers()["content-type"] ?? "").not.toContain("application/zip");

    await deleteCategory(page, "Health");
    await page.reload();
    await expect(
      page.locator("main").getByText("Health", { exact: true }),
    ).toBeHidden();

    // Service back: the export works again and the orphaned budget is gone
    // once the Budgets page sends its snapshot.
    await setOutage(page, false);
    await page.goto("/budgets");
    await expect(page.getByText("No budgets yet")).toBeVisible();
    const { json } = await fetchExport(page);
    expect(json.budgets).toEqual([]);
  });

  test("account deletion waits for the budgets service and completes on the next sweep", async ({
    page,
    signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");

    await page.goto("/settings");
    await page.getByRole("button", { name: "Delete my account" }).click();
    await page.getByLabel("Password").fill("test-password");
    await page.getByRole("button", { name: "Request deletion" }).click();
    await expect(page.getByTestId("deletion-pending-banner")).toBeVisible();

    await setOutage(page, true);
    const backdate = await page.request.post(
      `/test-backdate?userId=${signedInUser.userId}&deletionDays=15`,
    );
    expect(backdate.ok()).toBeTruthy();
    expect((await page.request.post("/test-run-sweep")).ok()).toBeTruthy();

    // Budgets could not be deleted, so the account is still there.
    await page.goto("/settings");
    await expect(page).toHaveURL("/settings");
    await expect(page.getByTestId("deletion-pending-banner")).toBeVisible();

    await setOutage(page, false);
    expect((await page.request.post("/test-run-sweep")).ok()).toBeTruthy();
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/(login|setup)/);
  });
});
