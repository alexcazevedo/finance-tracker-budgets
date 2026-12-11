import { test, expect, type Page } from "./fixtures";

const today = new Date().toISOString().slice(0, 10);
// Last day of the previous UTC month.
const lastMonth = (() => {
  const d = new Date();
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
})();

async function addBudget(page: Page, category: string, limit: string) {
  await page.getByRole("button", { name: "Add budget" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add budget" });
  await dialog.getByLabel("Category").selectOption({ label: category });
  await dialog.getByLabel(/Monthly limit/).fill(limit);
  await dialog.getByRole("button", { name: "Add budget" }).click();
  await expect(dialog).toBeHidden();
}

async function addTransaction(
  page: Page,
  opts: {
    description: string;
    amount: string;
    category: string;
    income?: boolean;
    date?: string;
  },
) {
  await page.goto("/transactions");
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Add Transaction" })
    .click();
  const modal = page.getByRole("dialog", { name: "New Transaction" });
  await modal.getByLabel("Date").fill(`${opts.date ?? today}T00:00`);
  await modal.getByLabel("Description").fill(opts.description);
  await modal
    .getByRole("spinbutton", { name: "Amount", exact: true })
    .fill(opts.amount);
  await modal.getByLabel("Account").selectOption("Main (PLN)");
  // Subcategory options are indented, so match by text and select by value.
  const select = modal.getByLabel("Category");
  const value = await select
    .locator("option", { hasText: opts.category })
    .first()
    .getAttribute("value");
  await select.selectOption(value!);
  if (opts.income) await modal.getByLabel("Income").check();
  await modal.getByRole("button", { name: "Create Transaction" }).click();
  await expect(modal).toBeHidden();
}

test.describe("Budgets", () => {
  test.beforeEach(async ({ signedInUser: _u }) => {});

  test("nav link opens the budgets page", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Budgets" }).click();
    await expect(page).toHaveURL("/budgets");
    await expect(
      page.getByRole("heading", { name: "Budgets", exact: true }),
    ).toBeVisible();
  });

  test("shows the empty state with no budgets", async ({ page }) => {
    await page.goto("/budgets");
    await expect(page.getByText("No budgets yet")).toBeVisible();
    await expect(page.getByTestId("budgets-usage")).toContainText("0 of 3 budgets on Free");
    await expect(page.getByTestId("budget-row")).toHaveCount(0);
  });

  test("validates the limit in the add dialog", async ({ page }) => {
    await page.goto("/budgets");
    await page.getByRole("button", { name: "Add budget" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add budget" });
    await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
    await dialog.getByLabel(/Monthly limit/).fill("0");
    await dialog.getByRole("button", { name: "Add budget" }).click();
    await expect(dialog.getByText(/Enter a limit greater than zero/)).toBeVisible();
  });

  test("adds a budget and hides its category from the dialog", async ({ page }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "1000");

    const row = page.getByTestId("budget-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Groceries");
    await expect(page.getByTestId("budget-left")).toContainText("1000.00 PLN left");
    await expect(page.getByTestId("budget-status")).toHaveText("Within budget");
    await expect(page.getByTestId("budgets-usage")).toContainText("1 of 3 budgets on Free");

    await page.getByRole("button", { name: "Add budget" }).click();
    const dialog = page.getByRole("dialog", { name: "Add budget" });
    await expect(
      dialog.getByLabel("Category").locator("option", { hasText: "Groceries" }),
    ).toHaveCount(0);
  });

  test("a subcategory expense counts toward the parent and pushes it over; income does not reduce spent", async ({
    page,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");

    await addTransaction(page, {
      description: "Refund veg",
      amount: "500.00",
      category: "Vegetables",
      income: true,
    });
    await page.goto("/budgets");
    await expect(page.getByTestId("budget-spent")).toHaveText(/^0\.00 of 100\.00 PLN0\.00 \/ 100\.00 PLN$/);
    await expect(page.getByTestId("budget-status")).toHaveText("Within budget");

    await addTransaction(page, {
      description: "Market veg",
      amount: "120.00",
      category: "Vegetables",
    });
    await page.goto("/budgets");
    await expect(page.getByTestId("budget-status")).toHaveText("Over budget");
    await expect(page.getByTestId("budget-left")).toContainText("Over by 20.00 PLN");
    await expect(page.getByTestId("budget-spent")).toContainText("120.00 / 100.00");
  });

  test("spending from last month does not count toward this month", async ({
    page,
    signedInUser,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");

    await addTransaction(page, {
      description: "Old market run",
      amount: "150.00",
      category: "Groceries",
      date: lastMonth,
    });
    await page.goto("/budgets");
    await expect(page.getByTestId("budget-spent")).toHaveText(/^0\.00 of 100\.00 PLN0\.00 \/ 100\.00 PLN$/);
    await expect(page.getByTestId("budget-status")).toHaveText("Within budget");

    await addTransaction(page, {
      description: "New market run",
      amount: "40.00",
      category: "Groceries",
    });
    await page.goto("/budgets");
    await expect(page.getByTestId("budget-spent")).toContainText("40.00 / 100.00");
    await expect(page.getByTestId("budget-left")).toContainText("60.00 PLN left");

    // 190 across both months, but neither month alone is over: no email.
    const res = await page.request.get(
      `/test-emails?to=${encodeURIComponent(`${signedInUser.username}@example.com`)}`,
    );
    const { emails } = (await res.json()) as { emails: { subject: string }[] };
    expect(emails.filter((e) => e.subject.includes("over budget"))).toHaveLength(0);
  });

  test("renders screenshots at 390 and 1440", async ({ page }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");
    await addBudget(page, "Transport", "500");
    await addTransaction(page, {
      description: "Market veg",
      amount: "120.00",
      category: "Vegetables",
    });
    await page.goto("/budgets");
    await expect(page.getByTestId("budget-row")).toHaveCount(2);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: ".comb/shots/budgets-390.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: ".comb/shots/budgets-1440.png", fullPage: true });
  });

  test("editing the limit updates left and clears Over budget", async ({ page }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");
    await addTransaction(page, {
      description: "Market veg",
      amount: "120.00",
      category: "Vegetables",
    });
    await page.goto("/budgets");
    await expect(page.getByTestId("budget-status")).toHaveText("Over budget");

    await page.getByTestId("edit-budget").click();
    const dialog = page.getByRole("dialog", { name: "Edit budget limit" });
    await dialog.getByLabel(/Monthly limit/).fill("0");
    await dialog.getByRole("button", { name: "Save limit" }).click();
    await expect(dialog.getByText(/Enter a limit greater than zero/)).toBeVisible();
    await dialog.getByLabel(/Monthly limit/).fill("500");
    await dialog.getByRole("button", { name: "Save limit" }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByTestId("budget-left")).toContainText("380.00 PLN left");
    await expect(page.getByTestId("budget-status")).toHaveText("Within budget");
  });

  test("removes a budget after confirmation", async ({ page }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");
    await page.getByTestId("delete-budget").click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("budget-row")).toHaveCount(1);

    await page.getByTestId("delete-budget").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove budget" }).click();
    await expect(page.getByTestId("budget-row")).toHaveCount(0);
    await expect(page.getByText("No budgets yet")).toBeVisible();
  });

  test("Free user at the cap sees the notice; Pro can add a 4th", async ({
    page,
    browser: _b,
  }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");
    await addBudget(page, "Transport", "500");

    // Stale dialog on this page; a second tab fills the last free slot.
    await page.getByRole("button", { name: "Add budget" }).first().click();
    const stale = page.getByRole("dialog", { name: "Add budget" });
    await stale.getByLabel("Category").selectOption({ label: "Health" });
    await stale.getByLabel(/Monthly limit/).fill("50");

    const other = await page.context().newPage();
    await other.goto("/budgets");
    await addBudget(other, "Housing", "900");
    await other.close();

    await stale.getByRole("button", { name: "Add budget" }).click();
    await expect(stale.getByText("The free plan is limited to 3 budgets.")).toBeVisible();
    await stale.getByRole("button", { name: "Cancel" }).click();

    await page.reload();
    await expect(page.getByTestId("budget-row")).toHaveCount(3);
    const notice = page.getByTestId("budgets-limit-notice");
    await expect(notice).toContainText("The free plan is limited to 3 budgets.");
    await expect(notice.getByRole("link", { name: "Upgrade to Pro" })).toHaveAttribute(
      "href",
      "/billing",
    );
    await expect(page.getByRole("button", { name: "Add budget" })).toBeDisabled();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: ".comb/shots/budgets-limit-390.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: ".comb/shots/budgets-limit-1440.png", fullPage: true });

    const res = await page.request.post("/test-set-plan?plan=pro");
    expect(res.ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByTestId("budgets-limit-notice")).toHaveCount(0);
    await addBudget(page, "Health", "50");
    await expect(page.getByTestId("budget-row")).toHaveCount(4);
  });

  test("shows the unavailable state during an outage and recovers", async ({ page }) => {
    await page.goto("/budgets");
    await addBudget(page, "Groceries", "100");

    expect((await page.request.post("/test-budgets-outage?on=1")).ok()).toBeTruthy();
    await page.reload();
    const unavailable = page.getByTestId("budgets-unavailable");
    await expect(unavailable).toContainText("Budgets are temporarily unavailable.");
    await expect(page.getByTestId("budget-row")).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: ".comb/shots/budgets-unavailable-390.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: ".comb/shots/budgets-unavailable-1440.png", fullPage: true });

    await page.goto("/categories");
    await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();

    await page.goto("/budgets");
    expect((await page.request.post("/test-budgets-outage?on=0")).ok()).toBeTruthy();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("budget-row")).toHaveCount(1);
  });
});
