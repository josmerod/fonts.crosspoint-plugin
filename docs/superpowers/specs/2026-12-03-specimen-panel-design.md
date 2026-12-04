# Fonts plugin: the specimen panel

Status: proposed 2026-12-03. The owner chose the approach ("specimen list") and
the accessibility scope ("tags, and add the missing families", owned by the
cp-fonts repo). Nothing here is built until the owner approves this document.

## Intent

The Fonts panel installs pre-rasterized `.cpfont` families into an e-reader from
the Plugins page of the reader's own web interface. It works, but it reads as a
settings form: it is a clone of the Dictionaries plugin's panel. Everything it
has to say goes to one status line at the top of the card, no font can be seen
in the list, "Reading" is an accordion of 247 rows with thirteen checkboxes
each, "Remove" deletes a whole family without a word, and its fixed colours
ignore dark mode. The fonts made for dyslexic, low-vision and beginner readers
are in the catalogue but nothing points at them.

This rework makes the panel a type specimen sheet: every font is shown set in
its own type, what is on the reader comes first, and install, switch and remove
report what happened where the person is looking. It also adds the entry point
that makes the accessibility fonts findable.

## Goals

1. See how a font looks without clicking: two lines set in that family, in the
   list, from the previews the catalogue already serves.
2. "On your reader" first: every installed family, its sizes, which one is the
   reading font, and switching from there.
3. Find a font by name or purpose, and filter by group, by "Accessibility", or
   by installed.
4. Install with a sensible default size set, a clear size chooser, and progress
   and result next to the button.
5. Remove without accidents: a confirmation only when it costs something
   (the family is the reading font), and a way back afterwards.
6. Look right inside both firmware web interfaces (CrossNext 2.1.0 and
   CrossPoint 2.x), light and dark, from 375 px to 1920 px, at 200 % zoom,
   with keyboard and screen reader.
7. Honest states: loading, empty, error with a retry, reader unreachable.
8. Start without holding up the other plugins on the page.

## Non-goals

- Uploading a font: the firmware's own Fonts page does it.
- Installing TTF/OTF files: `POST /api/fonts/upload` takes `.cpfont` only.
- New catalogue fields other than the optional `tags` and `previousNames`
  (owned by cp-fonts).
