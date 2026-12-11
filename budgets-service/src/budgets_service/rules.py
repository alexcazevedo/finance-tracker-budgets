def descendants(category_id: str, categories: list[dict]) -> set[str]:
    """All descendants of category_id at any depth. Cycle-safe; excludes itself."""
    children: dict[str, list[str]] = {}
    for c in categories:
        if c["parent_id"] is not None:
            children.setdefault(c["parent_id"], []).append(c["id"])
    seen: set[str] = set()
    stack = [category_id]
    while stack:
        for child in children.get(stack.pop(), []):
            if child not in seen:
                seen.add(child)
                stack.append(child)
    seen.discard(category_id)
    return seen


def spent_minor(
    category_id: str, categories: list[dict], transactions: list[dict], month: str
) -> int:
    ids = descendants(category_id, categories) | {category_id}
    return sum(
        -t["amount_minor"]
        for t in transactions
        if t["amount_minor"] < 0
        and t["date"][:7] == month
        and t["category_id"] in ids
    )
