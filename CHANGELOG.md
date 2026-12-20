# Changelog

## 0.1.5

Brought up to the `manul-browser` engine 0.2.2. **Needed with engine 0.2.1 and
later**: with those, 0.1.4 runs a hunt without live results, its hook script or
the debugger's first pause.

- The extension asks the engine which options it has, and asked
  `manul --help`. Since engine 0.2.1 that prints a usage of every subcommand,
  without `--jsonl`, `--hooks`, `--debug` and `--locale`, so a run left all
  four out. It asks `manul run --help` now, which every engine answers.
- `[SETUP]` and `[TEARDOWN]` belong to no STEP. A `[TEARDOWN]` written straight
  after the last STEP, with no `DONE.` before it, counted as part of it, and a
  failed cleanup showed that STEP failed in a hunt that had passed.
- Command descriptions and `manul.config.json` validation and completion are
  regenerated from the 0.2.2 contracts.
- **Check Setup** recommends engine 0.2.2 and adds what an older one goes
  without since 0.1.9, release by release.

## 0.1.4

Brought up to the `manul-browser` engine 0.1.9.

- Command descriptions and `manul.config.json` validation and completion are
  regenerated from the 0.1.9 contracts. `response_timeout` is new: how long
  the browser may leave one command unanswered before the step fails, 30 s
  by default; a hung browser used to keep a run silent for minutes. CLICK
  says it scrolls only what is out of view, and `NEAR`, `ON` and `INSIDE`
  are described on every action.
- **Check Setup** recommends engine 0.1.9 and adds what an older one goes
  without since then: a run that fails when the browser stops answering,
  `NEAR`, `ON` and `INSIDE` on every action, clicks that leave what is in
  view where it is (a menu that closes on scroll closed as it opened), and
  `manul run` attaching where `manul.config.json` says.

## 0.1.3

Brought up to the `manul-browser` engine 0.1.8.

- Command descriptions and `manul.config.json` validation and completion are
  regenerated from the 0.1.8 contracts. `mute_audio` is new: a launched
  browser plays no sound unless it is `false`. `INSIDE` describes its new
  form, `INSIDE 'Share the post' dialog`, which finds a window by its label.
- **Check Setup** recommends engine 0.1.8 and lists what an older one goes
  without, release by release: the fixes for windows (a step looked for a
  button under an open window too), `INSIDE '<label>' dialog`, muted sound and
  `reports/run_history.jsonl` from 0.1.8, and from 0.1.7 page objects, page
  names, `--var` and a browser context for each hunt.

## 0.1.2

Brought up to the `manul-browser` engine 0.1.7.

- **Page objects:** `@page:`, `@url:` and `@expect:` are highlighted and
  completed, and a file with `@page:` is not listed in the Test Explorer: its
  `STEP` blocks are the page's actions, which other hunts run with
  `USE Login.SignIn`.
- `VERIFY that the page is 'Login'` is completed, in the Step Palette and
  described on hover.
- `manulBrowser.run.vars` passes `--var name=value` for each variable, so a
  suite can be pointed at another site without editing it.
- `manulBrowser.run.isolate` passes `--isolate` or `--isolate=false`. The
  engine now starts each run of a hunt in a browser context of its own;
  `off` shares one tab, its cookies and storage across the run, as before.
- Command descriptions, `manul.config.json` validation and completion are
  regenerated from the 0.1.7 contracts: `isolate` is new.
- **Check Setup** says when the engine is older than 0.1.7 and what that
  costs.

## 0.1.1

Brought up to the `manul-browser` engine 0.1.6.

- `SWITCH TO TAB` is highlighted, completed and in the Step Palette, and so
  are `Double-click` and `Right-click` written with a hyphen.
- Inline comments after a step (`CLICK 'Save'  # the toolbar one`) are
  highlighted as comments. The engine reports such a step without its
  comment, and its result now still lands on its line; an `IF`, `ELSE` or
  loop line with a comment is formatted as a block.
- `manulBrowser.run.locale` passes `--locale`, so Chromium and Firefox ask
  pages for the same language.
- **Debug: Show Variables** (and a Variables button in the Run panel) lists
  the variables the hunt holds at a pause, from the engine's `vars` answer.
- **Open HTML Report** opens the newest `reports/report_*.html`. The engine
  writes one report per hunt now and no longer writes
  `reports/manul_report.html`.
- A run stopped at a pause is reported as stopped, not as a pass.
- Command descriptions, `manul.config.json` validation and completion are
  regenerated from the 0.1.6 contracts: `locale`, `disable_cache`,
  `browser_mode`, `verbose`, `debug_mode`, `break_lines`, `tags` and
  `verify_max_retries` are new; `semantic_cache_enabled`,
  `custom_controls_dirs`, `log_name_maxlen` and `log_thought_maxlen`, which
  the engine ignores, are gone. `scripts/sync-contracts.mjs` regenerates them.
- **Check Setup** says when the engine is older than 0.1.6 and what that
  costs.
- The Hooks view reads `@manul.custom_control("Checkout", "Coupon")` the way
  Python does, page first: it used to show the page as the target. A page of
  `*` (or `manul.ANY_PAGE`) is shown as every page, in Python and JavaScript.
- **Insert Step** and the Step Palette keep a step inside its block on a blank
  line: it used to land at the margin, outside the `STEP`.

## 0.1.0

First release, for the `manul-browser` engine. It replaces the ManulEngine
extension, which drove the engine's Python predecessor.

- Finds the engine however it was installed — the npm package, the Python
  wheel, a Go build or release binary, or `PATH` — and adapts to the options
  that build has.
- Picks up hook scripts (`manul_hooks.py`, `manul_hooks.mjs`, `.js`, `.cjs`)
  and passes them to every run, with an interpreter that can import the
  binding. A Hooks view lists what each script registers.
- Test Explorer integration with per-`STEP` results, parallel files and
  retries.
- Results on the lines they belong to, with the engine's candidate ranking on
  hover.
- Breakpoint and step-through debugging with Explain and Show Target.
- Run panel, Step Palette, completion from the installed engine's own schema,
  formatting, outline.
- Check Setup (Doctor), Record, Scan, New Hunt File.
- Validation and completion for `manul.config.json`.
