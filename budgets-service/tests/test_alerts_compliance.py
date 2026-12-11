import pytest
from fastapi.testclient import TestClient

from budgets_service.main import create_app

H = {"X-Budgets-Secret": "s"}
CATS = [
    {"id": "food", "parent_id": None},
    {"id": "rest", "parent_id": "food"},
    {"id": "fun", "parent_id": None},
]


def t(cat, amt, date="2026-05-10"):
    return {"category_id": cat, "amount_minor": amt, "date": date}


@pytest.fixture
def c():
    return TestClient(create_app(":memory:", "s"))


def add(c, cat, limit=1000, user="u1"):
    r = c.post(
        f"/v1/users/{user}/budgets",
        headers=H,
        json={"category_id": cat, "limit_minor": limit, "plan": "pro", "categories": CATS},
    )
    assert r.status_code == 201
    return r.json()


def ev(c, txns, month="2026-05", user="u1"):
    r = c.post(
        f"/v1/users/{user}/budgets/evaluate",
        headers=H,
        json={"month": month, "categories": CATS, "transactions": txns},
    )
    assert r.status_code == 200
    return r.json()["alerts"]


def test_alert_once_per_month(c):
    b = add(c, "food", 1000)
    a = ev(c, [t("food", -1001)])
    assert a == [
        {"budget_id": b["id"], "category_id": "food", "month": "2026-05",
         "limit_minor": 1000, "spent_minor": 1001}
    ]
    assert ev(c, [t("food", -1001)]) == []


def test_not_over_and_exact_limit(c):
    add(c, "food", 1000)
    assert ev(c, [t("food", -500)]) == []
    assert ev(c, [t("food", -1000)]) == []


def test_next_month_alerts_again(c):
    add(c, "food", 1000)
    assert len(ev(c, [t("food", -2000)])) == 1
    assert len(ev(c, [t("food", -2000, "2026-06-02")], month="2026-06")) == 1


def test_raised_limit_crossed_again_same_month(c):
    b = add(c, "food", 1000)
    assert len(ev(c, [t("food", -1500)])) == 1
    c.patch(f"/v1/users/u1/budgets/{b['id']}", headers=H, json={"limit_minor": 2000})
    assert ev(c, [t("food", -2500)]) == []


def test_deleted_and_recreated_same_month(c):
    b = add(c, "food", 1000)
    assert len(ev(c, [t("food", -1500)])) == 1
    c.delete(f"/v1/users/u1/budgets/{b['id']}", headers=H)
    add(c, "food", 100)
    assert ev(c, [t("food", -1500)]) == []


def test_parent_alerted_by_subcategory(c):
    add(c, "food", 1000)
    a = ev(c, [t("rest", -1200)])
    assert [x["category_id"] for x in a] == ["food"]


def test_users_isolated_and_export(c):
    add(c, "food", 1000, "u1")
    add(c, "food", 1000, "u2")
    assert len(ev(c, [t("food", -2000)], user="u1")) == 1
    assert len(ev(c, [t("food", -2000)], user="u2")) == 1
    e = c.get("/v1/users/u1/export", headers=H).json()
    assert len(e["budgets"]) == 1 and len(e["alerts"]) == 1
    assert set(e["alerts"][0]) == {"category_id", "month", "limit_minor", "spent_minor", "created_at"}
    assert c.get("/v1/users/none/export", headers=H).json() == {"budgets": [], "alerts": []}


def test_delete_user_idempotent(c):
    add(c, "food", 1000, "u1")
    add(c, "food", 1000, "u2")
    ev(c, [t("food", -2000)])
    for _ in range(2):
        assert c.delete("/v1/users/u1", headers=H).status_code == 204
    assert c.get("/v1/users/u1/export", headers=H).json() == {"budgets": [], "alerts": []}
    assert len(c.get("/v1/users/u2/export", headers=H).json()["budgets"]) == 1


def test_delete_by_category(c):
    add(c, "food", 1000)
    add(c, "fun", 1000)
    ev(c, [t("food", -2000), t("fun", -2000)])
    url = "/v1/users/u1/budgets?category_id=food&category_id=nope"
    for _ in range(2):
        assert c.delete(url, headers=H).status_code == 204
    e = c.get("/v1/users/u1/export", headers=H).json()
    assert [b["category_id"] for b in e["budgets"]] == ["fun"]
    assert [a["category_id"] for a in e["alerts"]] == ["fun"]
    r = c.delete("/v1/users/u1/budgets", headers=H)
    assert r.status_code == 422 and r.json()["code"] == "validation_error"


