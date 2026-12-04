import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const PAYLOAD = new URL('../fonts.crosspoint-plugin/', import.meta.url);
const DEFAULT_CATALOG_URL = 'https://raw.githubusercontent.com/josmerod/cp-fonts/main/catalog/fonts.json';
const RAW = 'https://raw.githubusercontent.com/example/cp-fonts/main/';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A family count goes stale as soon as the catalog grows, and the catalog
// grows without a plugin release. (The 128 installed-family limit is a device
// constant, not a count.)
const STALE_FAMILY_COUNT = /\b\d+ (precompiled |font |catalog )+(\.cpfont )?\bfamil(y|ies)\b/i;

async function loadPlugin(globals = {}) {
  let render;
  const context = vm.createContext({
    CrossPoint: {
      registerPlugin(fn) { render = fn; },
    },
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    DataView,
    Map,
    Set,
    Date,
    Math,
    Array,
    String,
    Number,
    Object,
    Promise,
    encodeURIComponent,
    decodeURIComponent,
    atob,
    btoa,
    setTimeout,
    ...globals,
  });
  const source = await readFile(new URL('plugin.js', PAYLOAD), 'utf8');
  vm.runInContext(source, context, { filename: 'plugin.js' });
  assert.equal(typeof render, 'function', 'plugin.js should register a render function');
  return { render, context };
}

// A strict fake of the little DOM the plugin uses: ids are looked up, never
// queried. An element exists from the moment its id is painted into some
// container's innerHTML until that container is painted again without it, so a
// handler that reaches for a row that is gone fails here, as it would on the
// page. Each element keeps its own markup, text painted directly inside it is
// its text content, and `disabled` and `open` are read from the markup;
// `checked` is not — the code sets it.
const MARKUP = Symbol('markup');
const VOID_TAG = /^(img|input|br|hr|source|wbr|col|area|embed|param|track|meta|link)$/;
function fakePage() {
  const elements = new Map();
  const holding = new Map(); // element -> every id its markup holds
  const page = { elements, focused: [] };
  function element(tag, attrs = '') {
    const has = (name) => new RegExp('\\s' + name + '(?:[\\s=>]|$)').test(attrs);
    const node = {
      id: '', tag, value: '', textContent: '',
      className: (/\sclass="([^"]*)"/.exec(attrs) || ['', ''])[1],
      disabled: has('disabled'), checked: false, open: has('open'), crossOrigin: has('crossorigin'),
      onclick: null, onchange: null, oninput: null, onload: null, onerror: null, ontoggle: null,
      style: { set: [], setProperty(name, value) { this.set.push([name, value]); } },
      focus() { page.focused.push(node.id); },
      removeAttribute(name) { if (name === 'crossorigin') this.crossOrigin = false; },
    };
    let html = '';
    node[MARKUP] = (text) => { html += text; };
    Object.defineProperty(node, 'innerHTML', {
      get: () => html,
      set(markup) {
        html = '';
        paint(node, String(markup));
      },
    });
    return node;
  }
  // What a repaint takes away: the element, and whatever was painted inside it
  // since (a row's actions are filled in after the row is painted).
  function forget(ids) {
    for (const id of ids) {
      const node = elements.get(id);
      elements.delete(id);
      if (node && holding.has(node)) forget(holding.get(node));
      holding.delete(node);
    }
  }
  function paint(owner, markup) {
    forget(holding.get(owner) || []);
    const root = { node: owner, ids: [], element: false };
    const stack = [root];
    holding.set(owner, root.ids);
    const token = /<\/([a-z][a-z0-9-]*)\s*>|<([a-z][a-z0-9-]*)((?:"[^"]*"|[^">])*)>|([^<]+)/gi;
    let m;
    while ((m = token.exec(markup))) {
      const top = stack[stack.length - 1];
      if (m[4] !== undefined) {
        top.node[MARKUP](m[4]);
        if (!top.element) top.node.textContent += m[4];
      } else if (m[1] !== undefined) {
        // Closed: the element's whole markup joins what holds it, and it is
        // known by what it holds, for the day it is painted again.
        assert.ok(stack.length > 1, 'a closing tag with nothing to close: ' + m[0]);
        stack.pop();
        const parent = stack[stack.length - 1];
        parent.node[MARKUP](top.open + top.node.innerHTML + m[0]);
        parent.ids.push(...top.ids);
        holding.set(top.node, top.ids);
      } else {
        top.element = true;
        const node = element(m[2], m[3]);
        const idAttr = /\sid="([^"]+)"/.exec(m[3]);
        if (idAttr) {
          assert.ok(!elements.has(idAttr[1]), 'id painted twice: ' + idAttr[1]);
          node.id = idAttr[1];
          elements.set(idAttr[1], node);
          top.ids.push(idAttr[1]);
        }
        node.parentNode = top.node;
        if (VOID_TAG.test(m[2])) top.node[MARKUP](m[0]);
        else stack.push({ node, ids: [], element: false, open: m[0] });
      }
    }
    assert.equal(stack.length, 1, 'an element left open in the markup');
  }
  page.getElementById = (id) => {
    assert.ok(elements.has(id), 'unexpected element lookup: ' + id);
    return elements.get(id);
  };
  // A canvas only when a test puts one there: what a page without it gets.
  page.createElement = (tag) => {
    if (tag !== 'canvas' || !page.canvas) throw new Error('no ' + tag + ' here');
    return page.canvas;
  };
  // The plugin's card, and the first element it paints inside it.
  page.container = element('div');
  page.container.firstElementChild = { className: '' };
  return page;
}

function response({ status = 200, json, body = new ArrayBuffer(0), text = '' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return json; },
    async arrayBuffer() { return body; },
    async text() { return text; },
  };
}

const PTS = [6, 12, 14, 16, 18];
const fam = (name, extra = {}) => ({
  name, title: name, description: name + ', rasterized.', license: 'OFL', group: 'Reading',
  licenseUrl: RAW + 'licenses/' + name + '-OFL.txt',
  styles: ['regular', 'bold'], sizes: PTS.slice(),
  // 40 KB at 6 pt, 200 KB at 18 pt.
  files: PTS.map((pt, i) => ({ name: name + '_' + pt + '.cpfont', pt, size: (i + 1) * 40960, crc32: i + 1 })),
  previews: [{ pt: 14, path: 'previews/' + name + '-14.png' }],
  source: 'Unmodified Fonts/' + name,
  ...extra,
});

// 49 families: six with something to test in each, then enough to fill a
// second page.
const CATALOG = {
  version: 1,
  baseUrl: 'https://github.com/example/releases/download/fonts/',
  rawBase: RAW,
  families: [
    fam('Lexend', {
      description: 'Lexend, rasterized: a sans made for reading proficiency.', tags: ['dyslexia'],
      previews: [{ pt: 6, path: 'previews/Lexend-6.png' }, { pt: 14, path: 'previews/Lexend-14.png' }],
    }),
    fam('Cartilla', { description: "Cartilla, rasterized: SIL's face for beginning readers.", tags: ['literacy'], previousNames: ['Andika'] }),
    fam('WPMono', { title: 'WP Mono', description: 'WPMono, rasterized: monospace for code.', license: 'GPL', group: 'Mono' }),
    fam('WPSuperlegible', {
      title: 'Atkinson Hyperlegible Mono',
      description: "A monospace face inspired by the Braille Institute's sans for low vision.",
      tags: ['low-vision'], previews: [{ pt: 6, path: 'previews/WPSuperlegible-6.png' }],
    }),
    fam('WPCharter', { title: 'Charter (XCharter)', description: 'WPCharter, rasterized: Charter for long texts.' }),
    fam('Displayia', { description: 'Displayia, rasterized: a display face.', group: 'Display' }),
    ...Array.from({ length: 43 }, (_, i) => fam('Bulk' + (i + 1), { title: 'Bulk ' + (i + 1) })),
  ],
};

function makeHarness({ configText = '', catalog = CATALOG, fail = {}, maxFamilies = 128, lazyRegistry = false } = {}) {
  const page = fakePage();
  const state = {
    // Four families: two in the catalogue, one the catalogue renamed, one unknown.
    installedFamilies: [
      { name: 'Lexend', sizes: [12, 14], files: [] },
      { name: 'WPCharter', sizes: [12, 14], files: [] },
      { name: 'Andika', sizes: PTS.slice(), files: [] },
      { name: 'MyFont', sizes: [14], files: [] },
    ],
    settings: { fontPointSize: 12, sdFontFamilyName: 'Lexend' },
    settingsCalls: [],
    requests: [],
    writes: [],
    downloads: [],
    deletes: [],
    uploads: [],
    mkdirs: [],
    order: [],
    // What the reader's registry knew at its last look (see menuFamilies), and
    // whether it was told the card changed since.
    knownFamilies: null,
    registryDirty: false,
  };
  state.knownFamilies = state.installedFamilies.slice();
  const h = { page, state, fail, maxFamilies, lazyRegistry, pending: 0, block: false, waiters: [], blockSd: false, sdWaiters: [] };
  h.release = () => { h.block = false; for (const w of h.waiters.splice(0)) w(); };
  h.releaseSd = () => { h.blockSd = false; for (const w of h.sdWaiters.splice(0)) w(); };
  // What GET /api/settings answers: the reading font is an index into the
  // font menu, whose first entry is the built-in font. The menu is the
  // reader's registry; with `lazyRegistry` it is the firmware's own (CrossNext
  // 2.1.0), which discovers a family written to the card since its last look
  // only when its font list is asked for or when its screen next loads a font.
  const menuFamilies = () => (h.lazyRegistry ? state.knownFamilies : state.installedFamilies);
  const settingsList = () => [
    { key: 'fontPointSize', type: 'value', value: 12, min: 6, max: 18, step: 1 },
    { key: 'fontFamily', type: 'enum', value: 0, options: ['Classic', ...menuFamilies().map((f) => f.name)] },
  ];
  const api = {
    async relay(method, url) {
      assert.equal(method, 'HEAD');
      if (url.includes('github.com/example')) {
        return { status: 302, body: '', headers: [['Location', url.replace('github.com/example', 'objects.example.com')]] };
      }
      return { status: 200, body: '', headers: [] };
    },
    async writeFile(path, dataB64) {
      state.writes.push({ path, data: Buffer.from(dataB64, 'base64').toString('utf8') });
      return h.fail.write ? { ok: false } : { ok: true, bytes: dataB64.length };
    },
    async fetchToSd(url, dest) {
      state.downloads.push({ url, dest });
      if (h.blockSd) await new Promise((resolve) => h.sdWaiters.push(resolve));
      const isCatalog = /\/catalog\/fonts\.json$/.test(url);
      // What the reader was asked, in order: a file at its first address, a
      // folder, a removal.
      if (!isCatalog && !url.includes('objects.example.com')) state.order.push('download ' + dest.split('/').pop());
      const fails = h.fail.fetchToSd || (h.fail.catalogDevice && isCatalog) || url.includes('github.com/example') ||
        (h.fail.downloadFile && h.fail.downloadFile.test(dest));
      if (fails) {
        return { status: 502, error: 'download failed' };
      }
      if (!isCatalog) {
        // What the reader lists afterwards: the file is on the card.
        const [, , family, file] = dest.split('/');
        const pt = Number(/_(\d+)\.cpfont$/.exec(file)[1]);
        const entry = state.installedFamilies.find((f) => f.name === family);
        if (!entry) state.installedFamilies.push({ name: family, sizes: [pt], files: [] });
        else if (entry.sizes.indexOf(pt) < 0) entry.sizes.push(pt);
      }
      return { status: 200, bytes: 1000, complete: true };
    },
  };
  class FakeFormData {
    constructor() { this.entries = {}; }
    append(k, v, name) { this.entries[k] = { value: v, name }; }
  }
  class FakeBlob { constructor(parts) { this.parts = parts; } }
  async function route(url, options = {}) {
    // Any catalogue URL (the default, a custom one) serves the fixture.
    if (/^https?:\/\/.+\/catalog\/fonts\.json$/.test(url)) {
      if (h.fail.catalogReject) throw new Error('TypeError: Failed to fetch');
      return h.fail.catalog ? response({ status: 503 }) : response({ json: h.catalog });
    }
    if (url === '/mkdir') {
      // Recorded in order alongside downloads so a test can assert that the
      // folder is created before the first font download (an assert here
      // would be swallowed by the plugin's tolerant ensureFamilyDir).
      const form = new URLSearchParams(options.body);
      state.mkdirs.push({ name: form.get('name'), path: form.get('path'), afterDownloads: state.downloads.length });
      state.order.push('mkdir ' + form.get('name'));
      return response({ status: 400, text: 'Folder already exists' });
    }
    if (url.startsWith('/api/settings')) {
      if ((options.method || 'GET') === 'GET') {
        state.settingsCalls.push({ method: 'GET' });
        if (h.fail.settingsGet) return response({ status: 500 });
        return response({ json: h.settingsList ? h.settingsList(settingsList()) : settingsList() });
      }
      // The reader takes a JSON body only: any other content is refused
      // before it is read (CrossNext 2.1.0, handlePostSettings).
      const type = ((options.headers || {})['Content-Type'] || '').split(';')[0].trim().toLowerCase();
      if (type !== 'application/json') return response({ status: 400, text: 'Missing JSON body' });
      const body = JSON.parse(options.body);
      state.settingsCalls.push({ method: 'POST', body });
      state.order.push('post settings');
      if (h.fail.settingsPost === 'apply0') return response({ text: 'Applied 0 setting(s)' });
      if (h.fail.settingsPost === 'status') return response({ status: 500 });
      // settingsApply: the firmware says it applied, and did not.
      if (!h.fail.settingsApply) {
        for (const [key, index] of Object.entries(body)) {
          if (key === 'fontFamily') state.settings.sdFontFamilyName = settingsList().find((s) => s.key === 'fontFamily').options[index];
        }
      }
      return response({ text: 'Applied ' + Object.keys(body).length + ' setting(s)' });
    }
    if (url.startsWith('/api/fonts/upload')) {
      state.uploads.push({ family: options.body.entries.family.value, file: options.body.entries.file.name });
      if (h.fail.upload) return response({ status: 500 });
      state.registryDirty = true;
      return response({ json: { ok: true } });
    }
    if (url.startsWith('/api/fonts/delete')) {
      const family = JSON.parse(options.body).family;
      state.deletes.push(family);
      state.order.push('delete ' + family);
      // A family in particular can be the one the reader refuses.
      const refuses = h.fail.delete instanceof RegExp ? h.fail.delete.test(family) : h.fail.delete;
      if (refuses) return response({ status: 500, json: { error: 'Delete failed' } });
      state.installedFamilies = state.installedFamilies.filter((f) => f.name !== family);
      state.registryDirty = true;
      return response({ json: { ok: true } });
    }
    if (url.startsWith('/api/fonts')) {
      if (h.fail.fontsReject) throw new Error('TypeError: Failed to fetch');
      // Asked for its fonts, the reader looks at the card again if it was told
      // it changed (refreshIfDirty in handleFontList).
      if (h.lazyRegistry && state.registryDirty) {
        state.knownFamilies = state.installedFamilies.slice();
        state.registryDirty = false;
      }
      return h.fail.fonts ? response({ status: 500 }) : response({ json: { families: state.installedFamilies, maxFamilies: h.maxFamilies } });
    }
    if (url.startsWith('/download?path=%2F.crosspoint%2Ffonts-catalog.json')) return response({ text: JSON.stringify(catalog) });
    if (url.startsWith('/download?path=%2F.crosspoint%2Fsettings.json')) {
      return h.fail.settingsFile ? response({ status: 500 }) : response({ text: JSON.stringify(state.settings) });
    }
    if (url.startsWith('/download?path=%2F.crosspoint%2Ffonts.json')) return response({ text: configText });
    if (url.startsWith('/download?path=%2F.fonts%2F')) {
      return response({ body: new Uint8Array([0x43, 0x50, 0x46, 0x4f, 0x4e, 0x54, 0, 0]).buffer });
    }
    throw new Error('unexpected fetch: ' + url);
  }
  async function fetch(url, options = {}) {
    h.pending++;
    try {
      if (h.block) await new Promise((resolve) => h.waiters.push(resolve));
      // A request in particular can be held, by a test's own rule.
      if (h.hold && h.hold(url, options)) await new Promise((resolve) => h.waiters.push(resolve));
      state.requests.push(url);
      return await route(url, options);
    } finally {
      h.pending--;
    }
  }
  // The same object the gates read, so that a test's `h.block` is this one. The
  // catalogue a test can change under the panel (`h.catalog`).
  return Object.assign(h, { api, fetch, FormData: FakeFormData, Blob: FakeBlob, catalog });
}

// Waits until no request is pending and none starts in the next 5 ms. The
// plugin chains its requests without timers, so a quiet spell means it is done.
async function settle(h) {
  const start = Date.now();
  for (;;) {
    await sleep(5);
    if (h.pending === 0) return;
    if (Date.now() - start > 2000) throw new Error('the plugin did not settle: ' + h.pending + ' request(s) pending');
  }
}

// Renders the plugin into the harness and waits for its boot to finish.
async function open(h, globals = {}) {
  const { render } = await loadPlugin({ document: h.page, fetch: h.fetch, FormData: h.FormData, Blob: h.Blob, ...globals });
  const done = render(h.page.container, h.api);
  await settle(h);
  return done;
}

