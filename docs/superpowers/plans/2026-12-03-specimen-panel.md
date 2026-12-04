# Fonts plugin 0.7.0: the specimen panel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Version 0.7.0 of the Fonts plugin: a type specimen panel. Every family is shown set in its own type, "On your reader" comes first with the reading font marked in words and switching at once, the catalogue is searchable and filterable by group, by Accessibility and by installed, sizes default to the Reader set, and install, switch and remove report what happened in the row where the person is looking.

**Architecture:** One classic script, `fonts.crosspoint-plugin/plugin.js`, rewritten in place: string-built markup inside `div.card#plugin-fonts`, ids namespaced `fx-`, one scoped `<style>` element, `getElementById` and `.on*` handlers. State lives in a few closures (`catalog`, `installed`, `readingFont`, `picked`, `notes`, `busy`); every paint is a pure function of that state, so a row can be re-rendered in place without losing the list, the page, the filters or the scroll position. The render function paints a skeleton and returns; a background `boot()` fills each section as its data arrives. The device I/O functions (`ensureFamilyDir`, `resolveUrl`, `installSizes`, `refreshRegistry`, `removeFamily`, `readSettings`, the settings write, `loadCatalog` with its device fallback) move as they are; one reader call is added (`GET` + `POST /api/settings` for the live switch). Tests keep the `vm` harness with a strict fake document.

**Tech Stack:** JavaScript (ES2017 floor, no imports, no dependencies, no build step), `node:test` + `vm` (Node 22.14), a static two-host harness outside the repository (Node `http`, Playwright MCP for the screenshots), the eink-qemu emulator mount in WSL for the firmware checks.

