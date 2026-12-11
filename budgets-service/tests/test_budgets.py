import pytest
from fastapi.testclient import TestClient

from budgets_service.main import create_app
from budgets_service.rules import descendants, spent_minor

H = {"X-Budgets-Secret": "s"}
U = "/v1/users/u1/budgets"
CATS = [
    {"id": "food", "parent_id": None},
    {"id": "rest", "parent_id": "food"},
    {"id": "pizza", "parent_id": "rest"},
    {"id": "fun", "parent_id": None},
    {"id": "x", "parent_id": None},
    {"id": "y", "parent_id": None},
]


def t(cat, amt, date="2026-05-10"):
    return {"category_id": cat, "amount_minor": amt, "date": date}


@pytest.fixture
def c():
    return TestClient(create_app(":memory:", "s"))


def add(c, cat, limit=1000, plan="free", cats=CATS):
    return c.post(U, headers=H, json={"category_id": cat, "limit_minor": limit, "plan": plan, "categories": cats})


def status(c, txns=(), plan="free", cats=CATS, month="2026-05"):
    return c.post(f"{U}/status", headers=H, json={"month": month, "categories": cats, "transactions": list(txns), "plan": plan})


def test_descendants_depth_and_cycle():
    assert descendants("food", CATS) == {"rest", "pizza"}
    cyc = [{"id": "a", "parent_id": "b"}, {"id": "b", "parent_id": "a"}]
    assert descendants("a", cyc) == {"b"}


def test_spent_rules():
    txns = [t("pizza", -300), t("rest", 500), t("food", -100, "2026-04-30"), t(None, -9), t("zzz", -7), t("food", -50)]
    assert spent_minor("food", CATS, txns, "2026-05") == 350
    assert spent_minor("fun", CATS, txns, "2026-05") == 0


def test_status_grandchild_refund_and_strict_over(c):
    assert add(c, "food", 300).status_code == 201
    b = status(c, [t("pizza", -300), t("pizza", 999)]).json()["budgets"][0]
    assert (b["spent_minor"], b["left_minor"], b["over"]) == (300, 0, False)
    b = status(c, [t("pizza", -301)]).json()["budgets"][0]
    assert (b["left_minor"], b["over"]) == (-1, True)


def test_one_per_category(c):
    add(c, "food")
    r = add(c, "food")
    assert r.status_code == 409 and r.json()["code"] == "budget_exists"
    assert add(c, "nope").json()["code"] == "category_not_found"


def test_free_cap_and_pro(c):
    ids = [add(c, k).json()["id"] for k in ("food", "fun", "x")]
    r = add(c, "y")
    assert r.status_code == 403 and r.json() == {**r.json(), "code": "budget_limit_reached", "limit": 3}
    s = status(c).json()
    assert s["can_add"] is False and s["max_budgets"] == 3
    assert add(c, "y", plan="pro").status_code == 201
    assert status(c, plan="pro").json()["max_budgets"] is None
    # cap does not block edit/remove
    assert c.patch(f"{U}/{ids[0]}", headers=H, json={"limit_minor": 5}).json()["limit_minor"] == 5
    assert c.delete(f"{U}/{ids[1]}", headers=H).status_code == 204
    assert c.delete(f"{U}/{ids[1]}", headers=H).json()["code"] == "budget_not_found"
    assert c.patch(f"{U}/{ids[1]}", headers=H, json={"limit_minor": 5}).status_code == 404


def test_self_healing_prune(c):
    add(c, "food")
    add(c, "fun")
    s = status(c, cats=[CATS[0]]).json()
    assert [b["category_id"] for b in s["budgets"]] == ["food"]


def test_auth(c):
    assert c.post(f"{U}/status", json={}).status_code == 401
    r = c.post(U, headers={"X-Budgets-Secret": "bad"}, json={})
    assert r.status_code == 401 and r.json()["code"] == "unauthorized"
    assert c.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("limit", [0, -1, 1.5, "10", True, 1_000_000_000_001])
def test_bad_limit(c, limit):
    r = add(c, "food", limit)
    assert r.status_code == 422 and r.json()["code"] == "validation_error"


def test_bad_month_and_patch_limit(c):
    assert status(c, month="2026-13").status_code == 422
    assert status(c, month="May").status_code == 422
    b = add(c, "food").json()
    assert c.patch(f"{U}/{b['id']}", headers=H, json={"limit_minor": 0}).status_code == 422