- Languages other than English in this version (every other plugin and the
  host's default are English; Spanish can be added later).
- Frameworks, build steps, dependencies, extra runtime files.

## Anti-goals

- Restyling the host page or other plugins' cards.
- Swapping one generic look for another: no cards inside the card, no icon
  tiles, no coloured dots or badges on rows, no headings in spaced capitals.
- Changing what the plugin does on the device: the install sequence (mkdir,
  fetch, registry refresh), the settings read-modify-write, and whole-family
  delete stay as they are.

## Constraints, verified

- **Host contract.** The panel is one classic script. It calls
  `CrossPoint.registerPlugin(async (container, api) => {})` at top level and
  receives `div.card#plugin-fonts` inside `#plugin-container`, in the same
  document as the host and every other plugin. So ids stay namespaced `fx-`
  and CSS is scoped to `#plugin-fonts`. `api` has `name, dir, relay, crypto,
  writeFile, fetchToSd, registerAction, pluginFile`.
- **Two hosts.**
  - CrossNext 2.1.0 (`xteink`): page 800 px wide, system font, `.card` radius
    8 px and 20 px padding (12 px at 600 px and below, base font 14 px),
    `.setting-row` is a flex row, tokens `--font-color --bg --title-color
    --card-bg --label-color --border-color --accent-color
    --accent-hover-color --toggle-bg`, dark mode by `prefers-color-scheme`.
    It awaits each plugin's render promise before loading the next plugin.
  - CrossPoint 2.x (`develop`): 1008 px, Inter or system 14 px, `.card` radius
    16 px and 32 px padding, `.setting-row` is a two-column grid and `.btn-small`
    is 48 px tall on phones, more tokens, a sticky "Jump to plugin" picker, and
    a "Loading…" placeholder it clears just before the render. Its 30 s
    timeout is on loading the script; the render promise is not awaited, and
    only its rejection replaces the card with "Failed to load plugin." Its
    global rules for `button`, `input` and `h2` reach a plugin's markup.
    (Corrected 2026-12-03 while planning, from `plugin-host.js` at
    `crosspoint-reader/crosspoint-reader` `1f64131`.)
  - Consequence: the panel brings its own scoped CSS, uses only `--font-color`,
    `--border-color` and `--accent-color` from the host (each with a
    fallback), does not use `.setting-row`, and returns from the render
    function right after its first paint.
- **Previews.** The catalogue lists `previews/<Name>-6.png` and
  `previews/<Name>-14.png`, 480 x 800 grayscale pages of 7 to 19 KB served by
  GitHub raw with CORS headers. The first two lines of the 14 pt page are
  "The quick brown fox jumps over / the lazy dog." in the top 100 px. They
  are the only images of a font the panel can show; nothing can be rendered
  in the browser.
- **Catalogue.** 325 families; `group` is Reading 247, Mono 55, Interface 19,
  Script 3, Display 1; `license`, `styles`, `sizes` (6 to 18 pt in 13 files),
  `files`, `description`. `tags` is an optional array of lowercase words that
  cp-fonts adds (see its design). `previousNames` is an optional array of the
  names a family had before cp-fonts renamed it (its licence reserves the old
  name; see its design).
- **Sizes on the reader.** CrossNext 2.1.0 offers, from a `.cpfont` family,
  only the installed sizes nearest to 12, 14, 16 and 18 pt
  (`readerFontPointSizes` in `src/ReaderFontSizes.cpp`); CrossPoint `develop`
  offers every installed size. 22 pt exists for TTF families only.
- **Device.** `GET /api/fonts` returns `{ maxFamilies: 128, families: [{ name,
  sizes, files }] }` and includes families the catalogue does not know.
  `POST /api/fonts/delete` removes a whole family. `POST /api/settings` takes a
  partial update where `value` is an index into the setting's `options`, and
  `fontFamily` lists the SD-card families. `GET /api/settings` is a streamed
  array of several KB. Each installed family costs about 490 bytes of the
  reader's internal heap for good.
- **Repo rules.** Single `plugin.js`, no imports, syntax floor ES2017. Tests
  run the script in a `vm` context with a whitelist of globals and a strict
  fake document: every id is declared up front, and elements have only
  `value, textContent, innerHTML, disabled, checked, onclick, onchange,
  oninput`. README is ASCII plain text up to 16 KB shown in the reader's text
  viewer; DETAILS.md is ASCII in the hub's Markdown subset; no family counts
  in either. A release is a version bump and a `vX.Y.Z` tag; the hub refreshes
  twice a day.
- **Floor** (unslop-anything, `reference/treatment.md`): touch targets of
  44 px on phones and never under 24 px; contrast 4.5:1 for text; visible
  focus; real buttons, inputs with labels; reduced motion honoured; one
  primary action per row; colour never the only signal; a state for
  everything that was touched.

## Approaches

- **A. Specimen list (chosen).** One column. Every row opens with two lines
  set in that family, taken from the 14 pt preview the catalogue already
  serves. Installed families on top, the catalogue below with search and
  filter chips, paged. One layout for phone and laptop; no new pipeline work.
- **B. Two panes.** A list on the left and a fixed detail pane on the right;
  on a phone, a separate detail view with a back control. Better for comparing
  the full preview pages, but two layouts, a selection state, and one more tap
  per font on a phone. The full page fits in A as an expandable detail.
- **C. Light polish.** Keep the structure and fix the concrete defects:
  feedback next to the button, thumbnails, theme colours, a confirmation on
  remove. The smallest diff, but the density, the greedy defaults and the
  form feel stay.

## Direction

- **Product.** A font catalogue for a 4-inch e-reader, installed from the
  reader's own web page.
- **Use.** At home, now and then, from a phone on the same Wi-Fi or from a
  laptop. The reader fetches every file itself, slowly, and Wi-Fi drains its
  battery, so sessions are short: see a font, install it, switch, leave.
- **Character.** Typographic, plain, unhurried. A specimen sheet, not a
  settings form.
- **Bright spot.** The specimen lines. The fonts are the only images on the
  page; the chrome around them stays quiet.
- **Signature.** Every row starts with two lines in that family's own type,
  and the reading font carries the words "Reading font", not a colour.

## The design

### Layout, top to bottom

1. **Header.** `<h2>Fonts</h2>` and one summary line, "3 of 128 families in
   use" (or "3 families installed" when the reader did not report a limit).
2. **On your reader.** The reader's built-in font is the first row, without a
   specimen: the words **Reading font** when it is the one in use, otherwise
   **Use** (the way back that version 0.6.1 had as "None"). Then every
   installed family, catalogue families first (with a specimen), then the ones
   the catalogue no longer lists (no specimen). A row shows the specimen, the
   title, the installed sizes ("12 · 14 · 16 · 18 pt"), and either the words
   **Reading font** or a **Use** button, plus **Remove**. A family the
   catalogue no longer lists is shown under the name it has on the reader:
   with **Replace** when a catalogue family names it in `previousNames`
   ("Installed as Andika; the catalogue calls it Cartilla"), with **Remove**
   and the words "Not in this catalogue" otherwise. With two or more to
   replace, one **Replace all** button under the section title. With nothing
   installed it says so in one line and points below. Under the section title,
   once: "Switching here applies at once; if it could not, the row says that a
   restart is needed." (wording to the builder).
3. **Add a font.** A search field with a visible label and a Clear button; a
   row of filter chips that behave as a radio group, in this order: All,
   Accessibility, Reading, Interface, Mono, Script, Display, Installed.
   Accessibility appears only when the catalogue has tagged families;
   Installed only when an installed family is in the catalogue. A result line
   ("41 families"), then rows in pages of 40 with a **Show 40 more** button.
   Rows keep the catalogue's order (it is curated: about fourteen first, then
   alphabetical); there is no other sort, because the catalogue has no
   popularity data and none will be invented.
