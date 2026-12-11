import { test, expect, type Page } from "./fixtures";

const today = new Date().toISOString().slice(0, 10);

async function addBudget(page: Page, category: string, limit: string) {
  await page.goto("/budgets");
  await page.getByRole("button", { name: "Add budget" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add budget" });
  await dialog.getByLabel("Category").selectOption({ label: category });
  await dialog.getByLabel(/Monthly limit/).fill(limit);
  await dialog.getByRole("button", { name: "Add budget" }).click();
  await expect(dialog).toBeHidden();
}

async function addTransaction(
  page: Page,
  opts: { description: string; amount: string; category: string; income?: boolean },
) {
  await page.goto("/transactions");
  await page.getByRole("banner").getByRole("button", { name: "Add Transaction" }).click();
  const modal = page.getByRole("dialog", { name: "New Transaction" });
  await modal.getByLabel("Date").fill(`${today}T00:00`);
  await modal.getByLabel("Description").fill(opts.description);
  await modal.getByRole("spinbutton", { name: "Amount", exact: true }).fill(opts.amount);
  await modal.getByLabel("Account").selectOption("Main (PLN)");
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

async function emailsFor(page: Page, username: string) {
  const res = await page.request.get(
    `/test-emails?to=${encodeURIComponent(`${username}@example.com`)}`,
  );
  const { emails } = (await res.json()) as { emails: { subject: string; text: string }[] };
  return emails;
}

test.describe("Budget over-limit email", () => {
  test("one email when crossing the limit, still one after a second expense", async ({
    page,
    signedInUser,
  }) => {
    await addBudget(page, "Groceries", "100");
    await addTransaction(page, { description: "Big shop", amount: "120.00", category: "Vegetables" });
    await expect.poll(async () => (await emailsFor(page, signedInUser.username)).length).toBe(1);
    const [email] = await emailsFor(page, signedInUser.username);
    expect(email.subject).toContain("Groceries");

    await addTransaction(page, { description: "Another shop", amount: "50.00", category: "Vegetables" });
    // Give the fire-and-forget check time to run before asserting "still one".
    await page.waitForTimeout(1500);
    expect(await emailsFor(page, signedInUser.username)).toHaveLength(1);
  });

  test("income sends no email", async ({ page, signedInUser }) => {
    await addBudget(page, "Groceries", "100");
    await addTransaction(page, {
      description: "Refund",
      amount: "500.00",
      category: "Vegetables",
      income: true,
    });
    await page.waitForTimeout(1500);
    expect(await emailsFor(page, signedInUser.username)).toHaveLength(0);
  });

  test("outage does not block saving; next expense after recovery sends one email", async ({
    page,
    signedInUser,
  }) => {
    await addBudget(page, "Groceries", "100");
    expect((await page.request.post("/test-budgets-outage?on=1")).ok()).toBeTruthy();
    await addTransaction(page, { description: "During outage", amount: "150.00", category: "Vegetables" });
    await page.goto("/transactions");
    await expect(page.getByText("During outage")).toBeVisible();
    await page.waitForTimeout(1000);
    expect(await emailsFor(page, signedInUser.username)).toHaveLength(0);

    expect((await page.request.post("/test-budgets-outage?on=0")).ok()).toBeTruthy();
    await addTransaction(page, { description: "After outage", amount: "10.00", category: "Vegetables" });
    await expect.poll(async () => (await emailsFor(page, signedInUser.username)).length).toBe(1);
  });
});
