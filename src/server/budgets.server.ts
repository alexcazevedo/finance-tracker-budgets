import { and, eq, gte, isNotNull, lt } from "drizzle-orm";
import { db, schema } from "#/db";
import { formatMinor } from "#/lib/money";
import { m } from "#/paraglide/messages";
import { EmailSendError, sendEmail } from "#/server/email";
import { getLogger } from "#/server/logger";
import { getEffectivePlan } from "#/server/billing.server";
import {
  BudgetsUnavailableError,
  budgetsClient,
  type BudgetsExport,
  type CategoryRef,
  type TxnRef,
} from "#/server/budgets-client.server";

// Thin plumbing: loads the snapshot, calls the Python service, joins display
// data. All budget rules (spent, left, over, cap) live in the service.

const DEFAULT_COLOR = "#6b7280";

export interface BudgetView {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  limitMinor: number;
  spentMinor: number;
  leftMinor: number;
  over: boolean;
}

export interface BudgetCategory {
  id: string;
  name: string;
  color: string;
  parentId: string | null;
}

export type BudgetsOverview =
  | {
      ok: true;
      month: string;
      plan: "free" | "pro";
      maxBudgets: number | null;
      canAdd: boolean;
      budgets: BudgetView[];
      categories: BudgetCategory[];
    }
  | { ok: false; code: "budgets_unavailable" };

/** Current UTC calendar month as YYYY-MM. */
export function currentBudgetMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

function nextMonthStart(month: string): string {
  const [y, mo] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo, 1));
  return d.toISOString().slice(0, 10);
}

export async function loadBudgetSnapshot(userId: string, month: string) {
  const cats = await db
    .select({
      id: schema.categories.id,
      name: schema.categories.name,
      color: schema.categories.color,
      parent_id: schema.categories.parent_id,
    })
    .from(schema.categories)
    .where(eq(schema.categories.user_id, userId));

  const txns = await db
    .select({
      category_id: schema.transactions.category_id,
      amount_minor: schema.transactions.amount_minor,
      date: schema.transactions.date,
    })
    .from(schema.transactions)
    .where(
      and(
        eq(schema.transactions.user_id, userId),
        isNotNull(schema.transactions.category_id),
        gte(schema.transactions.date, `${month}-01`),
        lt(schema.transactions.date, nextMonthStart(month)),
      ),
    );

  const categories: CategoryRef[] = cats.map((c) => ({
    id: c.id,
    parent_id: c.parent_id,
  }));
  const transactions: TxnRef[] = txns.map((t) => ({
    category_id: t.category_id as string,
    amount_minor: t.amount_minor,
    date: t.date,
  }));
  return { month, cats, categories, transactions };
}

export async function getBudgetsOverview(userId: string): Promise<BudgetsOverview> {
  const month = currentBudgetMonth();
  const snap = await loadBudgetSnapshot(userId, month);
  const plan = await getEffectivePlan(userId);
  try {
    const res = await budgetsClient.status(userId, {
      month,
      plan,
      categories: snap.categories,
      transactions: snap.transactions,
    });
    const byId = new Map(snap.cats.map((c) => [c.id, c]));
    const budgets: BudgetView[] = res.budgets.map((b) => {
      const cat = byId.get(b.category_id);
      return {
        id: b.id,
        categoryId: b.category_id,
        categoryName: cat?.name ?? "",
        categoryColor: cat?.color ?? DEFAULT_COLOR,
        limitMinor: b.limit_minor,
        spentMinor: b.spent_minor,
        leftMinor: b.left_minor,
        over: b.over,
      };
    });
    return {
      ok: true,
      month: res.month,
      plan: res.plan,
      maxBudgets: res.max_budgets,
      canAdd: res.can_add,
      budgets,
      categories: snap.cats.map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color ?? DEFAULT_COLOR,
        parentId: c.parent_id,
      })),
    };
  } catch (e) {
    if (e instanceof BudgetsUnavailableError) {
      return { ok: false, code: "budgets_unavailable" };
    }
    throw e;
  }
}