4. **Use another catalogue.** A collapsed `<details>` with the URL field, its
   label, Save, and the existing note shortened to what a person needs.

### A catalogue row

- Specimen: the 14 pt preview, cropped to its first two lines, lazy-loaded.
- Title; the description on one line, in full when expanded.
- Facts in one line: licence (a link to its text, as now), styles, and the
  tags as words ("Dyslexia · Low vision").
- The facts line ends with "Installs as WPLuthor" whenever the name differs
  from the title: the reader's font menu lists the name, never the title.
- State: "Installed: 12 · 14 · 16 · 18 pt", or "Reading font", or nothing.
- Actions: one primary button and Remove when installed.
  - **Install** when nothing of the family is installed.
  - **Add N sizes** when something is installed and the selection adds sizes.
  - **Installed**, disabled, when the selection is already on the reader.
  - **Remove** when anything is installed.
- **Sizes**, a `<details>` under the actions. Its summary shows the current
  choice and its weight ("12 14 16 18 pt · 0.8 MB"). Inside: two preset
  buttons, **Reader** (12, 14, 16, 18) and **All** (every size the family
  has), and one checkbox per size with its file size. The selection lives in
  the plugin's state, per family, for as long as the page lives: filtering,
  paging and row refreshes never reset it.
- An inline status line under the actions (`role="status"`), empty until
  something happens.
- **More**, a `<details>` with the full description, both preview pages at
  full width (6 pt and 14 pt, lazy), the licence link and the source.

### Default sizes

Reader: the family's sizes among 12, 14, 16 and 18. They are the only sizes
CrossNext 2.1.0 can offer from a bitmap family, they are 35 to 43 % of the
bytes (over the whole catalogue), and they are four requests through the
reader instead of thirteen. CrossPoint users who want the sizes in between
tap All.