// Every id one row always paints (Remove and Use depend on the state).
function rowIds(prefix, name, sizes = []) {
  const parts = prefix === 'fx-c-'
    ? ['row', 'state', 'actions', 'install', 'sizes', 'sizesum', 'preset-reader', 'preset-all', 'more', 'msgrow', 'msg', 'ops']
    : ['row', 'actions', 'msgrow', 'msg', 'ops'].concat(name === 'builtin' ? [] : ['sizes']);
  return parts.map((part) => prefix + part + '-' + name)
    .concat(prefix === 'fx-c-' ? sizes.map((pt) => prefix + 'size-' + name + '-' + pt) : []);
}

function assertRow(page, prefix, name, sizes) {
  for (const id of rowIds(prefix, name, sizes)) {
    assert.ok(page.elements.has(id), id + ' is not painted');
  }
}

// The markup of one row, cut out of the section that holds it.
function rowHtml(html, id) {
  const at = html.indexOf('id="' + id + '"');
  assert.ok(at >= 0, id + ' is not painted');
  const start = html.lastIndexOf('<div ', at);
  const end = html.indexOf('<div class="fx-row', at);
  return html.slice(start, end < 0 ? undefined : end);
}

// Every selector of a stylesheet, through its at-rules.
function selectorsOf(css) {
  const out = [];
  let depth = 0;
  let buffer = '';
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') {
      if (depth > 0 || !buffer.trim().startsWith('@')) out.push(...buffer.split(',').map((s) => s.trim()).filter(Boolean));
      depth++;
      buffer = '';
    } else if (ch === '}') {
      depth--;
      buffer = '';
    } else {
      buffer += ch;
    }
  }
  return out;
}

// WCAG relative luminance of a `#rrggbb` colour, and the contrast of two.
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('manifest follows the Plugin Hub contract', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', PAYLOAD), 'utf8'));
  assert.match(manifest.name, /^[a-z0-9-]+$/);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(['files', 'settings'].includes(manifest.mount));
  for (const file of manifest.files) {
    assert.doesNotMatch(file, /(^\/|\\|\.\.)/);
    await readFile(new URL(file, PAYLOAD)); // every declared runtime file exists
  }
  assert.equal(manifest.compatibility.firmware_family[0], 'crosspoint');
  // The catalog grows without a plugin release, so the description must not
  // count families.
  assert.doesNotMatch(manifest.description, STALE_FAMILY_COUNT);
});

// The reader shows an installed plugin's README.md in a plain paged text
// viewer: there is no Markdown rendering, and the file must fit in RAM.
const README_LIMIT = 16 * 1024;
test('README reads as plain text on the reader', async () => {
  const readme = await readFile(new URL('README.md', PAYLOAD), 'utf8');
  assert.ok(Buffer.byteLength(readme) <= README_LIMIT, 'the reader refuses a README over 16 KB');
  // The reader draws it with the active reading font, which may lack the glyph.
  assert.doesNotMatch(readme, /[^\x00-\x7F]/, 'non-ASCII character');
  // Shown raw on the reader; setext headings, "- " and "1. " lists are not.
  // A hard line break is trailing spaces before a line end, not the CR of a
  // CRLF checkout.
  for (const [markup, what] of [
    [/\*\*/, 'bold'], [/`/, 'code'], [/\]\(https?:\/\//, 'link'], [/^#{1,6}\s/m, 'ATX heading'],
    [/<\/?[a-z][^>]*>/i, 'HTML tag'], [/^\s*\|.*\|\s*$/m, 'table'], [/\S[ \t]{2,}\r?$/m, 'hard line break'],
  ]) {
    assert.doesNotMatch(readme, markup, what + ' markup is shown raw');
  }
  // The web UI hostname is not the same on every device/firmware.
  assert.doesNotMatch(readme, /crosspoint\.local/i, 'device-specific hostname');
  assert.doesNotMatch(readme, STALE_FAMILY_COUNT, 'family count that goes stale');
});

// Plugin Hub converts DETAILS.md with a small Markdown subset (see
// markdown_details_to_html in tools/build_catalog.py of
// crosspoint-reader/crosspoint-plugin-hub) and the reader lays that HTML out
// with its reading engine. Anything outside the subset is shown verbatim.
const DETAILS_SOURCE_LIMIT = 16 * 1024;
const DETAILS_HTML_LIMIT = 24 * 1024;
function hubDetailsHtml(markdown) {
  const inline = (text) => text.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  const output = [];
  let paragraph = [];
  let inList = false;
  const flushParagraph = () => {
    if (paragraph.length) { output.push(`<p>${inline(paragraph.join(' '))}</p>`); paragraph = []; }
  };
  const closeList = () => { if (inList) { output.push('</ul>'); inList = false; } };
  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.trim();
    if (!line) { flushParagraph(); closeList(); continue; }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph(); closeList();
      output.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
    } else if (line.startsWith('- ')) {
      flushParagraph();
      if (!inList) { output.push('<ul>'); inList = true; }
      output.push(`<li>${inline(line.slice(2))}</li>`);
    } else { closeList(); paragraph.push(line); }
  }
  flushParagraph(); closeList();
  return output.join('\n').trim() + '\n';
}

test('DETAILS renders cleanly through the Plugin Hub converter', async () => {
  const source = await readFile(new URL('DETAILS.md', PAYLOAD), 'utf8');
  assert.ok(Buffer.byteLength(source) <= DETAILS_SOURCE_LIMIT, 'the hub rejects DETAILS.md over 16 KB');
  assert.doesNotMatch(source, /[^\x00-\x7F]/, 'non-ASCII character');

  const html = hubDetailsHtml(source);
  assert.ok(Buffer.byteLength(html) <= DETAILS_HTML_LIMIT, 'the hub rejects rendered details over 24 KB');
  // Links are not in the subset: "[text](url)" would be shown verbatim.
  assert.doesNotMatch(html, /\]\(https?:\/\//, 'Markdown link');
  assert.doesNotMatch(html, /[*`]/, 'unconverted inline markup');
  // A list item must be a single line, or the converter splits it into an
  // item followed by a stray paragraph.
  assert.doesNotMatch(html, /<\/li>\n<p>/, 'list item continued on the next line');
  assert.doesNotMatch(html, /<\/ul>\n<p>[a-z]/, 'paragraph glued to a list');
  assert.doesNotMatch(source, /crosspoint\.local/i, 'device-specific hostname');
  assert.doesNotMatch(source, STALE_FAMILY_COUNT, 'family count that goes stale');
});

// The two documents describe the panel as it is: a reader finds on the screen
// what they name, and nothing of the panel before 0.7.0 is left in them.
test('README and DETAILS name the controls the panel paints', async () => {
  const readme = await readFile(new URL('README.md', PAYLOAD), 'utf8');
  const details = await readFile(new URL('DETAILS.md', PAYLOAD), 'utf8');
  // DETAILS may set a control's name in bold; a sentence may start with the verb.
  const controls = [
    /On your reader/, /Add a font/, /\bAccessibility\b/, /\bSizes\b/, /[Pp]ress \*{0,2}Install\b/,
    /[Pp]ress \*{0,2}Use\b/, /[Pp]ress \*{0,2}Replace\b/, /\bRemove\b/, /\bReinstall\b/, /Use another catalogue/,
  ];
  for (const [name, text] of [['README', readme], ['DETAILS', details]]) {
    for (const control of controls) assert.match(text, control, `${name} does not name ${control}`);
    // 0.6.x had a Preview button on every row and sat under Settings > Fonts.
    assert.doesNotMatch(text, /\bPreview\b/, `${name} still has the Preview button`);
    assert.doesNotMatch(text, /Settings > Fonts/, `${name} still sends the reader to Settings > Fonts`);
  }
});

test('paints the skeleton and returns before any request is answered', async () => {
  const h = makeHarness();
  h.block = true;
  const page = h.page;
  const { render } = await loadPlugin({ document: page, fetch: h.fetch, FormData: h.FormData, Blob: h.Blob });
  const painted = render(page.container, h.api).then(() => 'rendered');
  assert.equal(await Promise.race([painted, sleep(30).then(() => 'pending')]), 'rendered');
  assert.equal(page.getElementById('fx-summary').textContent, 'Loading…');
  assert.match(page.container.innerHTML, /<h2>Fonts<\/h2>/);
  assert.match(page.container.innerHTML, /<h3 class="fx-h3">On your reader<\/h3>/);
  assert.match(page.container.innerHTML, /<h3 class="fx-h3">Add a font<\/h3>/);
  assert.match(page.getElementById('fx-reader').innerHTML, /fx-skeleton/);
  assert.match(page.getElementById('fx-list').innerHTML, /fx-skeleton/);
  // The search field is there from the start, with a label of its own.
  assert.equal(page.getElementById('fx-search').tag, 'input');
  assert.match(page.container.innerHTML, /<label for="fx-search">/);
  h.release();
  await settle(h);
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
});

test('lists the catalogue with specimens, one page at a time', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  assert.equal(page.getElementById('fx-count').textContent, '49 families');
  const list = page.getElementById('fx-list').innerHTML;
  assert.ok(list.includes('id="fx-c-row-Bulk34"'), 'the 40th row is painted');
  assert.ok(!list.includes('id="fx-c-row-Bulk35"'), 'the 41st waits for the button');
  assertRow(page, 'fx-c-', 'Lexend', PTS);

  const lexend = rowHtml(list, 'fx-c-row-Lexend');
  assert.match(lexend, /<img id="fx-c-img-Lexend" alt="" crossorigin="anonymous" width="480" height="800" loading="lazy" decoding="async" src="https:\/\/raw\.githubusercontent\.com\/example\/cp-fonts\/main\/previews\/Lexend-14\.png">/);
  assert.match(lexend, /<strong>Lexend<\/strong>/);
  assert.match(lexend, /Lexend, rasterized: a sans made for reading proficiency\./);
  assert.match(lexend, /OFL/);
  assert.match(lexend, /regular bold/);
  assert.match(lexend, /Dyslexia/);
  assert.doesNotMatch(lexend, /Installs as/);
  // More's line spells it as the search field does.
  assert.match(lexend, /Licence: /);
  assert.doesNotMatch(lexend, /License/);
  // The sizes summary is filled in from the state (Task 5); one line per size.
  assert.match(lexend, /<div class="fx-size-list"><label class="fx-size"><input type="checkbox" id="fx-c-size-Lexend-6">6 pt · 40 KB<\/label>/);

  // A family whose title is not its name says which one the reader will list.
  const mono = rowHtml(list, 'fx-c-row-WPMono');
  assert.match(mono, /<strong>WP Mono<\/strong>/);
  assert.match(mono, /Installs as WPMono/);

  // No 14 pt preview, no specimen: its one page is inside More.
  const superlegible = rowHtml(list, 'fx-c-row-WPSuperlegible');
  assert.doesNotMatch(superlegible, /fx-specimen/);
  assert.doesNotMatch(superlegible, /previews\/WPSuperlegible-14\.png/);
  assert.match(superlegible, /<details class="fx-more" id="fx-c-more-WPSuperlegible"><summary>More<\/summary>/);
  assert.match(superlegible, /src="https:\/\/raw\.githubusercontent\.com\/example\/cp-fonts\/main\/previews\/WPSuperlegible-6\.png"/);

  // Every size is offered, and the code — not the markup — ticks the Reader set.
  assert.deepEqual(ticked(page, 'Lexend', PTS), [12, 14, 16, 18]);
  assert.equal(page.getElementById('fx-c-preset-reader-Lexend').tag, 'button');
  assert.equal(page.getElementById('fx-c-preset-all-Lexend').tag, 'button');

  assert.match(page.getElementById('fx-more-row').innerHTML, /<button type="button" class="fx-btn fx-more" id="fx-more">Show 40 more<\/button>/);
  page.getElementById('fx-more').focus();
  await page.getElementById('fx-more').onclick();
  assert.equal(page.getElementById('fx-count').textContent, '49 families');
  assertRow(page, 'fx-c-', 'Bulk43');
  assert.equal(page.elements.has('fx-more'), false, 'nothing more to show');
  // The button that was pressed is gone with its row: focus moves on, not to the top of the page.
  assert.equal(page.focused[page.focused.length - 1], 'fx-c-row-Bulk43');
});

// A preview page for the fake canvas: paper everywhere but on the rows of
// each band, which carry ink.
function fakeCanvas(bands, { paper = 255, ink = 0 } = {}) {
  const canvas = {
    width: 0, height: 0, drawn: null,
    getContext: () => ({
      drawImage(...args) { canvas.drawn = args; },
      getImageData(x, y, w, h) {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row++) {
          const value = bands.some(([from, to]) => row >= from && row <= to) ? ink : paper;
          for (let col = 0; col < w; col++) {
            const at = (row * w + col) * 4;
            data[at] = data[at + 1] = data[at + 2] = value;
            data[at + 3] = 255;
          }
        }
        return { data, width: w, height: h };
      },
    }),
  };
  return canvas;
}

// The line pitch of a rasterized page is the font's (32 px in Charter, 44 in
// Illiterata), so no one crop ends after the second line for every family: it
// is read from the page. The rows measured below are those of published pages.
test('crops each specimen to its first two lines, read from the page', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const img = page.getElementById('fx-c-img-Lexend');
  assert.equal(img.tag, 'img');
  assert.equal(img.crossOrigin, true, 'asked for with CORS, so that its pixels can be read');
  assert.equal(page.elements.has('fx-c-img-WPSuperlegible'), false, 'no 14 pt page, no specimen');
  const box = { className: 'fx-specimen', style: { set: [], setProperty(name, value) { this.set.push([name, value]); } } };
  img.parentNode = box;
  Object.assign(img, { naturalWidth: 480, naturalHeight: 800 });
  const crop = (bands, options) => {
    page.canvas = fakeCanvas(bands, options);
    const before = box.style.set.length;
    img.onload.call(img);
    return box.style.set.length > before ? box.style.set[box.style.set.length - 1] : null;
  };

  // Two lines, then the next paragraph: the crop ends in the blank between.
  assert.deepEqual(crop([[17, 43], [49, 75], [97, 123]]), ['--fx-crop', '17.9%']);
  // Only the top of the page is read, unscaled.
  const [image, sx, sy, sw, sh, dx, dy, dw, dh] = page.canvas.drawn;
  assert.equal(image, img);
  assert.deepEqual([sx, sy, dx, dy], [0, 0, 0, 0]);
  assert.deepEqual([sw, sh], [dw, dh]);
  assert.equal(sw, page.canvas.width);
  assert.ok(sh <= img.naturalHeight);
  assert.equal(box.className, 'fx-specimen fx-fitted');
  // A wide line pitch: the blank between the two lines is not the end of them.
  assert.deepEqual(crop([[26, 54], [70, 98], [134, 162]]), ['--fx-crop', '22.7%']);
  // Lines whose ink touches (a tall face): the first blank after two lines' worth.
  assert.deepEqual(crop([[15, 73], [89, 225]]), ['--fx-crop', '17.0%']);
  // A pangram in three lines ends after the third, in blank paper.
  assert.deepEqual(crop([[15, 44], [47, 74], [79, 105], [127, 153]]), ['--fx-crop', '24.2%']);
  // Ink is what stands out from the paper, whatever either is.
  assert.deepEqual(crop([[17, 43], [49, 75], [97, 123]], { paper: 200, ink: 40 }), ['--fx-crop', '17.9%']);
  assert.equal(box.className, 'fx-specimen fx-fitted', 'fitted once');

  // Nothing to read the crop from: the default stays.
  assert.equal(crop([]), null);
  page.canvas = null;   // no canvas, tainted pixels, a broken image
  const before = box.style.set.length;
  img.onload.call(img);
  assert.equal(box.style.set.length, before);
  assert.equal(box.className, 'fx-specimen fx-fitted');

  // A host without CORS headers refuses the first load: the image is asked
  // for again the plain way, once, and keeps the default crop.
  const plain = page.getElementById('fx-c-img-Cartilla');
  const url = 'https://raw.githubusercontent.com/example/cp-fonts/main/previews/Cartilla-14.png';
  let loads = 0;
  Object.defineProperty(plain, 'src', { get: () => url, set: (value) => { loads++; assert.equal(value, url); } });
  plain.onerror.call(plain);
  assert.equal(plain.crossOrigin, false);
  assert.equal(loads, 1);
  plain.onerror.call(plain);
  assert.equal(loads, 1, 'not a loop');
});

// Every reader row, in the order they are painted.
function readerRows(page) {
  return [...page.elements.keys()].filter((id) => id.startsWith('fx-r-row-')).map((id) => id.slice('fx-r-row-'.length));
}

