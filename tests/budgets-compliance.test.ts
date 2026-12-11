// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, schema } from "../src/db/index.ts";

// Plain function-backed fakes (a rejecting vi.fn() trips "never throws" tests).
type Fakes = {
  exportUser: (userId: string) => Promise<unknown>;
  deleteUser: (userId: string) => Promise<void>;
  deleteForCategories: (userId: string, ids: string[]) => Promise<void>;
};
const benign = (): Fakes => ({
  exportUser: async () => ({ budgets: [], alerts: [] }),
  deleteUser: async () => undefined,
  deleteForCategories: async () => undefined,
});
let fakes: Fakes = benign();

vi.mock("../src/server/budgets-client.server.ts", async (orig) => ({
  ...(await orig<typeof import("../src/server/budgets-client.server.ts")>()),
  budgetsClient: {
    exportUser: (userId: string) => fakes.exportUser(userId),
    deleteUser: (userId: string) => fakes.deleteUser(userId),
    deleteForCategories: (userId: string, ids: string[]) =>
      fakes.deleteForCategories(userId, ids),
  },
}));

const { BudgetsUnavailableError } = await import(
  "../src/server/budgets-client.server.ts"
);
const { buildExportZip, hardDeleteUser, sweepExpiredDeletions } = await import(
  "../src/server/compliance.server.ts"
);
const { deleteBudgetsForCategories } = await import(
  "../src/server/budgets.server.ts"
);

const DAY_MS = 24 * 60 * 60 * 1000;
const created: string[] = [];

async function seedUser(prefix: string, deletionDaysAgo?: number) {
  const id = `${prefix}-${crypto.randomUUID()}`;
  created.push(id);
  await db.insert(schema.users).values({
    id,
    username: id,
    email: `${id}@example.com`,
    password_hash: "x",
    deletion_requested_at:
      deletionDaysAgo == null
        ? null
        : new Date(Date.now() - deletionDaysAgo * DAY_MS),
  });
  await db
    .insert(schema.accounts)
    .values({ id: `${id}-acc`, user_id: id, name: "Checking", currency: "PLN" });
  await db
    .insert(schema.categories)
    .values({ id: `${id}-cat`, user_id: id, name: "Groceries" });
  await db.insert(schema.transactions).values({
    id: `${id}-txn`,
    user_id: id,
    account_id: `${id}-acc`,
    date: "2026-07-01",
    amount_minor: -1234,
    description: "Grocery store",
    category_id: `${id}-cat`,
  });
  return id;
}

async function rowCounts(id: string) {
  const [users, accounts, categories, transactions] = await Promise.all([
    db.select().from(schema.users).where(eq(schema.users.id, id)),
    db.select().from(schema.accounts).where(eq(schema.accounts.user_id, id)),
    db.select().from(schema.categories).where(eq(schema.categories.user_id, id)),
    db
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.user_id, id)),
  ]);
  return {
    users: users.length,
    accounts: accounts.length,
    categories: categories.length,
    transactions: transactions.length,
  };
}

afterEach(async () => {
  fakes = benign();
  for (const id of created.splice(0)) await hardDeleteUser(id);
});

describe("budgets compliance: export", () => {
  it("includes budgets and budget alerts in export.json and CSVs", async () => {
    const id = await seedUser("bexp");
    fakes.exportUser = async () => ({
      budgets: [
        {
          id: "b1",
          category_id: `${id}-cat`,
          limit_minor: 25000,
          created_at: "2026-07-01T00:00:00Z",
          updated_at: "2026-07-02T00:00:00Z",
        },
      ],
      alerts: [
        {
          category_id: `${id}-cat`,
          month: "2026-07",
          limit_minor: 25000,
          spent_minor: 30000,
          created_at: "2026-07-03T00:00:00Z",
        },
      ],
    });

    const files = unzipSync(await buildExportZip(id));
    const json = JSON.parse(strFromU8(files["export.json"]));
    expect(json.budgets).toHaveLength(1);
    expect(json.budgets[0]).toMatchObject({
      id: "b1",
      category_id: `${id}-cat`,
      limit_minor: 25000,
    });
    expect(json.budget_alerts).toHaveLength(1);
    expect(json.budget_alerts[0]).toMatchObject({
      month: "2026-07",
      spent_minor: 30000,
    });

    const budgetsCsv = strFromU8(files["budgets.csv"]);
    expect(budgetsCsv).toContain('"b1","Groceries","250.00","25000"');
    const alertsCsv = strFromU8(files["budget_alerts.csv"]);
    expect(alertsCsv).toContain('"Groceries","2026-07","250.00","25000","300.00","30000"');
  });

  it("rejects when the budgets service is unavailable", async () => {
    const id = await seedUser("bexp-down");
    fakes.exportUser = async () => {
      throw new BudgetsUnavailableError();
    };
    await expect(buildExportZip(id)).rejects.toBeInstanceOf(
      BudgetsUnavailableError,
    );
  });
});