def test_secret_required(c):
    body = {"month": "2026-05", "categories": [], "transactions": []}
    assert c.post("/v1/users/u1/budgets/evaluate", json=body).status_code == 401
    assert c.get("/v1/users/u1/export").status_code == 401
    assert c.delete("/v1/users/u1").status_code == 401
    assert c.delete("/v1/users/u1/budgets?category_id=a").status_code == 401


def release(c, cat, month="2026-05", user="u1", headers=H):
    return c.delete(
        f"/v1/users/{user}/alerts", headers=headers, params={"category_id": cat, "month": month}
    )


def test_released_alert_is_returned_again_exactly_once(c):
    add(c, "food")
    over = [t("food", -1500)]
    assert len(ev(c, over)) == 1
    assert ev(c, over) == []

    assert release(c, "food").status_code == 204
    again = ev(c, over)
    assert [a["category_id"] for a in again] == ["food"]
    assert ev(c, over) == []


def test_release_is_idempotent_and_scoped(c):
    add(c, "food")
    add(c, "food", user="u2")
    over = [t("food", -1500)]
    ev(c, over)
    ev(c, over, user="u2")

    # Unknown alert, another month, another user: nothing happens to u1's claim.
    assert release(c, "fun").status_code == 204
    assert release(c, "food", month="2026-06").status_code == 204
    assert release(c, "food", user="u2").status_code == 204
    assert ev(c, over) == []
    assert len(ev(c, over, user="u2")) == 1


def test_release_requires_secret_and_valid_month(c):
    assert release(c, "food", headers={}).status_code == 401
    assert release(c, "food", month="2026-13").status_code == 422


def test_production_refuses_to_start_without_a_secret(monkeypatch):
    from budgets_service import main

    monkeypatch.delattr(main, "app", raising=False)
    monkeypatch.setenv("BUDGETS_ENV", "production")
    monkeypatch.delenv("BUDGETS_SERVICE_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="BUDGETS_SERVICE_SECRET"):
        main.app  # noqa: B018
    # Setting the development secret explicitly is refused as well.
    monkeypatch.setenv("BUDGETS_SERVICE_SECRET", "dev-budgets-secret")
    with pytest.raises(RuntimeError, match="non-default"):
        main.app  # noqa: B018


def test_evaluate_with_a_stale_snapshot_keeps_new_budgets(c):
    # The background check may carry a category list older than a budget the
    # user has just created; it must skip that budget, not delete it.
    add(c, "food")
    add(c, "fun")
    stale = [{"id": "food", "parent_id": None}]
    r = c.post(
        "/v1/users/u1/budgets/evaluate",
        headers=H,
        json={"month": "2026-05", "categories": stale, "transactions": [t("fun", -5000)]},
    )
    assert r.json()["alerts"] == []
    kept = c.get("/v1/users/u1/export", headers=H).json()["budgets"]
    assert sorted(b["category_id"] for b in kept) == ["food", "fun"]


def test_prune_also_removes_alert_history_of_missing_categories(c):
    add(c, "food")
    add(c, "fun")
    ev(c, [t("food", -1500), t("fun", -1500)])
    only_food = [{"id": "food", "parent_id": None}]
    r = c.post(
        "/v1/users/u1/budgets/status",
        headers=H,
        json={"month": "2026-05", "plan": "pro", "categories": only_food, "transactions": []},
    )
    assert r.status_code == 200
    e = c.get("/v1/users/u1/export", headers=H).json()
    assert [b["category_id"] for b in e["budgets"]] == ["food"]
    assert [a["category_id"] for a in e["alerts"]] == ["food"]


def test_another_user_cannot_change_or_remove_a_budget(c):
    b = add(c, "food", limit=1000)
    url = f"/v1/users/u2/budgets/{b['id']}"
    assert c.patch(url, headers=H, json={"limit_minor": 1}).status_code == 404
    assert c.delete(url, headers=H).status_code == 404
    mine = c.get("/v1/users/u1/export", headers=H).json()["budgets"]
    assert [(x["id"], x["limit_minor"]) for x in mine] == [(b["id"], 1000)]