### Feedback

- Progress and results go to the row's inline status line, never to a single
  line at the top.
- Install: "Downloading 2 of 4 · 0.3 of 0.8 MB", then "Installed in 38 s." and
  a **Use this font** button in the same line. When the registry refresh
  failed: "… Restart the reader to see it."
- A failed first install says what failed and that nothing was installed:
  "Couldn't download WPLuthor_16.cpfont (HTTP 502). Nothing was installed."
  with Retry. A failed top-up says which sizes are in place.
- Use: "Reading font: Lexend." When the fallback wrote the file instead:
  "… Restart the reader to apply."
- Remove, when the family is not the reading font: it goes at once and the
  line reads "Removed Lexend." with a **Reinstall** button for a catalogue
  family; a family the catalogue no longer lists has nothing left to
  reinstall from, so its line has no button.
- Remove, when it is the reading font: the row asks inline, "Lexend is your
  reading font. Remove it anyway?" with Remove and Keep.
- Limit: at 120 families or more the summary line warns ("8 families left");
  at the limit every install button is disabled and says why.
- Replace: the new family is installed with the Reader set and the old one
  removed ("Replaced Andika with Cartilla."). Order (changed while planning,
  2026-12-03): the new family goes first whenever there is room, so a failed
  install never leaves the reader without the font; the old one goes first
  only at the family limit. When the old family is the reading font, the new
  one is switched to before the old one is removed, and the old one is
  removed only if that switch applied live, so the reader always has a font.
  If the switch fell back to the restart path, the old family stays and the
  line says "Cartilla will be the reading font after a restart. Andika is
  still installed." with its Remove. If the install fails after the old
  family is gone (the limit case), the line says so and offers Retry: the
  catalogue's server no longer has the old files, so the new family is the
  way forward.

### Switching the reading font

Verified in CrossNext 2.1.0's source (`src/SettingsList.h:27-99`,
`CrossPointWebServer.cpp` settings POST): with SD families installed, the
`fontFamily` setting lists the built-in font followed by every SD family in
registry order, and `POST /api/settings { "fontFamily": <index> }` runs that
entry's setter, which writes the chosen family's name into
`sdFontFamilyName`, the field the plugin writes by hand today, and saves the
settings file. The reader renders with that field, so the next page drawn
uses the new family.

So **Use** asks `GET /api/settings` (only when Use is pressed, never at
boot; several KB), finds the family's name among the `fontFamily` entry's
options, POSTs that index, and treats any reply but "Applied 1" as a
failure. If the entry is missing, the name is not among the options, or the
POST fails, it falls back to writing `sdFontFamilyName` into
`/.crosspoint/settings.json` exactly as today (read-modify-write) and says
that a restart is needed. The index is never kept from an earlier GET:
installing or removing a family moves the list.

**Added while planning (2026-12-03):** CrossNext 2.1.0 has one built-in
reader font (`CrossPointSettings::BUILTIN_FONT_COUNT = 1`, tag 2.1.0), so the
index is the name's position among the options, which is what the firmware's
endpoint document promises. The panel posts nothing when the name is not in
the options or sits at position 0. After "Applied 1" it reads
`settings.json` back and expects the family's name (the firmware saves
before it answers); anything else counts as "not applied live" and the file
path runs. The built-in font's own row writes the file only: its live index
would be the first option, which on a firmware with several built-in fonts
is a font the person may never have chosen.

The emulator run before the build confirms what the source says (switch,
turn a page, see the new family). If it disagrees, the panel uses the file
path only and always says "restart".

### States

- **Loading:** the header and both section titles at once, with a few
  skeleton rows of the right shape (specimen box, two text lines). The search
  field works from the start.
- **Catalogue failed:** in the list, "Couldn't load the catalogue (reason)."
  with Retry. If a custom URL is saved, "Use another catalogue" opens.
- **Reader unreachable** (`/api/fonts` failed): in "On your reader",
  "Couldn't read the reader's fonts." with Retry. The catalogue still lists
  and installs; each install reports its own result.
