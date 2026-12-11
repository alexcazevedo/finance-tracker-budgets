---
ui: crafted
surface: operate
source: inherited
---

# DESIGN — Monthly category budgets

Binding for every ticket that touches UI. Read it before writing markup or
styles. If a ticket and this file disagree on anything visual, this file wins.

## Direction
- Inherited from: `src/styles.css` (tokens, `page-wrap`, `island-shell`,
  `display-title`), `src/components/ui/*` (shadcn "new-york" components),
  `src/components/sidebar.tsx`, and `src/routes/_authed/categories.tsx` as the
  sibling page. The Budgets page is a new screen inside an established
  product: it gets no new identity. Restyle nothing that exists.
- Job: for each budget, make "how much is left, and am I over?" obvious within
  two seconds.

## Tokens
The only source of colour, type, space, radius, shadow and motion values.
They already live in `src/styles.css`; no ticket creates a tokens file and no
ticket adds a token. Use them through the Tailwind classes the app already
uses — never a colour literal, never a new font.

| role | class / token |
|---|---|
| page ground, text | `bg-background`, `text-foreground` |
| secondary text | `text-muted-foreground` |
| grouped list shell | `island-shell rounded-xl overflow-hidden` |
| dividers | `border-line/50`, `divide-line/30` |
| list header strip | `bg-muted/40` |
| primary action, bar fill within budget | `Button` default, `bg-primary` |
| bar track | `bg-muted` |
| over budget (status only) | `text-destructive`, `bg-destructive`, `bg-destructive/10` |
| page header | `border-b border-line/50 bg-header-bg/80 backdrop-blur-sm`, title `text-xl font-bold display-title` |
| page width | `page-wrap` |
| font | `font-sans` (Manrope) — the only face on this page |
| radius | `rounded-md` for controls and notices, `rounded-xl` for the list shell, `rounded-full` for the bar |
| numbers | `tabular-nums` on every amount |

Components to reuse, unchanged: `Button`, `Input`, `Label`, `Select`,
`Dialog*`, `AlertDialog*`, `EditButton`, `DeleteButton`, `CategoryBadge`.
The category colour swatch comes from the category's own stored colour via
inline style, as on the Categories page; it is data, not a design colour.

## Layout
One list of budgets, one row per budget; the progress bar and the "left"
amount carry the Job. The app sidebar is existing chrome and is not redrawn.

```
wide (≥1024)                                        narrow (390)
+--------------------------------------------+      +----------------------+
| Budgets                      [Add budget]  |      | Budgets  [Add budget]|
| June 2026 · 2 of 3 budgets on Free         |      | June 2026 · 2 of 3   |
+--------------------------------------------+      +----------------------+
| Category   Progress        Spent   Left    |      | ● Groceries    ✎ 🗑  |
| ● Groceries [=======---]  700/1000  300 ✎🗑|      | [=========-----]     |
| ● Transport [==========]  520/500  Over    |      | 700.00 of 1000.00    |
|             by 20.00 ✎🗑                   |      | 300.00 left          |
+--------------------------------------------+      +----------------------+
```
(✎ 🗑 above stand for the existing `EditButton` / `DeleteButton`; use those
components, never glyphs.)

Below 768px each row changes shape, not just size: name and actions on the
first line, full-width bar on the second, "spent of limit" and "left" stacked
under it. The column header strip is hidden below 768px. No horizontal scroll
at 390px. Column headers are sentence case.

Over budget: the bar is full and `bg-destructive`, the "left" cell reads
"Over by 20.00 PLN" in `text-destructive`, and the row carries the words
"Over budget". Never colour alone.

## States
| view | empty | loading | error | long content |
|---|---|---|---|---|
| Budgets list | "No budgets yet" + one line on what a budget does + "Add budget" | centred spinner, same as Categories | "Budgets are temporarily unavailable." + "Try again" button; rest of the app untouched | category name truncates with `truncate` + `min-w-0`; amounts never wrap |
| Add / edit dialog | category select lists only categories without a budget; none left → says so, submit disabled | submit shows progress, disabled while pending | inline message under the field: invalid or non-positive limit; server error in the dialog | select scrolls |
| Free limit reached | — | — | notice above the list: "The free plan is limited to 3 budgets." + link "Upgrade to Pro" to `/billing`; "Add budget" disabled | — |
| No categories yet | "Create a category first" + link to `/categories` | — | — | — |

Each state is reachable in E2E: a fresh user (empty), the seeded default
categories (list), `/test-set-plan` (Free vs Pro), and the TEST_MODE-only
`/test-budgets-outage` route (error). No `?ui=` flags in product code.