test('shows what is on the reader, with the reading font in words', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // The built-in font first, then what the reader lists, in its order: the
  // families the catalogue knows, then the ones it does not.
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  assert.equal(page.elements.has('fx-replace-all'), false, 'one family to replace gets its own button, not all of them');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');

  // The reading font carries the words, where a Use button would be.
  const lexend = page.getElementById('fx-r-row-Lexend').innerHTML;
  assert.match(lexend, /<strong>Lexend<\/strong>/);
  assert.match(lexend, /12 · 14 pt/);
  assert.match(page.getElementById('fx-r-actions-Lexend').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.elements.has('fx-r-use-Lexend'), false);
  assert.equal(page.getElementById('fx-r-remove-Lexend').tag, 'button');
  for (const id of ['fx-r-msgrow-Lexend', 'fx-r-msg-Lexend']) assert.equal(page.elements.has(id), true, id + ' is not painted');
  assert.equal(page.getElementById('fx-r-msg-Lexend').tag, 'span');

  // The built-in font: no specimen, no sizes, no Remove; the way back to it.
  const builtin = page.getElementById('fx-r-row-builtin').innerHTML;
  assert.match(builtin, /<strong>Built-in font<\/strong>/);
  assert.doesNotMatch(builtin, /<img|pt</);
  assert.equal(page.getElementById('fx-r-use-builtin').tag, 'button');
  assert.equal(page.getElementById('fx-r-use-builtin').textContent, 'Use');
  assert.equal(page.elements.has('fx-r-remove-builtin'), false);
  for (const id of ['fx-r-msgrow-builtin', 'fx-r-msg-builtin']) assert.equal(page.elements.has(id), true, id + ' is not painted');

  // A catalogue family is shown under its title.
  assert.match(page.getElementById('fx-r-row-WPCharter').innerHTML, /<strong>Charter \(XCharter\)<\/strong>/);
  assert.equal(page.getElementById('fx-r-use-WPCharter').textContent, 'Use');

  // A family the catalogue renamed: the new family's title and page, the sizes
  // it has on the reader, the line that says so, and Replace.
  const andika = page.getElementById('fx-r-row-Andika').innerHTML;
  assert.match(andika, /<strong>Cartilla<\/strong>/);
  assert.match(andika, /src="https:\/\/raw\.githubusercontent\.com\/example\/cp-fonts\/main\/previews\/Cartilla-14\.png"/);
  assert.match(andika, /6 · 12 · 14 · 16 · 18 pt/);
  assert.match(andika, /Installed as Andika; the catalogue calls it Cartilla\./);
  assert.equal(page.getElementById('fx-r-replace-Andika').textContent, 'Replace');
  assert.equal(page.getElementById('fx-r-remove-Andika').tag, 'button');

  // One the catalogue does not list: its reader name, no page, Remove.
  const mine = page.getElementById('fx-r-row-MyFont').innerHTML;
  assert.match(mine, /<strong>MyFont<\/strong>/);
  assert.match(mine, /14 pt/);
  assert.doesNotMatch(mine, /<img/);
  assert.match(mine, /Not in this catalogue\./);
  assert.equal(page.elements.has('fx-r-replace-MyFont'), false);
  assert.equal(page.getElementById('fx-r-remove-MyFont').tag, 'button');
});

test('lists what the catalogue knows before what it does not', async () => {
  const h = makeHarness();
  h.state.installedFamilies = [
    { name: 'Zeta', sizes: [12], files: [] },
    { name: 'MyFont', sizes: [14], files: [] },
    { name: 'WPCharter', sizes: [12], files: [] },
    { name: 'Andika', sizes: [12], files: [] },
    { name: 'Lexend', sizes: [12], files: [] },
  ];
  await open(h);
  // The catalogue's families (the renamed one among them) come first; each
  // group keeps the order the reader lists it in.
  assert.deepEqual(readerRows(h.page), ['builtin', 'WPCharter', 'Andika', 'Lexend', 'Zeta', 'MyFont']);
});

test('says so when nothing is installed', async () => {
  const h = makeHarness();
  h.state.installedFamilies = [];
  await open(h);
  const page = h.page;
  assert.match(page.getElementById('fx-reader').innerHTML, /Nothing installed yet\. Add a font below\./);
  assert.deepEqual(readerRows(page), []);
  assert.equal(page.getElementById('fx-summary').textContent, '0 of 128 families in use');
});

test('maps a family the catalogue renamed to its new name', async () => {
  const catalog = { ...CATALOG, families: CATALOG.families.map((f) => (f.name === 'Cartilla' ? { ...f, previousNames: ['Andika', 'Lato'] } : f)) };
  const h = makeHarness({ catalog });
  h.state.installedFamilies.push({ name: 'Lato', sizes: [12], files: [] });
  await open(h);
  const page = h.page;
  for (const old of ['Andika', 'Lato']) {
    const row = page.getElementById('fx-r-row-' + old).innerHTML;
    assert.match(row, new RegExp('Installed as ' + old + '; the catalogue calls it Cartilla\\.'), old);
    assert.equal(page.getElementById('fx-r-replace-' + old).textContent, 'Replace', old);
    assert.equal(page.getElementById('fx-r-remove-' + old).tag, 'button', old);
  }
  // Two to replace: one button for both, under the section title.
  assert.equal(page.getElementById('fx-replace-all').textContent, 'Replace all');
  assert.match(page.getElementById('fx-reader').innerHTML, /^<p class="fx-msgrow"><button[^>]* id="fx-replace-all">Replace all<\/button><\/p>/);
  assert.equal(page.getElementById('fx-summary').textContent, '5 of 128 families in use');
});

test('reports an unreachable reader and retries', async () => {
  const h = makeHarness({ fail: { fontsReject: true } });
  await open(h);
  const page = h.page;
  assert.match(page.getElementById('fx-reader').innerHTML, /Couldn't read the reader's fonts\./);
  assert.equal(page.getElementById('fx-retry-reader').tag, 'button');
  assert.deepEqual(readerRows(page), []);
  // The catalogue is another matter: it lists as before.
  assert.equal(page.getElementById('fx-count').textContent, '49 families');
  assertRow(page, 'fx-c-', 'Lexend', PTS);
  h.fail.fontsReject = false;
  await page.getElementById('fx-retry-reader').onclick();
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  assert.equal(page.elements.has('fx-retry-reader'), false);
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
});

// The setting names a family. One that is not on the reader (the firmware's
// own default, "Noto Serif", after a family was removed by hand), an empty
// value and no such setting all mean the built-in font.
test('reads the reading font from settings.json', async () => {
  const reading = async (sdFontFamilyName) => {
    const h = makeHarness();
    if (sdFontFamilyName === null) delete h.state.settings.sdFontFamilyName;
    else h.state.settings.sdFontFamilyName = sdFontFamilyName;
    await open(h);
    const page = h.page;
    const words = (name) => page.getElementById('fx-r-actions-' + name).innerHTML.indexOf('Reading font') >= 0;
    return [words('builtin'), words('WPCharter'), page.elements.has('fx-r-use-builtin'), page.elements.has('fx-r-use-WPCharter')];
  };
  assert.deepEqual(await reading('WPCharter'), [false, true, true, false], 'an installed family');
  assert.deepEqual(await reading('Noto Serif'), [true, false, false, true], 'a family that is not on the reader');
  assert.deepEqual(await reading(''), [true, false, false, true], 'empty');
  assert.deepEqual(await reading(null), [true, false, false, true], 'no such setting');
});

test('cannot say which font reads without the settings file', async () => {
  const h = makeHarness({ fail: { settingsFile: true } });
  await open(h);
  assert.match(h.page.getElementById('fx-reader').innerHTML, /Couldn't read the reader's fonts\./);
  h.fail.settingsFile = false;
  await h.page.getElementById('fx-retry-reader').onclick();
  assert.deepEqual(readerRows(h.page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  assert.match(h.page.getElementById('fx-r-actions-Lexend').innerHTML, /Reading font/);
});

test('summarises families in use and warns near the limit', async () => {
  const summaryOf = async (count, maxFamilies) => {
    const h = makeHarness({ maxFamilies });
    h.state.installedFamilies = Array.from({ length: count }, (_, i) => ({ name: 'Family' + String(i + 1).padStart(3, '0'), sizes: [12], files: [] }));
    await open(h);
    return h.page.getElementById('fx-summary').textContent;
  };
  assert.equal(await summaryOf(3, 128), '3 of 128 families in use');
  assert.equal(await summaryOf(119, 128), '119 of 128 families in use', 'nine left: nothing to warn about');
  assert.equal(await summaryOf(120, 128), '120 of 128 families in use. 8 families left.');
  assert.equal(await summaryOf(127, 128), '127 of 128 families in use. 1 family left.');
  assert.equal(await summaryOf(128, 128), '128 of 128 families in use. The limit is reached: remove a family first.');
  assert.equal(await summaryOf(130, 128), '130 of 128 families in use. The limit is reached: remove a family first.');
  // A reader that reports no limit.
  assert.equal(await summaryOf(4, 0), '4 families installed');
  assert.equal(await summaryOf(1, 0), '1 family installed');
});

// The sizes box of a catalogue row: what is ticked, its summary, its primary
// button, and what ticking a box does.
const boxIs = (page, name, pt) => page.getElementById('fx-c-size-' + name + '-' + pt).checked;
const ticked = (page, name, sizes) => sizes.filter((pt) => boxIs(page, name, pt));
const summaryOf = (page, name) => page.getElementById('fx-c-sizesum-' + name).textContent;
const primaryOf = (page, name) => {
  const button = page.getElementById('fx-c-install-' + name);
  return [button.textContent, button.disabled];
};
async function tick(page, name, pt, on) {
  const box = page.getElementById('fx-c-size-' + name + '-' + pt);
  box.checked = on;
  await box.onchange.call(box);
}
const pickChip = (page, key) => page.getElementById('fx-chip-' + key).onchange.call(page.getElementById('fx-chip-' + key));

test('selects the reader sizes by default and keeps the choice across filtering', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // 12, 14, 16 and 18 pt: the sizes the reader can offer from a family.
  assert.deepEqual(ticked(page, 'Lexend', PTS), [12, 14, 16, 18]);
  assert.equal(summaryOf(page, 'Lexend'), '12 14 16 18 pt · 560 KB');
  // All: every size the family has.
  await page.getElementById('fx-c-preset-all-Lexend').onclick();
  assert.deepEqual(ticked(page, 'Lexend', PTS), PTS);
  assert.equal(summaryOf(page, 'Lexend'), '6 12 14 16 18 pt · 600 KB');
  // A box unticked drops its size.
  await tick(page, 'Lexend', 6, false);
  assert.equal(summaryOf(page, 'Lexend'), '12 14 16 18 pt · 560 KB');
  // The choice outlives a repaint.
  await page.getElementById('fx-c-preset-all-Lexend').onclick();
  await pickChip(page, 'mono');
  assert.equal(page.elements.has('fx-c-row-Lexend'), false);
  await pickChip(page, 'all');
  assert.deepEqual(ticked(page, 'Lexend', PTS), PTS, 'the choice survives filtering');
  assert.equal(summaryOf(page, 'Lexend'), '6 12 14 16 18 pt · 600 KB');
  // Reader is the way back to the default.
  await page.getElementById('fx-c-preset-reader-Lexend').onclick();
  assert.deepEqual(ticked(page, 'Lexend', PTS), [12, 14, 16, 18]);
  // A box left open does not close on a repaint.
  const sizes = page.getElementById('fx-c-sizes-Lexend');
  sizes.open = true;
  sizes.ontoggle.call(sizes);
  await pickChip(page, 'reading');
  assert.equal(page.getElementById('fx-c-sizes-Lexend').open, true, 'still open after filtering');
  await page.getElementById('fx-more').onclick();
  assert.equal(page.getElementById('fx-c-sizes-Lexend').open, true, 'still open after Show 40 more');
  const again = page.getElementById('fx-c-sizes-Lexend');
  again.open = false;
  again.ontoggle.call(again);
  await pickChip(page, 'all');
  assert.equal(page.getElementById('fx-c-sizes-Lexend').open, false, 'and it stays closed once closed');
});

test('labels the primary button install, add sizes or installed', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // Nothing of it on the reader.
  assert.deepEqual(primaryOf(page, 'WPMono'), ['Install', false]);
  assert.equal(page.elements.has('fx-c-remove-WPMono'), false, 'Remove only once something is there');
  assert.equal(page.getElementById('fx-c-state-WPMono').textContent, '');
  // 12 and 14 pt are on the reader; the Reader set adds 16 and 18.
  assert.deepEqual(primaryOf(page, 'Lexend'), ['Add 2 sizes', false]);
  assert.equal(page.getElementById('fx-c-remove-Lexend').tag, 'button');
  assert.equal(page.getElementById('fx-c-state-Lexend').textContent, 'Reading font');
  assert.equal(page.getElementById('fx-c-state-WPCharter').textContent, 'Installed: 12 · 14 pt');
  await tick(page, 'Lexend', 16, false);
  await tick(page, 'Lexend', 18, false);
  assert.deepEqual(primaryOf(page, 'Lexend'), ['Installed', true]);
  assert.equal(summaryOf(page, 'Lexend'), '12 14 pt · 200 KB');
  await tick(page, 'Lexend', 6, true);
  assert.deepEqual(primaryOf(page, 'Lexend'), ['Add 1 size', false]);
  // Nothing chosen: said so, and nothing to press.
  await tick(page, 'Lexend', 6, false);
  await tick(page, 'Lexend', 12, false);
  await tick(page, 'Lexend', 14, false);
  assert.deepEqual(primaryOf(page, 'Lexend'), ['Choose a size', true]);
  assert.equal(summaryOf(page, 'Lexend'), 'No size');
});

test('disables install at the family limit and says why', async () => {
  const h = makeHarness();
  h.state.installedFamilies = h.state.installedFamilies.concat(
    Array.from({ length: 124 }, (_, i) => ({ name: 'Family' + String(i + 1).padStart(3, '0'), sizes: [12], files: [] })));
  await open(h);
  assert.deepEqual(primaryOf(h.page, 'WPMono'), ['Family limit reached', true]);
  // A top-up is not a new family.
  assert.deepEqual(primaryOf(h.page, 'Lexend'), ['Add 2 sizes', false]);
});

test('offers every size of a family that has none of the reader set', async () => {
  const odd = {
    name: 'Odd', title: 'Odd', description: 'Odd, rasterized.', license: 'OFL', group: 'Reading',
    licenseUrl: RAW + 'licenses/Odd-OFL.txt', styles: ['regular'], sizes: [6, 8],
    files: [{ name: 'Odd_6.cpfont', pt: 6, size: 40960, crc32: 1 }, { name: 'Odd_8.cpfont', pt: 8, size: 81920, crc32: 2 }],
    previews: [], source: 'Unmodified Fonts/Odd',
  };
  const h = makeHarness({ catalog: { ...CATALOG, families: [odd].concat(CATALOG.families) } });
  await open(h);
  const page = h.page;
  assert.deepEqual(ticked(page, 'Odd', [6, 8]), [6, 8]);
  assert.equal(summaryOf(page, 'Odd'), '6 8 pt · 120 KB');
  assert.deepEqual(primaryOf(page, 'Odd'), ['Install', false]);
  await page.getElementById('fx-c-preset-reader-Odd').onclick();
  assert.deepEqual(ticked(page, 'Odd', [6, 8]), [6, 8], 'Reader has nothing of this family: all of it');
});

// What a catalogue row says in its message line.
const msgOf = (page, name) => page.getElementById('fx-c-msg-' + name).textContent;
// Lets one blocked download through, then waits for the next to be waiting.
async function step(h) {
  for (let i = 0; !h.sdWaiters.length; i++) {
    assert.ok(i < 400, 'no download started');
    await sleep(5);
  }
  h.sdWaiters.shift()();
  await settle(h);
}

test('installs in place: folder first, redirect fallback, registry refresh', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const row = page.getElementById('fx-c-row-WPMono');
  const neighbour = page.getElementById('fx-c-row-Cartilla');
  await page.getElementById('fx-c-install-WPMono').onclick();
  // Both folders first, before any file.
  assert.deepEqual(h.state.mkdirs.map((m) => [m.name, m.path, m.afterDownloads]),
    [['.fonts', '/', 0], ['WPMono', '/.fonts', 0]]);
  // The Reader set in the catalogue's order; each file asked for at the
  // catalogue's address first, then at the one the relay resolved it to.
  const files = ['WPMono_12.cpfont', 'WPMono_14.cpfont', 'WPMono_16.cpfont', 'WPMono_18.cpfont'];
  assert.deepEqual(h.state.downloads.map((d) => [d.url, d.dest]), files.flatMap((file) => [
    ['https://github.com/example/releases/download/fonts/' + file, '/.fonts/WPMono/' + file],
    ['https://objects.example.com/releases/download/fonts/' + file, '/.fonts/WPMono/' + file],
  ]));
  // One file goes back up through the fonts page, the smallest of them.
  assert.deepEqual(h.state.uploads, [{ family: 'WPMono', file: 'WPMono_12.cpfont' }]);
  // In place: the rows that were on the page are the ones still there.
  assert.equal(page.getElementById('fx-c-row-WPMono'), row);
  assert.equal(page.getElementById('fx-c-row-Cartilla'), neighbour);
  assert.equal(page.getElementById('fx-c-state-WPMono').textContent, 'Installed: 12 · 14 · 16 · 18 pt');
  assert.deepEqual(primaryOf(page, 'WPMono'), ['Installed', true]);
  assert.equal(page.getElementById('fx-c-remove-WPMono').tag, 'button');
  assert.match(msgOf(page, 'WPMono'), /^Installed in \d+ s\.$/);
  // On the reader too, and counted.
  assert.match(page.getElementById('fx-r-row-WPMono').innerHTML, /<strong>WP Mono<\/strong>/);
  assert.equal(page.getElementById('fx-r-sizes-WPMono').textContent, '12 · 14 · 16 · 18 pt');
  assert.equal(page.getElementById('fx-summary').textContent, '5 of 128 families in use');
  // The note outlives a repaint of the list.
  const note = msgOf(page, 'WPMono');
  await pickChip(page, 'reading');
  await pickChip(page, 'all');
  assert.equal(msgOf(page, 'WPMono'), note);
  assert.equal(page.getElementById('fx-c-do-WPMono-use').textContent, 'Use this font');
});