- **No match:** "No font matches 'xyz'." with Clear search.
- **Empty catalogue:** "This catalogue has no fonts."
- **No tags in the catalogue:** no Accessibility chip.

### Boot

The render function paints the skeleton and returns. A background `boot()`
then loads the catalogue URL, the installed families and the reading font,
and fills each section as its data arrives; each step catches its own error
and shows it in its section. On CrossNext 2.1.0 this also lets the plugins
after Fonts appear sooner; on CrossPoint 2.x it keeps the render promise
from ever rejecting, which is what shows "Failed to load plugin." there.

### Copy

- English. Sections: "On your reader", "Add a font", "Use another catalogue".
  Buttons: Install, Add N sizes, Use, Use this font, Remove, Keep, Retry,
  Reinstall, Show 40 more, Reader, All, More, Clear.
- Fixed: "1 size" (not "1 sizes"); no placeholder names in user text.
- README.md and DETAILS.md describe the new panel and stop saying
  "Settings > Fonts", which is no longer where a plugin's settings open and
  collides with the firmware's own Fonts page. They send people to the
  Plugins page of the reader's web interface and to the reader's own font
  setting, without naming a menu path that differs between firmwares.

### CSS

- One `<style>` element the plugin appends to its container, every selector
  prefixed `#plugin-fonts`.
- Tokens with fallbacks: `--fx-accent: var(--accent-color, #6e9a82)`,
  `--fx-text: var(--font-color, #333)`, `--fx-border: var(--border-color,
  #ddd)`. The host's `--label-color` is not used for small text (it is
  `#7f8c8d` on white, about 3.5:1); the panel's own muted colour is
  `#5b6770` in light and `#b0b8bd` in dark, switched by
  `prefers-color-scheme` as both hosts switch theirs.
- Chrome in the hosts' system font stack. No web font.
- Buttons: `.fx-btn` (1 px border, text colour), `.fx-btn-primary` (the
  host's accent background, with the label colour chosen from that accent's
  luminance so the pair keeps 4.5:1: white on dark accents, near-black on
  light ones such as `#6e9a82`, where white is 3.2:1), Remove as a quiet
  button with the danger colour for its text. `:focus-visible` draws a 2 px
  accent outline. Minimum height 44 px at 640 px and below, 36 px above.
- Specimen box: relative, `padding-top` of 21 % of its width, overflow
  hidden, white background in both themes with a 1 px border in dark; the
  image inside is absolute, full width, `loading="lazy" decoding="async"`,
  with `width` and `height` set and `alt=""` (the title beside it names the
  font). Above 640 px the specimen sits left of the text and actions (at most
  360 px wide); below, it stacks.
- Rows are one column; related things closer than unrelated; one spacing
  scale. No transitions, so reduced motion needs nothing.

### Structure and tests

- The I/O functions move as they are: `ensureFamilyDir`, `resolveUrl`,
  `installSizes`, `refreshRegistry`, `removeFamily`, `readSettings`, the
  settings write, `loadCatalog` with its device fallback, `escapeHtml`, `b64`.
- The interface keeps string-built HTML, `getElementById` and `.on*`
  handlers, so the test harness stays simple. New ids: `fx-reader`,
  `fx-summary`, `fx-search`, `fx-search-clear`, `fx-chip-<key>`, `fx-count`,
  `fx-more`, `fx-list`, `fx-catalog-url`, `fx-catalog-save`, `fx-replace-all`.
  A family installed and in the catalogue has a row in both sections, so
  per-row ids carry their section: `fx-r-…` in "On your reader" and
  `fx-c-…` in the catalogue, followed by `row-<name>`, `use-<name>`,
  `install-<name>`, `remove-<name>`, `size-<name>-<pt>`, `msg-<name>`. The
  built-in font's row uses the name `builtin`; a replaced family's button is
  `fx-r-replace-<oldname>`.
