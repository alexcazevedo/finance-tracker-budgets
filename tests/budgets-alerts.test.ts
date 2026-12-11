// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { db, schema } from "../src/db/index.ts";
import { EmailSendError, getCapturedEmails } from "../src/server/email.ts";

let impl: (...a: unknown[]) => Promise<unknown> = async () => ({ alerts: [] });
const evaluate = (...a: unknown[]) => impl(...a);
let released: unknown[][] = [];
let releaseImpl: () => Promise<void> = async () => {};
const releaseAlert = (...a: unknown[]) => {
  released.push(a);
  return releaseImpl();
};
vi.mock("../src/server/budgets-client.server.ts", async (orig) => ({
  ...(await orig<typeof import("../src/server/budgets-client.server.ts")>()),
  budgetsClient: { evaluate, releaseAlert },
}));

// Real sender (test provider captures mail) unless a test sets an error.
let sendError: Error | null = null;
vi.mock("../src/server/email.ts", async (orig) => {
  const real = await orig<typeof import("../src/server/email.ts")>();
  return {
    ...real,
    sendEmail: (message: Parameters<typeof real.sendEmail>[0]) =>
      sendError ? Promise.reject(sendError) : real.sendEmail(message),
  };
});

const { checkBudgetAlerts, queueBudgetAlertCheck } = await import(
  "../src/server/budgets.server.ts"
);

async function seedUser(id: string, email: string | null, verified = true) {
  await db.insert(schema.users).values({
    id,
    username: id,
    email,
    email_verified_at: email && verified ? new Date() : null,
    password_hash: "x",
  });
  await db
    .insert(schema.categories)
    .values({ id: `${id}-cat`, user_id: id, name: "Groceries" });
}

const alertFor = (id: string, over = 0) => ({
  budget_id: `${id}-b${over}`,
  category_id: `${id}-cat`,
  month: "2026-01",
  limit_minor: 10000,
  spent_minor: 12000,
});

describe("checkBudgetAlerts", () => {
  beforeEach(() => {
    impl = async () => ({ alerts: [] });
    released = [];
    releaseImpl = async () => {};
    sendError = null;
  });

  it("sends one email per alert", async () => {
    const id = `alerts-a-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    impl = async () => ({ alerts: [alertFor(id, 1), alertFor(id, 2)] });
    await checkBudgetAlerts(id);
    const sent = getCapturedEmails(`${id}@example.com`);
    expect(sent).toHaveLength(2);
    expect(sent[0].subject).toContain("Groceries");
    expect(sent[0].text).toContain("120.00");
  });

  it("does not claim an alert for a user without an email on file", async () => {
    const id = `alerts-b-${crypto.randomUUID()}`;
    await seedUser(id, null);
    let evaluated = 0;
    impl = async () => {
      evaluated++;
      return { alerts: [alertFor(id)] };
    };
    await expect(checkBudgetAlerts(id)).resolves.toBeUndefined();
    expect(evaluated).toBe(0);
    expect(getCapturedEmails().filter((e) => e.text.includes(id))).toHaveLength(0);
  });

  it("keeps the claim after a delivered email", async () => {
    const id = `alerts-d-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    impl = async () => ({ alerts: [alertFor(id)] });
    await checkBudgetAlerts(id);
    expect(getCapturedEmails(`${id}@example.com`)).toHaveLength(1);
    expect(released).toEqual([]);
  });

  it("does not claim an alert while the email is unverified", async () => {
    const id = `alerts-g-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`, false);
    let evaluated = 0;
    impl = async () => {
      evaluated++;
      return { alerts: [alertFor(id)] };
    };
    await checkBudgetAlerts(id);
    expect(evaluated).toBe(0);
    expect(getCapturedEmails(`${id}@example.com`)).toHaveLength(0);
  });

  it("releases the claim when the provider refuses the email, so it is retried", async () => {
    const id = `alerts-e-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    impl = async () => ({ alerts: [alertFor(id)] });
    sendError = new EmailSendError(429, "rate limited");
    await checkBudgetAlerts(id);
    expect(getCapturedEmails(`${id}@example.com`)).toHaveLength(0);
    expect(released).toEqual([[id, `${id}-cat`, "2026-01"]]);
  });

  it("keeps the claim when delivery is uncertain, so no second email can follow", async () => {
    const id = `alerts-h-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    impl = async () => ({ alerts: [alertFor(id)] });
    sendError = new EmailSendError(502, "bad gateway");
    await checkBudgetAlerts(id);
    sendError = new Error("socket hang up");
    await checkBudgetAlerts(id);
    expect(released).toEqual([]);
  });

  it("never throws when releasing the claim fails too", async () => {
    const id = `alerts-f-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    impl = async () => ({ alerts: [alertFor(id)] });
    sendError = new EmailSendError(422, "invalid");
    releaseImpl = async () => {
      throw new Error("service down");
    };
    await expect(checkBudgetAlerts(id)).resolves.toBeUndefined();
    expect(released).toHaveLength(1);
  });

  it("never throws when the client throws", async () => {
    const id = `alerts-c-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    impl = async () => {
      throw new Error("boom");
    };
    await checkBudgetAlerts(id);
    expect(getCapturedEmails(`${id}@example.com`)).toHaveLength(0);
  });
});

describe("queueBudgetAlertCheck", () => {
  it("collapses a burst of writes into two checks for the user", async () => {
    const id = `alerts-q-${crypto.randomUUID()}`;
    await seedUser(id, `${id}@example.com`);
    let evaluated = 0;
    let unblock = () => {};
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    impl = async () => {
      evaluated++;
      await blocked;
      return { alerts: [] };
    };

    for (let i = 0; i < 50; i++) queueBudgetAlertCheck(id);
    await vi.waitFor(() => expect(evaluated).toBe(1));
    unblock();
    // One run was in flight; the 49 others collapse into a single follow-up.
    await vi.waitFor(() => expect(evaluated).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(evaluated).toBe(2);

    // Once idle, the next write starts a fresh check.
    queueBudgetAlertCheck(id);
    await vi.waitFor(() => expect(evaluated).toBe(3));
  });
});