test('offers the Installed chip with the first family it lists', async () => {
  const h = makeHarness();
  // Only a family the catalogue does not know: nothing to filter by yet.
  h.state.installedFamilies = [{ name: 'MyFont', sizes: [14], files: [] }];
  await open(h);
  const page = h.page;
  assert.equal(page.elements.has('fx-chip-installed'), false);
  await page.getElementById('fx-c-install-WPMono').onclick();
  assert.equal(page.getElementById('fx-chip-installed').tag, 'input');
  assert.equal(page.getElementById('fx-summary').textContent, '2 of 128 families in use');
});

test('reports progress and the result in the row', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  h.blockSd = true;
  const installing = page.getElementById('fx-c-install-WPMono').onclick();
  await settle(h);
  assert.equal(msgOf(page, 'WPMono'), 'Downloading 1 of 4 · 0 B of 560 KB');
  // Nothing to press again while it runs.
  assert.deepEqual(primaryOf(page, 'WPMono'), ['Install', true]);
  await step(h);   // the catalogue's address: refused
  await step(h);   // the relay's: the first file arrives
  assert.equal(msgOf(page, 'WPMono'), 'Downloading 2 of 4 · 80 KB of 560 KB');
  h.releaseSd();
  await installing;
  assert.match(msgOf(page, 'WPMono'), /^Installed in \d+ s\.$/);
  assert.equal(page.getElementById('fx-c-do-WPMono-use').textContent, 'Use this font');
  assert.deepEqual(primaryOf(page, 'WPMono'), ['Installed', true]);
  assert.equal(page.getElementById('fx-c-remove-WPMono').disabled, false);

  // A family already on the reader: its row there waits too, and does not
  // move while the sizes arrive.
  const wpRow = page.getElementById('fx-r-row-WPCharter');
  h.blockSd = true;
  const topping = page.getElementById('fx-c-install-WPCharter').onclick();
  await settle(h);
  assert.equal(page.getElementById('fx-c-remove-WPCharter').disabled, true);
  assert.equal(page.getElementById('fx-r-remove-WPCharter').disabled, true);
  assert.equal(page.getElementById('fx-r-use-WPCharter').disabled, true);
  h.releaseSd();
  await topping;
  assert.equal(page.getElementById('fx-r-row-WPCharter'), wpRow, 'a top-up repaints no row');
  assert.equal(page.getElementById('fx-r-sizes-WPCharter').textContent, '12 · 14 · 16 · 18 pt');
  assert.equal(page.getElementById('fx-r-remove-WPCharter').disabled, false);

  // The reader could not be told about the family: the files are there, and
  // the row says what is left to do.
  const g = makeHarness({ fail: { upload: true } });
  await open(g);
  await g.page.getElementById('fx-c-install-WPMono').onclick();
  assert.match(msgOf(g.page, 'WPMono'), /^Installed in \d+ s\. Restart the reader to see it\.$/);
});

test('says what failed and offers Retry', async () => {
  const h = makeHarness({ fail: { fetchToSd: true } });
  await open(h);
  const page = h.page;
  await page.getElementById('fx-c-install-WPMono').onclick();
  assert.equal(msgOf(page, 'WPMono'), "Couldn't download WPMono_12.cpfont (HTTP 502). Nothing was installed.");
  assert.equal(page.getElementById('fx-c-do-WPMono-retry').textContent, 'Retry');
  // The folder the attempt made goes with it: one delete.
  assert.deepEqual(h.state.deletes, ['WPMono']);
  assert.equal(page.elements.has('fx-r-row-WPMono'), false);
  assert.equal(page.getElementById('fx-c-state-WPMono').textContent, '');
  assert.deepEqual(primaryOf(page, 'WPMono'), ['Install', false]);
  assert.equal(page.elements.has('fx-c-remove-WPMono'), false, 'and still nothing to remove');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
  // The note outlives a repaint of the list.
  const said = msgOf(page, 'WPMono');
  await pickChip(page, 'reading');
  await pickChip(page, 'all');
  assert.equal(msgOf(page, 'WPMono'), said);
  assert.equal(page.getElementById('fx-c-do-WPMono-retry').textContent, 'Retry');
  // Retry goes again, with the sizes chosen by then, and offers nothing while
  // it runs.
  h.fail.fetchToSd = false;
  await tick(page, 'WPMono', 18, false);
  h.blockSd = true;
  const retrying = page.getElementById('fx-c-do-WPMono-retry').onclick();
  await settle(h);
  assert.equal(page.elements.has('fx-c-do-WPMono-retry'), false);
  assert.equal(msgOf(page, 'WPMono'), 'Downloading 1 of 3 · 0 B of 360 KB');
  h.releaseSd();
  await retrying;
  assert.match(msgOf(page, 'WPMono'), /^Installed in \d+ s\.$/);
  assert.deepEqual(h.state.downloads.map((d) => d.dest.split('/').pop()), [
    'WPMono_12.cpfont', 'WPMono_12.cpfont',
    'WPMono_12.cpfont', 'WPMono_12.cpfont', 'WPMono_14.cpfont', 'WPMono_14.cpfont', 'WPMono_16.cpfont', 'WPMono_16.cpfont',
  ]);
  assert.equal(page.elements.has('fx-c-do-WPMono-retry'), false);
  assert.equal(page.getElementById('fx-c-state-WPMono').textContent, 'Installed: 12 · 14 · 16 pt');

  // A top-up that fails at its first file keeps what was there, and says how much.
  const g = makeHarness({ fail: { downloadFile: /Lexend_16\.cpfont$/ } });
  await open(g);
  const p2 = g.page;
  await p2.getElementById('fx-c-install-Lexend').onclick();
  assert.equal(msgOf(p2, 'Lexend'), "Couldn't download Lexend_16.cpfont (HTTP 502). 2 sizes are in place.");
  assert.equal(p2.getElementById('fx-c-do-Lexend-retry').textContent, 'Retry');
  assert.deepEqual(g.state.deletes, [], 'an installed family is never deleted over a failed top-up');
  assert.equal(p2.getElementById('fx-r-sizes-Lexend').textContent, '12 · 14 pt');
  assert.deepEqual(primaryOf(p2, 'Lexend'), ['Add 2 sizes', false]);

  // One that fails after a file arrived: that size stays, on the reader's row too.
  const k = makeHarness({ fail: { downloadFile: /Lexend_18\.cpfont$/ } });
  await open(k);
  const p3 = k.page;
  await p3.getElementById('fx-c-install-Lexend').onclick();
  assert.equal(msgOf(p3, 'Lexend'), "Couldn't download Lexend_18.cpfont (HTTP 502). 3 sizes are in place.");
  assert.equal(p3.getElementById('fx-r-sizes-Lexend').textContent, '12 · 14 · 16 pt');
  assert.deepEqual(primaryOf(p3, 'Lexend'), ['Add 1 size', false]);
});

// The catalogue's list does not wait for the reader's: its Install buttons
// are there while /api/fonts is still on its way, and there all the same when
// it failed. Without that list the panel cannot tell a family that was on the
// card all along from one it has just begun, so a failed install takes
// nothing off: what it does not know, it does not undo.
test('takes nothing off over a failed install while the reader was not read', async () => {
  const failing = { downloadFile: /WPCharter_16\.cpfont$/ };
  // The reader has WPCharter (12 and 14 pt), and its list could not be read.
  const h = makeHarness({ fail: { fonts: true, ...failing } });
  await open(h);
  const page = h.page;
  assert.match(page.getElementById('fx-reader').innerHTML, /Couldn't read the reader's fonts\./);
  assert.deepEqual(primaryOf(page, 'WPCharter'), ['Install', false], 'the row knows nothing of it, and offers the install');
  await page.getElementById('fx-c-install-WPCharter').onclick();
  assert.deepEqual(h.state.deletes, [], 'the family stays on the card');
  assert.deepEqual(h.state.installedFamilies.find((f) => f.name === 'WPCharter').sizes, [12, 14], 'as it was');
  assert.equal(msgOf(page, 'WPCharter'),
    "Couldn't download WPCharter_16.cpfont (HTTP 502). Nothing was taken off the card (the reader's fonts were not read). 2 sizes arrived.");
  assert.equal(page.getElementById('fx-c-do-WPCharter-retry').textContent, 'Retry');

  // The list still on its way: the section is a skeleton, the list is painted.
  const k = makeHarness({ fail: failing });
  k.hold = (url) => url.startsWith('/api/fonts');
  const { render } = await loadPlugin({ document: k.page, fetch: k.fetch, FormData: k.FormData, Blob: k.Blob });
  render(k.page.container, k.api);
  for (let i = 0; !k.page.elements.has('fx-c-install-WPCharter'); i++) {
    assert.ok(i < 400, 'the list never painted');
    await sleep(5);
  }
  assert.match(k.page.getElementById('fx-reader').innerHTML, /fx-skeleton/);
  const installing = k.page.getElementById('fx-c-install-WPCharter').onclick();
  for (let i = 0; !k.state.deletes.length && !msgOf(k.page, 'WPCharter'); i++) {
    assert.ok(i < 400, 'the install neither took off nor ended');
    await sleep(5);
  }
  try {
    assert.deepEqual(k.state.deletes, [], 'the family stays on the card');
    assert.equal(msgOf(k.page, 'WPCharter'),
      "Couldn't download WPCharter_16.cpfont (HTTP 502). Nothing was taken off the card (the reader's fonts were not read). 2 sizes arrived.");
  } finally {
    k.release();
  }
  await installing;
  assert.deepEqual(k.state.installedFamilies.find((f) => f.name === 'WPCharter').sizes, [12, 14], 'as it was');

  // With the list read, a family the reader did not have is taken off whole
  // when its install fails, as before.
  const g = makeHarness({ fail: { downloadFile: /WPMono_16\.cpfont$/ } });
  await open(g);
  await g.page.getElementById('fx-c-install-WPMono').onclick();
  assert.equal(msgOf(g.page, 'WPMono'), "Couldn't download WPMono_16.cpfont (HTTP 502). Nothing was installed.");
  assert.deepEqual(g.state.deletes, ['WPMono']);
  assert.equal(g.page.elements.has('fx-r-row-WPMono'), false);
});

test('keeps the keyboard where it was working', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // Pressed from the keyboard: the row holds the focus while its buttons are
  // disabled, and the next step has it at the end.
  const install = page.getElementById('fx-c-install-WPMono');
  page.activeElement = install;
  install.matches = () => true;
  h.blockSd = true;
  const installing = install.onclick();
  await settle(h);
  assert.equal(page.focused[page.focused.length - 1], 'fx-c-row-WPMono');
  h.releaseSd();
  await installing;
  assert.equal(page.focused[page.focused.length - 1], 'fx-c-do-WPMono-use');
  // Clicked with a mouse: nothing moves.
  const g = makeHarness();
  await open(g);
  const button = g.page.getElementById('fx-c-install-Cartilla');
  g.page.activeElement = button;
  button.matches = () => false;
  await button.onclick();
  assert.deepEqual(g.page.focused, []);
});

test('a specimen painted again keeps the crop read the first time', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const img = page.getElementById('fx-c-img-Lexend');
  Object.assign(img, { naturalWidth: 480, naturalHeight: 800 });
  page.canvas = fakeCanvas([[17, 43], [49, 75], [97, 123]]);
  img.onload.call(img);
  assert.deepEqual(img.parentNode.style.set, [['--fx-crop', '17.9%']]);
  // Painted again: fitted from the start, with the same crop.
  await pickChip(page, 'reading');
  await pickChip(page, 'all');
  const again = page.getElementById('fx-c-img-Lexend');
  assert.match(again.parentNode.className, /fx-fitted/);
  assert.deepEqual(again.parentNode.style.set, [['--fx-crop', '17.9%']]);
});

// What a reader row says in its message line.
const saidIn = (page, name) => page.getElementById('fx-r-msg-' + name).textContent;
const buttonsIn = (page, prefix, name) => [...page.elements.keys()].filter((id) => id.startsWith(prefix + 'do-' + name + '-'));

test('removes at once and leaves a way back', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-remove-WPCharter').onclick();
  assert.deepEqual(h.state.deletes, ['WPCharter']);
  // Its row is now a line with what happened and the way back, where the row was.
  assert.match(page.getElementById('fx-r-row-WPCharter').className, /fx-gone/);
  assert.equal(saidIn(page, 'WPCharter'), 'Removed WPCharter.');
  assert.equal(page.getElementById('fx-r-do-WPCharter-reinstall').textContent, 'Reinstall');
  assert.equal(page.elements.has('fx-r-actions-WPCharter'), false);
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  // The catalogue row knows.
  assert.deepEqual(primaryOf(page, 'WPCharter'), ['Install', false]);
  assert.equal(page.elements.has('fx-c-remove-WPCharter'), false);
  assert.equal(page.getElementById('fx-c-state-WPCharter').textContent, '');
  assert.equal(page.getElementById('fx-summary').textContent, '3 of 128 families in use');
  // The way back: the Reader set, and the row is a row again.
  await page.getElementById('fx-r-do-WPCharter-reinstall').onclick();
  assert.deepEqual(h.state.downloads.map((d) => d.dest.split('/').pop()).filter((f, i, all) => all.indexOf(f) === i),
    ['WPCharter_12.cpfont', 'WPCharter_14.cpfont', 'WPCharter_16.cpfont', 'WPCharter_18.cpfont']);
  assert.equal(page.getElementById('fx-r-sizes-WPCharter').textContent, '12 · 14 · 16 · 18 pt');
  assert.equal(page.getElementById('fx-r-remove-WPCharter').tag, 'button');
  assert.doesNotMatch(page.getElementById('fx-r-row-WPCharter').className, /fx-gone/);
  assert.match(saidIn(page, 'WPCharter'), /^Installed in \d+ s\.$/);
  assert.equal(page.getElementById('fx-c-state-WPCharter').textContent, 'Installed: 12 · 14 · 16 · 18 pt');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
  assert.deepEqual(primaryOf(page, 'WPCharter'), ['Installed', true]);

  // A family the catalogue does not list: nothing fails silently, and there is
  // no way back to offer.
  h.fail.delete = true;
  await page.getElementById('fx-r-remove-MyFont').onclick();
  assert.equal(saidIn(page, 'MyFont'), "Couldn't remove MyFont (delete failed (500)).");
  assert.equal(page.getElementById('fx-r-remove-MyFont').tag, 'button', 'the row stays');
  assert.equal(page.getElementById('fx-r-sizes-MyFont').textContent, '14 pt');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
  h.fail.delete = false;
  await page.getElementById('fx-r-remove-MyFont').onclick();
  assert.equal(saidIn(page, 'MyFont'), 'Removed MyFont.');
  assert.match(page.getElementById('fx-r-row-MyFont').className, /fx-gone/);
  assert.deepEqual(buttonsIn(page, 'fx-r-', 'MyFont'), []);
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  assert.equal(page.getElementById('fx-summary').textContent, '3 of 128 families in use');

  // Under the Installed chip the row leaves the list with the family.
  await pickChip(page, 'installed');
  assertRow(page, 'fx-c-', 'WPCharter');
  await page.getElementById('fx-r-remove-WPCharter').onclick();
  assert.equal(page.elements.has('fx-c-row-WPCharter'), false);
  assertRow(page, 'fx-c-', 'Lexend');
});

test('asks before removing the reading font', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-remove-Lexend').onclick();
  assert.deepEqual(h.state.deletes, [], 'nothing deleted yet');
  assert.equal(saidIn(page, 'Lexend'), 'Lexend is your reading font. Remove it anyway?');
  assert.equal(page.getElementById('fx-r-do-Lexend-confirm').textContent, 'Remove anyway');
  assert.equal(page.getElementById('fx-r-do-Lexend-keep').textContent, 'Keep');
  // Keep clears the line.
  await page.getElementById('fx-r-do-Lexend-keep').onclick();
  assert.equal(saidIn(page, 'Lexend'), '');
  assert.deepEqual(buttonsIn(page, 'fx-r-', 'Lexend'), []);
  assert.equal(page.getElementById('fx-c-state-Lexend').textContent, 'Reading font');
  // Asked again: confirmed.
  await page.getElementById('fx-r-remove-Lexend').onclick();
  await page.getElementById('fx-r-do-Lexend-confirm').onclick();
  assert.deepEqual(h.state.deletes, ['Lexend']);
  assert.equal(saidIn(page, 'Lexend'), 'Removed Lexend.');
  assert.equal(page.getElementById('fx-r-do-Lexend-reinstall').textContent, 'Reinstall');
  // The built-in font reads now.
  assert.match(page.getElementById('fx-r-actions-builtin').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.elements.has('fx-r-use-builtin'), false);
  assert.equal(page.getElementById('fx-c-state-Lexend').textContent, '');
  assert.deepEqual(primaryOf(page, 'Lexend'), ['Install', false]);
  assert.equal(page.getElementById('fx-summary').textContent, '3 of 128 families in use');

  // From the catalogue's row: asked there, answered there.
  const g = makeHarness();
  g.state.settings = { fontPointSize: 12, sdFontFamilyName: 'WPCharter' };
  await open(g);
  const p2 = g.page;
  await p2.getElementById('fx-c-remove-WPCharter').onclick();
  assert.deepEqual(g.state.deletes, []);
  assert.equal(msgOf(p2, 'WPCharter'), 'WPCharter is your reading font. Remove it anyway?');
  assert.equal(p2.getElementById('fx-c-do-WPCharter-confirm').textContent, 'Remove anyway');
  await p2.getElementById('fx-c-do-WPCharter-confirm').onclick();
  assert.deepEqual(g.state.deletes, ['WPCharter']);
  assert.equal(msgOf(p2, 'WPCharter'), 'Removed WPCharter.');
  assert.equal(p2.getElementById('fx-c-do-WPCharter-reinstall').textContent, 'Reinstall');
  assert.equal(p2.elements.has('fx-r-row-WPCharter'), false, 'no row left above to carry it');
  assert.match(p2.getElementById('fx-r-actions-builtin').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
});