describe("budgets compliance: hard delete", () => {
  it("deletes budgets in Python before any Postgres row, and once more after", async () => {
    const id = await seedUser("bdel");
    const calls: { userId: string; rowsAtCall: Awaited<ReturnType<typeof rowCounts>> }[] = [];
    fakes.deleteUser = async (userId) => {
      calls.push({ userId, rowsAtCall: await rowCounts(userId) });
    };

    await hardDeleteUser(id);

    expect(calls.map((c) => c.userId)).toEqual([id, id]);
    expect(calls[0].rowsAtCall).toEqual({
      users: 1,
      accounts: 1,
      categories: 1,
      transactions: 1,
    });
    // The second call catches a budget created while the account was being
    // erased; by then every Postgres row is gone.
    expect(calls[1].rowsAtCall).toEqual({
      users: 0,
      accounts: 0,
      categories: 0,
      transactions: 0,
    });
    expect(await rowCounts(id)).toEqual({
      users: 0,
      accounts: 0,
      categories: 0,
      transactions: 0,
    });
  });

  it("a failure of the second delete does not fail the erasure", async () => {
    const id = await seedUser("bdel-second");
    let n = 0;
    fakes.deleteUser = async () => {
      if (++n === 2) throw new BudgetsUnavailableError();
    };
    await expect(hardDeleteUser(id)).resolves.toBeUndefined();
    expect(n).toBe(2);
    expect((await rowCounts(id)).users).toBe(0);
  });

  it("a Python failure throws and leaves every row intact", async () => {
    const id = await seedUser("bdel-down");
    fakes.deleteUser = async () => {
      throw new BudgetsUnavailableError();
    };

    await expect(hardDeleteUser(id)).rejects.toBeInstanceOf(
      BudgetsUnavailableError,
    );
    expect(await rowCounts(id)).toEqual({
      users: 1,
      accounts: 1,
      categories: 1,
      transactions: 1,
    });
  });

  it("sweep isolates one user's failure and retries it once the service is back", async () => {
    const failing = await seedUser("bsweep-fail", 15);
    const healthy = await seedUser("bsweep-ok", 15);
    fakes.deleteUser = async (userId) => {
      if (userId === failing) throw new BudgetsUnavailableError();
    };

    expect(await sweepExpiredDeletions()).toBe(1);
    expect((await rowCounts(healthy)).users).toBe(0);
    expect(await rowCounts(failing)).toEqual({
      users: 1,
      accounts: 1,
      categories: 1,
      transactions: 1,
    });

    fakes = benign();
    expect(await sweepExpiredDeletions()).toBe(1);
    expect((await rowCounts(failing)).users).toBe(0);
  });
});

describe("budgets compliance: category delete", () => {
  it("forwards every deleted category id", async () => {
    const seen: [string, string[]][] = [];
    fakes.deleteForCategories = async (userId, ids) => {
      seen.push([userId, ids]);
    };
    await deleteBudgetsForCategories("u1", ["c1", "c2"]);
    expect(seen).toEqual([["u1", ["c1", "c2"]]]);
  });

  it("skips the call when there are no ids", async () => {
    let called = false;
    fakes.deleteForCategories = async () => {
      called = true;
    };
    await deleteBudgetsForCategories("u1", []);
    expect(called).toBe(false);
  });

  it("never throws when the service fails", async () => {
    fakes.deleteForCategories = async () => {
      throw new BudgetsUnavailableError();
    };
    await expect(
      deleteBudgetsForCategories("u1", ["c1"]),
    ).resolves.toBeUndefined();
  });
});