**Spec:** `docs/superpowers/specs/2026-12-03-specimen-panel-design.md` (amended 2026-12-03 while planning: the CrossPoint `develop` timeout, the Replace order, the read-back after the live switch, the built-in row's file path).

## Global Constraints

- Repository `$P=/c/Users/josem/.zcode/workspace/default/fonts.crosspoint-plugin`, branch `feat/specimen-panel` off `main` (`25d52f8`). Work happens in the working tree; **nothing is committed, pushed, tagged, released or posted until the owner says so for each of them.** The commit steps are the proposed series and run together after that OK.
- One runtime file: `fonts.crosspoint-plugin/plugin.js`. No imports, no dependencies, no extra runtime files. Syntax floor ES2017: no `?.`, no `??`, no object spread, no `flat`, no `replaceAll`.
- Every id starts with `fx-`; every CSS selector starts with `#plugin-fonts`; no inline `style=` attributes in generated markup (all CSS in the one `<style>` element).
- The install sequence on the device does not change: `mkdir` of both levels before the first download, the direct fetch with the relay-resolved retry, the registry re-upload through `/api/fonts/upload`, whole-family delete through `/api/fonts/delete`, and the settings read-modify-write through `api.writeFile`.
- The index posted to `/api/settings` is never guessed: only the name's position among the `fontFamily` entry's `options`, from a `GET` made right before the `POST`, and never position 0.
- User text is English. README.md and DETAILS.md stay ASCII, with no family counts, no Markdown links and no "Settings > Fonts" (the hub and reader rules are in the existing tests).
- Tests: `node --test "$P/tests/test_plugin.mjs"`; hub rules: `python -I "$P/tests/validate_against_hub.py" "$(cygpath -w "$P/fonts.crosspoint-plugin")"`. Both green before each commit step.
- The harness lives outside the repository: `$X=/c/Users/josem/AppData/Local/Temp/fx-harness` (scripts, pages, screenshots). Host sources, read-only: `$N=/c/Users/josem/AppData/Local/Temp/cp-siblings/crossnext-html` (CrossNext 2.1.0 pages, saved 2026-12-03) and `$D=/c/Users/josem/AppData/Local/Temp/crosspoint-develop` (CrossPoint `develop` at `crosspoint-reader/crosspoint-reader` `1f64131`: `PluginsPage.html`, `web.css`, `plugin-host.js`, `Header.html.inc`, `Footer.html.inc`, fetched 2026-12-03).
- Emulator: WSL `~/eq-build` with its `harness/`; every run uses its own copy of the base card `~/cn-pr-repro/card-state-full.img`, which is never opened for writing. Shell commands to WSL go through a script file (`$T=/c/Users/josem/AppData/Local/Temp/eq-build-scripts`, `tr -d '\r'` into `<name>.lf.sh`, `MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu-24.04 -- bash /mnt/c/Users/josem/AppData/Local/Temp/eq-build-scripts/<name>.lf.sh < /dev/null`).
- Invoke the `unslop-anything` skill before writing the CSS (Task 3) and before the verification pass (Task 11); its rules that do not bend apply.
- Paths for tools are absolute; no `cd` at the top level of a Bash call (a subshell is fine). Code inside the repository is written with Write/Edit, never through a shell redirection.
- Disk `C:` is at 98 %: screenshots are reviewed and the big sets deleted after the review; the harness stays small.

## Decisions taken by the builder (the design left them open)

- "On your reader" lists the built-in font first, then installed catalogue families by title, then families the catalogue does not list by name; a removed family keeps a message-only line at its place until the page reloads or it is installed again.
- The search is not debounced: filtering 325 families and painting 40 rows is far below a frame, so tests need no timer.
- "Show 40 more" repaints the list with 40 more rows; the button sits outside the list, so focus and scroll stay.
- Remove also appears on catalogue rows; both places call the same code.
- A family without a 14 pt preview has no specimen box.
- A renamed family's row in "On your reader" carries the new family's title and specimen, and the line "Installed as Andika; the catalogue calls it Cartilla."
- **Replace installs the new family first whenever there is room** (the design said the old one goes first); the old one goes first only at the family limit. Reason: a failed install must never leave the reader without the font.
- **The built-in font's row writes the file only** and says so ("Built-in font. Restart the reader to apply.").
- **After "Applied 1" the panel reads `settings.json` back** and expects the family's name before it says the switch applied live.

## Firmware facts this plan relies on (verified 2026-12-03)

- CrossNext 2.1.0 (`manuelx900/CrossNext`, tag `2.1.0`): `CrossPointSettings::BUILTIN_FONT_COUNT = 1`; `sdFontFamilyName` defaults to `"Noto Serif"`; empty means the built-in font.
- `GET /api/settings` is an array of `{key, name, category, type, value, options}`; any setting whose JSON reaches 512 bytes is skipped (`fontFamily` disappears at about 25 installed families). With SD families installed, `fontFamily.options` is `[<built-in label>, ...SD family names in registry order]` and its `value` is an index into that list.
- `POST /api/settings {"fontFamily": i}` runs the entry's setter, which writes `sdFontFamilyName`, then `SETTINGS.saveToFile()` runs before the answer `Applied 1 setting(s)`. The POST checks only the range of `i`.
- `POST /api/fonts/delete` answers 500 `{"error":"Delete failed"}` when the family cannot be deleted.
- Family names the firmware accepts are alphanumerics, hyphen and underscore; names in markup are escaped regardless.
- Catalogue (published): 325 families, each with 13 sizes (6–18) and previews at 6 and 14 pt; `baseUrl` is `raw.githubusercontent.com/josmerod/cp-fonts/fonts/assets/`; `licenseUrl` and `source` on every entry; 262 titles differ from the name; the Reader set (12, 14, 16, 18) is 40 % of the bytes.

---

## Interfaces (used by every task)

### State (closures in the render function)

| Name | Meaning |
| --- | --- |
| `catalogUrl`, `catalog` | as today |
| `catalogState` | `'loading'`, `'ok'`, `'error'` (+ `catalogError`, a string) |
| `installed` | `Map` reader family name → `Set` of sizes, as today |
| `maxFamilies` | from `/api/fonts`, 0 when unknown |
| `readerState` | `'loading'`, `'ok'`, `'error'` |
| `readingFont` | reader family name, `''` = the built-in font |
| `query`, `chip`, `shown` | search text, active chip key (`all` by default), rows painted in the list (40 by default) |
| `picked` | `Map` catalogue name → `Set` of points; absent = default (Reader set, or every size when the family has none of 12/14/16/18) |
| `notes` | `Map` key → `{ text, ops: [op], redo? }`; key is `'c:<name>'` (catalogue row) or `'r:<name>'` (reader row) |
| `gone` | `Set` of reader names removed from their own row; they keep a message-only line |
| `busy` | `Set` of family names with an operation in flight |

Helpers: `families()` (catalogue families or `[]`), `byName` (name → family), `replacementFor(oldName)` (the family whose `previousNames` holds it, or `null`), `titleOf(name)`, `pickedFor(fam)`, `atLimit()` = `maxFamilies > 0 && installed.size >= maxFamilies`, `sizesText(set)` = `"12 · 14 · 16 · 18 pt"`, `tagWords(fam)` = `"Dyslexia · Low vision"`.

### Ids

Static: `fx-summary` (`role="status"`), `fx-reader`, `fx-search` (`type="search"`, with a visible `<label for>`), `fx-search-clear`, `fx-chips` (a `<fieldset>`; its legend is visually hidden), `fx-chip-<key>` (radio inputs; keys `all accessibility reading interface mono script display installed`), `fx-count` (`role="status"`), `fx-list`, `fx-more-row`, `fx-more` (button, inside `fx-more-row`), `fx-replace-all` (button, inside `fx-reader`), `fx-retry-catalog` (inside `fx-list`), `fx-retry-reader` (inside `fx-reader`), `fx-search-clear-2` (inside `fx-list`, only in the no-match line), `fx-catalog` (the "Use another catalogue" `<details>` block container), `fx-catalog-url`, `fx-catalog-save`, `fx-catalog-msg` (`role="status"`).

Catalogue row, prefix `fx-c-`: `row-<name>`, `state-<name>`, `actions-<name>`, `install-<name>`, `remove-<name>`, `sizesum-<name>`, `preset-reader-<name>`, `preset-all-<name>`, `size-<name>-<pt>`, `msgrow-<name>`, `msg-<name>`, `do-<name>-<op>`.

Reader row, prefix `fx-r-`, name = a catalogue name, a reader name, or `builtin`: `row-<name>`, `actions-<name>`, `use-<name>`, `remove-<name>`, `replace-<old>`, `msgrow-<name>`, `msg-<name>`, `do-<name>-<op>`.

Ops (buttons inside a message line) and their labels: `use` "Use this font", `retry` "Retry", `reinstall` "Reinstall", `confirm` "Remove anyway", `keep` "Keep".

Class names, all `fx-`: `fx-h3`, `fx-note`, `fx-row`, `fx-row-plain`, `fx-skeleton`, `fx-line`, `fx-body`, `fx-specimen`, `fx-text`, `fx-title`, `fx-hint`, `fx-desc`, `fx-facts`, `fx-state`, `fx-actions`, `fx-btn`, `fx-btn-primary`, `fx-btn-danger`, `fx-sizes`, `fx-presets`, `fx-size`, `fx-msg`, `fx-msgrow`, `fx-more`, `fx-search`, `fx-chips`, `fx-chip`, `fx-catalog`, `fx-light-accent` (set on the first child of the container when the host's accent is light).

### Messages (exact)

| Where | Text |
| --- | --- |
| summary | `3 of 128 families in use` · `3 families installed` (no limit known) · near the limit: `… . 8 families left.` · at the limit: `… . The limit is reached: remove a family first.` |
| reader, nothing installed | `Nothing installed yet. Add a font below.` |
| reader, unreachable | `Couldn't read the reader's fonts.` + Retry |
| catalogue failed | `Couldn't load the catalogue (reason).` + Retry |
| no match | `No font matches 'xyz'.` + Clear search |
| empty catalogue | `This catalogue has no fonts.` |
| install progress | `Downloading 2 of 4 · 0.3 of 0.8 MB` |
| install done | `Installed in 38 s.` + Use this font · registry not refreshed: `Installed in 38 s. Restart the reader to see it.` |
| install failed, nothing was there | `Couldn't download WPLuthor_16.cpfont (HTTP 502). Nothing was installed.` + Retry |
| install failed, top-up | `Couldn't download WPLuthor_16.cpfont (HTTP 502). 2 sizes are in place.` + Retry |
| use, live | `Reading font: Lexend.` |
| use, file | `Reading font: Lexend. Restart the reader to apply.` |
| use, built-in | `Built-in font. Restart the reader to apply.` |
| use, failed | `Couldn't set the reading font (reason).` + Retry |
| removed | `Removed Lexend.` + Reinstall (catalogue families only) |
| remove failed | `Couldn't remove Lexend (delete failed (500)).` |
| reading-font question | `Lexend is your reading font. Remove it anyway?` + Remove anyway, Keep |
| replaced | `Replaced Andika with Cartilla.` · reading font, live: `Replaced Andika with Cartilla. It is now your reading font.` · reading font, file, with room: `Cartilla will be the reading font after a restart. Andika is still installed.` · reading font, file, at the limit: `Replaced Andika with Cartilla. It will be your reading font after a restart.` |
| replaced, install failed after the removal | `Andika was removed, but Cartilla did not install: reason.` + Retry |
| catalogue URL | `Catalog URL must start with http(s)://.` · `2 families in this catalogue.` · `Error saving catalog URL: reason.` |

### Flows (signatures)

- `installFamily(fam, key)`: installs the missing sizes of `pickedFor(fam)` (nothing to add = returns at once), keeps the install sequence, reports in `key`.
- `removeInstalled(name, key, force)`: asks first when `name` is the reading font and `force` is false; deletes; marks `gone` when `key` starts with `r:`.
- `useFont(name, key)`: `name` `''` = built-in (file only); otherwise `applyLive(name)`, else the file.
- `applyLive(name)`: returns `true` only when the `GET` lists the name at a position above 0, the `POST` answers `Applied 1 setting(s)`, and `settings.json` read back holds the name.
- `writeReadingFont(name)`: today's read-modify-write.
- `replaceFamily(old, fam)`, `replaceAll()`.
- `runOp(op, key)`: dispatches the message-line buttons.

---

### Task 1: The two-host harness outside the repository, and the "before" screenshots

**Files:**
- Create (all under `$X`): `build-pages.mjs`, `serve.mjs`, `fixture.mjs`, `plugin-0.6.1.js`, `pages/crossnext.html`, `pages/crosspoint.html`
- Output: `$X/shots/before-<host>-<width>-<scheme>.png`

**Interfaces:**
- `fixture.mjs` exports `catalogue()`: the published `catalog/fonts.json` of the local cp-fonts clone plus what the cp-fonts plan adds (`tags` on WPLuthor, WPOD2, WPOD4, Cadman → `dyslexia`; WPSuperlegibleNext, Luciole, AtkinsonHyperlegible → `low-vision`; Cartilla → `literacy`; `previousNames` for the 22 renames of that plan, e.g. `Cartilla: ['Andika']`, `Verano: ['Lato']`).
- `build-pages.mjs` writes one self-contained page per host: the host's own page with its includes, stylesheet and host script inlined, plus one stub script installed before the host script. The stub replaces `window.fetch` for same-origin paths (`/api/plugins`, `/api/status`, `/plugin`, `/download`, `/mkdir`, `/api/fetch`, `/api/fonts`, `/api/fonts/upload`, `/api/fonts/delete`, `/api/settings`) and for any URL ending in `/catalog/fonts.json`, keeping a small reader state in memory. `?plugin=<file name>` picks the plugin file served from `$X`; `?state=<name>` selects a reader state (see Step 4).
- `serve.mjs`: `node serve.mjs <port>` serves `$X` on `127.0.0.1`, no dependencies.

- [ ] **Step 1: Keep 0.6.1 outside the repository**

`( cd "$P" && git show main:fonts.crosspoint-plugin/plugin.js ) > "$X/plugin-0.6.1.js"` (a read-only `git show`; writing the output to `$X` is allowed because it is outside the repository). `wc -l` prints 476.

- [ ] **Step 2: Write the three scripts and build the pages**

CrossNext page: `PluginsPage.html` with the three `<!--#include -->` lines replaced by the file contents of `$N/UiText.html.inc`, `$N/PluginHost.js.inc`, `$N/WebShell.html.inc`, title "CrossNext". CrossPoint page: `PluginsPage.html` with `Header.html.inc` and `Footer.html.inc` inlined, `<link rel="stylesheet" href="/assets/web.css">` replaced by a `<style>` with `web.css`, `<script src="/js/plugin-host.js">` replaced by an inline script, and a cookie `cpPlugins=1` set by the stub so the Plugins link stays.

Reader states (the stub's in-memory state, reset on reload):

| `?state=` | Reader |
| --- | --- |
| `default` | `maxFamilies` 128; installed `WPLuthor` [12,14,16,18], `WPCharter` [12,14], `Lato` [6,12,14,16,18] (a name the catalogue renames), `MyFont` [14]; reading font `WPLuthor`; `/api/settings` lists `fontFamily` |
| `cat-error` | catalogue request fails |
| `reader-error` | `/api/fonts` fails |
| `limit` | 128 installed families (generated), reading font the first |
| `bare` | nothing installed, reading font built-in, catalogue without tags (the published one) |

`/api/fetch` marks the family installed with the point size parsed from the file name (`_16.cpfont` → 16); `/api/settings` `POST` writes `sdFontFamilyName` into the stub's settings and answers `Applied 1 setting(s)`; `/api/fonts/delete` removes the family.

Run: `node "$X/build-pages.mjs"`. Expected: `pages/crossnext.html` and `pages/crosspoint.html` written; each contains `id="plugin-container"` and the stub.

- [ ] **Step 3: Serve and take the "before" screenshots**

Run in the background: `node "$X/serve.mjs" 8787`. Load the Playwright MCP tools (`ToolSearch` with `select:mcp__playwright__browser_navigate,mcp__playwright__browser_resize,mcp__playwright__browser_emulate_media,mcp__playwright__browser_take_screenshot,mcp__playwright__browser_evaluate,mcp__playwright__browser_press_key`). For each host, `http://127.0.0.1:8787/pages/<host>.html?plugin=plugin-0.6.1.js&state=default`, at widths 375, 768, 1280 and 1920, `colorScheme` `light` and `dark`: a screenshot of the viewport and a full-page screenshot, saved as `$X/shots/before-<host>-<width>-<scheme>.png` and `…-full.png`.

Expected: 32 files; the CrossNext one at 375 light shows the 0.6.1 panel: one status line, the "Active font" select, the collapsed "Reading" group with its checkboxes.

- [ ] **Step 4: Stop the server and check the count**

Stop the server (kill the `node` process by PID; `TaskStop` leaves `node.exe` alive). `\ls -1 "$X/shots" | wc -l` prints 32. If Playwright MCP is unavailable, stop here and record it: Task 11 then needs another way to screenshot (a `playwright` package already installed on the machine; do not download browsers onto `C:`).

---

### Task 2: Probe the firmware's live switch in the emulator

**Files:**
- Create: `$T/fx-probe.sh` (WSL script, outside every repository)
- Edit: this file (append the result under "Probe log" at the end)

No repository file changes. This task decides how Task 8 is built.

- [ ] **Step 1: Read the harness before using it**

Read `~/eq-build/harness/e2e.sh`, `~/eq-build/harness/henv.sh`, `~/eq-build/harness/flavour.sh` and `~/eq-build/harness-ap/e2e.sh` through a read-only WSL script (`cat`), and the notes in `Temp\eq-build-scripts\hcdkprep.sh` for how a run gets its own card copy. Write down in the script's header which of them the probe calls.

- [ ] **Step 2: Write and run the probe**

`fx-probe.sh` (set -euo pipefail): make a run directory with its own copy of the base card the way the harness does (the base image is only ever read), boot the fix flavour, and wait for the web server on `localhost:8080`. Then, with `curl`:

1. `GET /api/fonts`: print the family count and whether a family called `Noto Serif` is listed.
2. Delete families through `POST /api/fonts/delete` until at most 6 remain (the copy is disposable). Print the names left.
3. `GET /api/settings`: print the `fontFamily` entry's `options` and `value`. It must be present now (fewer than 25 families).
4. Open a book on the reader through the harness's touch sequence and take screenshot A.
5. `GET /download?path=/.crosspoint/settings.json`: print `sdFontFamilyName`.
6. `POST /api/settings` with `{"fontFamily": <position of a different family in options>}`: print the answer (expect `Applied 1 setting(s)`).
7. Read `settings.json` again: expect the family's name from step 6.
8. Turn a page and take screenshot B; compare A and B (`cmp`, or a pixel count with Python `-I` and Pillow if present in the mount).

Then stop the emulator and delete the run's card copy.

- [ ] **Step 3: Record the result and choose the path for Task 8**

| Result | Task 8 builds |
| --- | --- |
| 3, 6, 7 and 8 hold (the setting saved and the page changed) | the live path with the read-back, as specified |
| 6 and 7 hold but 8 does not | file only: no `GET`/`POST /api/settings`, every switch says "Restart the reader to apply."; Task 8's live tests are replaced by one test asserting no `/api/settings` call is made |
| 6 fails (the entry is missing or the answer is not "Applied 1") | same as the line above |
| the emulator cannot run | build the live path as specified (the read-back protects the reader), and record "probe not run" here; the pull request and the report say so |

If step 1 lists `Noto Serif` among the families, stop: the built-in font is then an SD family in the registry and the panel's "installed" rule needs an explicit exclusion before any row is painted.

Append under **Probe log**: date, flavour, the numbers printed, the decision.

---

### Task 3: Skeleton, boot in the background, the catalogue list

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js` (rewritten; I/O functions kept verbatim), `tests/test_plugin.mjs`
- Test: `tests/test_plugin.mjs`

**Interfaces produced:**
- The initial markup (skeleton): `<style>`, `<h2>Fonts</h2>`, `fx-summary` "Loading…", `<h3 class="fx-h3">On your reader</h3>`, the note under it (static text: "Switching here applies at once; if it could not, the row says that a restart is needed."), `fx-reader` with three skeleton rows, `<h3 class="fx-h3">Add a font</h3>`, the search field with its label and Clear, `fx-chips`, `fx-count`, `fx-list` with three skeleton rows, `fx-more-row` empty, `fx-catalog` (a `<details>` with the summary "Use another catalogue", the URL field with its label, Save and the note "Defaults to the cp-fonts catalogue. Point it at your own fork to install a different set.").
- `boot()` = `Promise.all([bootConfig(), bootReader(), bootCatalog()])`, each step catching its own error; `boot().catch(fatal)` writes "Something went wrong (reason)." into `fx-summary`.
- `renderChips()`: paints `fx-chips` as radio inputs in the order All, Accessibility, Reading, Interface, Mono, Script, Display, Installed. Accessibility only when some family has `tags`; a group chip only when the catalogue has that group; Installed only when an installed family is in the catalogue. `onchange` reads the key from the input's id.
- `matches(fam)`: chip (`all`; `installed`; `accessibility` = has tags; otherwise group, case-insensitive), then every word of `query` found in name, title, description, tags, `previousNames` and licence.
- `renderList()`: `families().filter(matches).slice(0, shown)`; `fx-count` = `41 families` / `1 family` / empty while loading; `fx-more-row` holds the button `Show 40 more` while more rows remain; states: loading (skeleton), error (`fx-retry-catalog`), no match (`fx-search-clear-2`), empty catalogue.
- `catalogRowHtml(fam)`: specimen (`<img alt="" width="480" height="800" loading="lazy" decoding="async">`, source `rawBase + previews/<Name>-14.png`, only when that preview exists), title, the hint `Installs as WPLuthor` when `title !== name`, description (one line, in full inside "More"), facts line (`OFL · regular bold · Dyslexia`), `fx-c-state`, `fx-c-actions`, the Sizes `<details>` with `fx-c-sizesum`, the two presets and one checkbox per size (`6 pt · 0.1 MB`), `fx-c-msgrow`, and "More" (`<details>`: full description, both preview pages, the licence link, the source).
- `renderCatalogBox(open)`: paints `fx-catalog`; sets `fx-catalog-url.value = catalogUrl`; binds Save.
- `accentClass()`: with `getComputedStyle` present (guarded with `typeof`), parses the computed `--accent-color` (`#rgb`, `#rrggbb`, `rgb()`/`rgba()`); when its relative luminance is above 0.179 the first element inside the container gets the class `fx-light-accent`. Unparseable = white label.
- CSS (in the `<style>`): tokens `--fx-accent: var(--accent-color, #6e9a82)`, `--fx-text: var(--font-color, #333)`, `--fx-border: var(--border-color, #ddd)`, `--fx-muted: #5b6770` (dark: `#b0b8bd`), `--fx-danger: #a4262c` (dark: `#ff99a4`), switched by `@media (prefers-color-scheme: dark)`; `.fx-btn` (1 px border, text colour, `transition: none`), `.fx-btn-primary` (accent background, white label, `#111` under `.fx-light-accent`), `.fx-btn-danger` (no border, danger text), `:focus-visible` 2 px accent outline, min-height 36 px and 44 px at 640 px and below, `.fx-specimen` (relative, `padding-top: 21%`, overflow hidden, white in both themes, 1 px border in dark), rows in one column and the specimen left of the text above 640 px (at most 360 px wide), `.fx-skeleton` lines, `accent-color: var(--fx-accent)` on inputs, one spacing scale, no transitions.

- [ ] **Step 1: Branch and write the failing tests**

`( cd "$P" && git checkout -b feat/specimen-panel )` (no commit).

In `tests/test_plugin.mjs`: keep the three manifest/README/DETAILS tests and `loadPlugin`. Change `fakeDocument`: elements get `focus()` recording the id in `document.focused`; `checked` starts `false` (the code sets it). Replace the fixture and `makeHarness`.

Test fixture (numbers used by every later task):

- Catalogue, in this order: `Lexend` (Reading, tags `dyslexia`, sizes 6/12/14/16/18, previews 6 and 14), `Cartilla` (Reading, tags `literacy`, `previousNames: ['Andika']`), `WPMono` (Mono, licence GPL), `WPSuperlegible` (Reading, tags `low-vision`, only a 6 pt preview), `WPCharter` (Reading), `Displayia` (Display), `Bulk1` … `Bulk43` (Reading): **49 families**; every family has files at 6/12/14/16/18 pt of 100/200/300/400/500 bytes.
- Installed on the reader, in this order: `Lexend` [12,14], `WPCharter` [12,14], `Andika` [6,12,14,16,18] (renamed by the catalogue), `MyFont` [14] (unknown): **4 families**; `maxFamilies` 128.
- Settings `{ fontPointSize: 12, sdFontFamilyName: 'Lexend' }` in `h.state.settings`; `GET /api/settings` answers `[{ key: 'fontPointSize', type: 'value', value: 12, min: 6, max: 18, step: 1 }, { key: 'fontFamily', type: 'enum', value: 0, options: ['Classic', ...installed family names] }]`; a successful POST writes `sdFontFamilyName` and answers `Applied 1 setting(s)`.
- The harness counts pending `fetch` calls, can block them (`h.block`), records `/api/settings` calls, and offers failure switches per path (`h.fail = { fonts: true, settingsGet: true, settingsPost: 'apply0', upload: true, … }`).
- Helpers: `settle(h)` (waits until no fetch is pending and none starts in the next 5 ms; fails after 2 s), `rowIds(prefix, name, sizes)` for the per-row ids.

Tests (all fail now):
- `paints the skeleton and returns before any request is answered`: with `h.block = true`, `Promise.race([render(...).then(() => 'rendered'), sleep(30)])` gives `rendered`; `fx-summary` says "Loading…"; both sections hold `fx-skeleton`; then unblock and `settle`.
- `lists the catalogue with specimens, one page at a time`: after `settle`, `fx-count` is `49 families`; `fx-list` holds `fx-c-row-Bulk34` (the 40th row) and not `fx-c-row-Bulk35`; the Lexend row has `<img alt=""` with `loading="lazy"` and the source `…/main/previews/Lexend-14.png`; the WPSuperlegible row has no `<img`; `fx-more` exists; after `fx-more.onclick()`, `fx-count` is still `49 families` and `fx-c-row-Bulk43` is in the list.
- `filters by chip, by search over title, description, tags and old names`: Accessibility leaves Lexend, Cartilla, WPSuperlegible (`fx-count` = `3 families`); Mono leaves WPMono; Installed leaves Lexend and WPCharter (`2 families`); search `literacy` finds Cartilla through its tag; `andika` finds Cartilla through `previousNames`; `zzz` gives `No font matches 'zzz'.` and `fx-search-clear-2.onclick()` clears the list back to 49; chips contain no Accessibility for a catalogue without tags.
- `shows a catalogue error with Retry and keeps the search field`: catalogue fetch and device fallback both fail → `fx-list` has `Couldn't load the catalogue` and `fx-retry-catalog`; after the harness starts answering, `fx-retry-catalog.onclick()` paints 49.
- `loads the catalogue through the device when the browser cannot`: direct fetch rejects → `api.fetchToSd` called with the catalogue URL and `/.crosspoint/fonts-catalog.json`, then the list paints.
- `saves a custom catalogue URL` (from the old test): `fx-catalog-msg` says `49 families in this catalogue.`; `not-a-url` gives `Catalog URL must start with http(s)://.` and no write.
- `keeps every rule inside the card and off inline styles`: every selector in the `<style>` starts with `#plugin-fonts`; no ` style="` in the container, `fx-list`, `fx-reader`, `fx-chips` or `fx-catalog` after `settle`.
- `picks the label colour from the host's accent`: `getComputedStyle` returning `rgb(110, 154, 130)` → `fx-light-accent`; `#3d6652` → not; `var(--accent-color)` → not.
- `keeps its colour pairs at 4.5:1 or more`: the muted and danger tokens parsed from the source against `#ffffff`, `#fafaf9`, `#444444`, `#302e2b`; `#111111` on `rgb(110,154,130)` and on `#3d6652`; white on `#3d6652`.
- `stays within ES2017`: the source has no `?.`, no `??`, no object spread.

- [ ] **Step 2: Run them to make sure they fail**

Run: `node --test "$P/tests/test_plugin.mjs"`
Expected: the manifest, README and DETAILS tests pass; the new tests fail on `unexpected element lookup` or on the missing ids.

- [ ] **Step 3: Rewrite `plugin.js`**

Invoke the `unslop-anything` skill first. Keep the file's opening comment and shorten it to the new facts. Move the I/O functions verbatim. Paint the skeleton, write the CSS, boot, chips, list, catalogue rows (in this task the row's actions, sizes and message line are painted but not bound), the catalogue box.

- [ ] **Step 4: Run until green**

Run: `node --test "$P/tests/test_plugin.mjs" && python -I "$P/tests/validate_against_hub.py" "$(cygpath -w "$P/fonts.crosspoint-plugin")"`
Expected: all pass; `PASS: hub rules accept fonts.crosspoint-plugin (fonts 0.6.1)`.

- [ ] **Step 5: Mutation check**

Temporarily change `shown = PAGE_SIZE` handling so `fx-more.onclick()` adds 20 instead of 40 → `lists the catalogue…` fails; restore with the inverse edit.

- [ ] **Step 6: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: boot in the background, list specimens"
```

---

### Task 4: "On your reader"

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js`, `tests/test_plugin.mjs`

**Interfaces produced:**
- `bootReader()`: `loadInstalled()` and `readSettings()`; `readingFont` = `sdFontFamilyName` when that name is installed, else `''`; any failure → `readerState = 'error'`.
- `renderReader()`: by `readerState`: loading (skeleton), error (`fx-retry-reader`), ok. When ok: `fx-replace-all` ("Replace all", only with two or more families to replace), the built-in row (`fx-r-row-builtin`: title "Built-in font", no specimen, "Reading font" or `fx-r-use-builtin`), then installed catalogue families by title, then unknown names by name (a renamed one shows the new family's title and specimen and the line "Installed as Andika; the catalogue calls it Cartilla." with `fx-r-replace-<old>`; any other shows "Not in this catalogue."), with a message-only line for each name in `gone`. A row: specimen (catalogue families), title, `sizesText`, `fx-r-actions` ("Reading font" in words, or `fx-r-use-<name>`; `fx-r-remove-<name>` unless it is a message-only line), `fx-r-msgrow`.
- `renderSummary()` as in the messages table.

- [ ] **Step 1: Write the failing tests**

- `shows what is on the reader, with the reading font in words`: `fx-reader` holds, in order, `fx-r-row-builtin`, `fx-r-row-Lexend`, `fx-r-row-WPCharter`, `fx-r-row-Andika`, `fx-r-row-MyFont` (built-in, catalogue families by title, unknown names by name); Lexend's actions contain `Reading font` and no `fx-r-use-Lexend`; the built-in row has `fx-r-use-builtin`; Lexend's sizes line is `12 · 14 pt`; the Andika row carries Cartilla's specimen and says `Installed as Andika; the catalogue calls it Cartilla.` with `fx-r-replace-Andika`; the MyFont row has no `<img>`, says `Not in this catalogue.` and holds `fx-r-remove-MyFont`; `fx-summary` is `4 of 128 families in use`; no `fx-replace-all` with one family to replace.
- `maps a family the catalogue renamed to its new name`: `Cartilla` gets `previousNames: ['Andika', 'Lato']` and `Lato` is installed as well → rows for both with `fx-r-replace-Andika` and `fx-r-replace-Lato`, and `fx-replace-all` is painted.
- `reports an unreachable reader and retries`: `/api/fonts` rejects → `fx-reader` has `Couldn't read the reader's fonts.` and `fx-retry-reader`; the catalogue list still paints 49; after the harness recovers, `fx-retry-reader.onclick()` paints the rows.
- `summarises families in use and warns near the limit`: 120 installed → `120 of 128 families in use. 8 families left.`; 128 → `… . The limit is reached: remove a family first.`; `maxFamilies` 0 → `4 families installed`.

- [ ] **Step 2: Run them to make sure they fail.**

Expected: the four tests fail on the missing rows and ids.

- [ ] **Step 3: Implement** — `bootReader`, `renderReader`, `renderSummary`, `refreshReaderRow(name)` (in place: `fx-r-actions-<name>` and `fx-r-msgrow-<name>`).

- [ ] **Step 4: Run until green** — the command of Task 3, Step 4.

- [ ] **Step 5: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: show the fonts on the reader"
```

---

### Task 5: Sizes and the primary button

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js`, `tests/test_plugin.mjs`

**Interfaces produced:**
- `pickedFor(fam)`: `picked.get(name)`, else the family's sizes among 12/14/16/18, else every size.
- `syncSizes(fam)`: sets each checkbox's `checked`, `fx-c-sizesum-<name>` (`Sizes: 12 14 16 18 pt · 0.8 MB`; one size: `12 pt`), and the actions.
- Presets: Reader = `pickedFor` default; All = every size of the family.
- Checkbox `onchange`: updates `picked`, then `syncSizes`.
- `primaryLabel(fam)`: `Install` · `Family limit reached` (disabled, at the limit, nothing installed) · `Add N sizes` / `Add 1 size` (installed, the choice adds sizes) · `Installed` (disabled, the choice is already there).

- [ ] **Step 1: Write the failing tests**

- `selects the reader sizes by default and keeps the choice across filtering`: after `settle`, `fx-c-size-Lexend-12.checked` is true, `-6` false, `-14` true; `fx-c-sizesum-Lexend` ends with `pt`; `fx-c-preset-all-Lexend.onclick()` sets `-6`, `-7` … checked; filter to Mono and back; the `-6` checkbox is checked again; a checkbox `onchange` after `checked = false` removes that size from the summary.
- `labels the primary button install, add sizes or installed`: WPMono (nothing installed) → `Install`; Lexend (12 and 14 installed) → `Add 2 sizes` (16 and 18 missing from the default); uncheck 16 and 18 → `Installed`, disabled; check 6 → `Add 1 size`.
- `disables install at the family limit and says why`: 128 installed → WPMono's primary is `Family limit reached`, disabled; Lexend's is still `Add 2 sizes` (a top-up is not a new family).

- [ ] **Step 2: Run them to make sure they fail.**

- [ ] **Step 3: Implement** — `pickedFor`, `syncSizes`, `primaryLabel`, the bindings of the sizes box; `refreshCatalogRow(name)` in place (state, actions, sizesum, checkboxes, msgrow).

- [ ] **Step 4: Run until green** — the command of Task 3, Step 4.

- [ ] **Step 5: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: choose sizes with reader and all sets"
```

---

### Task 6: Install, with the result in the row

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js`, `tests/test_plugin.mjs`

**Interfaces produced:**
- `installSizes` keeps its sequence; the error it throws gains `file`, `status` and `error` (its `message` is unchanged).
- `installFamily(fam, key)` as under Flows; `setNote(key, text, ops, redo)`, `setNoteText(key, text)`, `msgHtml(key, name, prefix)`, `bindMsg(key, name, prefix)`; `setBusy(name, on)` disables both rows' buttons.
- Reason text: `(HTTP 502)` from a status, otherwise `(error text)`.

- [ ] **Step 1: Write the failing tests**

- `installs in place: folder first, redirect fallback, registry refresh`: from the old test, on WPMono: `mkdirs` are the two folders with `afterDownloads` 0; the first download of the redirecting URL fails with 502 and the relay-resolved retry succeeds; the upload is `{ family: 'WPMono', file: 'WPMono_12.cpfont' }` (the smallest of the installed files); `fx-list.innerHTML` is unchanged by the install (the row was updated in place, through `fx-c-row-WPMono`); `fx-reader` now holds `fx-r-row-WPMono`; `fx-summary` is `5 of 128 families in use`.
- `reports progress and the result in the row`: during the install `fx-c-msg-WPMono.textContent` matches `/^Downloading 1 of 4 · /`; at the end it matches `/^Installed in \d+ s\.$/` and `fx-c-do-WPMono-use` exists with the label "Use this font"; with the upload failing, the text ends with `Restart the reader to see it.`
- `says what failed and offers Retry`: the first file fails twice → `Couldn't download WPMono_12.cpfont (HTTP 502). Nothing was installed.` with `fx-c-do-WPMono-retry`; the family was deleted once (the rollback of a failed first install); nothing is installed; a failed top-up of Lexend (16 fails) → `… . 2 sizes are in place.` and no delete.

- [ ] **Step 2: Run them to make sure they fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run until green** — the command of Task 3, Step 4.

- [ ] **Step 5: Mutation check**: swap the order of `ensureFamilyDir` and the download loop → `installs in place…` fails; restore with the inverse edit.

- [ ] **Step 6: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: report each install in its row"
```

---

### Task 7: Remove, with a way back

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js`, `tests/test_plugin.mjs`

- [ ] **Step 1: Write the failing tests**

- `removes at once and leaves a way back`: `fx-r-remove-WPCharter.onclick()` (WPCharter installed, not the reading font) → one delete; `fx-r-row-WPCharter` is now a message-only line holding `Removed WPCharter.` and `fx-r-do-WPCharter-reinstall`; the catalogue row is back to `Install`; `fx-r-do-WPCharter-reinstall.onclick()` installs the Reader set and the row is a full row again; `fx-r-remove-MyFont.onclick()` → `Removed MyFont.` with no button; a 500 from the delete → `Couldn't remove MyFont (delete failed (500)).` and the row stays.
- `asks before removing the reading font`: `fx-r-remove-Lexend.onclick()` → no delete; `fx-r-msg-Lexend` is `Lexend is your reading font. Remove it anyway?` with `fx-r-do-Lexend-confirm` and `fx-r-do-Lexend-keep`; Keep clears the line; confirm deletes, the line reads `Removed Lexend.` and the built-in row now says `Reading font`.

- [ ] **Step 2: Run them to make sure they fail.**

- [ ] **Step 3: Implement** — `removeInstalled`, `gone`, the ops `reinstall`, `confirm`, `keep`, `runOp`.

- [ ] **Step 4: Run until green** — the command of Task 3, Step 4.

- [ ] **Step 5: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: remove a family with a way back"
```

---

### Task 8: Use: the live switch and its fallback

Built according to the Probe log of Task 2. This task describes the "live path" outcome.

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js`, `tests/test_plugin.mjs`

**Interfaces produced:**
- `fetchSettingsList()`: `GET /api/settings` → array, or `null` on any failure.
- `applyLive(name)` and `writeReadingFont(name)` as under Flows; `useFont(name, key)`; after a switch both rows of the old and the new reading font are refreshed; focus goes to `fx-r-remove-<name>` when the Use button that was pressed disappears.
- No `/api/settings` request is made at boot; the stub's options are `['Classic', ...installed family names]`, so with the fixture WPCharter sits at position 1.

- [ ] **Step 1: Write the failing tests**

- `switches the reading font live through /api/settings`: `fx-r-use-WPCharter.onclick()` → exactly one `GET /api/settings` and then one `POST /api/settings` whose body is `{"fontFamily":1}` (WPCharter's position in the options of that GET); no `api.writeFile` call; `h.state.settings.sdFontFamilyName` is `WPCharter` (written by the stub, as the firmware's save does); `fx-r-msg-WPCharter` is `Reading font: WPCharter.`; `fx-r-actions-WPCharter` contains `Reading font`; `fx-r-actions-Lexend` contains `fx-r-use-Lexend`; `fx-c-state-WPCharter` is `Reading font`; `document.focused` ends with `fx-r-remove-WPCharter`. Then "Use this font" on a freshly installed family: after installing WPMono, `fx-c-do-WPMono-use.onclick()` posts `{"fontFamily":5}` (the sixth option once WPMono is installed) and `fx-c-msg-WPMono` is `Reading font: WPMono.`
- `never posts the built-in slot or a guessed index`: the name missing from the options → no POST, the file is written, the text ends with `Restart the reader to apply.`; the entry missing (the 512-byte skip) → same; "Applied 0 setting(s)" → same; the read-back naming another family → same; a `GET` that fails → same.
- `goes back to the built-in font through the file`: `fx-r-use-builtin.onclick()` → no `/api/settings` call; `settings.json` is written without `sdFontFamilyName`; other keys preserved; `fx-r-msg-builtin` is `Built-in font. Restart the reader to apply.`
- `says when both paths fail`: the `GET` fails and the write fails → `Couldn't set the reading font (write failed).` with `fx-r-do-Lexend-retry`.

- [ ] **Step 2: Run them to make sure they fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run until green** — the command of Task 3, Step 4.

- [ ] **Step 5: Mutation check**: change `i > 0` to `i >= 0` → `never posts the built-in slot…` fails; restore with the inverse edit. Then change the read-back comparison to `!==` → `switches the reading font live…` fails; restore.

- [ ] **Step 6: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: switch the reading font at once"
```

---

### Task 9: Replace

**Files:**
- Modify: `fonts.crosspoint-plugin/plugin.js`, `tests/test_plugin.mjs`

- [ ] **Step 1: Write the failing tests**

- `replaces a renamed family, new one first`: `fx-r-replace-Andika.onclick()` (Andika not the reading font, room available) → downloads of `Cartilla_12/14/16/18.cpfont` come before the delete of `Andika`; `fx-r-row-Andika` is a message-only line `Replaced Andika with Cartilla.`; `fx-r-row-Cartilla` is a full row; the catalogue row of Cartilla says `Installed: 12 · 14 · 16 · 18 pt`.
- `replaces the reading font and keeps the old one when the switch needs a restart`: reading font Andika; the `GET /api/settings` fails → the file is written with `Cartilla`; Andika is not deleted; the line is `Cartilla will be the reading font after a restart. Andika is still installed.`; `fx-r-replace-Andika` still exists; with the live switch working → `Replaced Andika with Cartilla. It is now your reading font.` and Andika deleted.
- `replaces at the family limit, old one first, with Retry on failure`: 128 installed → the delete of Andika comes before the first download; when a download fails → `Andika was removed, but Cartilla did not install: Couldn't download Cartilla_12.cpfont (HTTP 502).` with `fx-r-do-Andika-retry`; the retry installs and the line reads `Replaced Andika with Cartilla.`
- `replaces every renamed family at once`: Andika and Lato installed → `fx-replace-all.onclick()` → both replaced, `fx-replace-all` gone, `document.focused` ends with `fx-reader`.

- [ ] **Step 2: Run them to make sure they fail.**

- [ ] **Step 3: Implement** — `replaceFamily`, `replaceAll`; `fx-reader` gets `tabindex="-1"`.

- [ ] **Step 4: Run until green** — the command of Task 3, Step 4.

- [ ] **Step 5: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/plugin.js tests/test_plugin.mjs
git commit -m "feat: replace families the catalogue renamed"
```

---

### Task 10: Version, README, DETAILS

**Files:**
- Modify: `fonts.crosspoint-plugin/manifest.json` (`version` `0.7.0`; description: "Browse a catalog of precompiled .cpfont font families as specimens, filter by purpose or accessibility, install them straight to the SD card and switch the reading font."), `fonts.crosspoint-plugin/README.md`, `fonts.crosspoint-plugin/DETAILS.md`, `README.md` (one line under Development: the panel is verified against CrossNext 2.1.0 and CrossPoint `develop` with a static harness outside the repository)

- [ ] **Step 1: Write README.md and DETAILS.md**

ASCII, the rules of the existing tests. README sections: what it does; Install (unchanged); Use (the Plugins page; "On your reader" and Use; search, the Accessibility chip, the two specimen lines; Install with the Reader sizes by default, Sizes to change; "Use this font"); Good to know (the 128-family limit and Reinstall; families renamed by cp-fonts and Replace; own catalogue under "Use another catalogue"; licences). DETAILS: the same in the hub's subset (headings, `- ` lists, `**bold**`, `` `code` ``, no links).

- [ ] **Step 2: Run the tests** — the command of Task 3, Step 4. Expected: `PASS: hub rules accept fonts.crosspoint-plugin (fonts 0.7.0)`.

- [ ] **Step 3: Commit (after the owner's OK)**

```bash
git add fonts.crosspoint-plugin/README.md fonts.crosspoint-plugin/DETAILS.md README.md docs
git commit -m "docs: describe the specimen panel"
git add fonts.crosspoint-plugin/manifest.json
git commit -m "chore: release v0.7.0"
```

(The same release commit as 0.6.1's: the manifest's version alone.)

---

### Task 11: Verification

**Files:**
- Output: `$X/shots/after-*.png`, `$X/NOTES.md` (what was checked, with the numbers)

- [ ] **Step 1: After screenshots.** Start `serve.mjs`; for each host, `?plugin=<path of the working tree's plugin.js>&state=default`, widths 375, 768, 1280, 1920, light and dark: viewport and full page. Then at 375 and 1280: `state=limit`, `state=reader-error`, `state=cat-error`, `state=bare`, and the states reached by clicking: an install in progress and done, the reading-font question, a Replace done. Then 200 % zoom at 1280 and 1920: `document.documentElement.style.zoom = '2'` through `browser_evaluate`, full-page screenshots; note the method in `NOTES.md`.
- [ ] **Step 2: Look at them.** Read every screenshot. Check against the floor: 44 px targets at 375, no clipped text, the specimen boxes keep their 21 % ratio, dark mode everywhere, the panel reads as part of each host (radius and padding of the card untouched).
- [ ] **Step 3: Keyboard.** At 1280 and at 375 on both hosts: Tab from the card's heading through the whole panel with `browser_press_key`; after each stop read `document.activeElement.id` and its computed `outline-style`/`outline-width`; every stop is inside the panel with a visible outline (the host's 3 px or the panel's 2 px). Enter and Space on Install, Use and Remove do what the click does.
- [ ] **Step 4: Unslop detector and a fresh look.** Invoke the `unslop-anything` skill; run its detector on `plugin.js` and write down each hit that stays and why. Spawn a subagent that sees only the after screenshots and answers: could this panel belong to any other product? Record its answer in `NOTES.md`.
- [ ] **Step 5: The real page in the emulator.** Put the working tree's `plugin.js` on a run's card copy (replace `/.crosspoint/plugins/fonts/plugin.js`; follow the harness's way of writing to the copy), boot the fix flavour, open the Plugins page at 375 and 1280 through the host's port, and screenshot. Install one family through the panel, press "Use this font", open a book, turn a page, screenshot: the new family renders. Record whether `/api/fonts` lists the built-in font on that card.
- [ ] **Step 6: Final test run.** `node --test "$P/tests/test_plugin.mjs"` and the hub validation; `git -C "$P" status --short` shows only the intended files.
- [ ] **Step 7: Delete the big screenshot sets** once reviewed, keeping the eight that go into the pull request (`after-<host>-375-<scheme>.png`, `after-<host>-1280-<scheme>.png`).

---

### Task 12: Release notes and the final ask

**Files:**
- Create (outside the repository, with the other drafts): `C:\Users\josem\.zcode\workspace\default\cn-pr\fonts-plugin-v0.7.0-RELEASE.md`

- [ ] **Step 1: Write the release notes** (English): what changed for the person (specimens, "On your reader", switching at once with the restart fallback, Accessibility chip, Reader sizes by default, feedback in the row, Remove with Reinstall, Replace), what was verified (tests, two hosts, the emulator run or "not run"), what is not (performance on the real reader), the known limit (the live switch falls back to the file at about 25 installed families), and the dependency on the cp-fonts change for `tags` and `previousNames`.
- [ ] **Step 2: Report to the owner**: the three plan links, the builder decisions above, the probe result, the test and verification output, and one question covering the commit series, push, pull request, release `v0.7.0`, and the Reddit draft (which is written only after this release is out).

---

## Review Focus

1. A wrong index posted for the reading font silently selects another family. Pinned in Task 8: `switches the reading font live through /api/settings` asserts the posted index is the name's position among the options and that no write of `settings.json` happened, and `never posts the built-in slot or a guessed index` fails under the mutation `i > 0` → `i >= 0`.
2. An operation leaves the reader without its font. Pinned in Task 9: `replaces a renamed family, new one first` asserts the downloads come before the delete, and `… keeps the old one when the switch needs a restart` asserts no delete happened.
3. The panel's boot holds up the plugins after it on CrossNext 2.1.0. Pinned in Task 3: `paints the skeleton and returns before any request is answered`.
4. The install sequence changes by accident. Pinned in Task 6: `installs in place: folder first, redirect fallback, registry refresh`, with its mutation check in Task 6, Step 5.
5. A choice or a message is lost while filtering, paging or refreshing a row. Pinned in Task 5: `selects the reader sizes by default and keeps the choice across filtering`; Task 6: `installs in place…` asserts the list's HTML is unchanged by an install.

## Self-review

- **Spec coverage.** Goals 1 (specimens: Task 3), 2 (On your reader: Tasks 4, 7, 8), 3 (search and chips: Task 3), 4 (sizes, progress in the row: Tasks 5, 6), 5 (Remove and Replace: Tasks 7, 9), 6 (two hosts, floor: Tasks 3, 11), 7 (states: Tasks 3, 4), 8 (boot: Task 3). Anti-goals: no host class is used (the `keeps every rule inside the card` test), the I/O functions move verbatim (Task 6's test is the old test's assertions). Non-goals untouched. Risks: the 512-byte skip has a test (Task 8); the catalogue's missing `tags` has a test (Task 3).
- **Step scan.** Every task has its failing test first, a run that shows the failure, the implementation, a run to green, and a commit step that waits for the OK. Tasks 1, 2 and 11 produce no repository file.
- **Type consistency.** `notes` keys are `'c:' | 'r:' + name` everywhere; ops are the five listed; `picked` holds points as numbers, compared with `includes` against `fam.sizes` (numbers) and `f.sizes` from `/api/fonts` (numbers).
- **Review Focus.** Each line names its test and its task.
- **Proportion.** Task 3 is the largest by necessity (the skeleton, the CSS and the list are one piece); the rest are one behaviour each.

## Probe log

### 2026-12-03 — CrossNext 2.1.0 with the console-locks fix, `fix` flavour

Run in `serialx/eink-qemu` (WSL, the QEMU build with the Wi-Fi RX fix) on a copy of the base card. Four launches: the first three found the two limits below and the steps were ordered around them; the numbers are the fourth's. Evidence: `Temp\fx-harness\emulator\` (`probe.log`, seven screenshots, the JSON answers).

**Limits the first launches found**

- **The web server exists only while the reader shows its File Transfer screen.** With a book open nothing is answered (third launch: three requests, none in 88 s). Steps 5 to 7 keep their order and run on that screen; the book is opened after them.
- **This emulator does not deliver a large answer.** With the card's 55 synthetic families `GET /api/fonts` never completed (fifteen lab runs: 0 bytes in 40 s; second launch: 5 553 of 12 032 bytes). `handleFontList` opens every file of every family to print its size. The copy was pruned offline, with `eink-qemu sd rm`, to 3 synthetic families; the base card was only read (same sha256 before and after).

**The steps**

1. `GET /api/fonts`: HTTP 200, 12 032 B in 1.4 s. `maxFamilies 128`, `vectorFonts true`, 18 families: `Family01 Family02 Family03 LibertinusSerif WPArol WPBittersweet WPCharter WPFexofenadine WPGaramond WPIlliterata WPKorn WPLeo WPPeteySerif WPRedDye WPSSerif WPSeeingRed WPSorberto WPStickler`. **`Noto Serif` is not among them**: the built-in font is not an SD family, and "installed" needs no exclusion.
2. `POST /api/fonts/delete {"family":"Family03"}`: HTTP 200 `{"ok":true}` in 0.28 s; 17 families left. Not 6: `fontFamily` was already under the 512-byte limit (329 bytes with 18 families).
3. `GET /api/settings`: HTTP 200, 15 209 B in 5.1 s, 108 entries. `fontFamily` is `{"key":"fontFamily","name":"Reader Font Family","category":"Reader","type":"enum","value":0,"options":["Ubuntu","Family01","Family02","LibertinusSerif",…]}`: the built-in font's label first, then the SD families in the registry's order, 18 options. The position of `Family02` is 2.
4. Screenshot A: the book's first page in the built-in font, taken in the third launch from the same base card. In that font the page opened again is pixel-identical (178 pixels apart, all in the footer's page indicator: `1/9 11%` on the first open, `1/11 9%` on a later one).
5. `settings.json` (3 546 B): `sdFontFamilyName` is `"Noto Serif"`.
6. `POST /api/settings {"fontFamily":2}`: HTTP 200 `Applied 1 setting(s)` in 0.15 s.
7. `settings.json` (3 544 B): `sdFontFamilyName` is `"Family02"`, the only one of its 152 keys that changed. `GET /api/settings`: `fontFamily.value` is 2.
8. Home, then the book opened again, no restart. The same page renders in another face: the line breaks moved and 70 782 of 384 000 pixels differ from A (18.4 %, the whole text area). The footer reads `~1/11 9%`; that indicator is not taken as evidence, since it also moved between two opens in the same font (step 4). Next page, then back: pixel-identical to the shot after the switch. Firmware log: 0 aborts, 0 guru meditations.

**Decision: 3, 6, 7 and 8 hold. The live path with the read-back, as specified; Task 8 is built as written.**

**Facts for the builder, from this run**

- The index posted is the family's position in `fontFamily.options`, found by name. That order is the registry's, which is not the order of `/api/fonts` (`WPSeeingRed` and `WPSSerif` are swapped between the two), so a position in the listing is never used.
- `settings.json` keeps its own `fontFamily` (`0`): it does not move when the font is switched through the API. `sdFontFamilyName` is what changes.
- `fontSize` in `/api/settings` is an index into the sizes of the *current* font: before the switch `{"value":0,"options":["12 pt"]}`, after it `{"value":1,"options":["12 pt","14 pt","16 pt","18 pt"]}`. `settings.json` holds it in points (`fontSize: 14`, unchanged). The panel does not post `fontSize` through the API.
- Not measured: a book that is open while the font is switched. It cannot happen from the panel, since the server answers only on its own screen.
- Time in the emulator is not real time, but the shape is: `/api/fonts` took 1.4 s for 18 families and did not finish for 55. On a reader with many families the panel has to wait for it.
