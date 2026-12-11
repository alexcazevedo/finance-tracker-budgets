import { test, expect, type Page } from "./fixtures";

const today = new Date().toISOString().slice(0, 10);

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

async function emailsFor(page: Page, username: string) {
  const res = await page.request.get(
    `/test-emails?to=${encodeURIComponent(`${username}@example.com`)}`,
  );
  const { emails } = (await res.json()) as { emails: { subject: string; text: string }[] };
  return emails;
}

test("success demo: parent budget, subcategory expense goes over, exactly one email", async ({
  page,
  signedInUser,
}) => {
  // 1. Open /budgets from the main navigation.
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Budgets" }).click();
  await expect(page).toHaveURL("/budgets");

  // 2. Budget on Groceries, limit 100.00.
  await page.getByRole("button", { name: "Add budget" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add budget" });
  await dialog.getByLabel("Category").selectOption({ label: "Groceries" });
  await dialog.getByLabel(/Monthly limit/).fill("100.00");
  await dialog.getByRole("button", { name: "Add budget" }).click();
  await expect(dialog).toBeHidden();

  // 3. Expense of 150.00 in the Vegetables subcategory.
  await addTransaction(page, { description: "Demo shop", amount: "150.00", category: "Vegetables" });

  // 4. Budget row shows over state.
  await page.goto("/budgets");
  const row = page.getByTestId("budget-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Groceries");
  await expect(row.getByTestId("budget-spent")).toContainText("150.00 / 100.00");
  await expect(row.getByTestId("budget-left")).toContainText("Over by 50.00 PLN");
  await expect(row.getByTestId("budget-status")).toHaveText("Over budget");

  // 5. Exactly one over-budget email naming Groceries.
  await expect.poll(async () => (await emailsFor(page, signedInUser.username)).length).toBe(1);
  const [email] = await emailsFor(page, signedInUser.username);
  expect(email.subject).toContain("Groceries");

  // 6. A second expense still leaves exactly one email.
  await addTransaction(page, { description: "Demo shop 2", amount: "10.00", category: "Vegetables" });
  await page.waitForTimeout(1500);
  expect(await emailsFor(page, signedInUser.username)).toHaveLength(1);

  // 7. Income in Vegetables does not reduce spent.
  await addTransaction(page, {
    description: "Demo refund",
    amount: "500.00",
    category: "Vegetables",
    income: true,
  });
  await page.goto("/budgets");
  await expect(page.getByTestId("budget-spent")).toContainText("160.00 / 100.00");
});