test('keeps the keyboard safe around Remove', async () => {
  // The question: the safe answer has the focus, and Keep hands it back.
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const remove = page.getElementById('fx-r-remove-Lexend');
  page.activeElement = remove;
  remove.matches = () => true;
  await remove.onclick();
  assert.equal(page.focused[page.focused.length - 1], 'fx-r-do-Lexend-keep');
  await page.getElementById('fx-r-do-Lexend-keep').onclick();
  assert.equal(page.focused[page.focused.length - 1], 'fx-r-remove-Lexend');
  // A removal: the row while it runs, the way back at the end.
  const g = makeHarness();
  await open(g);
  const button = g.page.getElementById('fx-r-remove-WPCharter');
  g.page.activeElement = button;
  button.matches = () => true;
  g.block = true;
  const removing = button.onclick();
  await sleep(30);
  assert.equal(g.page.focused[g.page.focused.length - 1], 'fx-r-row-WPCharter');
  assert.equal(g.page.getElementById('fx-c-remove-WPCharter').disabled, true);
  g.release();
  await removing;
  assert.equal(g.page.focused[g.page.focused.length - 1], 'fx-r-do-WPCharter-reinstall');
});

// A family has two rows, one in each section, and what is done in one the
// other says: a note that told of the family as it was is taken off the other
// row, and nothing is offered from it.
test('keeps what a family\'s two rows say of it true', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // Put in from the list, taken off from above: the row in the list no longer
  // says it is installed, nor offers it as the reading font.
  await page.getElementById('fx-c-install-WPMono').onclick();
  assert.equal(page.getElementById('fx-c-do-WPMono-use').textContent, 'Use this font');
  const kept = page.getElementById('fx-c-do-WPMono-use').onclick;
  await page.getElementById('fx-r-remove-WPMono').onclick();
  assert.equal(msgOf(page, 'WPMono'), '');
  assert.deepEqual(buttonsIn(page, 'fx-c-', 'WPMono'), []);
  // A press kept from before does nothing: no setting is written for a family
  // the reader does not have.
  await kept();
  assert.deepEqual(h.state.writes, []);
  assert.deepEqual(h.state.settingsCalls, []);
  assert.equal(h.state.settings.sdFontFamilyName, 'Lexend');
  assert.equal(page.getElementById('fx-c-state-WPMono').textContent, '');

  // Taken off from above, put back from the list: the row above no longer says
  // it was removed, nor offers to put it back.
  await page.getElementById('fx-r-remove-WPCharter').onclick();
  assert.equal(page.getElementById('fx-r-do-WPCharter-reinstall').textContent, 'Reinstall');
  await page.getElementById('fx-c-install-WPCharter').onclick();
  assert.equal(saidIn(page, 'WPCharter'), '');
  assert.deepEqual(buttonsIn(page, 'fx-r-', 'WPCharter'), []);
  assert.equal(page.getElementById('fx-c-state-WPCharter').textContent, 'Installed: 12 · 14 · 16 · 18 pt');

  // A failed install, told in its row, is unsaid by a replace that brings the
  // family in.
  h.fail.downloadFile = /Cartilla_12\.cpfont$/;
  await page.getElementById('fx-c-install-Cartilla').onclick();
  assert.match(msgOf(page, 'Cartilla'), /^Couldn't download Cartilla_12\.cpfont/);
  assert.equal(page.getElementById('fx-c-do-Cartilla-retry').textContent, 'Retry');
  h.fail.downloadFile = null;
  await page.getElementById('fx-r-replace-Andika').onclick();
  assert.match(saidIn(page, 'Andika'), /^Replaced Andika with Cartilla\./);
  assert.equal(msgOf(page, 'Cartilla'), '');
  assert.deepEqual(buttonsIn(page, 'fx-c-', 'Cartilla'), []);

  // The built-in row's note goes when another family is chosen, as any row's
  // does; and a question left unanswered goes when the family it asks about
  // stops being the reading font.
  const g = makeHarness();
  await open(g);
  const p = g.page;
  await p.getElementById('fx-r-use-builtin').onclick();
  assert.equal(saidIn(p, 'builtin'), 'Built-in font. Restart the reader to apply.');
  await p.getElementById('fx-r-use-WPCharter').onclick();
  assert.equal(saidIn(p, 'builtin'), '');
  await p.getElementById('fx-c-remove-WPCharter').onclick();
  assert.equal(msgOf(p, 'WPCharter'), 'WPCharter is your reading font. Remove it anyway?');
  assert.equal(p.getElementById('fx-c-do-WPCharter-confirm').textContent, 'Remove anyway');
  await p.getElementById('fx-r-use-builtin').onclick();
  assert.equal(msgOf(p, 'WPCharter'), '');
  assert.equal(saidIn(p, 'WPCharter'), '');
  assert.deepEqual(buttonsIn(p, 'fx-c-', 'WPCharter'), []);
  assert.deepEqual(buttonsIn(p, 'fx-r-', 'WPCharter'), []);
  assert.deepEqual(g.state.deletes, []);
  assert.equal(p.getElementById('fx-c-state-WPCharter').textContent, 'Installed: 12 · 14 pt');
});

test('lets the other families in once one leaves the limit', async () => {
  const h = makeHarness();
  h.state.installedFamilies = h.state.installedFamilies.concat(
    Array.from({ length: 124 }, (_, i) => ({ name: 'Family' + String(i + 1).padStart(3, '0'), sizes: [12], files: [] })));
  await open(h);
  assert.deepEqual(primaryOf(h.page, 'WPMono'), ['Family limit reached', true]);
  await h.page.getElementById('fx-r-remove-WPCharter').onclick();
  assert.deepEqual(primaryOf(h.page, 'WPMono'), ['Install', false]);
  assert.equal(h.page.getElementById('fx-summary').textContent, '127 of 128 families in use. 1 family left.');
});

// The slot a family's name sits at in the font menu: the built-in font's, then
// the reader's families in its order.
const slotOf = (h, name) => 1 + h.state.installedFamilies.findIndex((f) => f.name === name);

test('switches the reading font live through /api/settings', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // Nothing is asked of /api/settings before a switch is asked for.
  assert.deepEqual(h.state.settingsCalls, []);
  const use = page.getElementById('fx-r-use-WPCharter');
  page.activeElement = use;
  use.matches = () => true;
  // The reader takes a moment to answer: the line says so, and nothing in
  // the row can be pressed again meanwhile.
  h.block = true;
  const switching = use.onclick();
  assert.equal(saidIn(page, 'WPCharter'), 'Switching…');
  assert.equal(page.getElementById('fx-r-use-WPCharter').disabled, true);
  assert.equal(page.getElementById('fx-r-remove-WPCharter').disabled, true);
  h.release();
  await switching;
  assert.equal(saidIn(page, 'WPCharter'), 'Reading font: WPCharter.');
  assert.equal(page.getElementById('fx-r-remove-WPCharter').disabled, false);
  assert.deepEqual(h.state.settingsCalls, [
    { method: 'GET' },
    { method: 'POST', body: { fontFamily: slotOf(h, 'WPCharter') } },
  ]);
  assert.equal(h.state.writes.length, 0, 'the file is not written');
  assert.equal(h.state.settings.sdFontFamilyName, 'WPCharter');
  assert.equal(saidIn(page, 'WPCharter'), 'Reading font: WPCharter.');
  assert.match(page.getElementById('fx-r-actions-WPCharter').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.elements.has('fx-r-use-WPCharter'), false);
  // The one that read before offers Use again.
  assert.equal(page.getElementById('fx-r-use-Lexend').tag, 'button');
  assert.equal(page.getElementById('fx-c-state-WPCharter').textContent, 'Reading font');
  assert.equal(page.getElementById('fx-c-state-Lexend').textContent, 'Installed: 12 · 14 pt');
  // The Use button that was pressed is gone: the focus stays in the row.
  assert.equal(page.focused[page.focused.length - 1], 'fx-r-remove-WPCharter');

  // "Use this font" after an install: the same, from the catalogue row.
  await page.getElementById('fx-c-install-WPMono').onclick();
  const thisFont = page.getElementById('fx-c-do-WPMono-use');
  page.activeElement = thisFont;
  thisFont.matches = () => true;
  await thisFont.onclick();
  assert.deepEqual(h.state.settingsCalls.slice(2), [
    { method: 'GET' },
    { method: 'POST', body: { fontFamily: slotOf(h, 'WPMono') } },
  ]);
  assert.equal(h.state.settings.sdFontFamilyName, 'WPMono');
  assert.equal(msgOf(page, 'WPMono'), 'Reading font: WPMono.');
  assert.equal(page.elements.has('fx-c-do-WPMono-use'), false);
  assert.equal(page.getElementById('fx-c-state-WPMono').textContent, 'Reading font');
  assert.match(page.getElementById('fx-r-actions-WPMono').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.getElementById('fx-r-use-WPCharter').tag, 'button');
  assert.equal(page.getElementById('fx-c-state-WPCharter').textContent, 'Installed: 12 · 14 pt');
  assert.equal(page.focused[page.focused.length - 1], 'fx-c-remove-WPMono');

  // The families that read before no longer do: their lines no longer say so.
  assert.equal(saidIn(page, 'WPCharter'), '');
  // Use from the reader's row: the "Use this font" the install left on the
  // catalogue row goes with it, the rest of that line stays.
  await page.getElementById('fx-c-install-WPSuperlegible').onclick();
  assert.equal(page.getElementById('fx-c-do-WPSuperlegible-use').tag, 'button');
  await page.getElementById('fx-r-use-WPSuperlegible').onclick();
  assert.equal(saidIn(page, 'WPSuperlegible'), 'Reading font: WPSuperlegible.');
  assert.match(msgOf(page, 'WPSuperlegible'), /^Installed in \d+ s\.$/);
  assert.equal(page.elements.has('fx-c-do-WPSuperlegible-use'), false);
  assert.equal(msgOf(page, 'WPMono'), '');
});

test('never posts the built-in slot or a guessed index', async () => {
  // Each case: the setting goes into the file instead, and the row says a
  // restart is needed.
  const throughTheFile = async (arrange, methods, after) => {
    const h = makeHarness();
    arrange(h);
    await open(h);
    if (after) after(h);
    await h.page.getElementById('fx-r-use-WPCharter').onclick();
    assert.deepEqual(h.state.settingsCalls.map((c) => c.method), methods, 'which requests were made');
    assert.equal(h.state.writes.length, 1, 'the file is written once');
    assert.equal(h.state.writes[0].path, '/.crosspoint/settings.json');
    assert.deepEqual(JSON.parse(h.state.writes[0].data), { fontPointSize: 12, sdFontFamilyName: 'WPCharter' });
    assert.equal(saidIn(h.page, 'WPCharter'), 'Reading font: WPCharter. Restart the reader to apply.');
    assert.match(h.page.getElementById('fx-r-actions-WPCharter').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  };
  // The name is not in the menu (a family the registry has not listed yet):
  // the fonts are asked for once and the menu again (the test with the
  // reader's own lazy registry holds the requests); then the file.
  await throughTheFile((h) => {
    h.settingsList = (list) => list.map((s) => (s.key === 'fontFamily' ? { ...s, options: ['Classic'] } : s));
  }, ['GET', 'GET']);
  // The name sits in the built-in font's slot: that slot is never posted.
  await throughTheFile((h) => {
    h.settingsList = (list) => list.map((s) => (s.key === 'fontFamily' ? { ...s, options: ['WPCharter'] } : s));
  }, ['GET']);
  // The menu is not in the list (the firmware skips a setting that does not
  // fit in its 512 bytes).
  await throughTheFile((h) => {
    h.settingsList = (list) => list.filter((s) => s.key !== 'fontFamily');
  }, ['GET']);
  // Said applied, and not.
  await throughTheFile((h) => { h.fail.settingsPost = 'apply0'; }, ['GET', 'POST']);
  // Said applied 0, with the file already naming the family (another page
  // wrote it): the reader has not taken it, whatever the file says.
  await throughTheFile((h) => { h.fail.settingsPost = 'apply0'; }, ['GET', 'POST'], (h) => {
    h.state.settings.sdFontFamilyName = 'WPCharter';
  });
  // Said applied, and the reader's own record names another family.
  await throughTheFile((h) => { h.fail.settingsApply = true; }, ['GET', 'POST']);
  // The list cannot be read (asked for, and refused).
  await throughTheFile((h) => { h.fail.settingsGet = true; }, ['GET']);
});

test('has the reader look at the card after an install or a removal', async () => {
  // CrossNext 2.1.0, seen in the emulator. An upload or a removal through the
  // web server only marks the reader's font registry, and the settings list,
  // the font menu, is made from what the registry knew: a family just
  // installed was not in the menu, and the switch fell to the file. Asked for
  // its fonts, the reader reads the card again at once, menu and all. (The
  // fonts it has loaded it swaps later, on its next screen, this ask or not.)
  // So the fonts are asked for once after either, before the line is said.
  const h = makeHarness({ lazyRegistry: true });
  await open(h);
  const boot = h.state.requests.length;
  await h.page.getElementById('fx-c-install-WPMono').onclick();
  assert.match(msgOf(h.page, 'WPMono'), /^Installed in \d+ s\.$/);
  const ofInstall = h.state.requests.slice(boot);
  assert.deepEqual(ofInstall.filter((u) => /^\/api\/fonts/.test(u)), ['/api/fonts/upload', '/api/fonts'],
    'the fonts are asked for once, after the upload that tells the reader');
  // The menu knows the family when the switch comes: one reading of it.
  const before = h.state.requests.length;
  await h.page.getElementById('fx-c-do-WPMono-use').onclick();
  assert.equal(msgOf(h.page, 'WPMono'), 'Reading font: WPMono.');
  assert.deepEqual(h.state.requests.slice(before).filter((u) => /^\/api\/(fonts|settings)/.test(u)),
    ['/api/settings', '/api/settings'], 'the menu once, then the POST');
  assert.deepEqual(h.state.settingsCalls, [{ method: 'GET' }, { method: 'POST', body: { fontFamily: slotOf(h, 'WPMono') } }]);
  assert.equal(h.state.writes.length, 0, 'the file is not written');

  // A removal tells the reader the same way: asked once after it, so that the
  // screen does not find the card changed under it when a book next draws.
  const from = h.state.requests.length;
  await h.page.getElementById('fx-r-remove-WPCharter').onclick();
  assert.equal(saidIn(h.page, 'WPCharter'), 'Removed WPCharter.');
  assert.deepEqual(h.state.requests.slice(from).filter((u) => /^\/api\/fonts/.test(u)), ['/api/fonts/delete', '/api/fonts']);
  assert.equal(h.state.knownFamilies.some((f) => f.name === 'WPCharter'), false, 'the reader knows it is gone');

  // When the reader was not told of the upload, asking does not make it know
  // the family: the switch asks once more all the same, then the setting goes
  // into the file.
  const g = makeHarness({ lazyRegistry: true, fail: { upload: true } });
  await open(g);
  await g.page.getElementById('fx-c-install-WPMono').onclick();
  assert.match(msgOf(g.page, 'WPMono'), /^Installed in \d+ s\. Restart the reader to see it\.$/);
  assert.equal(g.state.knownFamilies.some((f) => f.name === 'WPMono'), false);
  const at = g.state.requests.length;
  await g.page.getElementById('fx-c-do-WPMono-use').onclick();
  assert.equal(msgOf(g.page, 'WPMono'), 'Reading font: WPMono. Restart the reader to apply.');
  assert.deepEqual(g.state.requests.slice(at).filter((u) => /^\/api\/(fonts|settings)/.test(u)),
    ['/api/settings', '/api/fonts', '/api/settings']);
  assert.deepEqual(g.state.settingsCalls, [{ method: 'GET' }, { method: 'GET' }]);
  assert.equal(g.state.writes.length, 1);
});

test('goes back to the built-in font through the file', async () => {
  const h = makeHarness();
  h.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Lexend', showHiddenFiles: 1 };
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-use-builtin').onclick();
  assert.deepEqual(h.state.settingsCalls, [], 'the built-in slot is never posted');
  assert.equal(h.state.writes.length, 1);
  // The key is dropped; the rest of the file stays as it was.
  assert.deepEqual(JSON.parse(h.state.writes[0].data), { fontPointSize: 12, showHiddenFiles: 1 });
  assert.equal(saidIn(page, 'builtin'), 'Built-in font. Restart the reader to apply.');
  assert.match(page.getElementById('fx-r-actions-builtin').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.getElementById('fx-r-use-Lexend').tag, 'button');
  assert.equal(page.getElementById('fx-c-state-Lexend').textContent, 'Installed: 12 · 14 pt');
});

test('says when both paths fail', async () => {
  const h = makeHarness({ fail: { settingsGet: true, write: true } });
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-use-WPCharter').onclick();
  assert.equal(saidIn(page, 'WPCharter'), "Couldn't set the reading font (write failed).");
  assert.equal(page.getElementById('fx-r-do-WPCharter-retry').textContent, 'Retry');
  // Nothing changed.
  assert.match(page.getElementById('fx-r-actions-Lexend').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.getElementById('fx-r-use-WPCharter').tag, 'button');
  assert.equal(h.state.settings.sdFontFamilyName, 'Lexend');
  // Retry, once the card takes a write again.
  h.fail.write = false;
  await page.getElementById('fx-r-do-WPCharter-retry').onclick();
  assert.equal(saidIn(page, 'WPCharter'), 'Reading font: WPCharter. Restart the reader to apply.');
  // A switch that fails changes nothing: the reading font's line stays.
  h.fail.write = true;
  await page.getElementById('fx-r-use-Lexend').onclick();
  assert.equal(saidIn(page, 'Lexend'), "Couldn't set the reading font (write failed).");
  assert.equal(saidIn(page, 'WPCharter'), 'Reading font: WPCharter. Restart the reader to apply.');
  assert.match(page.getElementById('fx-r-actions-WPCharter').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  // A settings file that cannot be read is not written over.
  const g = makeHarness({ fail: { settingsGet: true } });
  await open(g);
  g.fail.settingsFile = true;
  await g.page.getElementById('fx-r-use-WPCharter').onclick();
  assert.equal(saidIn(g.page, 'WPCharter'), "Couldn't set the reading font (cannot read settings (500)).");
  assert.equal(g.state.writes.length, 0);
});

// --- Replace ---------------------------------------------------------------

// 128 families on the reader, Andika among them.
const atTheLimit = (h) => {
  h.state.installedFamilies = h.state.installedFamilies.concat(
    Array.from({ length: 124 }, (_, i) => ({ name: 'Family' + String(i + 1).padStart(3, '0'), sizes: [12], files: [] })));
};

test('replaces a renamed family, new one first', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-replace-Andika').onclick();
  // The new family's files, then the old one goes.
  assert.deepEqual(h.state.order, [
    'mkdir .fonts', 'mkdir Cartilla',
    'download Cartilla_12.cpfont', 'download Cartilla_14.cpfont', 'download Cartilla_16.cpfont', 'download Cartilla_18.cpfont',
    'delete Andika',
  ]);
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
  // The old family's row is a line where its row was; the new family has a row.
  assert.match(page.getElementById('fx-r-row-Andika').className, /fx-gone/);
  assert.match(page.getElementById('fx-r-row-Andika').innerHTML,
    /^<div class="fx-body"><p class="fx-msgrow" id="fx-r-msgrow-Andika"><span class="fx-msg" id="fx-r-msg-Andika" role="status"><\/span><span class="fx-ops" id="fx-r-ops-Andika"><\/span><\/p><\/div>$/);
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(page.elements.has('fx-r-replace-Andika'), false);
  assert.equal(page.elements.has('fx-r-actions-Andika'), false);
  assert.equal(page.elements.has('fx-r-sizes-Andika'), false);
  assert.deepEqual(buttonsIn(page, 'fx-r-', 'Andika'), []);
  assert.equal(page.getElementById('fx-r-row-Cartilla').tag, 'div');
  assert.doesNotMatch(page.getElementById('fx-r-row-Cartilla').className, /fx-gone/);
  assert.equal(page.getElementById('fx-r-sizes-Cartilla').textContent, '12 · 14 · 16 · 18 pt');
  assert.equal(page.getElementById('fx-r-use-Cartilla').tag, 'button');
  assert.equal(page.getElementById('fx-r-remove-Cartilla').tag, 'button');
  assert.doesNotMatch(page.getElementById('fx-r-row-Cartilla').innerHTML, /catalogue calls it/);
  assert.equal(page.getElementById('fx-c-state-Cartilla').textContent, 'Installed: 12 · 14 · 16 · 18 pt');
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'Cartilla', 'MyFont']);
  assert.equal(h.state.installedFamilies.some((f) => f.name === 'Andika'), false);
  assert.equal(page.elements.has('fx-replace-all'), false);
});

