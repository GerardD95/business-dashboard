# Audience

**Who:** one busy owner (the portfolio owner) who wants to scan the status of every launched product in about 10 seconds, without asking anyone.

**What they need at a glance**
- How many products, in which stage, total revenue, weekly visitors (summary strip).
- Their own to-do list: owner-only tasks (payments, logins, domains, Impressum) with why each matters and how long it has been waiting ("Your tasks", above Products).
- Per product: is it up, is CI green, how many days since launch, when is the next stage gate, and the verdict (on track / watch / at risk / kill candidate).
- What happened recently (decisions and commits) and what was killed or rejected, with the lesson.

**Not for:** customers, investors or search engines. The page is internal, non-commercial and marked `noindex`. It shows only names, URLs, stages, metrics and lessons; never private registry details.

## Design direction
**Concept: a status cockpit, not a report.** The owner's only questions are "is anything broken?" and "does anything need a decision?", so the page answers them before anything else and stays quiet when everything is fine.

- **First fixation (sticky banner):** a single computed sentence with a status dot, "All healthy · nothing needs you" or "1 of 3 needs attention: Pricing Watch: Day 14 gate in 3 d". It also sets the tab title and favicon ("● 1 issue", "✓ Portfolio"), so a pinned tab is glanceable.
- **Colour as data:** everything is greyscale except status (green / amber / red). If a colour is on screen, it means something. No decorative palette, no gradients.
- **Scan pattern:** one row per product, sorted by urgency (down, CI failing, gate due, then healthy). Each row reads left to right: status bar, name, computed reason, site, CI, last commit, visitors, revenue. Detail (problem, audience, gate bar with its decision rule, metrics, links) is folded away until asked for.
- **Honest numbers:** zeros are greyed and flagged "Analytics not connected" because a zero without instrumentation is missing data, not failure. Sparklines appear when `metrics.history` exists.
- **Decision rules visible:** the gate bar shows day 14/45/90/180 and the pass/fail rule for the next gate, so the owner can decide without opening the README.
- **Trust:** every check has an 8 s timeout, rate-limited GitHub calls fall back to the last snapshot ("as of 12 min ago") instead of blank placeholders, errors and empty states say what to do next, and the page auto-refreshes every 5 min with a manual Refresh button.
- **Type and motion:** one system sans, tabular numerals, three sizes; motion is limited to loading pulses and a one-time flash when a row turns red, and respects reduced-motion.
- **Low-value content demoted:** activity shows the latest entry per product (history on demand); killed and rejected ideas are collapsed.
