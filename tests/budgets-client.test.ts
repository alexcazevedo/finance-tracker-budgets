import { describe, it, expect, vi, afterEach } from "vitest";
import {
  budgetsClient,
  setBudgetsOutage,
  BudgetsApiError,
  BudgetsUnavailableError,
} from "#/server/budgets-client.server";

const body = { month: "2026-06", plan: "free" as const, categories: [], transactions: [] };

afterEach(() => vi.unstubAllGlobals());

function stubFetch(impl: () => Promise<Response>) {
  const f = vi.fn(impl);
  vi.stubGlobal("fetch", f);
  return f;
}

describe("budgetsClient", () => {
  it("sends the secret header and returns JSON", async () => {
    const f = stubFetch(async () => Response.json({ budgets: [] }));
    const res = await budgetsClient.status("u1", body);
    expect(res).toEqual({ budgets: [] });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/v1/users/u1/budgets/status");
    expect((init.headers as Record<string, string>)["X-Budgets-Secret"]).toBeTruthy();
  });

  it("releases an alert claim with DELETE /alerts and the query it needs", async () => {
    const f = stubFetch(async () => new Response(null, { status: 204 }));
    await expect(budgetsClient.releaseAlert("u1", "cat 1", "2026-06")).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/v1/users/u1/alerts?category_id=cat+1&month=2026-06");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
  });

  it("maps 5xx to BudgetsUnavailableError", async () => {
    stubFetch(async () => new Response("boom", { status: 503 }));
    await expect(budgetsClient.status("u1", body)).rejects.toBeInstanceOf(
      BudgetsUnavailableError,
    );
  });

  it("maps network errors to BudgetsUnavailableError", async () => {
    stubFetch(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(budgetsClient.status("u1", body)).rejects.toBeInstanceOf(
      BudgetsUnavailableError,
    );
  });

  it("maps 4xx to BudgetsApiError with code and limit", async () => {
    stubFetch(async () =>
      Response.json({ code: "budget_limit_reached", limit: 3 }, { status: 403 }),
    );
    const err = await budgetsClient
      .create("u1", { category_id: "c", limit_minor: 1, plan: "free", categories: [] })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BudgetsApiError);
    expect(err).toMatchObject({ status: 403, code: "budget_limit_reached", limit: 3 });
  });

  it("PATCHes the limit and handles 204 on delete", async () => {
    const f = stubFetch(async () => Response.json({ id: "b1", limit_minor: 5 }));
    await budgetsClient.updateLimit("u1", "b1", 5);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/v1/users/u1/budgets/b1");
    expect(init.method).toBe("PATCH");
    expect(init.body).toBe(JSON.stringify({ limit_minor: 5 }));

    const g = stubFetch(async () => new Response(null, { status: 204 }));
    await expect(budgetsClient.remove("u1", "b1")).resolves.toBeUndefined();
    expect((g.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("DELETE");
  });

  it("throws unavailable for a user in simulated outage", async () => {
    const f = stubFetch(async () => Response.json({}));
    setBudgetsOutage("u-out", true);
    await expect(budgetsClient.remove("u-out", "b1")).rejects.toBeInstanceOf(
      BudgetsUnavailableError,
    );
    expect(f).not.toHaveBeenCalled();
    setBudgetsOutage("u-out", false);
  });
});