test('replaces the reading font and keeps the old one when the switch needs a restart', async () => {
  const h = makeHarness();
  h.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  await open(h);
  const page = h.page;
  h.fail.settingsGet = true;
  await page.getElementById('fx-r-replace-Andika').onclick();
  // The new family is in; the old one stays until the reader has taken the switch.
  assert.deepEqual(h.state.deletes, []);
  assert.equal(h.state.writes.length, 1);
  assert.deepEqual(JSON.parse(h.state.writes[0].data), { fontPointSize: 12, sdFontFamilyName: 'Cartilla' });
  assert.equal(saidIn(page, 'Andika'), 'Cartilla will be the reading font after a restart. Andika is still installed.');
  assert.equal(page.getElementById('fx-r-replace-Andika').tag, 'button');
  assert.equal(page.getElementById('fx-r-remove-Andika').tag, 'button');
  assert.equal(page.getElementById('fx-r-sizes-Andika').textContent, '6 · 12 · 14 · 16 · 18 pt');
  assert.doesNotMatch(page.getElementById('fx-r-row-Andika').className, /fx-gone/);
  assert.match(page.getElementById('fx-r-actions-Cartilla').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.getElementById('fx-summary').textContent, '5 of 128 families in use');
  assert.equal(page.getElementById('fx-c-state-Cartilla').textContent, 'Reading font');
  // Pressed again, with the new family in: the old one goes, nothing is
  // brought in again.
  const brought = h.state.downloads.length;
  await page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(h.state.downloads.length, brought);
  assert.deepEqual(h.state.deletes, ['Andika']);
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.match(page.getElementById('fx-r-row-Andika').className, /fx-gone/);
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');

  // With the switch applying at once, the old family goes.
  const g = makeHarness();
  g.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  await open(g);
  await g.page.getElementById('fx-r-replace-Andika').onclick();
  // One get, then the position Cartilla had once it was in: after the four
  // families the reader listed before.
  assert.deepEqual(g.state.settingsCalls, [{ method: 'GET' }, { method: 'POST', body: { fontFamily: 5 } }]);
  assert.equal(g.state.writes.length, 0, 'the file is not written');
  assert.equal(g.state.settings.sdFontFamilyName, 'Cartilla');
  // Switched to before the old one goes.
  assert.equal(g.state.order[g.state.order.length - 2], 'post settings');
  assert.equal(g.state.order[g.state.order.length - 1], 'delete Andika');
  assert.deepEqual(g.state.deletes, ['Andika']);
  assert.equal(saidIn(g.page, 'Andika'), 'Replaced Andika with Cartilla. It is now your reading font.');
  assert.match(g.page.getElementById('fx-r-row-Andika').className, /fx-gone/);
  assert.match(g.page.getElementById('fx-r-actions-Cartilla').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(g.page.getElementById('fx-summary').textContent, '4 of 128 families in use');
  // The family that read before the old one offers Use again.
  assert.equal(g.page.getElementById('fx-r-use-Lexend').tag, 'button');

  // The "Use this font" an install left on the new family's catalogue row
  // goes with the switch.
  const k = makeHarness();
  k.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  await open(k);
  await k.page.getElementById('fx-c-install-Cartilla').onclick();
  assert.equal(k.page.getElementById('fx-c-do-Cartilla-use').tag, 'button');
  await k.page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(saidIn(k.page, 'Andika'), 'Replaced Andika with Cartilla. It is now your reading font.');
  assert.equal(k.page.elements.has('fx-c-do-Cartilla-use'), false);
  assert.match(msgOf(k.page, 'Cartilla'), /^Installed in \d+ s\.$/);
});

test('replaces at the family limit, old one first, with Retry on failure', async () => {
  const h = makeHarness();
  atTheLimit(h);
  h.fail.downloadFile = /Cartilla_12\.cpfont$/;
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-replace-Andika').onclick();
  // A place opens first; the failed install takes its folder back.
  assert.deepEqual(h.state.order.slice(0, 4), [
    'delete Andika', 'mkdir .fonts', 'mkdir Cartilla', 'download Cartilla_12.cpfont',
  ]);
  assert.equal(saidIn(page, 'Andika'), 'Andika was removed, but Cartilla did not install: Couldn\'t download Cartilla_12.cpfont (HTTP 502).');
  assert.equal(page.getElementById('fx-r-do-Andika-retry').textContent, 'Retry');
  assert.match(page.getElementById('fx-r-row-Andika').className, /fx-gone/);
  assert.equal(page.elements.has('fx-r-row-Cartilla'), false);
  assert.equal(page.getElementById('fx-summary').textContent, '127 of 128 families in use. 1 family left.');
  assert.deepEqual(h.state.deletes, ['Andika', 'Cartilla']);
  // The retry brings the new family in; the old one is not removed twice.
  h.fail.downloadFile = null;
  await page.getElementById('fx-r-do-Andika-retry').onclick();
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(page.elements.has('fx-r-do-Andika-retry'), false);
  assert.deepEqual(h.state.deletes, ['Andika', 'Cartilla'], 'nothing is removed again');
  assert.equal(page.getElementById('fx-r-row-Cartilla').tag, 'div');
  assert.equal(page.getElementById('fx-summary').textContent, '128 of 128 families in use. The limit is reached: remove a family first.');
});

test('replaces every renamed family at once', async () => {
  const catalog = { ...CATALOG, families: CATALOG.families.map((f) => (f.name === 'Cartilla' ? { ...f, previousNames: ['Andika', 'Lato'] } : f)) };
  const h = makeHarness({ catalog });
  h.state.installedFamilies.push({ name: 'Lato', sizes: [12], files: [] });
  await open(h);
  const page = h.page;
  const all = page.getElementById('fx-replace-all');
  page.activeElement = all;
  all.matches = () => true;
  await all.onclick();
  assert.equal(page.elements.has('fx-replace-all'), false);
  assert.deepEqual(h.state.deletes, ['Andika', 'Lato']);
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(saidIn(page, 'Lato'), 'Replaced Lato with Cartilla.');
  assert.equal(page.getElementById('fx-r-row-Cartilla').tag, 'div');
  assert.equal(page.focused[page.focused.length - 1], 'fx-reader');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
});

// A catalogue in which Cartilla replaced three families.
const renamedThree = () => renamedBy('Andika', 'Lato', 'Lato2');
// ... or four.
const renamedFour = () => renamedBy('Andika', 'Lato', 'Lato2', 'Lato3');
function renamedBy(...names) {
  return {
    ...CATALOG,
    families: CATALOG.families.map((f) => (f.name === 'Cartilla' ? { ...f, previousNames: names } : f)),
  };
}
const withLatos = (h, names = ['Lato', 'Lato2']) => {
  for (const name of names) h.state.installedFamilies.push({ name, sizes: [12], files: [] });
};
// Waits until a request is held by a test's rule.
async function held(h) {
  for (let i = 0; !h.waiters.length; i++) {
    assert.ok(i < 400, 'nothing was held');
    await sleep(5);
  }
}
// The files asked for, once each.
const filesAsked = (h) => h.state.downloads.map((d) => d.dest.split('/').pop()).filter((f, i, all) => all.indexOf(f) === i);

test('says what failed on the way to a replace, and finishes when pressed again', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  // The new family does not come: the old one is as it was.
  h.fail.downloadFile = /Cartilla_14\.cpfont$/;
  await page.getElementById('fx-r-replace-Andika').onclick();
  assert.deepEqual(h.state.deletes, ['Cartilla'], 'the failed install takes its folder back');
  assert.equal(saidIn(page, 'Andika'), 'Couldn\'t download Cartilla_14.cpfont (HTTP 502). Nothing was installed. Andika is still installed.');
  assert.equal(page.getElementById('fx-r-do-Andika-retry').textContent, 'Retry');
  assert.doesNotMatch(page.getElementById('fx-r-row-Andika').className, /fx-gone/);
  assert.equal(page.getElementById('fx-r-replace-Andika').disabled, false);
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
  // The new family is in, and the old one will not go.
  h.fail.downloadFile = null;
  h.fail.delete = true;
  await page.getElementById('fx-r-do-Andika-retry').onclick();
  assert.equal(saidIn(page, 'Andika'), 'Couldn\'t remove Andika (delete failed (500)).');
  assert.equal(page.elements.has('fx-r-do-Andika-retry'), false);
  assert.equal(page.getElementById('fx-r-row-Cartilla').tag, 'div');
  assert.equal(page.getElementById('fx-c-state-Cartilla').textContent, 'Installed: 12 · 14 · 16 · 18 pt');
  assert.equal(page.getElementById('fx-summary').textContent, '5 of 128 families in use');
  // The row's Replace is the way to finish.
  h.fail.delete = false;
  await page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');
});

