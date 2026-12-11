import { env } from "#/server/env";

// HTTP client for the Python budgets service (see budgets-service/CONTRACT.md).
// Network error, timeout, 5xx, or a missing production secret all surface as
// BudgetsUnavailableError; 4xx surface as BudgetsApiError.

const TIMEOUT_MS = 3000;
// The alert check runs in the background and records claims on the service.
// Giving up early would leave a claim nobody sends, so it waits much longer.
const EVALUATE_TIMEOUT_MS = 15000;

export class BudgetsUnavailableError extends Error {
  constructor(message = "Budgets service unavailable") {
    super(message);
    this.name = "BudgetsUnavailableError";
  }
}

export class BudgetsApiError extends Error {
  status: number;
  code: string;
  limit?: number;
  constructor(status: number, code: string, limit?: number) {
    super(`Budgets API error ${status}: ${code}`);
    this.name = "BudgetsApiError";
    this.status = status;
    this.code = code;
    this.limit = limit;
  }
}

export interface CategoryRef {
  id: string;
  parent_id: string | null;
}

export interface TxnRef {
  category_id: string;
  amount_minor: number;
  date: string;
}

export interface BudgetStatus {
  id: string;
  category_id: string;
  limit_minor: number;
  created_at: string;
  updated_at: string;
  spent_minor: number;
  left_minor: number;
  over: boolean;
}

export interface StatusRequest {
  month: string;
  plan: "free" | "pro";
  categories: CategoryRef[];
  transactions: TxnRef[];
}

export interface StatusResponse {
  month: string;
  plan: "free" | "pro";
  max_budgets: number | null;
  can_add: boolean;
  budgets: BudgetStatus[];
}

export interface CreateRequest {
  category_id: string;
  limit_minor: number;
  plan: "free" | "pro";
  categories: CategoryRef[];
}

export interface BudgetAlert {
  budget_id: string;
  category_id: string;
  month: string;
  limit_minor: number;
  spent_minor: number;
}

export interface EvaluateRequest {
  month: string;
  categories: CategoryRef[];
  transactions: TxnRef[];
}

export interface ExportedBudget {
  id: string;
  category_id: string;
  limit_minor: number;
  created_at: string;
  updated_at: string;
}

export interface ExportedBudgetAlert {
  category_id: string;
  month: string;
  limit_minor: number;
  spent_minor: number;
  created_at: string;
}

export interface BudgetsExport {
  budgets: ExportedBudget[];
  alerts: ExportedBudgetAlert[];
}

// TEST_MODE only: per-user outage flag so E2E can simulate the service being
// down. Kept on globalThis so route handlers and server functions share it.
const outageUsers: Set<string> = ((globalThis as Record<string, unknown>)
  .__budgetsOutage ??= new Set<string>()) as Set<string>;

export function setBudgetsOutage(userId: string, on: boolean): void {
  if (on) outageUsers.add(userId);
  else outageUsers.delete(userId);
}

async function request<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  userId: string,
  body?: unknown,
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  const { serviceUrl, secret } = env.budgets;
  if (!secret) throw new BudgetsUnavailableError("Budgets secret not configured");
  if (outageUsers.has(userId)) throw new BudgetsUnavailableError("Simulated outage");

  const init: RequestInit = {
    method,
    headers: { "content-type": "application/json", "X-Budgets-Secret": secret },
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (body !== undefined) init.body = JSON.stringify(body);

  let res: Response;
  try {
    res = await fetch(`${serviceUrl}/v1/users/${encodeURIComponent(userId)}${path}`, init);
  } catch {
    throw new BudgetsUnavailableError();
  }

  if (res.status >= 500) throw new BudgetsUnavailableError();
  if (!res.ok) {
    let code = "unknown";
    let limit: number | undefined;
    try {
      const j = (await res.json()) as { code?: string; limit?: number };
      code = j.code ?? code;
      limit = j.limit;
    } catch {
      // keep defaults
    }
    throw new BudgetsApiError(res.status, code, limit);
  }
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new BudgetsUnavailableError();
  }
}

export const budgetsClient = {
  status: (userId: string, body: StatusRequest) =>
    request<StatusResponse>("POST", "/budgets/status", userId, body),
  updateLimit: (userId: string, budgetId: string, limitMinor: number) =>
    request<Omit<BudgetStatus, "spent_minor" | "left_minor" | "over">>(
      "PATCH",
      `/budgets/${encodeURIComponent(budgetId)}`,
      userId,
      { limit_minor: limitMinor },
    ),
  remove: (userId: string, budgetId: string) =>
    request<void>("DELETE", `/budgets/${encodeURIComponent(budgetId)}`, userId),
  evaluate: (userId: string, body: EvaluateRequest) =>
    request<{ alerts: BudgetAlert[] }>(
      "POST",
      "/budgets/evaluate",
      userId,
      body,
      EVALUATE_TIMEOUT_MS,
    ),
  /** Give back an alert claim whose email could not be delivered. */
  releaseAlert: (userId: string, categoryId: string, month: string) =>
    request<void>(
      "DELETE",
      `/alerts?${new URLSearchParams({ category_id: categoryId, month })}`,
      userId,
    ),
  create: (userId: string, body: CreateRequest) =>
    request<Omit<BudgetStatus, "spent_minor" | "left_minor" | "over">>(
      "POST",
      "/budgets",
      userId,
      body,
    ),
  exportUser: (userId: string) => request<BudgetsExport>("GET", "/export", userId),
  /** DELETE /v1/users/{id} — all budgets and alerts of the user. */
  deleteUser: (userId: string) => request<void>("DELETE", "", userId),
  deleteForCategories: (userId: string, categoryIds: string[]) =>
    request<void>(
      "DELETE",
      `/budgets?${new URLSearchParams(categoryIds.map((id) => ["category_id", id]))}`,
      userId,
    ),
};
