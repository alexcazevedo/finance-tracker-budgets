import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUserId } from "#/server/session";
import {
  BudgetsApiError,
  BudgetsUnavailableError,
} from "#/server/budgets-client.server";
import {
  createBudgetForUser,
  deleteBudgetForUser,
  getBudgetsOverview,
  updateBudgetLimitForUser,
} from "#/server/budgets.server";

const createBudgetSchema = z.object({
  categoryId: z.string().min(1),
  limitMinor: z.number().int().min(1).max(1_000_000_000_000),
});

const updateBudgetSchema = z.object({
  id: z.string().min(1),
  limitMinor: z.number().int().min(1).max(1_000_000_000_000),
});

// Repo convention for mutations: `{ success: true }` or `{ error }`. Here
// `error` is a machine code the page maps to a translated message.
async function toResult(
  run: () => Promise<unknown>,
): Promise<{ success: true } | { error: string; limit?: number }> {
  try {
    await run();
    return { success: true };
  } catch (e) {
    if (e instanceof BudgetsUnavailableError) {
      return { error: "budgets_unavailable" };
    }
    if (e instanceof BudgetsApiError) {
      return { error: e.code, limit: e.limit };
    }
    throw e;
  }
}

export const getBudgets = createServerFn({ method: "GET" }).handler(async () => {
  const userId = await requireUserId();
  return getBudgetsOverview(userId);
});

export const createBudget = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => createBudgetSchema.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return toResult(() => createBudgetForUser(userId, data));
  });

export const updateBudget = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => updateBudgetSchema.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return toResult(() => updateBudgetLimitForUser(userId, data));
  });

export const deleteBudget = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => z.object({ id: z.string().min(1) }).parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return toResult(() => deleteBudgetForUser(userId, data.id));
  });
