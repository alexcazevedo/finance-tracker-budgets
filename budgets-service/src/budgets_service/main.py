import hmac
import logging
import os
import uuid
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, StrictInt

from . import db, rules

log = logging.getLogger("budgets_service")

Limit = Field(ge=1, le=1_000_000_000_000)
Plan = Literal["free", "pro"]


class CategoryRef(BaseModel):
    id: str
    parent_id: str | None = None


class TxnRef(BaseModel):
    category_id: str
    amount_minor: StrictInt
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


DEV_SECRET = "dev-budgets-secret"
MONTH = r"^\d{4}-(0[1-9]|1[0-2])$"


class SnapshotBody(BaseModel):
    month: str = Field(pattern=MONTH)
    categories: list[CategoryRef]
    transactions: list[TxnRef]


class StatusBody(SnapshotBody):
    plan: Plan


class CreateBody(BaseModel):
    category_id: str
    limit_minor: StrictInt = Limit
    plan: Plan
    categories: list[CategoryRef]


class PatchBody(BaseModel):
    limit_minor: StrictInt = Limit


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, **extra):
        self.status, self.body = status, {"code": code, "message": message, **extra}


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _budget(row) -> dict:
    return {k: row[k] for k in ("id", "category_id", "limit_minor", "created_at", "updated_at")}