## Voice
The app speaking plainly to its one signed-in user; short, factual, no
exclamation marks. Strings that set the tone: button "Add budget"; heading
"Budgets"; error "Budgets are temporarily unavailable. Try again in a
moment." Every string is a Paraglide message in `messages/en.json`.

## Floor

Build
1. Tokens only. Every colour, font, size, space, radius and shadow comes from
   `## Tokens`. Need a new value → add a token with a role, then use it.
2. Hierarchy follows the Job. The Job element is the largest, highest-contrast
   thing in the first viewport. Emphasise with size OR weight OR colour — two
   at most. Squint: if everything is equally loud, raise one thing, lower the rest.
3. Group with space before boxes. Tight inside a group, generous between
   groups, more space above a heading than below it. A card is for an object
   the user acts on or compares; page sections are not cards; no card in a card.
4. Type. Body ≥16px, measure 45–75ch, line-height ~1.5 body and 1.1–1.25
   headings, `text-wrap: balance` on headings, `tabular-nums` on numbers that
   align or change. Sentence case.
5. One of each: one accent, one radius scale, one shadow recipe, one icon set
   at one stroke weight, one button ladder (filled → outlined → text).
6. Use the width. Build `## Layout` at both sizes: no phone-width column
   centred on a desktop screen, no horizontal scroll at 390px, tap targets
   ≥44px on touch. Labels never break mid-phrase or clip: `min-width: 0` on
   flex children, `white-space: nowrap` or truncation on short labels.
7. Real controls. `<button>` acts, `<a>` navigates, every input has a
   `<label>`, a visible `:focus-visible` ring, contrast ≥4.5:1 for text and
   ≥3:1 for large text and control edges. Status is never colour alone.
8. Words. Buttons say verb + object (e.g. "Save changes", never "Submit"). Headings name the
   thing. Errors say what happened and what to do next. An empty list says
   what belongs there and offers the action. Sample data is written for this
   product; invent no testimonials, customers or statistics.

Refuse — these appear on every generated page; use one only where Direction
(its World or Signature) names it
- purple or indigo gradients, cyan glow on dark, gradient text, glass blur as decoration
- cream ground + serif display + terracotta accent; near-black + one neon accent
- tracked ALL-CAPS eyebrow labels; 01 / 02 / 03 markers on things that are not a
  sequence; `A · B · C` dot chains; pill badges on everything
- rows of identical icon + heading + text cards; a coloured stripe down one side
  of a rounded box; hairline border plus wide soft shadow on every box
- the hero-metric block (big number, small label, three stats); a centred hero under a pill chip
- emoji or unicode glyphs as icons; monospace worn to look technical
- fade-and-rise on every section, hover-lift on every card, pulsing dots, bounce
  easing, `transition: all`
- seamless, elevate, unleash, empower, streamline; "Not X. Y." cadence; "Trusted by …"

9. States. Build every row of `## States`. Controls have hover, active (press
   feedback), focus-visible and disabled. A submit button stays enabled until
   the request starts, then shows progress.
10. Responsive is structural: the layout changes shape below 768px as
    `## Layout` says, not just shrinks. `dvh`, not `vh`.
11. Motion answers a user action or shows what changed — nothing else.
    Feedback 100–160ms, state change under 300ms, exit faster than entrance,
    `var(--ease)`, transform and opacity only, none on actions repeated all
    day. `prefers-reduced-motion` keeps colour and opacity feedback.
12. Look before done (see `## Look`). Never report UI finished unseen.

Inherited exceptions (the existing header uses `backdrop-blur-sm`; keep it on
the page header only, to match sibling pages — add it nowhere else).

## Look
Rounds: 2. The Budgets page is behind sign-in, so `.comb/shot.sh` cannot open
it by URL. The E2E spec saves the screenshots instead.

```bash
bash .comb/ui-lint.sh src/routes/_authed/budgets.tsx   # mechanical floor; exit 1 on any finding
pnpm exec playwright test tests/e2e/budgets.spec.ts    # writes .comb/shots/budgets-390.png and budgets-1440.png
```
1. Fix lint findings and failing E2E first — text is cheap.
2. Open each PNG with the Read tool: 390 first, it is the width most likely
   to be broken.
3. Judge in this order and write down everything seen before fixing anything:
   broken (overflow, overlap, clipped or mid-phrase wrapped text, dead space)
   → Job not dominant → missing state → drift from Tokens → polish.
4. Fix as one batch, shoot again. Stop after 2 rounds; report what is left.
5. No screenshots produced → say "render unchecked" in the report.