test('replaces the reading font at the family limit', async () => {
  const h = makeHarness({ fail: { settingsGet: true } });
  h.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  atTheLimit(h);
  await open(h);
  const page = h.page;
  await page.getElementById('fx-r-replace-Andika').onclick();
  // Gone first, for the new family has no place otherwise.
  assert.equal(h.state.order[0], 'delete Andika');
  assert.equal(h.state.writes.length, 1);
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla. It will be your reading font after a restart.');
  assert.match(page.getElementById('fx-r-actions-Cartilla').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(page.getElementById('fx-r-use-builtin').tag, 'button');
  assert.equal(page.getElementById('fx-summary').textContent, '128 of 128 families in use. The limit is reached: remove a family first.');
  // With the switch applying at once, the old one is gone and the new one reads.
  const g = makeHarness();
  g.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  atTheLimit(g);
  await open(g);
  await g.page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(g.state.order[0], 'delete Andika');
  assert.equal(g.state.order[g.state.order.length - 1], 'post settings', 'the switch is the last thing asked');
  assert.equal(saidIn(g.page, 'Andika'), 'Replaced Andika with Cartilla. It is now your reading font.');
  assert.equal(g.state.writes.length, 0);
  assert.equal(g.state.settings.sdFontFamilyName, 'Cartilla');

  // The old one gone, the new one not coming: the retry remembers that the
  // switch is owed, and the built-in font reads meanwhile.
  const k = makeHarness({ fail: { settingsGet: true, downloadFile: /Cartilla_12\.cpfont$/ } });
  k.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  atTheLimit(k);
  await open(k);
  const other = k.page;
  await other.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(saidIn(other, 'Andika'), 'Andika was removed, but Cartilla did not install: Couldn\'t download Cartilla_12.cpfont (HTTP 502).');
  assert.equal(other.getElementById('fx-r-do-Andika-retry').textContent, 'Retry');
  assert.equal(other.getElementById('fx-c-state-Cartilla').textContent, '');
  k.fail.downloadFile = null;
  await other.getElementById('fx-r-do-Andika-retry').onclick();
  assert.equal(saidIn(other, 'Andika'), 'Replaced Andika with Cartilla. It will be your reading font after a restart.');
  assert.equal(k.state.writes.length, 1);
  assert.deepEqual(JSON.parse(k.state.writes[0].data), { fontPointSize: 12, sdFontFamilyName: 'Cartilla' });

  // In, gone, and the setting will not take: said so, and Retry is the switch.
  const m = makeHarness({ fail: { settingsGet: true, write: true } });
  m.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  atTheLimit(m);
  await open(m);
  await m.page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(saidIn(m.page, 'Andika'), 'Replaced Andika with Cartilla. Couldn\'t set the reading font (write failed).');
  assert.equal(m.page.getElementById('fx-r-do-Andika-retry').textContent, 'Retry');
  assert.match(m.page.getElementById('fx-r-actions-builtin').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.match(m.page.getElementById('fx-r-actions-Cartilla').innerHTML, /^<button[^>]* id="fx-r-use-Cartilla"/);
  m.fail.write = false;
  await m.page.getElementById('fx-r-do-Andika-retry').onclick();
  assert.equal(saidIn(m.page, 'Andika'), 'Replaced Andika with Cartilla. It will be your reading font after a restart.');
  assert.deepEqual(m.state.deletes, ['Andika'], 'nothing is removed again');
});

test('says so when the reader could not be told, or the setting written', async () => {
  // The reader lists the new family only after a restart.
  const h = makeHarness({ fail: { upload: true } });
  await open(h);
  await h.page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(saidIn(h.page, 'Andika'), 'Replaced Andika with Cartilla. Restart the reader to see it.');
  // The reading font, and the file will not take either: the old one stays, and reads.
  const g = makeHarness({ fail: { settingsGet: true, write: true } });
  g.state.settings = { fontPointSize: 12, sdFontFamilyName: 'Andika' };
  await open(g);
  await g.page.getElementById('fx-r-replace-Andika').onclick();
  assert.equal(saidIn(g.page, 'Andika'), 'Couldn\'t set the reading font (write failed). Andika is still installed.');
  assert.equal(g.page.getElementById('fx-r-do-Andika-retry').textContent, 'Retry');
  assert.deepEqual(g.state.deletes, []);
  assert.match(g.page.getElementById('fx-r-actions-Andika').innerHTML, /^<span class="fx-reading">Reading font<\/span>/);
  assert.equal(g.page.getElementById('fx-r-use-Cartilla').tag, 'button');
  // Retry: nothing is brought in again; the file takes.
  g.fail.write = false;
  await g.page.getElementById('fx-r-do-Andika-retry').onclick();
  assert.deepEqual(filesAsked(g), ['Cartilla_12.cpfont', 'Cartilla_14.cpfont', 'Cartilla_16.cpfont', 'Cartilla_18.cpfont']);
  assert.equal(saidIn(g.page, 'Andika'), 'Cartilla will be the reading font after a restart. Andika is still installed.');
});

test('brings only the sizes the new family lacks, or the ones chosen for it', async () => {
  const h = makeHarness();
  h.state.installedFamilies.push({ name: 'Cartilla', sizes: [12], files: [] });
  await open(h);
  await h.page.getElementById('fx-r-replace-Andika').onclick();
  assert.deepEqual(filesAsked(h), ['Cartilla_14.cpfont', 'Cartilla_16.cpfont', 'Cartilla_18.cpfont']);
  assert.equal(h.page.getElementById('fx-r-sizes-Cartilla').textContent, '12 · 14 · 16 · 18 pt');
  assert.equal(saidIn(h.page, 'Andika'), 'Replaced Andika with Cartilla.');
  // Chosen on the catalogue's row: all of it.
  const g = makeHarness();
  await open(g);
  await g.page.getElementById('fx-c-preset-all-Cartilla').onclick();
  await g.page.getElementById('fx-r-replace-Andika').onclick();
  assert.deepEqual(filesAsked(g), ['Cartilla_6.cpfont', 'Cartilla_12.cpfont', 'Cartilla_14.cpfont', 'Cartilla_16.cpfont', 'Cartilla_18.cpfont']);
  assert.equal(g.page.getElementById('fx-r-sizes-Cartilla').textContent, '6 · 12 · 14 · 16 · 18 pt');
});

test('goes on replacing the others when one will not go', async () => {
  const h = makeHarness({ catalog: renamedThree() });
  withLatos(h);
  await open(h);
  const page = h.page;
  // The second will not go: the third is replaced all the same.
  h.fail.delete = /Lato$/;
  await page.getElementById('fx-replace-all').onclick();
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(saidIn(page, 'Lato'), 'Couldn\'t remove Lato (delete failed (500)).');
  assert.equal(saidIn(page, 'Lato2'), 'Replaced Lato2 with Cartilla.');
  assert.deepEqual(h.state.deletes, ['Andika', 'Lato', 'Lato2']);
  // One is left: no button for a single family, its own Replace does.
  assert.equal(page.elements.has('fx-replace-all'), false);
  assert.equal(page.getElementById('fx-r-replace-Lato').tag, 'button');
  h.fail.delete = null;
  await page.getElementById('fx-r-replace-Lato').onclick();
  assert.equal(saidIn(page, 'Lato'), 'Replaced Lato with Cartilla.');
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');

  // Two are left: the button stays, to be pressed again.
  const g = makeHarness({ catalog: renamedThree() });
  withLatos(g);
  await open(g);
  g.fail.delete = /Lato/;
  await g.page.getElementById('fx-replace-all').onclick();
  assert.equal(saidIn(g.page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(saidIn(g.page, 'Lato'), 'Couldn\'t remove Lato (delete failed (500)).');
  assert.equal(saidIn(g.page, 'Lato2'), 'Couldn\'t remove Lato2 (delete failed (500)).');
  assert.equal(g.page.getElementById('fx-replace-all').disabled, false);
  g.fail.delete = null;
  await g.page.getElementById('fx-replace-all').onclick();
  assert.equal(saidIn(g.page, 'Lato'), 'Replaced Lato with Cartilla.');
  assert.equal(saidIn(g.page, 'Lato2'), 'Replaced Lato2 with Cartilla.');
  assert.equal(g.page.elements.has('fx-replace-all'), false);
});

test('keeps the keyboard, and the button, through a replace', async () => {
  const h = makeHarness({ catalog: renamedThree() });
  withLatos(h);
  await open(h);
  const page = h.page;
  // One family, from the keyboard: its row holds the focus while its buttons
  // are disabled, and its line has it after.
  const replace = page.getElementById('fx-r-replace-Andika');
  page.activeElement = replace;
  replace.matches = () => true;
  h.blockSd = true;
  const replacing = replace.onclick();
  await settle(h);
  assert.equal(saidIn(page, 'Andika'), 'Downloading 1 of 4 · 0 B of 560 KB');
  assert.equal(page.focused[page.focused.length - 1], 'fx-r-row-Andika');
  assert.equal(page.getElementById('fx-r-replace-Andika').disabled, true);
  assert.equal(page.getElementById('fx-r-remove-Andika').disabled, true);
  assert.equal(page.getElementById('fx-r-use-Andika').disabled, true);
  assert.equal(page.getElementById('fx-c-install-Cartilla').disabled, true);
  // The other families it replaces wait with it; a press starts nothing.
  assert.equal(page.getElementById('fx-r-replace-Lato').disabled, true);
  assert.equal(page.getElementById('fx-r-use-Lato').disabled, false);
  const asked = h.state.downloads.length;
  const second = page.getElementById('fx-r-replace-Lato').onclick();
  await settle(h);
  assert.equal(h.state.downloads.length, asked, 'a press starts nothing');
  h.releaseSd();
  await replacing;
  await second;
  assert.equal(saidIn(page, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(page.focused[page.focused.length - 1], 'fx-r-row-Andika');
  assert.equal(page.getElementById('fx-c-remove-Cartilla').disabled, false);
  assert.equal(page.getElementById('fx-r-replace-Lato').disabled, false);
  assert.equal(saidIn(page, 'Lato'), '');
  // The section takes the focus, as a row does.
  assert.match(page.container.innerHTML, /<div id="fx-reader" tabindex="-1">/);

  // All of them: the focus waits on the section, the button is disabled while
  // it runs and a second press does nothing.
  const g = makeHarness({ catalog: renamedFour() });
  withLatos(g, ['Lato', 'Lato2', 'Lato3']);
  await open(g);
  const other = g.page;
  const all = other.getElementById('fx-replace-all');
  other.activeElement = all;
  all.matches = () => true;
  // The second family's removal is held: the first is done by then.
  g.hold = (url, options) => url.startsWith('/api/fonts/delete') && /"Lato2?"/.test(options.body);
  const everything = all.onclick();
  await held(g);
  assert.equal(saidIn(other, 'Andika'), 'Replaced Andika with Cartilla.');
  assert.equal(other.focused[other.focused.length - 1], 'fx-reader');
  assert.equal(other.getElementById('fx-replace-all').disabled, true);
  await other.getElementById('fx-replace-all').onclick();
  assert.equal(g.waiters.length, 1, 'a second press starts nothing');
  // Through the second family: the run is not over, and the button says so.
  g.waiters.shift()();
  await held(g);
  assert.equal(saidIn(other, 'Lato'), 'Replaced Lato with Cartilla.');
  assert.equal(other.getElementById('fx-replace-all').disabled, true);
  g.hold = null;
  g.release();
  await everything;
  assert.equal(other.elements.has('fx-replace-all'), false);
  assert.equal(other.focused[other.focused.length - 1], 'fx-reader');
  for (const name of ['Lato', 'Lato2', 'Lato3']) {
    assert.equal(saidIn(other, name), 'Replaced ' + name + ' with Cartilla.');
  }
});

test('keeps the Show 40 more button in place while there is more', async () => {
  const extra = Array.from({ length: 36 }, (_, i) => fam('Extra' + (i + 1)));
  const h = makeHarness({ catalog: { ...CATALOG, families: CATALOG.families.concat(extra) } });
  await open(h);
  const page = h.page;
  assert.equal(page.getElementById('fx-count').textContent, '85 families');
  const button = page.getElementById('fx-more');
  button.focus();
  await button.onclick();
  assertRow(page, 'fx-c-', 'Extra31');
  assert.equal(page.elements.has('fx-c-row-Extra32'), false);
  // Not repainted: what was focused stays focused, where it was.
  assert.equal(page.getElementById('fx-more'), button);
  assert.equal(page.focused[page.focused.length - 1], 'fx-more');
  await button.onclick();
  assert.equal(page.elements.has('fx-more'), false);
  assertRow(page, 'fx-c-', 'Extra36');
  assert.equal(page.focused[page.focused.length - 1], 'fx-c-row-Extra36');
});

test('filters by chip, by search over title, description, tags and old names', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const count = () => page.getElementById('fx-count').textContent;
  const rows = () => [...page.elements.keys()].filter((id) => id.startsWith('fx-c-row-')).map((id) => id.slice('fx-c-row-'.length));
  const pick = (key) => page.getElementById('fx-chip-' + key).onchange.call(page.getElementById('fx-chip-' + key));
  const type = (text) => {
    page.getElementById('fx-search').value = text;
    return page.getElementById('fx-search').oninput.call(page.getElementById('fx-search'));
  };

  for (const key of ['all', 'accessibility', 'reading', 'interface', 'mono', 'script', 'display', 'installed']) {
    assert.equal(page.elements.has('fx-chip-' + key), key !== 'interface' && key !== 'script', 'chip ' + key);
  }
  assert.equal(page.getElementById('fx-chip-all').tag, 'input');
  assert.equal(count(), '49 families');

  await pick('accessibility');
  assert.deepEqual(rows(), ['Lexend', 'Cartilla', 'WPSuperlegible']);
  assert.equal(count(), '3 families');
  assert.equal(page.getElementById('fx-chip-accessibility').checked, true);
  assert.equal(page.getElementById('fx-chip-all').checked, false);
  await pick('mono');
  assert.deepEqual(rows(), ['WPMono']);
  assert.equal(count(), '1 family');
  await pick('installed');
  assert.deepEqual(rows(), ['Lexend', 'WPCharter']);
  assert.equal(count(), '2 families');

  // A new filter starts again at the first page.
  await pick('all');
  await page.getElementById('fx-more').onclick();
  assert.equal(page.elements.has('fx-more'), false);
  await pick('reading');
  assert.equal(page.elements.has('fx-more'), true, '47 reading families: a first page and more');
  assert.equal(rows().length, 40);

  // The search: every word must be found in the name, the title, the
  // description, the group, the tags, the former names or the licence.
  await pick('all');
  await type('literacy');
  assert.deepEqual(rows(), ['Cartilla']);
  await type('andika');
  assert.deepEqual(rows(), ['Cartilla']);
  await type('beginning');
  assert.deepEqual(rows(), ['Cartilla']);
  await type('hyperlegible');
  assert.deepEqual(rows(), ['WPSuperlegible']);
  await type('gpl');
  assert.deepEqual(rows(), ['WPMono']);
  // The group is a purpose, as the chips name them: "reading" finds every
  // family of that group, by its group alone.
  await type('bulk reading');
  assert.deepEqual(rows(), Array.from({ length: 40 }, (_, i) => 'Bulk' + (i + 1)));
  // Every word has to be found, not one of them.
  await type('mono code');
  assert.deepEqual(rows(), ['WPMono']);
  await type('zzz');
  assert.match(page.getElementById('fx-list').innerHTML, /No font matches 'zzz'\./);
  assert.equal(count(), '');
  await page.getElementById('fx-search-clear-2').onclick();
  assert.equal(page.getElementById('fx-search').value, '');
  assert.equal(count(), '49 families');
  // That button went with the line it was in: focus returns to the field.
  assert.equal(page.focused[page.focused.length - 1], 'fx-search');
  // The field's own Clear button.
  await type('code');
  assert.equal(count(), '1 family');
  await page.getElementById('fx-search-clear').onclick();
  assert.equal(page.getElementById('fx-search').value, '');
  assert.equal(count(), '49 families');

  // A catalogue with nothing tagged has no Accessibility chip, and no chip
  // for a group it lacks or for a reader family it does not list.
  const bare = makeHarness({ catalog: { ...CATALOG, families: [fam('Plain'), fam('PlainMono', { group: 'Mono' })] } });
  await open(bare);
  for (const key of ['all', 'reading', 'mono']) assert.equal(bare.page.elements.has('fx-chip-' + key), true, 'chip ' + key);
  for (const key of ['accessibility', 'interface', 'script', 'display', 'installed']) {
    assert.equal(bare.page.elements.has('fx-chip-' + key), false, 'chip ' + key);
  }
});

test('shows a catalogue error with Retry and keeps the search field', async () => {
  const h = makeHarness({ fail: { catalog: true, catalogDevice: true } });
  await open(h);
  const page = h.page;
  assert.match(page.getElementById('fx-list').innerHTML, /Couldn't load the catalogue \(catalogue download failed \(502\)\)\./);
  assert.equal(page.elements.has('fx-retry-catalog'), true);
  assert.equal(page.getElementById('fx-count').textContent, '');
  assert.equal(page.getElementById('fx-catalog').open, false);
  // The rest of the panel is not held up by it.
  assert.equal(page.getElementById('fx-summary').textContent, '4 of 128 families in use');

  h.fail.catalog = false;
  h.fail.catalogDevice = false;
  await page.getElementById('fx-retry-catalog').onclick();
  await settle(h);
  assert.equal(page.getElementById('fx-count').textContent, '49 families');
  page.getElementById('fx-search').value = 'gpl';
  await page.getElementById('fx-search').oninput.call(page.getElementById('fx-search'));
  assert.equal(page.getElementById('fx-count').textContent, '1 family');
});

// A catalogue is anyone's to serve: the box at the end takes the address of
// another one. So a family is used as it can be, and only that reaches the
// page and the reader: a name the reader could hold, sizes that are numbers,
// files named as files, links that are http(s). What cannot be used is left
// out and counted under the list.
test('takes each family of a catalogue as it can be used, and says what it left out', async () => {
  const injected = '6"><img src=x onerror=alert(1)>';
  const filesOf = (name, pts) => pts.map((pt) => ({ name: name + '_' + pt + '.cpfont', pt, size: 40960 }));
  const catalog = { ...CATALOG, families: [
    // A size that is no number is left out of its box; a number written as
    // text is taken.
    fam('Half', { sizes: [6, injected, '12', 14], files: filesOf('Half', [6, '12', 14]) }),
    // A file not named as a file is left out, and a size it alone had.
    fam('OneFile', { sizes: [12, 14], files: [{ name: '../OneFile_12.cpfont', pt: 12 }].concat(filesOf('OneFile', [14])) }),
    // Text where a list belongs: none of it, and the family stays.
    fam('Taggy', { tags: 'dyslexia', previousNames: 'Before', styles: 'regular' }),
    // A link that is not http(s) is no link: the licence stays as its text.
    fam('BadLink', { licenseUrl: 'javascript:alert(1)', source: { not: 'text' } }),
    fam('Plain'),
    // Left out whole.
    fam('Evil' + injected, {}),
    fam('a/b', {}),
    fam('builtin', {}),
    fam('StrSizes', { sizes: '6 14' }),
    fam('NoFiles', { files: 'x' }),
    null,
    fam('Half', {}),
  ] };
  const h = makeHarness({ catalog });
  // A family the reader has under the name Taggy's text used to list.
  h.state.installedFamilies.push({ name: 'Before', sizes: [12], files: [] });
  await open(h);
  const page = h.page;
  const list = page.getElementById('fx-list').innerHTML;
  const listed = (name) => [...page.elements.keys()].some((id) => id.startsWith('fx-c-') && id.includes(name));
  assert.doesNotMatch(list, /onerror|<img src=x/, 'nothing of a value that is not one reaches the page');
  assert.equal(page.getElementById('fx-count').textContent, '5 families · 7 entries of the catalogue could not be used.');
  assertRow(page, 'fx-c-', 'Half', [6, 12, 14]);
  assertRow(page, 'fx-c-', 'OneFile', [14]);
  assert.equal(page.elements.has('fx-c-size-OneFile-12'), false, 'a size whose only file is not named as a file');
  assertRow(page, 'fx-c-', 'Taggy', PTS);
  for (const name of ['Evil' + injected, 'a/b', 'builtin', 'StrSizes', 'NoFiles']) {
    assert.equal(listed(name), false, name + ' is listed');
  }
  // Taggy's text tags are no tags: nothing tagged here, so no chip. Its text
  // list of former names is none either.
  assert.equal(page.elements.has('fx-chip-accessibility'), false);
  assert.match(page.getElementById('fx-r-row-Before').innerHTML, /Not in this catalogue\./);
  assert.equal(page.elements.has('fx-r-replace-Before'), false);
  const bad = rowHtml(list, 'fx-c-row-BadLink');
  assert.doesNotMatch(bad, /<a /);
  assert.doesNotMatch(bad, /javascript:|Source:/);
  assert.match(bad, /OFL/);

  // What reaches the reader is what was kept: the files named as files.
  await page.getElementById('fx-c-install-Half').onclick();
  assert.deepEqual(h.state.downloads.map((d) => [d.url, d.dest]), [
    ['https://github.com/example/releases/download/fonts/Half_12.cpfont', '/.fonts/Half/Half_12.cpfont'],
    ['https://objects.example.com/releases/download/fonts/Half_12.cpfont', '/.fonts/Half/Half_12.cpfont'],
    ['https://github.com/example/releases/download/fonts/Half_14.cpfont', '/.fonts/Half/Half_14.cpfont'],
    ['https://objects.example.com/releases/download/fonts/Half_14.cpfont', '/.fonts/Half/Half_14.cpfont'],
  ]);
  assert.match(msgOf(page, 'Half'), /^Installed in \d+ s\.$/);

  // Said too when the address of another catalogue is saved.
  h.catalog = { ...catalog, families: catalog.families.slice(0, 8) };
  page.getElementById('fx-catalog-url').value = RAW + 'catalog/fonts.json';
  await page.getElementById('fx-catalog-save').onclick();
  await settle(h);
  assert.equal(page.getElementById('fx-catalog-msg').textContent,
    '5 families in this catalogue. 3 entries could not be used.');

  // A catalogue whose file address is not http(s) is no catalogue to install
  // from: an error, with the way to change it.
  const k = makeHarness({ catalog: { ...CATALOG, baseUrl: 'ftp://example.com/fonts/' } });
  await open(k);
  assert.match(k.page.getElementById('fx-list').innerHTML, /Couldn't load the catalogue \(its file address is not http\(s\)\)\./);
  assert.equal(k.page.elements.has('fx-retry-catalog'), true);
  assert.equal(k.page.getElementById('fx-summary').textContent, '4 of 128 families in use');
});

test('opens the catalogue box after a failure with a custom URL', async () => {
  const custom = RAW + 'catalog/fonts.json';
  const h = makeHarness({ configText: JSON.stringify({ catalogUrl: custom }), fail: { catalog: true, catalogDevice: true } });
  await open(h);
  assert.equal(h.page.getElementById('fx-catalog').open, true);
  assert.equal(h.page.getElementById('fx-catalog-url').value, custom);
});

test('loads the catalogue through the device when the browser cannot', async () => {
  const h = makeHarness({ fail: { catalogReject: true } });
  await open(h);
  assert.deepEqual(h.state.downloads, [{ url: DEFAULT_CATALOG_URL, dest: '/.crosspoint/fonts-catalog.json' }]);
  assert.equal(h.page.getElementById('fx-count').textContent, '49 families');
});

test('uses a custom catalogue URL saved in /.crosspoint/fonts.json', async () => {
  const custom = RAW + 'catalog/fonts.json';
  const h = makeHarness({ configText: JSON.stringify({ catalogUrl: custom }) });
  await open(h);
  assert.equal(h.page.getElementById('fx-catalog-url').value, custom);
  assert.equal(h.page.getElementById('fx-catalog-msg').textContent, '');
  assert.equal(h.page.getElementById('fx-count').textContent, '49 families');
  // The catalogue is asked for at its saved address, which means after the
  // configuration was read.
  assert.deepEqual(h.state.requests.filter((u) => /\/catalog\/fonts\.json$/.test(u)), [custom]);
  assert.ok(h.state.requests.indexOf('/download?path=%2F.crosspoint%2Ffonts.json') < h.state.requests.indexOf(custom));
});

// A catalogue that is not one where it counts, its list of families or its
// file address, is an error with Retry; the panel's last resort is for what
// else may be thrown, and a page can always be started over.
test('calls a catalogue that has no list of families an error, with Retry', async () => {
  const h = makeHarness({ catalog: { version: 1, families: 'not a list' } });
  await open(h);
  const page = h.page;
  assert.match(page.getElementById('fx-list').innerHTML, /Couldn't load the catalogue \(its families are not a list\)\./);
  assert.equal(page.elements.has('fx-retry-catalog'), true);
  assert.doesNotMatch(page.getElementById('fx-summary').textContent, /Something went wrong/);
  // The rest of the panel is not held up by it.
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  h.catalog = CATALOG;
  await page.getElementById('fx-retry-catalog').onclick();
  await settle(h);
  assert.equal(page.getElementById('fx-count').textContent, '49 families');
});

test('says so when something goes wrong', async () => {
  // A page that loses an element the panel reaches for, as a host painting
  // over it would: whatever is thrown, the panel says so in its summary.
  const h = makeHarness();
  const byId = h.page.getElementById;
  let gone = false;
  h.page.getElementById = (id) => { if (gone && id === 'fx-reader') throw new Error('gone'); return byId(id); };
  const opening = open(h);
  gone = true;
  await opening;
  assert.match(h.page.getElementById('fx-summary').textContent, /^Something went wrong \(gone\)\. Reload the page\.$/);
});

test('saves a custom catalogue URL', async () => {
  const custom = RAW + 'catalog/fonts.json';
  const h = makeHarness();
  await open(h);
  const page = h.page;
  assert.equal(page.getElementById('fx-catalog-url').value, DEFAULT_CATALOG_URL);
  const save = () => page.getElementById('fx-catalog-save').onclick();

  // A URL that is not one is refused without writing.
  page.getElementById('fx-catalog-url').value = 'not-a-url';
  await save();
  assert.equal(h.state.writes.length, 0);
  assert.equal(page.getElementById('fx-catalog-msg').textContent, 'Catalogue URL must start with http(s)://.');

  // A write the reader refuses is said in the same line.
  page.getElementById('fx-catalog-url').value = custom;
  h.fail.write = true;
  await save();
  assert.equal(h.state.writes.length, 1);
  assert.equal(page.getElementById('fx-catalog-msg').textContent, 'Error saving catalogue URL: write failed.');

  // A good one is saved, and the catalogue is loaded from it.
  const saved = () => {
    const last = h.state.writes[h.state.writes.length - 1];
    return [last.path, JSON.parse(last.data).catalogUrl];
  };
  h.fail.write = false;
  await save();
  await settle(h);
  assert.deepEqual(saved(), ['/.crosspoint/fonts.json', custom]);
  assert.equal(page.getElementById('fx-catalog-msg').textContent, '49 families in this catalogue.');
  assert.equal(page.getElementById('fx-catalog-url').value, custom);

  // An empty field means the default catalogue.
  page.getElementById('fx-catalog-url').value = '';
  await save();
  await settle(h);
  assert.deepEqual(saved(), ['/.crosspoint/fonts.json', DEFAULT_CATALOG_URL]);
  assert.equal(page.getElementById('fx-catalog-msg').textContent, '49 families in this catalogue.');

  // One whose catalogue cannot be read: the address is saved all the same, and
  // the line says which of the two went wrong. The box stays open to change it.
  page.getElementById('fx-catalog-url').value = custom;
  h.fail.catalog = true;
  h.fail.catalogDevice = true;
  await save();
  await settle(h);
  assert.deepEqual(saved(), ['/.crosspoint/fonts.json', custom]);
  assert.equal(page.getElementById('fx-catalog-msg').textContent,
    'Address saved, but its catalogue could not be loaded: catalogue download failed (502).');
  assert.match(page.getElementById('fx-list').innerHTML, /Couldn't load the catalogue \(catalogue download failed \(502\)\)\./);
  assert.equal(page.getElementById('fx-catalog').open, true);
});

// The rows above are made from the catalogue as much as from the reader: a
// new catalogue paints them again, and nothing of the old one is left to press.
test('paints "On your reader" again from the new catalogue', async () => {
  const custom = RAW + 'catalog/fonts.json';
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const stale = page.getElementById('fx-r-replace-Andika').onclick;
  assert.equal(page.getElementById('fx-r-sizes-Andika').textContent, '6 · 12 · 14 · 16 · 18 pt');
  // A catalogue that no longer says Cartilla.
  h.catalog = { ...CATALOG, families: CATALOG.families.filter((f) => f.name !== 'Cartilla') };
  page.getElementById('fx-catalog-url').value = custom;
  await page.getElementById('fx-catalog-save').onclick();
  await settle(h);
  const row = page.getElementById('fx-r-row-Andika').innerHTML;
  assert.match(row, /<strong>Andika<\/strong>/);
  assert.match(row, /Not in this catalogue\./);
  assert.doesNotMatch(row, /Cartilla|<img/);
  assert.equal(page.elements.has('fx-r-replace-Andika'), false);
  assert.equal(page.elements.has('fx-replace-all'), false);
  assert.deepEqual(readerRows(page), ['builtin', 'Lexend', 'WPCharter', 'Andika', 'MyFont']);
  // A press kept from the old catalogue, and made after, does nothing: there
  // is nothing to replace Andika with.
  await stale();
  assert.deepEqual(h.state.downloads, []);
  assert.deepEqual(h.state.deletes, []);
  assert.deepEqual(h.state.installedFamilies.find((f) => f.name === 'Andika').sizes, PTS);
  // One that renames it again brings Replace back.
  h.catalog = CATALOG;
  await page.getElementById('fx-catalog-save').onclick();
  await settle(h);
  assert.equal(page.getElementById('fx-r-replace-Andika').textContent, 'Replace');
  assert.match(page.getElementById('fx-r-row-Andika').innerHTML, /the catalogue calls it Cartilla\./);
});

test('keeps every rule inside the card and off inline styles', async () => {
  const h = makeHarness();
  await open(h);
  const page = h.page;
  const css = /<style>([\s\S]*?)<\/style>/.exec(page.container.innerHTML)[1];
  assert.ok(css.trim().length > 0);
  const selectors = selectorsOf(css);
  assert.ok(selectors.length > 20);
  for (const selector of selectors) {
    assert.ok(selector.startsWith('#plugin-fonts'), 'a rule that reaches outside the card: ' + selector);
  }
  for (const part of [page.container, ...['fx-list', 'fx-reader', 'fx-chips', 'fx-catalog'].map((id) => page.getElementById(id))]) {
    assert.doesNotMatch(part.innerHTML, / style="/i);
  }
  for (const id of page.elements.keys()) assert.match(id, /^fx-/);
  assert.match(page.container.innerHTML, /<div class="fx-root">/);
});

test('picks the label colour from the host\'s accent', async () => {
  const className = async (accent) => {
    const h = makeHarness();
    await open(h, { getComputedStyle: () => ({ getPropertyValue: (name) => (name === '--accent-color' ? accent : '') }) });
    return h.page.container.firstElementChild.className;
  };
  // A light accent takes a near-black label; a dark one keeps white.
  assert.equal(await className('rgb(110, 154, 130)'), 'fx-root fx-light-accent');
  assert.equal(await className('#6E9A82'), 'fx-root fx-light-accent');
  assert.equal(await className('rgba(120, 183, 255, 1)'), 'fx-root fx-light-accent');
  assert.equal(await className('#3d6652'), 'fx-root');
  assert.equal(await className('#0866d9'), 'fx-root');
  // Not a colour, or nothing to ask: the white label.
  assert.equal(await className('var(--accent-color)'), 'fx-root');
  assert.equal(await className(''), 'fx-root');
  const bare = makeHarness();
  await open(bare);
  assert.equal(bare.page.container.firstElementChild.className, 'fx-root');
});

test('keeps its colour pairs at 4.5:1 or more', async () => {
  const source = await readFile(new URL('plugin.js', PAYLOAD), 'utf8');
  const tokens = (name) => [...source.matchAll(new RegExp(name + ':\\s*(#[0-9a-f]{6})', 'g'))].map((m) => m[1]);
  const [mutedLight, mutedDark] = tokens('--fx-muted');
  const [dangerLight, dangerDark] = tokens('--fx-danger');
  assert.deepEqual([mutedLight, mutedDark], ['#5b6770', '#b0b8bd']);
  assert.deepEqual([dangerLight, dangerDark], ['#a4262c', '#ff99a4']);
  // The cards of both hosts, light and dark.
  for (const colour of [mutedLight, dangerLight]) {
    for (const card of ['#ffffff', '#fafaf9']) {
      assert.ok(contrast(colour, card) >= 4.5, `${colour} on ${card} is ${contrast(colour, card).toFixed(1)}:1`);
    }
  }
  for (const colour of [mutedDark, dangerDark]) {
    for (const card of ['#444444', '#302e2b']) {
      assert.ok(contrast(colour, card) >= 4.5, `${colour} on ${card} is ${contrast(colour, card).toFixed(1)}:1`);
    }
  }
  // The edge of a field or a chip is a control's outline: 3:1.
  const fields = tokens('--fx-field');
  assert.deepEqual(fields, ['#868f97', '#8f979d']);
  for (const card of ['#ffffff', '#fafaf9']) assert.ok(contrast(fields[0], card) >= 3, `${fields[0]} on ${card} is ${contrast(fields[0], card).toFixed(1)}:1`);
  for (const card of ['#444444', '#302e2b']) assert.ok(contrast(fields[1], card) >= 3, `${fields[1]} on ${card} is ${contrast(fields[1], card).toFixed(1)}:1`);
  // The primary button's label is chosen from the accent: near-black on a
  // light accent, white on a dark one, and each is the readable one of the two.
  const accent = /--fx-accent:\s*var\(--accent-color,\s*(#[0-9a-f]{6})\)/.exec(source);
  assert.equal(accent && accent[1], '#6e9a82');
  assert.match(source, /\.fx-btn-primary\s*\{[^}]*color:\s*#fff/);
  assert.match(source, /\.fx-light-accent\s+\.fx-btn-primary\s*\{[^}]*color:\s*#111/);
  assert.ok(contrast('#111111', '#6e9a82') >= 4.5);
  assert.ok(contrast('#111111', '#6e9a82') > contrast('#ffffff', '#6e9a82'));
  assert.ok(contrast('#ffffff', '#3d6652') >= 4.5);
  assert.ok(contrast('#ffffff', '#3d6652') > contrast('#111111', '#3d6652'));
  // The ring the keyboard gives a filled button is the panel's text colour.
  // Its label is chosen against the accent, and is the card's own colour in
  // one scheme or the other: white on a white card, near-black on a dark one.
  const ring = /#plugin-fonts \.fx-btn-primary:focus-visible \{([^}]*)\}/.exec(source);
  assert.ok(ring, 'a filled button says what its ring is made of');
  assert.match(ring[1], /outline-color:\s*var\(--fx-text\)/);
  // Every other button keeps the ring of its label, which is the text's colour.
  assert.match(source, /#plugin-fonts \.fx-btn:focus-visible \{[^}]*outline:\s*2px solid currentColor/);
});

// A licence link sits inline, as tall as its text (20 px) and sometimes as
// narrow as "OFL" (26 px here, 22 px where the host's type is 14 px): under
// the 24 px a finger needs. Padding with a negative margin heightens the hit
// area without moving the line; as a block of its own it can hold a width.
test('gives its inline links a hit area of 24 px', async () => {
  const source = await readFile(new URL('plugin.js', PAYLOAD), 'utf8');
  const rule = /#plugin-fonts \.fx-facts a,\s*#plugin-fonts \.fx-hint a \{([^}]*)\}/.exec(source);
  assert.ok(rule, 'the rule for the links in the facts and the licence lines');
  assert.match(rule[1], /display:\s*inline-block/, 'a link that can keep a width of its own');
  assert.match(rule[1], /min-width:\s*24px/, 'wide enough for "OFL" on a 14 px host');
  const padding = /padding:\s*(\d+)px (0|\d+px)/.exec(rule[1]);
  const margin = /margin:\s*-(\d+)px(?:\s+(0|\d+px))?;/.exec(rule[1]);
  assert.ok(padding, 'padding: <vertical>px <horizontal>px');
  assert.ok(margin, 'the same margins back, so the line does not move');
  const px = (v) => parseInt(v, 10);
  assert.ok(px(padding[1]) + 20 >= 24, `tall enough: ${padding[1]}px + 20px`);
  assert.equal(padding[1], margin[1]);
  assert.equal(px(padding[2]), px(margin[2] || '0'));
});

// The 44 px targets of a phone: by width (the spec's 640 px), and on any
// touch device, since a tablet or a phone on its side is wider than that.
test('gives touch devices the 44 px targets at any width', async () => {
  const source = await readFile(new URL('plugin.js', PAYLOAD), 'utf8');
  const block = /@media ([^{]*?)\{\s*#plugin-fonts \.fx-btn,\s*#plugin-fonts \.fx-chip,\s*#plugin-fonts \.fx-size,\s*#plugin-fonts summary \{([^}]*)\}/.exec(source);
  assert.ok(block, 'the block that raises the targets');
  assert.match(block[1], /max-width:\s*640px/);
  assert.match(block[1], /\(pointer:\s*coarse\)/, 'a touch device, whatever its width');
  assert.match(block[2], /min-height:\s*44px/);
  // "All", on a host whose type is 14 px, is 42 px wide.
  const width = /#plugin-fonts \.fx-btn,\s*#plugin-fonts \.fx-chip \{([^}]*min-width:\s*44px[^}]*)\}/.exec(source.slice(block.index));
  assert.ok(width, 'buttons and chips keep a width of 44 px too');
});

// A chip is a radio in a label. The ring the keyboard gives it goes around the
// chip, as the ring of a button goes around the button: around the radio alone
// it is 18 px wide, in the colour of the selected chip's own edge. An engine
// without :has() keeps the radio its ring.
test('draws the focus ring of a chip around the whole chip', async () => {
  const source = await readFile(new URL('plugin.js', PAYLOAD), 'utf8');
  const block = /@supports selector\(:has\(\*\)\) \{\s*(#plugin-fonts \.fx-chip:has\(input:focus-visible\) \{[^}]*\}\s*#plugin-fonts \.fx-chip input:focus-visible \{[^}]*\})\s*\}/.exec(source);
  assert.ok(block, 'both rules, inside a query for :has()');
  assert.match(block[1], /#plugin-fonts \.fx-chip:has\(input:focus-visible\) \{[^}]*outline:\s*2px solid var\(--fx-accent\)/, 'the chip takes the ring every input takes');
  assert.match(block[1], /#plugin-fonts \.fx-chip input:focus-visible \{[^}]*outline:\s*none/, 'and the radio inside gives its own up');
});

test('stays within ES2017', async () => {
  const source = await readFile(new URL('plugin.js', PAYLOAD), 'utf8');
  assert.doesNotMatch(source, /\?\.[a-zA-Z_$[\(]/, 'optional chaining');
  assert.doesNotMatch(source, /\?\?/, 'nullish coalescing');
  assert.doesNotMatch(source, /\{\s*\.\.\./, 'object spread');
  assert.doesNotMatch(source,/,\s*\.\.\.[a-zA-Z_$][\w$]*\s*\}/, 'object spread or rest');
  assert.doesNotMatch(source, /\.(flat|flatMap|replaceAll|trimEnd|trimStart|allSettled|at)\(/, 'a method newer than ES2017');
  assert.doesNotMatch(source, /catch\s*\{/, 'optional catch binding');
});