def create_app(db_path: str, secret: str, free_max: int = 3) -> FastAPI:
    conn, lock = db.connect(db_path)

    def auth(x_budgets_secret: str | None = Header(default=None)):
        if x_budgets_secret is None or not hmac.compare_digest(
            x_budgets_secret.encode(), secret.encode()
        ):
            raise ApiError(401, "unauthorized", "Missing or wrong secret")

    app = FastAPI()

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, e: ApiError):
        return JSONResponse(e.body, status_code=e.status)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, e: RequestValidationError):
        return JSONResponse(
            {
                "code": "validation_error",
                "message": "Invalid request",
                "fields": [".".join(str(p) for p in x["loc"]) for x in e.errors()],
            },
            status_code=422,
        )

    @app.get("/health")
    def health():
        return {"status": "ok"}

    def prune(user_id: str, categories: list[CategoryRef]):
        # Budgets and alert history of categories the caller no longer has.
        ids = [c.id for c in categories]
        marks = ",".join("?" * len(ids))
        removed = 0
        for table in ("budgets", "budget_alerts"):
            cur = conn.execute(
                f"DELETE FROM {table} WHERE user_id = ? AND category_id NOT IN ({marks})",
                [user_id, *ids],
            )
            removed += cur.rowcount
        if removed:
            log.info("pruned user=%s rows=%d", user_id, removed)

    @app.post("/v1/users/{user_id}/budgets/status", dependencies=[Depends(auth)])
    def status(user_id: str, body: StatusBody):
        cats = [c.model_dump() for c in body.categories]
        txns = [t.model_dump() for t in body.transactions]
        with lock:
            prune(user_id, body.categories)
            rows = conn.execute(
                "SELECT * FROM budgets WHERE user_id = ? ORDER BY created_at, rowid",
                (user_id,),
            ).fetchall()
            conn.commit()
        budgets = []
        for r in rows:
            spent = rules.spent_minor(r["category_id"], cats, txns, body.month)
            budgets.append(
                {
                    **_budget(r),
                    "spent_minor": spent,
                    "left_minor": r["limit_minor"] - spent,
                    "over": spent > r["limit_minor"],
                }
            )
        free = body.plan == "free"
        return {
            "month": body.month,
            "plan": body.plan,
            "max_budgets": free_max if free else None,
            "can_add": not free or len(rows) < free_max,
            "budgets": budgets,
        }

    @app.post("/v1/users/{user_id}/budgets", status_code=201, dependencies=[Depends(auth)])
    def create(user_id: str, body: CreateBody):
        with lock:
            prune(user_id, body.categories)
            try:
                if body.category_id not in {c.id for c in body.categories}:
                    raise ApiError(404, "category_not_found", "Category not found")
                if conn.execute(
                    "SELECT 1 FROM budgets WHERE user_id = ? AND category_id = ?",
                    (user_id, body.category_id),
                ).fetchone():
                    raise ApiError(409, "budget_exists", "Category already has a budget")
                count = conn.execute(
                    "SELECT COUNT(*) FROM budgets WHERE user_id = ?", (user_id,)
                ).fetchone()[0]
                if body.plan == "free" and count >= free_max:
                    raise ApiError(
                        403, "budget_limit_reached", "Free plan budget limit reached", limit=free_max
                    )
                bid, now = str(uuid.uuid4()), _now()
                conn.execute(
                    "INSERT INTO budgets VALUES (?, ?, ?, ?, ?, ?)",
                    (bid, user_id, body.category_id, body.limit_minor, now, now),
                )
                row = conn.execute("SELECT * FROM budgets WHERE id = ?", (bid,)).fetchone()
            finally:
                conn.commit()
        return _budget(row)

    @app.patch("/v1/users/{user_id}/budgets/{budget_id}", dependencies=[Depends(auth)])
    def patch(user_id: str, budget_id: str, body: PatchBody):
        with lock:
            cur = conn.execute(
                "UPDATE budgets SET limit_minor = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                (body.limit_minor, _now(), budget_id, user_id),
            )
            conn.commit()
            if not cur.rowcount:
                raise ApiError(404, "budget_not_found", "Budget not found")
            row = conn.execute("SELECT * FROM budgets WHERE id = ?", (budget_id,)).fetchone()
        return _budget(row)

    @app.delete("/v1/users/{user_id}/budgets/{budget_id}", status_code=204, dependencies=[Depends(auth)])
    def delete(user_id: str, budget_id: str):
        with lock:
            cur = conn.execute(
                "DELETE FROM budgets WHERE id = ? AND user_id = ?", (budget_id, user_id)
            )
            conn.commit()
        if not cur.rowcount:
            raise ApiError(404, "budget_not_found", "Budget not found")
        return Response(status_code=204)

    @app.post("/v1/users/{user_id}/budgets/evaluate", dependencies=[Depends(auth)])
    def evaluate(user_id: str, body: SnapshotBody):
        cats = [c.model_dump() for c in body.categories]
        txns = [t.model_dump() for t in body.transactions]
        # No prune here: this call runs in the background and its snapshot can
        # be older than a budget the user has just created. Budgets of
        # categories missing from the snapshot are skipped, never deleted.
        known = {c.id for c in body.categories}
        alerts = []
        with lock:
            try:
                rows = conn.execute(
                    "SELECT * FROM budgets WHERE user_id = ? ORDER BY created_at, rowid",
                    (user_id,),
                ).fetchall()
                for r in rows:
                    if r["category_id"] not in known:
                        continue
                    spent = rules.spent_minor(r["category_id"], cats, txns, body.month)
                    if spent <= r["limit_minor"]:
                        continue
                    cur = conn.execute(
                        "INSERT OR IGNORE INTO budget_alerts VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (user_id, r["category_id"], body.month, r["id"],
                         r["limit_minor"], spent, _now()),
                    )
                    if cur.rowcount == 1:
                        alerts.append(
                            {
                                "budget_id": r["id"],
                                "category_id": r["category_id"],
                                "month": body.month,
                                "limit_minor": r["limit_minor"],
                                "spent_minor": spent,
                            }
                        )
            finally:
                conn.commit()
        if alerts:
            log.info("alerts user=%s count=%d", user_id, len(alerts))
        return {"alerts": alerts}

    @app.delete("/v1/users/{user_id}/alerts", status_code=204, dependencies=[Depends(auth)])
    def release_alert(
        user_id: str,
        category_id: str,
        month: Annotated[str, Query(pattern=MONTH)],
    ):
        # The caller could not deliver the email: give the claim back so the
        # next evaluate returns this alert again. Idempotent.
        with lock:
            cur = conn.execute(
                "DELETE FROM budget_alerts WHERE user_id = ? AND category_id = ? AND month = ?",
                (user_id, category_id, month),
            )
            conn.commit()
        if cur.rowcount:
            log.info("alert released user=%s month=%s", user_id, month)
        return Response(status_code=204)

    @app.get("/v1/users/{user_id}/export", dependencies=[Depends(auth)])
    def export(user_id: str):
        with lock:
            budgets = conn.execute(
                "SELECT * FROM budgets WHERE user_id = ? ORDER BY created_at, rowid", (user_id,)
            ).fetchall()
            alerts = conn.execute(
                "SELECT category_id, month, limit_minor, spent_minor, created_at "
                "FROM budget_alerts WHERE user_id = ? ORDER BY created_at, month, category_id",
                (user_id,),
            ).fetchall()
        return {"budgets": [_budget(b) for b in budgets], "alerts": [dict(a) for a in alerts]}

    @app.delete("/v1/users/{user_id}", status_code=204, dependencies=[Depends(auth)])
    def delete_user(user_id: str):
        with lock:
            conn.execute("DELETE FROM budgets WHERE user_id = ?", (user_id,))
            conn.execute("DELETE FROM budget_alerts WHERE user_id = ?", (user_id,))
            conn.commit()
        return Response(status_code=204)

    @app.delete("/v1/users/{user_id}/budgets", status_code=204, dependencies=[Depends(auth)])
    def delete_by_category(user_id: str, category_id: Annotated[list[str], Query()] = []):  # noqa: B006
        if not category_id:
            raise ApiError(
                422, "validation_error", "category_id is required", fields=["query.category_id"]
            )
        marks = ",".join("?" * len(category_id))
        with lock:
            for table in ("budgets", "budget_alerts"):
                conn.execute(
                    f"DELETE FROM {table} WHERE user_id = ? AND category_id IN ({marks})",
                    [user_id, *category_id],
                )
            conn.commit()
        return Response(status_code=204)

    return app


def __getattr__(name: str):
    # Lazy so importing the module (tests) does not create a DB file.
    if name == "app":
        global app
        secret = os.environ.get("BUDGETS_SERVICE_SECRET") or DEV_SECRET
        # The well-known development secret must never guard a deployment.
        if secret == DEV_SECRET and os.environ.get("BUDGETS_ENV") == "production":
            raise RuntimeError(
                "BUDGETS_SERVICE_SECRET must be set to a non-default value in production"
            )
        app = create_app(
            os.environ.get("BUDGETS_DB_PATH", "data/budgets.db"),
            secret,
            int(os.environ.get("BUDGETS_FREE_MAX", "3")),
        )
        return app
    raise AttributeError(name)
