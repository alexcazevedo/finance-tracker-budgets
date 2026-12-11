import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { m } from "#/paraglide/messages";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectItem } from "#/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { EditButton, DeleteButton } from "#/components/ui/action-buttons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog";
import {
  getBudgets,
  createBudget,
  updateBudget,
  deleteBudget,
} from "#/server/budgets.functions";
import { formatMinor, parseAmountToMinor } from "#/lib/money";

export const Route = createFileRoute("/_authed/budgets")({
  component: BudgetsPage,
});

const BUDGETS_QUERY_KEY = ["budgets"] as const;

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
}

type Overview = Extract<Awaited<ReturnType<typeof getBudgets>>, { ok: true }>;
type BudgetItem = Overview["budgets"][number];

function BudgetRow({
  b,
  onEdit,
  onDelete,
}: {
  b: BudgetItem;
  onEdit: (b: BudgetItem) => void;
  onDelete: (b: BudgetItem) => void;
}) {
  const currency = m.analytics_currency();
  const pct = b.over
    ? 100
    : Math.min(100, Math.round((b.spentMinor * 100) / b.limitMinor));
  const spent = formatMinor(b.spentMinor);
  const limit = formatMinor(b.limitMinor);
  const left = b.over
    ? m.budgets_over_by({ amount: formatMinor(-b.leftMinor), currency })
    : m.budgets_left_amount({ amount: formatMinor(b.leftMinor), currency });

  return (
    <div
      className="flex flex-col gap-2 px-3 py-3 md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_9rem_11rem_8rem] md:items-center md:gap-4"
      data-testid="budget-row"
    >
      <div className="flex min-w-0 items-center justify-between gap-3 md:contents">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="size-4 shrink-0 rounded-full border border-border/50"
            style={{ backgroundColor: b.categoryColor }}
          />
          <span className="min-w-0 truncate text-sm font-medium">
            {b.categoryName}
          </span>
        </div>
        <div
          role="group"
          aria-label={m.budgets_actions_label({ category: b.categoryName })}
          className="flex shrink-0 items-center gap-1 md:order-last md:justify-end"
        >
          <EditButton
            onClick={() => onEdit(b)}
            data-testid="edit-budget"
            aria-label={m.budgets_edit_label({ category: b.categoryName })}
          />
          <DeleteButton
            onClick={() => onDelete(b)}
            data-testid="delete-budget"
            aria-label={m.budgets_delete_label({ category: b.categoryName })}
          />
        </div>
      </div>

      <div
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={b.categoryName}
      >
        <div
          className={`h-full rounded-full ${b.over ? "bg-destructive" : "bg-primary"}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <span
        className="whitespace-nowrap text-sm tabular-nums text-muted-foreground md:text-right md:text-foreground"
        data-testid="budget-spent"
      >
        <span className="md:hidden">
          {m.budgets_spent_of_limit({ spent, limit, currency })}
        </span>
        <span className="hidden md:inline">
          {m.budgets_spent_cell({ spent, limit, currency })}
        </span>
      </span>

      <div className="flex flex-col gap-0.5 md:items-end">
        <span
          className={`whitespace-nowrap text-sm font-semibold tabular-nums ${b.over ? "text-destructive" : ""}`}
          data-testid="budget-left"
        >
          {left}
        </span>
        <span
          className={`text-xs ${b.over ? "text-destructive" : "text-muted-foreground"}`}
          data-testid="budget-status"
        >
          {b.over ? m.budgets_over_badge() : m.budgets_within_badge()}
        </span>
      </div>
    </div>
  );
}

function EditBudgetDialog({
  budget,
  onClose,
}: {
  budget: BudgetItem | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const updateBudgetFn = useServerFn(updateBudget);
  const [limit, setLimit] = useState(budget ? formatMinor(budget.limitMinor) : "");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (data: { id: string; limitMinor: number }) => updateBudgetFn({ data }),
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budget) return;
    setServerError(null);
    const limitMinor = parseAmountToMinor(limit);
    if (limitMinor === null || limitMinor <= 0) {
      setLimitError(m.budgets_limit_invalid());
      return;
    }
    setLimitError(null);
    try {
      const result = await mutation.mutateAsync({ id: budget.id, limitMinor });
      if ("error" in result) {
        setServerError(
          result.error === "budgets_unavailable"
            ? m.budgets_error_unavailable()
            : m.budgets_edit_error(),
        );
        return;
      }
      await queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY });
      onClose();
    } catch {
      setServerError(m.budgets_edit_error());
    }
  };

  return (
    <Dialog open={budget !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.budgets_edit_title()}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <p className="min-w-0 truncate text-sm font-medium">{budget?.categoryName}</p>
          <div>
            <Label htmlFor="budget-edit-limit" className="mb-1">
              {m.budgets_limit_label()} ({m.analytics_currency()})
            </Label>
            <Input
              id="budget-edit-limit"
              type="text"
              inputMode="decimal"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              aria-invalid={limitError ? true : undefined}
              aria-describedby={limitError ? "budget-edit-limit-error" : undefined}
            />
            {limitError && (
              <p
                id="budget-edit-limit-error"
                className="mt-1 text-sm text-destructive"
                role="alert"
              >
                {limitError}
              </p>
            )}
          </div>
          {serverError && (
            <div
              className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              {serverError}
            </div>
          )}
          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={mutation.isPending}
            >
              {m.cancel()}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? m.budgets_edit_saving() : m.budgets_edit_save()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteBudgetDialog({
  budget,
  onClose,
}: {
  budget: BudgetItem | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const deleteBudgetFn = useServerFn(deleteBudget);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (id: string) => deleteBudgetFn({ data: { id } }),
  });

  const close = () => {
    setError(null);
    onClose();
  };

  const confirm = async () => {
    if (!budget) return;
    try {
      const result = await mutation.mutateAsync(budget.id);
      if ("error" in result) {
        setError(
          result.error === "budgets_unavailable"
            ? m.budgets_error_unavailable()
            : m.budgets_delete_error(),
        );
        return;
      }
      await queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY });
      close();
    } catch {
      setError(m.budgets_delete_error());
    }
  };

  return (
    <AlertDialog open={budget !== null} onOpenChange={(o) => !o && close()}>
      <AlertDialogContent className="sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{m.budgets_delete_title()}</AlertDialogTitle>
          <AlertDialogDescription>
            {m.budgets_delete_body({ category: budget?.categoryName ?? "" })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <div
            className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
            role="alert"
          >
            {error}
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={close}>{m.cancel()}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={mutation.isPending}
            onClick={(e) => {
              e.preventDefault();
              void confirm();
            }}
          >
            {m.budgets_delete_confirm()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AddBudgetDialog({
  open,
  onClose,
  options,
}: {
  open: boolean;
  onClose: () => void;
  options: { id: string; name: string }[];
}) {
  const queryClient = useQueryClient();
  const createBudgetFn = useServerFn(createBudget);
  const [categoryId, setCategoryId] = useState("");
  const [limit, setLimit] = useState("");
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (data: { categoryId: string; limitMinor: number }) =>
      createBudgetFn({ data }),
  });

  const reset = () => {
    setCategoryId("");
    setLimit("");
    setCategoryError(null);
    setLimitError(null);
    setServerError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const limitMinor = parseAmountToMinor(limit);
    const catMissing = !categoryId;
    const limitBad = limitMinor === null || limitMinor <= 0;
    setCategoryError(catMissing ? m.budgets_category_required() : null);
    setLimitError(limitBad ? m.budgets_limit_invalid() : null);
    if (catMissing || limitBad) return;

    try {
      const result = await mutation.mutateAsync({ categoryId, limitMinor });
      if ("error" in result) {
        setServerError(
          result.error === "budget_exists"
            ? m.budgets_error_exists()
            : result.error === "budget_limit_reached"
              ? m.budgets_error_limit({ max: result.limit ?? 0 })
              : result.error === "budgets_unavailable"
                ? m.budgets_error_unavailable()
                : m.budgets_error_generic(),
        );
        return;
      }
      await queryClient.invalidateQueries({ queryKey: BUDGETS_QUERY_KEY });
      close();
    } catch {
      setServerError(m.budgets_error_generic());
    }
  };

  const noOptions = options.length === 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.budgets_dialog_title()}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <Label htmlFor="budget-category" className="mb-1">
              {m.budgets_category_label()}
            </Label>
            {noOptions ? (
              <p className="text-sm text-muted-foreground">
                {m.budgets_no_free_categories()}
              </p>
            ) : (
              <Select
                id="budget-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                aria-invalid={categoryError ? true : undefined}
                aria-describedby={categoryError ? "budget-category-error" : undefined}
              >
                <SelectItem value="">{m.budgets_category_placeholder()}</SelectItem>
                {options.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </Select>
            )}
            {categoryError && (
              <p
                id="budget-category-error"
                className="mt-1 text-sm text-destructive"
                role="alert"
              >
                {categoryError}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="budget-limit" className="mb-1">
              {m.budgets_limit_label()} ({m.analytics_currency()})
            </Label>
            <Input
              id="budget-limit"
              type="text"
              inputMode="decimal"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              aria-invalid={limitError ? true : undefined}
              aria-describedby={limitError ? "budget-limit-error" : undefined}
            />
            {limitError && (
              <p
                id="budget-limit-error"
                className="mt-1 text-sm text-destructive"
                role="alert"
              >
                {limitError}
              </p>
            )}
          </div>

          {serverError && (
            <div
              className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              {serverError}
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={mutation.isPending}
            >
              {m.cancel()}
            </Button>
            <Button type="submit" disabled={noOptions || mutation.isPending}>
              {mutation.isPending ? m.budgets_saving() : m.budgets_add()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BudgetsPage() {
  const getBudgetsFn = useServerFn(getBudgets);
  const { data, isLoading, refetch } = useQuery({
    queryKey: BUDGETS_QUERY_KEY,
    queryFn: () => getBudgetsFn(),
    refetchOnMount: true,
    staleTime: 0,
  });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetItem | null>(null);
  const [deleting, setDeleting] = useState<BudgetItem | null>(null);

  const overview = data && data.ok ? data : null;
  const hasCategories = (overview?.categories.length ?? 0) > 0;
  const used = new Set(overview?.budgets.map((b) => b.categoryId));
  const options = (overview?.categories ?? [])
    .filter((c) => !used.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="min-h-screen">
      <header className="border-b border-line/50 bg-header-bg/80 backdrop-blur-sm">
        <div className="page-wrap flex items-center justify-between gap-3 py-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold display-title">{m.budgets_title()}</h1>
            {overview && (
              <p
                className="mt-0.5 text-sm text-muted-foreground"
                data-testid="budgets-usage"
              >
                {overview.maxBudgets === null
                  ? m.budgets_usage_pro({
                      month: monthLabel(overview.month),
                      count: overview.budgets.length,
                    })
                  : m.budgets_usage_free({
                      month: monthLabel(overview.month),
                      count: overview.budgets.length,
                      max: overview.maxBudgets,
                    })}
              </p>
            )}
          </div>
          {overview && hasCategories && (
            <Button
              className="shrink-0"
              onClick={() => setDialogOpen(true)}
              disabled={!overview.canAdd}
            >
              {m.budgets_add()}
            </Button>
          )}
        </div>
      </header>

      <main className="page-wrap py-8">
        {overview && !overview.canAdd && overview.maxBudgets !== null && (
          <div
            className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md bg-muted/40 p-3 text-sm"
            data-testid="budgets-limit-notice"
          >
            <span className="min-w-0">
              {m.budget_limit_reached({ limit: overview.maxBudgets })}
            </span>
            <Link
              to="/billing"
              className="whitespace-nowrap font-medium text-primary underline underline-offset-4"
            >
              {m.budgets_limit_notice_upgrade()}
            </Link>
          </div>
        )}
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <div className="flex flex-col items-center gap-3">
              <div className="size-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <span className="text-sm text-muted-foreground">{m.loading()}</span>
            </div>
          </div>
        ) : !overview ? (
          <div
            className="flex flex-col items-center justify-center gap-3 py-16 text-center"
            data-testid="budgets-unavailable"
          >
            <p className="text-sm text-muted-foreground" role="status">
              {m.budgets_unavailable()}
            </p>
            <Button variant="outline" onClick={() => refetch()}>
              {m.budgets_try_again()}
            </Button>
          </div>
        ) : !hasCategories ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <h2 className="mb-1 text-base font-medium">
              {m.budgets_no_categories_title()}
            </h2>
            <p className="mb-4 max-w-sm text-sm text-muted-foreground">
              {m.budgets_no_categories_body()}
            </p>
            <Button asChild>
              <Link to="/categories">{m.budgets_no_categories_link()}</Link>
            </Button>
          </div>
        ) : overview.budgets.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <h2 className="mb-1 text-base font-medium">{m.budgets_empty_title()}</h2>
            <p className="mb-4 max-w-sm text-sm text-muted-foreground">
              {m.budgets_empty_body()}
            </p>
            <Button onClick={() => setDialogOpen(true)} disabled={!overview.canAdd}>
              {m.budgets_add()}
            </Button>
          </div>
        ) : (
          <div className="island-shell overflow-hidden rounded-xl">
            <div className="hidden border-b border-line/50 bg-muted/40 px-3 py-2 text-xs font-semibold text-muted-foreground md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_9rem_11rem_8rem] md:gap-4">
              <span>{m.budgets_col_category()}</span>
              <span>{m.budgets_col_progress()}</span>
              <span className="text-right">{m.budgets_col_spent()}</span>
              <span className="text-right">{m.budgets_col_left()}</span>
              <span />
            </div>
            <div className="divide-y divide-line/30">
              {overview.budgets.map((b) => (
                <BudgetRow key={b.id} b={b} onEdit={setEditing} onDelete={setDeleting} />
              ))}
            </div>
          </div>
        )}
      </main>

      <EditBudgetDialog
        key={editing?.id ?? "none"}
        budget={editing}
        onClose={() => setEditing(null)}
      />
      <DeleteBudgetDialog budget={deleting} onClose={() => setDeleting(null)} />
      <AddBudgetDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        options={options}
      />
    </div>
  );
}