- A row is re-rendered in place after install, remove or use; the list, the
  page, the filters and the scroll position stay.
- Tests (`tests/test_plugin.mjs`) keep the vm harness and add a `settle()`
  helper that waits for the un-awaited boot. Fixtures: four families across
  groups and tags, one of them installed and the reading font, plus an
  installed family the catalogue does not know. They cover: the skeleton
  before boot; both sections after boot; each chip, Accessibility included;
  search over title, description and tags; paging; the default size
  selection; the install sequence exactly as today (mkdir before the first
  download, the redirect fallback, the registry re-upload, the in-place row
  update); the inline result with "Use this font"; Use through
  `/api/settings` and its fallback to the file, other settings preserved;
  Remove at once, and Remove with the inline question for the reading font;
  a family installed under a name the catalogue renamed (Replace, also as
  the reading font and at the limit) and one the catalogue never knew
  (Remove); the limit reached; the catalogue error with Retry; the custom
  catalogue URL. The manifest, README and DETAILS tests stay.
- Version 0.7.0 in `manifest.json`.

## What is left to the builder

- The spacing and type scale (one small scale, two weights), exact breakpoint
  values, the chip styling, the skeleton shapes.
- The wording of the one-line notes, within the copy rules above.
- Whether Remove also appears on catalogue rows (it may; both places call
  the same code).
- How the search field is debounced, and how tests wait for it.
- The order of families inside "On your reader".
- How a family with no 14 pt preview is shown (no specimen box).

## Verification

- `node --test tests/test_plugin.mjs` passes.
- The unslop detector on the changed file, and an explanation for any hit
  that stays.
- Before and after screenshots at 375, 768, 1280 and 1920 px, light and dark,
  at 200 % zoom, in two harnesses that exist outside the repo and are used,
  not built, by this plan: a static page built from each host's own files
  with stubbed `/api/*` (the CrossNext 2.1.0 pages are already saved; the
  CrossPoint `develop` ones are fetched when the plan runs), and the eink-qemu
  emulator mount in WSL, with CrossNext 2.1.0 built with the console-locks
  fix, a prepared SD image carrying Fonts 0.6.1 and 55 families, and scripts
  that boot it and drive its touch sequence to the web server, for the real
  page at 375 and 1280. If the emulator is unavailable on the day, the
  CrossNext 2.1.0 screenshots come from its static page and the pull request
  says so.
- Keyboard: tab through the panel; every stop visible; Enter and Space work.
- A fresh-look review: a subagent sees only the after screenshots and says
  whether the panel could belong to any other product.
- Said plainly: performance on the real reader is not profiled.

## Risks

- Specimen images cost about 18 KB each; a person who pages through the
  whole catalogue loads about 6 MB. Lazy loading limits it to what is seen.
- The un-awaited boot lets this panel's requests to the reader interleave
  with other plugins'. The reader's server handles one request at a time, so
  the peak per request does not change.
- The source says `POST /api/settings` applies a font live on CrossNext
  2.1.0; the emulator run confirms it before the build. The file path stays
  as the fallback either way.
- On CrossNext 2.1.0 `GET /api/settings` leaves out any setting whose JSON
  reaches 512 bytes (`CrossPointWebServer.cpp`, "Skipping oversized setting
  JSON"), which happens to `fontFamily` at roughly 25 installed families.
  Beyond that the panel cannot learn the index and falls back to the file
  path with "restart". It never guesses the index from `/api/fonts`: the
  POST checks only the range, so a wrong guess would silently select
  another family.
- The catalogue gains `tags` only after the cp-fonts change ships. Until then
  the panel simply shows no Accessibility chip.
- cp-fonts renames families whose licence reserves their name. With plugin
  0.6.1 they stay installed and working under the old name; this version is
  the one that offers Replace, so it ships with or after that change.

## Release

Branch `feat/specimen-panel`, small Conventional Commits, a pull request to
`main`, tag `v0.7.0`. Push, merge and release wait for the owner's OK, as
does the Reddit post that follows.