export async function createBudgetForUser(
  userId: string,
  input: { categoryId: string; limitMinor: number },
) {
  const cats = await db
    .select({ id: schema.categories.id, parent_id: schema.categories.parent_id })
    .from(schema.categories)
    .where(eq(schema.categories.user_id, userId));
  const plan = await getEffectivePlan(userId);
  return budgetsClient.create(userId, {
    category_id: input.categoryId,
    limit_minor: input.limitMinor,
    plan,
    categories: cats,
  });
}

export function updateBudgetLimitForUser(
  userId: string,
  input: { id: string; limitMinor: number },
) {
  return budgetsClient.updateLimit(userId, input.id, input.limitMinor);
}

export function deleteBudgetForUser(userId: string, id: string) {
  return budgetsClient.remove(userId, id);
}

/**
 * Asks the service which budgets newly went over (it dedupes per budget and
 * month) and emails the user once per returned alert. Never throws.
 */
export async function checkBudgetAlerts(userId: string): Promise<void> {
  try {
    const [user] = await db
      .select({
        email: schema.users.email,
        email_verified_at: schema.users.email_verified_at,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    // Evaluating claims the month's alert in the service. With no verified
    // address to send to, leave it unclaimed so it is sent once there is one.
    // Unverified addresses get nothing: the email carries amounts.
    if (!user?.email || !user.email_verified_at) return;

    const snap = await loadBudgetSnapshot(userId, currentBudgetMonth());
    const { alerts } = await budgetsClient.evaluate(userId, {
      month: snap.month,
      categories: snap.categories,
      transactions: snap.transactions,
    });

    const names = new Map(snap.cats.map((c) => [c.id, c.name]));
    for (const a of alerts) {
      const category = names.get(a.category_id) ?? "";
      try {
        await sendEmail({
          to: user.email,
          subject: m.email_budget_over_subject({ category }),
          text: m.email_budget_over_body({
            category,
            limit: formatMinor(a.limit_minor),
            spent: formatMinor(a.spent_minor),
            month: a.month,
          }),
        });
      } catch (error) {
        getLogger().error(
          { err: error, userId, budgetId: a.budget_id },
          "failed to send budget alert email",
        );
        // The service already recorded this month's alert. Give the claim
        // back only when the provider definitely refused the message (4xx);
        // after a 5xx or a network error it may have been accepted, and a
        // second email would break "at most one per month".
        const refused = error instanceof EmailSendError && error.status < 500;
        if (!refused) continue;
        await budgetsClient
          .releaseAlert(userId, a.category_id, a.month)
          .catch((releaseError) =>
            getLogger().error(
              { err: releaseError, userId, budgetId: a.budget_id },
              "failed to release budget alert claim",
            ),
          );
      }
    }
  } catch (error) {
    getLogger().error({ err: error, userId }, "budget alert check failed");
  }
}

// One check in flight per user. Writes that land meanwhile set a flag and
// cause exactly one more run, so a bulk action costs two checks, not one per
// row, and checks for one user never overlap.
const alertChecks = new Map<string, { again: boolean }>();

/** Fire-and-forget; call after a spending write has committed. */
export function queueBudgetAlertCheck(userId: string): void {
  const running = alertChecks.get(userId);
  if (running) {
    running.again = true;
    return;
  }
  const state = { again: false };
  alertChecks.set(userId, state);
  void (async () => {
    try {
      do {
        state.again = false;
        await checkBudgetAlerts(userId);
      } while (state.again);
    } finally {
      alertChecks.delete(userId);
    }
  })();
}

// --- Compliance (export / erase) -------------------------------------------

/** The user's budgets and alert history. Throws when the service is unreachable. */
export function exportBudgetsForUser(userId: string): Promise<BudgetsExport> {
  return budgetsClient.exportUser(userId);
}

/** Erase every budget and alert of the user. Throws on failure. */
export async function deleteBudgetsForUser(userId: string): Promise<void> {
  await budgetsClient.deleteUser(userId);
}

/**
 * Best-effort removal of the budgets of deleted categories. Never throws: the
 * service also drops budgets of unknown categories on its next snapshot.
 */
export async function deleteBudgetsForCategories(
  userId: string,
  categoryIds: string[],
): Promise<void> {
  if (categoryIds.length === 0) return;
  try {
    await budgetsClient.deleteForCategories(userId, categoryIds);
  } catch (error) {
    getLogger().error(
      { err: error, userId, categoryIds },
      "failed to delete budgets of deleted categories",
    );
  }
}
