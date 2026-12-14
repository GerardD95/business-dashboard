# Audience

**Who:** one busy owner (the portfolio owner) who wants to scan the status of every launched product in about 10 seconds, without asking anyone.

**What they need at a glance**
- How many products, in which stage, total revenue, weekly visitors (summary strip).
- Their own to-do list: owner-only tasks (payments, logins, domains, Impressum) with why each matters and how long it has been waiting ("Your tasks", above Products).
- Per product: is it up, is CI green, how many days since launch, when is the next stage gate, and the verdict (on track / watch / at risk / kill candidate).
- What happened recently (decisions and commits) and what was killed or rejected, with the lesson.

**Not for:** customers, investors or search engines. The page is internal, non-commercial and marked `noindex`. It shows only names, URLs, stages, metrics and lessons; never private registry details.

## Design direction
**Concept: a compact owner's cockpit you can scan in 10 seconds and restyle by mood.** (Redesigned 15 Dec 2026 after owner feedback.)

- **Status line (sticky):** one computed sentence with a status dot ("All 7 healthy · 3 tasks for you"); it also sets the tab title and favicon.
- **Totals strip:** revenue, visitors last 7 days (with a portfolio bar chart), share of visits from search, next verdict date.
- **For you:** open owner tasks, title and reason on two lines, never truncated; done tasks folded away.
- **Products:** one compact row per product, expandable. Row = health dot (site + CI + last commit folded into one), name and one-line problem (replaced by the issue when something is wrong), stage-gate track with verdict date, daily visits (search highlighted), 7-day visitors, search share, revenue. Sorted: problems first, then revenue, then traffic. Expanded: product facts and next step, traffic detail with sources, gate rule and dates, health detail, the product's own history.
- **Log:** one line per decision or commit, new-since-last-visit marked; killed and rejected ideas collapsed.
- **Honest data:** charts show only days the counter has reported ("2 days of data so far"); zeros are greyed with a reason.
- **Owner preferences:** compact rows (no big cards), body text 16px, system font in Standard, colour only where it means something, nothing that needs zooming.
- **Themes (header "Theme" menu, saved per browser, optional "different every day"):** Standard (system light/dark), Pink Paper (after the FT), Broadsheet (B&W newspaper), Terminal (after the Bloomberg terminal), Midnight (after Linear). Each theme changes type, figures, charts and structure, not only colour; text contrast stays at or above 4.5:1. Theme CSS lives at the end of style.css; add new themes there and in theme.js.
- **Assets are cache-busted** (`?v=N` in index.html); bump N on every change to style.css, theme.js or app.js.
