import { createFileRoute } from "@tanstack/react-router";
import { requireUserId } from "#/server/session";
import { setBudgetsOutage } from "#/server/budgets-client.server";

// Test-only endpoint: POST /test-budgets-outage?on=1|0 makes every budgets
// service call for the signed-in user fail as if the service were down.
// Only enabled when TEST_MODE=1 (same gating as test-set-plan).
export const Route = createFileRoute("/test-budgets-outage")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (process.env.TEST_MODE !== "1") {
          return new Response("Not available", { status: 404 });
        }
        const userId = await requireUserId();
        const on = new URL(request.url).searchParams.get("on") === "1";
        setBudgetsOutage(userId, on);
        return Response.json({ on });
      },
    },
  },
});
